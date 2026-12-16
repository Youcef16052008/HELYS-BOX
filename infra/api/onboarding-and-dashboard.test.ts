import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createHelysApiBundle } from './core-v2-app.ts';
import {
  computeAdrMinor,
  computeDeltaPct,
  computeOccupancyPct,
  computeRevparMinor,
} from '../../core/dashboard/dashboard-math.ts';
import type { DashboardSummaryResponse } from '../../core/dashboard/dashboard-math.ts';

async function startTestServer(db: ReturnType<typeof bootstrapCoreV2Database>) {
  const app = express();
  app.use(express.json());
  const { v2Router, apiAliasRouter } = createHelysApiBundle(db, {
    sessionSecret: 'test-secret-chantier-34',
  });
  app.use('/api/v2', v2Router);
  app.use('/api', apiAliasRouter);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function login(username: string, password: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/v2/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as { token: string };
    return data.token;
  }

  return { server, baseUrl, login };
}

test('Pure KPI math handles OOO exclusion, OOS preservation, and division by zero cleanly', () => {
  // 10 active rooms, 1 OOO -> 9 sellable; 1 OOS stays sellable -> still 9
  // 6 sold nights, 108,000 DA accommodation (10_800_000 minor)
  assert.equal(computeOccupancyPct(6, 9), 66.7);
  assert.equal(computeAdrMinor(10_800_000, 6), 1_800_000);
  assert.equal(computeRevparMinor(10_800_000, 9), 1_200_000);

  // Empty period (zero available / zero sold) -> 0 without NaN
  assert.equal(computeOccupancyPct(0, 0), 0);
  assert.equal(computeAdrMinor(0, 0), 0);
  assert.equal(computeRevparMinor(0, 0), 0);
  assert.equal(computeDeltaPct(0, 0), 0);
  assert.equal(computeDeltaPct(500_000, 0), null);
  assert.equal(computeDeltaPct(120, 100), 20);
  assert.equal(computeDeltaPct(80, 100), -20);
});

test('Atomic SINGLE and MULTI onboarding creates full inventory, rejects bar service, and rolls back completely on duplicate room number', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const { server, baseUrl, login } = await startTestServer(db);

  try {
    const managerToken = await login('manager', 'helys2026');

    // 1. Rejects forbidden bar service
    const barRes = await fetch(`${baseUrl}/api/onboarding/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({
        organizationName: 'Groupe Zeralda',
        mode: 'SINGLE',
        properties: [
          {
            name: 'Hotel Test Bar',
            propertyType: 'RESORT',
            starRating: 4,
            wilaya: '16 - Alger',
            city: 'Zeralda',
            enabledServices: ['breakfast', 'bar'],
            roomTypes: [{ code: 'STD', name: 'Standard', maxAdults: 2, maxChildren: 1, baseRateMinor: 1200000 }],
            floors: [{ floor: '1', startNumber: 101, endNumber: 105, roomTypeCode: 'STD' }],
          },
        ],
      }),
    });
    assert.equal(barRes.status, 400);

    // 2. Duplicate room number in Hotel B rolls back ENTIRE MULTI onboarding (including Hotel A!)
    const beforeProps = (db.prepare(`SELECT COUNT(*) AS cnt FROM properties`).get() as { cnt: number }).cnt;
    const beforeRooms = (db.prepare(`SELECT COUNT(*) AS cnt FROM rooms`).get() as { cnt: number }).cnt;

    const dupRes = await fetch(`${baseUrl}/api/onboarding/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({
        organizationName: 'Groupe Atlas',
        mode: 'MULTI',
        properties: [
          {
            name: 'Atlas Alger',
            propertyType: 'URBAN_BUSINESS',
            starRating: 5,
            wilaya: '16 - Alger',
            city: 'Alger',
            enabledServices: ['breakfast', 'restaurant', 'conference'],
            roomTypes: [{ code: 'DBL', name: 'Double', maxAdults: 2, maxChildren: 1, baseRateMinor: 1600000 }],
            floors: [{ floor: '1', startNumber: 101, endNumber: 105, roomTypeCode: 'DBL' }],
          },
          {
            name: 'Atlas Oran',
            propertyType: 'RESORT',
            starRating: 4,
            wilaya: '31 - Oran',
            city: 'Oran',
            enabledServices: ['breakfast', 'laundry'],
            roomTypes: [{ code: 'DBL', name: 'Double', maxAdults: 2, maxChildren: 1, baseRateMinor: 1400000 }],
            floors: [
              { floor: '1', startNumber: 101, endNumber: 103, roomTypeCode: 'DBL' },
              { floor: '1B', startNumber: 103, endNumber: 105, roomTypeCode: 'DBL' }, // duplicate 103!
            ],
          },
        ],
      }),
    });
    assert.equal(dupRes.status, 422);
    assert.equal((db.prepare(`SELECT COUNT(*) AS cnt FROM properties`).get() as { cnt: number }).cnt, beforeProps);
    assert.equal((db.prepare(`SELECT COUNT(*) AS cnt FROM rooms`).get() as { cnt: number }).cnt, beforeRooms);

    // 3. Valid MULTI onboarding commits atomically with identical room numbers 101..105 across both hotels
    db.prepare(`UPDATE hotel_state SET onboarding_pending = 1 WHERE id = 1`).run();
    const okRes = await fetch(`${baseUrl}/api/onboarding/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({
        organizationName: 'Groupe Atlas',
        mode: 'MULTI',
        businessDate: '2026-06-15',
        properties: [
          {
            name: 'Atlas Alger',
            propertyType: 'URBAN_BUSINESS',
            starRating: 5,
            wilaya: '16 - Alger',
            city: 'Alger',
            nif: '001616090012345',
            nis: '099816010012345',
            rc: '16/00-0123456B22',
            ai: '16012345678',
            enabledServices: ['breakfast', 'restaurant', 'conference'],
            roomTypes: [
              { code: 'DBL', name: 'Double Prestige', maxAdults: 2, maxChildren: 1, baseRateMinor: 1600000 },
              { code: 'STE', name: 'Suite Executive', maxAdults: 4, maxChildren: 2, baseRateMinor: 3200000 },
            ],
            floors: [
              { floor: '1', startNumber: 101, endNumber: 105, roomTypeCode: 'DBL' },
              { floor: '2', startNumber: 201, endNumber: 202, roomTypeCode: 'STE' },
            ],
          },
          {
            name: 'Atlas Oran',
            propertyType: 'RESORT',
            starRating: 4,
            wilaya: '31 - Oran',
            city: 'Oran',
            enabledServices: ['breakfast', 'restaurant', 'laundry'],
            roomTypes: [{ code: 'DBL', name: 'Double Mer', maxAdults: 2, maxChildren: 1, baseRateMinor: 1400000 }],
            floors: [{ floor: '1', startNumber: 101, endNumber: 105, roomTypeCode: 'DBL' }],
          },
        ],
      }),
    });
    assert.equal(okRes.status, 201);
    const created = (await okRes.json()) as {
      mode: string;
      createdProperties: Array<{ propertyId: number; name: string; roomsCreated: number }>;
    };
    assert.equal(created.mode, 'MULTI');
    assert.equal(created.createdProperties.length, 2);
    assert.equal(created.createdProperties[0].roomsCreated, 7);
    assert.equal(created.createdProperties[1].roomsCreated, 5);
  } finally {
    server.close();
    db.close();
  }
});

test('Dashboard API enforces strict property_id isolation, exact OOO vs OOS KPI math, SINGLE->MULTI promotion, and RECEPTION RBAC non-leakage', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const { server, baseUrl, login } = await startTestServer(db);

  try {
    const managerToken = await login('manager', 'helys2026');
    const receptionToken = await login('reception', 'helys2026');
    const hkToken = await login('housekeeping', 'helys2026');

    // Add Hotel B via Settings -> Établissements (promotes SINGLE -> MULTI with zero loss on Hotel 1)
    const addPropRes = await fetch(`${baseUrl}/api/v2/core/properties`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({
        name: 'Hotel Corniche Oran',
        propertyType: 'RESORT',
        starRating: 4,
        wilaya: '31 - Oran',
        city: 'Oran',
        enabledServices: ['breakfast', 'restaurant'],
        roomTypes: [{ code: 'STD', name: 'Standard Mer', maxAdults: 2, maxChildren: 1, baseRateMinor: 1500000 }],
        floors: [{ floor: '1', startNumber: 101, endNumber: 105, roomTypeCode: 'STD' }], // 5 rooms
      }),
    });
    assert.equal(addPropRes.status, 201);
    const added = (await addPropRes.json()) as {
      structureMode: string;
      created: { propertyId: number };
    };
    assert.equal(added.structureMode, 'MULTI');
    const hotelBId = added.created.propertyId;

    // Seed deterministic data ONLY in Hotel B:
    // 5 rooms -> 1 OOO (excluded -> 4 available), 1 OOS (kept -> still 4 available)
    // 2 sold nights on 2026-06-15 at 15,000 DA (1,500,000 minor) each = 3,000,000 minor
    // 1 sold night on 2026-06-14 (J-1) at 15,000 DA (1,500,000 minor) -> Occupancy J = 50%, J-1 = 25% (+100% delta)
    // ADR J = 1,500,000 minor; RevPAR J = 3,000,000 / 4 = 750,000 minor
    const bRooms = db
      .prepare(`SELECT id, room_type_id FROM rooms WHERE property_id = ? ORDER BY room_number ASC`)
      .all(hotelBId) as Array<{ id: number; room_type_id: number }>;
    const bRatePlan = db
      .prepare(`SELECT id FROM rate_plans WHERE property_id = ? LIMIT 1`)
      .get(hotelBId) as { id: number };

    // Block room[0] as OOO on 2026-06-15, room[1] as OOS on 2026-06-15 (must NOT reduce available rooms!)
    db.prepare(
      `INSERT INTO room_blocks_ooo (property_id, room_id, block_type, start_date, end_date, reason, created_by)
       VALUES (?, ?, 'OOO', '2026-06-15', '2026-06-15', 'Plomberie', 1),
              (?, ?, 'OOS', '2026-06-15', '2026-06-15', 'Peinture legere', 1)`
    ).run(hotelBId, bRooms[0].id, hotelBId, bRooms[1].id);

    // 2 IN_HOUSE reservations on 2026-06-15 in Hotel B
    for (let i = 0; i < 2; i += 1) {
      const rm = bRooms[2 + i];
      const ins = db
        .prepare(
          `INSERT INTO reservations (
             property_id, confirmation_no, guest_profile_id, status, arrival_date, departure_date,
             adults, children, room_type_id, rtc_room_type_id, room_id, rate_plan_id, payment_method, created_by
           ) VALUES (?, ?, 1, 'CHECKED_IN', '2026-06-15', '2026-06-16', 2, 0, ?, ?, ?, ?, 'CARD', 1)`
        )
        .run(hotelBId, `HLY-B-TODAY-${i}`, rm.room_type_id, rm.room_type_id, rm.id, bRatePlan.id);
      const resId = Number(ins.lastInsertRowid);
      db.prepare(
        `INSERT INTO reservation_nights (property_id, reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
         VALUES (?, ?, '2026-06-15', ?, ?, 1500000, 'IN_HOUSE')`
      ).run(hotelBId, resId, rm.room_type_id, rm.id);
      db.prepare(`UPDATE rooms SET fo_status = 'OCCUPIED' WHERE id = ?`).run(rm.id);
    }

    // 1 COMPLETED reservation on 2026-06-14 (J-1) in Hotel B
    const prevIns = db
      .prepare(
        `INSERT INTO reservations (
           property_id, confirmation_no, guest_profile_id, status, arrival_date, departure_date,
           adults, children, room_type_id, rtc_room_type_id, room_id, rate_plan_id, payment_method, created_by
         ) VALUES (?, 'HLY-B-PREV-1', 1, 'CHECKED_OUT', '2026-06-14', '2026-06-15', 2, 0, ?, ?, ?, ?, 'CASH', 1)`
      )
      .run(hotelBId, bRooms[4].room_type_id, bRooms[4].room_type_id, bRooms[4].id, bRatePlan.id);
    db.prepare(
      `INSERT INTO reservation_nights (property_id, reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
       VALUES (?, ?, '2026-06-14', ?, ?, 1500000, 'COMPLETED')`
    ).run(hotelBId, Number(prevIns.lastInsertRowid), bRooms[4].room_type_id, bRooms[4].id);

    // Query Hotel B summary as Manager
    const bSummaryRes = await fetch(
      `${baseUrl}/api/dashboard/summary?propertyId=${hotelBId}&period=day`,
      { headers: { Authorization: `Bearer ${managerToken}` } }
    );
    assert.equal(bSummaryRes.status, 200);
    const bSummary = (await bSummaryRes.json()) as DashboardSummaryResponse;
    assert.ok(bSummary.financePerformance);
    assert.equal(bSummary.operationsLive.occupancyNow.totalActiveRooms, 5);
    assert.equal(bSummary.operationsLive.occupancyNow.ooo, 1);
    assert.equal(bSummary.operationsLive.occupancyNow.oos, 1);
    assert.equal(bSummary.operationsLive.occupancyNow.sellableRooms, 4); // OOO excluded, OOS kept!
    assert.equal(bSummary.financePerformance.availableRoomNightsCurrent, 4);
    assert.equal(bSummary.financePerformance.soldNightsCurrent, 2);
    assert.equal(bSummary.financePerformance.occupancyPct.current, 50); // 2/4 = 50%
    assert.equal(bSummary.financePerformance.occupancyPct.previous, 20); // 1/5 = 20% (no OOO on J-1)
    assert.equal(bSummary.financePerformance.occupancyPct.deltaPct, 150);
    assert.equal(bSummary.financePerformance.adrMinor.current, 1_500_000);
    assert.equal(bSummary.financePerformance.revparMinor.current, 750_000);

    // Verify strict property_id isolation: Hotel 1 (10 rooms) does NOT include Hotel B's 5 rooms or revenue
    const aSummaryRes = await fetch(
      `${baseUrl}/api/dashboard/summary?propertyId=1&period=day`,
      { headers: { Authorization: `Bearer ${managerToken}` } }
    );
    assert.equal(aSummaryRes.status, 200);
    const aSummary = (await aSummaryRes.json()) as DashboardSummaryResponse;
    assert.equal(aSummary.operationsLive.occupancyNow.totalActiveRooms, 10);
    assert.equal(aSummary.financePerformance?.soldNightsCurrent, 2); // Only Hotel 1's 2 seeded in-house guests

    // Verify Consolidated MULTI (propertyId=all) returns propertyComparison table with both hotels
    const allRes = await fetch(
      `${baseUrl}/api/dashboard/summary?propertyId=all&period=day`,
      { headers: { Authorization: `Bearer ${managerToken}` } }
    );
    assert.equal(allRes.status, 200);
    const allSummary = (await allRes.json()) as DashboardSummaryResponse;
    assert.equal(allSummary.financePerformance?.propertyComparison?.length, 2);

    // Verify RECEPTION RBAC: receives operationsLive ONLY, ZERO financePerformance key in JSON!
    const recRes = await fetch(
      `${baseUrl}/api/dashboard/summary?propertyId=1&period=month`,
      { headers: { Authorization: `Bearer ${receptionToken}` } }
    );
    assert.equal(recRes.status, 200);
    const recRaw = (await recRes.json()) as Record<string, unknown>;
    assert.ok(recRaw.operationsLive);
    assert.equal('financePerformance' in recRaw, false);

    // Verify RECEPTION cannot access unauthorized Hotel B
    const recForbidden = await fetch(
      `${baseUrl}/api/dashboard/summary?propertyId=${hotelBId}&period=day`,
      { headers: { Authorization: `Bearer ${receptionToken}` } }
    );
    assert.equal(recForbidden.status, 403);

    // Verify HOUSEKEEPING receives 403
    const hkRes = await fetch(
      `${baseUrl}/api/dashboard/summary?propertyId=1&period=day`,
      { headers: { Authorization: `Bearer ${hkToken}` } }
    );
    assert.equal(hkRes.status, 403);
  } finally {
    server.close();
    db.close();
  }
});
