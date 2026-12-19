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
  app.use('/api/v2', createCoreV2ApiRouter(db, { sessionSecret: 'tranche2-fsm-secret-2026' }));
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

test('Tranche 1 Proof: SQL immutability triggers & uq_no_room_double_booking block direct SQL attacks', async () => {
  const env = await startTestServer();
  try {
    const { db, baseUrl } = env;
    const bdate = '2026-06-15';
    const mgrToken = await env.login('manager');

    // 1. Direct SQL double-booking physically rejected by uq_no_room_double_booking
    const activeNight = db
      .prepare(
        `SELECT property_id, room_id, room_type_id, stay_date
         FROM reservation_nights WHERE room_id IS NOT NULL AND status IN ('RESERVED','IN_HOUSE') LIMIT 1`
      )
      .get() as { property_id: number; room_id: number; room_type_id: number; stay_date: string };
    assert.ok(activeNight);

    const otherResId = Number(
      db
        .prepare(
          `INSERT INTO reservations (
             property_id, confirmation_no, guest_profile_id, status, arrival_date, departure_date,
             adults, room_type_id, rtc_room_type_id, rate_plan_id, payment_method, created_by
           ) VALUES (1, 'HLY-SQL-DBL', 1, 'CONFIRMED', ?, '2026-06-16', 1, ?, ?, 1, 'CASH', 1)`
        )
        .run(bdate, activeNight.room_type_id, activeNight.room_type_id).lastInsertRowid
    );

    assert.throws(
      () =>
        db
          .prepare(
            `INSERT INTO reservation_nights (property_id, reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
             VALUES (?, ?, ?, ?, ?, 1200000, 'RESERVED')`
          )
          .run(activeNight.property_id, otherResId, activeNight.stay_date, activeNight.room_type_id, activeNight.room_id),
      /UNIQUE constraint failed/
    );

    // 2. Direct SQL UPDATE & DELETE blocked by DB triggers on ledger_entries, invoices, audit_logs
    const inHouse = db.prepare(`SELECT id FROM reservations WHERE status = 'CHECKED_IN' LIMIT 1`).get() as { id: number };
    const chgRes = await fetch(`${baseUrl}/folios/${inHouse.id}/charges`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgrToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ transactionCodeId: 4, amountMinor: 250_000, allowWhenNoPost: true }),
    });
    assert.equal(chgRes.status, 201);

    const folio = (await (
      await fetch(`${baseUrl}/folios/${inHouse.id}`, { headers: { Authorization: `Bearer ${mgrToken}` } })
    ).json()) as { windows: Array<{ id: number; entries: unknown[] }> };
    const winWithEntry = folio.windows.find((w) => w.entries.length > 0)!;
    const invRes = await fetch(`${baseUrl}/invoices`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgrToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ folioWindowId: winWithEntry.id }),
    });
    assert.equal(invRes.status, 201);

    const leId = (db.prepare(`SELECT id FROM ledger_entries LIMIT 1`).get() as { id: number }).id;
    const invId = (db.prepare(`SELECT id FROM invoices LIMIT 1`).get() as { id: number }).id;
    const auditId = (db.prepare(`SELECT id FROM audit_logs LIMIT 1`).get() as { id: number }).id;

    assert.throws(() => db.prepare(`UPDATE ledger_entries SET amount_minor = 1 WHERE id = ?`).run(leId), /LEDGER_IMMUTABLE/);
    assert.throws(() => db.prepare(`DELETE FROM ledger_entries WHERE id = ?`).run(leId), /LEDGER_IMMUTABLE/);
    assert.throws(() => db.prepare(`UPDATE invoices SET total_minor = 1 WHERE id = ?`).run(invId), /INVOICE_IMMUTABLE/);
    assert.throws(() => db.prepare(`DELETE FROM invoices WHERE id = ?`).run(invId), /INVOICE_IMMUTABLE/);
    assert.throws(() => db.prepare(`UPDATE audit_logs SET action = 'HACK' WHERE id = ?`).run(auditId), /AUDIT_LOG_IMMUTABLE/);
    assert.throws(() => db.prepare(`DELETE FROM audit_logs WHERE id = ?`).run(auditId), /AUDIT_LOG_IMMUTABLE/);
  } finally {
    await env.close();
  }
});

test('Tranche 2 FSM: Option Hold, Restricted Guest PIN, Auto-Routing F1/F2, Reverse C/I, Do-Not-Move & AR Credit Limit', async () => {
  const env = await startTestServer();
  try {
    const { db, baseUrl } = env;
    const recToken = await env.login('reception');
    const mgrToken = await env.login('manager');
    const bdate = '2026-06-15';

    await fetch(`${baseUrl}/security-policy`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${mgrToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ managerPin: '4829', blindCashierClosing: true, receptionMaxDiscountPct: 0 }),
    });

    // 1. Option Hold + expiration release
    const holdRes = await fetch(`${baseUrl}/reservations/option-hold`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        guestProfileId: 1,
        arrivalDate: bdate,
        departureDate: '2026-06-17',
        adults: 1,
        roomTypeId: 1,
        ratePlanId: 1,
        holdExpiresAt: '2020-01-01T00:00:00+01:00',
      }),
    });
    assert.equal(holdRes.status, 201);
    const holdBody = (await holdRes.json()) as { id: number; status: string };
    assert.equal(holdBody.status, 'OPTION_HOLD');

    const releaseBody = (await (
      await fetch(`${baseUrl}/reservations/option-holds/release-expired`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json()) as { releasedCount: number; reservationIds: number[] };
    assert.equal(releaseBody.releasedCount, 1);
    assert.ok(releaseBody.reservationIds.includes(holdBody.id));

    // 2. Restricted guest + Direct Bill company with AR credit limit (50 000 centimes)
    const restrictedGuestId = Number(
      db
        .prepare(`INSERT INTO profiles (profile_type, last_name, first_name, is_restricted) VALUES ('INDIVIDUAL', 'BENAISSA', 'Karim', 1)`)
        .run().lastInsertRowid
    );
    const companyId = Number(
      db
        .prepare(
          `INSERT INTO profiles (profile_type, last_name, direct_bill_enabled, ar_account_no, credit_limit_minor)
           VALUES ('COMPANY', 'SONATRACH-CORP', 1, 'AR-900', 50000)`
        )
        .run().lastInsertRowid
    );

    const cleanRooms = db
      .prepare(`SELECT id, room_type_id FROM rooms WHERE fo_status = 'VACANT' AND hk_status IN ('CLEAN','INSPECTED') AND is_active = 1 LIMIT 2`)
      .all() as Array<{ id: number; room_type_id: number }>;
    const dirtyRoom = db
      .prepare(`SELECT id FROM rooms WHERE fo_status = 'VACANT' AND hk_status = 'DIRTY' AND is_active = 1 LIMIT 1`)
      .get() as { id: number } | undefined;

    const resObj = (await (
      await fetch(`${baseUrl}/inventory/reservations`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          guestProfileId: restrictedGuestId,
          companyProfileId: companyId,
          arrivalDate: bdate,
          departureDate: '2026-06-18',
          adults: 1,
          roomTypeId: cleanRooms[0].room_type_id,
          ratePlanId: 1,
          paymentMethod: 'CASH',
        }),
      })
    ).json()) as { id: number };

    if (dirtyRoom) {
      const dirtyCi = await fetch(`${baseUrl}/reservations/${resObj.id}/check-in`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${recToken}`, 'X-Manager-PIN': '4829', 'content-type': 'application/json' },
        body: JSON.stringify({ roomId: dirtyRoom.id }),
      });
      assert.equal(dirtyCi.status, 409);
    }

    assert.equal(
      (
        await fetch(`${baseUrl}/reservations/${resObj.id}/check-in`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ roomId: cleanRooms[0].id }),
        })
      ).status,
      403
    );

    const ciOk = await fetch(`${baseUrl}/reservations/${resObj.id}/check-in`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${recToken}`,
        'X-Manager-PIN': '4829',
        'Idempotency-Key': 'ci-restricted-1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ roomId: cleanRooms[0].id }),
    });
    assert.equal(ciOk.status, 200);
    assert.equal(((await ciOk.json()) as { noPostFlag: boolean }).noPostFlag, true);

    // 3. Reverse C/I succeeds with 0 ledger entries, then re-check-in
    assert.equal(
      (
        await fetch(`${baseUrl}/reservations/${resObj.id}/cancel-check-in`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ returnHkStatus: 'CLEAN', reason: 'Reverse C/I test' }),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/reservations/${resObj.id}/check-in`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${recToken}`, 'X-Manager-PIN': '4829', 'content-type': 'application/json' },
          body: JSON.stringify({ roomId: cleanRooms[0].id }),
        })
      ).status,
      200
    );

    // 4. Auto-routing ROOM -> W2 (Société), extras blocked by no_post_flag on W1
    assert.equal(
      (
        await fetch(`${baseUrl}/folios/${resObj.id}/charges`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ transactionCodeId: 3, amountMinor: 120_000 }),
        })
      ).status,
      409
    );

    assert.equal(
      (
        await fetch(`${baseUrl}/folios/${resObj.id}/charges`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${mgrToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ transactionCodeId: 1, amountMinor: 1_200_000, allowWhenNoPost: true }),
        })
      ).status,
      201
    );
    const folioAfter = (await (
      await fetch(`${baseUrl}/folios/${resObj.id}`, { headers: { Authorization: `Bearer ${mgrToken}` } })
    ).json()) as { windows: Array<{ windowNo: 1 | 2; balanceMinor: number }> };
    assert.equal(folioAfter.windows.find((w) => w.windowNo === 1)?.balanceMinor, 0);
    // ROOM (1 200 000) + TVA9 9% (108 000) auto-routed to Window 2 Société (Direct Bill)
    assert.equal(folioAfter.windows.find((w) => w.windowNo === 2)?.balanceMinor, 1_308_000);

    // Reverse C/I now REJECTED because 1 ledger entry exists
    assert.equal(
      (
        await fetch(`${baseUrl}/reservations/${resObj.id}/cancel-check-in`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ returnHkStatus: 'CLEAN', reason: 'Must fail' }),
        })
      ).status,
      409
    );

    // 5. Do-Not-Move blocks Room Move, unlocking allows Room Move
    await fetch(`${baseUrl}/reservations/${resObj.id}/do-not-move`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ doNotMove: true }),
    });
    assert.equal(
      (
        await fetch(`${baseUrl}/reservations/${resObj.id}/room-move`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ toRoomId: cleanRooms[1].id, returnHkStatus: 'DIRTY', reason: 'Upgrade' }),
        })
      ).status,
      409
    );
    await fetch(`${baseUrl}/reservations/${resObj.id}/do-not-move`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ doNotMove: false }),
    });
    assert.equal(
      (
        await fetch(`${baseUrl}/reservations/${resObj.id}/room-move`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ toRoomId: cleanRooms[1].id, returnHkStatus: 'DIRTY', reason: 'Upgrade VIP' }),
        })
      ).status,
      200
    );

    // 6. AR Credit Limit blocks Check-Out without PIN, unlocked by X-Manager-PIN -> room VACANT + DIRTY + dirty_since
    assert.equal(
      (
        await fetch(`${baseUrl}/reservations/${resObj.id}/check-out`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${recToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({}),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/reservations/${resObj.id}/check-out`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${recToken}`, 'X-Manager-PIN': '4829', 'content-type': 'application/json' },
          body: JSON.stringify({ reason: 'Accord DAF' }),
        })
      ).status,
      200
    );
    const roomAfterCo = db
      .prepare(`SELECT fo_status, hk_status, dirty_since FROM rooms WHERE id = ?`)
      .get(cleanRooms[1].id) as { fo_status: string; hk_status: string; dirty_since: string | null };
    assert.equal(roomAfterCo.fo_status, 'VACANT');
    assert.equal(roomAfterCo.hk_status, 'DIRTY');
    assert.ok(roomAfterCo.dirty_since);
  } finally {
    await env.close();
  }
});
