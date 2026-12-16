import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createCoreV2ApiRouter } from './core-v2-app.ts';

async function startTestServer() {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const app = express();
  app.use(express.json());
  app.use('/api/v2', createCoreV2ApiRouter(db, { sessionSecret: 'tranche2-cashier-hk-secret-2026' }));
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;

  async function login(username: string, password = 'helys2026'): Promise<string> {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200);
    return ((await res.json()) as { token: string }).token;
  }

  return {
    db,
    baseUrl,
    login,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

test('Tranche 2 Blind Cashier: strict server omission for RECEPTION, operator PIN, Idempotency-Key & Manager variance alert', async () => {
  const env = await startTestServer();
  try {
    const { baseUrl } = env;
    const recToken = await env.login('reception');
    const mgrToken = await env.login('manager');

    // Close any pre-seeded open reception shift before opening a clean test shift
    const preOpen = (await (
      await fetch(`${baseUrl}/cashier/current`, { headers: { Authorization: `Bearer ${recToken}` } })
    ).json()) as { session: { id: number } | null };
    if (preOpen.session) {
      await fetch(`${baseUrl}/shifts/close`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${recToken}`, 'X-Operator-PIN': '1234', 'content-type': 'application/json' },
        body: JSON.stringify({ declared_cash_centimes: 500_000 }),
      });
    }

    const openRes = await fetch(`${baseUrl}/shifts/open`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ openingFloatMinor: 500_000 }),
    });
    assert.equal(openRes.status, 201);
    const openJson = (await openRes.json()) as Record<string, unknown>;
    for (const forbidden of ['expectedDropMinor', 'expected_cash_centimes', 'varianceMinor', 'variance_centimes']) {
      assert.equal(forbidden in openJson, false, `RECEPTION open shift must NOT expose ${forbidden}`);
    }

    // Second open shift for same staff blocked by uq_one_open_shift_per_staff
    assert.equal(
      (
        await fetch(`${baseUrl}/shifts/open`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ openingFloatMinor: 100_000 }),
        })
      ).status,
      409
    );

    // GET /shifts for RECEPTION omits blind fields
    const recShifts = (await (
      await fetch(`${baseUrl}/shifts`, { headers: { Authorization: `Bearer ${recToken}` } })
    ).json()) as { shifts: Array<Record<string, unknown>> };
    assert.ok(recShifts.shifts.length >= 1);
    assert.equal('expected_cash_centimes' in recShifts.shifts[0], false);
    assert.equal('variance_centimes' in recShifts.shifts[0], false);

    // Close without operator PIN -> 403 OPERATOR_PIN_REQUIRED
    assert.equal(
      (
        await fetch(`${baseUrl}/shifts/close`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ declared_cash_centimes: 420_000 }),
        })
      ).status,
      403
    );

    // Close with valid operator PIN (1234) + Idempotency-Key -> blind response & replayable
    const close1 = await fetch(`${baseUrl}/shifts/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${recToken}`,
        'X-Operator-PIN': '1234',
        'Idempotency-Key': 'close-shift-idem-1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ declared_cash_centimes: 420_000 }),
    });
    assert.equal(close1.status, 200);
    const closedBody1 = (await close1.json()) as Record<string, unknown>;
    assert.equal(closedBody1.status, 'CLOSED');
    assert.equal('expected_cash_centimes' in closedBody1, false);
    assert.equal('variance_centimes' in closedBody1, false);

    // Idempotency replay returns identical 200 response instead of 409 ALREADY_CLOSED
    const closeReplay = await fetch(`${baseUrl}/shifts/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${recToken}`,
        'X-Operator-PIN': '1234',
        'Idempotency-Key': 'close-shift-idem-1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ declared_cash_centimes: 420_000 }),
    });
    assert.equal(closeReplay.status, 200);
    assert.equal(closeReplay.headers.get('x-idempotency-replayed'), 'true');

    // MANAGER sees expected, declared, variance (-80 000) & immediate CASH_VARIANCE alert
    const mgrShifts = (await (
      await fetch(`${baseUrl}/shifts`, { headers: { Authorization: `Bearer ${mgrToken}` } })
    ).json()) as {
      shifts: Array<{ expected_cash_centimes: number; declared_cash_centimes: number; variance_centimes: number }>;
    };
    assert.equal(mgrShifts.shifts[0].expected_cash_centimes, 500_000);
    assert.equal(mgrShifts.shifts[0].declared_cash_centimes, 420_000);
    assert.equal(mgrShifts.shifts[0].variance_centimes, -80_000);

    const notifs = (await (
      await fetch(`${baseUrl}/manager-notifications`, { headers: { Authorization: `Bearer ${mgrToken}` } })
    ).json()) as { notifications: Array<{ eventType: string }> };
    assert.ok(notifs.notifications.some((n) => n.eventType === 'CASH_VARIANCE'));
  } finally {
    await env.close();
  }
});

test('Tranche 2 Housekeeping & Maintenance: OOO -> Repair -> PICKUP, OOS sellable & SLEEP/SKIP discrepancies', async () => {
  const env = await startTestServer();
  try {
    const { db, baseUrl } = env;
    const hkToken = await env.login('housekeeping');
    const mgrToken = await env.login('manager');
    const bdate = '2026-06-15';

    const vacantRoom = db
      .prepare(`SELECT id, room_type_id FROM rooms WHERE fo_status = 'VACANT' AND hk_status = 'INSPECTED' LIMIT 1`)
      .get() as { id: number; room_type_id: number };
    const occupiedRoom = db
      .prepare(`SELECT id FROM rooms WHERE fo_status = 'OCCUPIED' LIMIT 1`)
      .get() as { id: number };

    const availBefore = (await (
      await fetch(
        `${baseUrl}/inventory/availability?startDate=${bdate}&endDate=${bdate}&roomTypeId=${vacantRoom.room_type_id}`,
        { headers: { Authorization: `Bearer ${mgrToken}` } }
      )
    ).json()) as { availability: Array<{ sellableRooms: number; oooRooms: number }> };

    // 1. OOO deducts sellable availability, sets ooo_since/ooo_reason
    const oooRes = await fetch(`${baseUrl}/room-blocks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hkToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        roomId: vacantRoom.id,
        blockType: 'OOO',
        startDate: bdate,
        endDate: bdate,
        reason: 'Fuite plomberie',
      }),
    });
    assert.equal(oooRes.status, 201);
    const oooBlock = (await oooRes.json()) as { id: number };

    const availDuringOoo = (await (
      await fetch(
        `${baseUrl}/inventory/availability?startDate=${bdate}&endDate=${bdate}&roomTypeId=${vacantRoom.room_type_id}`,
        { headers: { Authorization: `Bearer ${mgrToken}` } }
      )
    ).json()) as { availability: Array<{ sellableRooms: number; oooRooms: number }> };
    assert.equal(availDuringOoo.availability[0].oooRooms, availBefore.availability[0].oooRooms + 1);
    assert.equal(availDuringOoo.availability[0].sellableRooms, availBefore.availability[0].sellableRooms - 1);

    // Repair OOO -> MUST automatically become PICKUP (NEVER CLEAN or INSPECTED)
    const repairRes = await fetch(`${baseUrl}/room-blocks/${oooBlock.id}/repair`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hkToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(repairRes.status, 200);
    assert.equal(((await repairRes.json()) as { roomHkStatus: string }).roomHkStatus, 'PICKUP');
    const roomAfterRepair = db
      .prepare(`SELECT hk_status, ooo_since FROM rooms WHERE id = ?`)
      .get(vacantRoom.id) as { hk_status: string; ooo_since: string | null };
    assert.equal(roomAfterRepair.hk_status, 'PICKUP');
    assert.equal(roomAfterRepair.ooo_since, null);

    // 2. OOS keeps room sellable
    assert.equal(
      (
        await fetch(`${baseUrl}/room-blocks`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${hkToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            roomId: vacantRoom.id,
            blockType: 'OOS',
            startDate: bdate,
            endDate: bdate,
            reason: 'Ampoule chevet',
          }),
        })
      ).status,
      201
    );
    const availDuringOos = (await (
      await fetch(
        `${baseUrl}/inventory/availability?startDate=${bdate}&endDate=${bdate}&roomTypeId=${vacantRoom.room_type_id}`,
        { headers: { Authorization: `Bearer ${mgrToken}` } }
      )
    ).json()) as { availability: Array<{ sellableRooms: number }> };
    assert.equal(availDuringOos.availability[0].sellableRooms, availBefore.availability[0].sellableRooms);

    // 3. Physical check flags SLEEP & SKIP immediately
    const sleepCheck = (await (
      await fetch(`${baseUrl}/housekeeping/rooms/${vacantRoom.id}/physical-check`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${hkToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ reportedOccupancy: 'OCCUPIED', reportedPersons: 2 }),
      })
    ).json()) as { discrepancy: { discrepancyType: string } | null };
    assert.equal(sleepCheck.discrepancy?.discrepancyType, 'SLEEP');

    const skipCheck = (await (
      await fetch(`${baseUrl}/housekeeping/rooms/${occupiedRoom.id}/physical-check`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${hkToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ reportedOccupancy: 'VACANT', reportedPersons: 0 }),
      })
    ).json()) as { discrepancy: { discrepancyType: string } | null };
    assert.equal(skipCheck.discrepancy?.discrepancyType, 'SKIP');

    const discList = (await (
      await fetch(`${baseUrl}/housekeeping/discrepancies`, { headers: { Authorization: `Bearer ${mgrToken}` } })
    ).json()) as { discrepancies: Array<{ discrepancyType: string }> };
    assert.ok(discList.discrepancies.some((d) => d.discrepancyType === 'SLEEP'));
    assert.ok(discList.discrepancies.some((d) => d.discrepancyType === 'SKIP'));
  } finally {
    await env.close();
  }
});
