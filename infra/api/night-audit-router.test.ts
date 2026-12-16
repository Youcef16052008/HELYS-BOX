import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AddressInfo } from 'node:net';
import type { UserRole } from '../../core/operations/types.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';
import { createNightAuditRouter } from './night-audit-router.ts';

const MIGRATION_01 = readFileSync(resolve(process.cwd(), 'infra/db/01_core_schema.sql'), 'utf8');
const MIGRATION_02 = readFileSync(resolve(process.cwd(), 'infra/db/02_security_hardening.sql'), 'utf8');

function buildTestServer() {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_01);
  db.exec(MIGRATION_02);
  db.prepare(`INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date) VALUES (1, 'Helys Night API', 'DZD', '2026-06-15')`).run();
  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role) VALUES
      (1, 'mgr', 'x', 'Manager', 'MANAGER'),
      (2, 'rec', 'x', 'Reception', 'RECEPTION'),
      (3, 'hk', 'x', 'Housekeeping', 'HOUSEKEEPING'),
      (4, 'aud', 'x', 'Auditor', 'AUDITOR')`
  ).run();
  db.prepare(`INSERT INTO room_types (id, code, name, base_rate_minor) VALUES (1, 'STD', 'Standard', 1000000)`).run();
  db.prepare(`INSERT INTO rooms (id, room_number, room_type_id, floor, hk_status, fo_status) VALUES (101, '101', 1, '1', 'INSPECTED', 'VACANT')`).run();
  db.prepare(`INSERT INTO rate_plans (id, code, name) VALUES (1, 'BAR', 'BAR')`).run();
  db.prepare(`INSERT INTO profiles (id, profile_type, last_name, first_name) VALUES (1, 'INDIVIDUAL', 'Ziani', 'Adel')`).run();
  db.prepare(
    `INSERT INTO transaction_codes (id, code, label, category, default_tax_bps, is_system_only) VALUES
      (1, 'ROOM', 'Hebergement', 'CHARGE', 900, 1),
      (2, 'TVA9', 'TVA 9%', 'TAX', 0, 1),
      (3, 'PARKING', 'Parking', 'CHARGE', 0, 0)`
  ).run();

  const resv = createReservation(db, {
    guestProfileId: 1,
    arrivalDate: '2026-06-15',
    departureDate: '2026-06-17',
    adults: 1,
    roomTypeId: 1,
    ratePlanId: 1,
    createdByUserId: 2,
  });
  checkInReservation(db, { reservationId: resv.id, roomId: 101, actorUserId: 2 });

  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createNightAuditRouter(db, {
      resolveActor: (req) => {
        const uid = req.header('x-user-id');
        const role = req.header('x-user-role') as UserRole | undefined;
        if (!uid || !role) return null;
        return { userId: Number(uid), role };
      },
    })
  );

  return { db, app, reservationId: resv.id };
}

test('Night Audit REST API enforces RBAC (HOUSEKEEPING 403, RECEPTION Night Audit OK / reports 403 / overdue requires PIN, AUDITOR full audit + reports)', async () => {
  const { db, app, reservationId } = buildTestServer();
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Unauthenticated -> 401
    const unauth = await fetch(`${baseUrl}/night-audit/precheck`);
    assert.equal(unauth.status, 401);

    // 2. HOUSEKEEPING -> 403 on fixed charges, precheck, run, and all management reports
    for (const path of [
      `/fixed-charges/${reservationId}`,
      '/night-audit/precheck',
      '/reports/manager-flash',
      '/reports/trial-balance',
      '/reports/statutory',
    ]) {
      const r = await fetch(`${baseUrl}${path}`, {
        headers: { 'x-user-id': '3', 'x-user-role': 'HOUSEKEEPING' },
      });
      assert.equal(r.status, 403, `HOUSEKEEPING must be 403 on ${path}`);
    }

    // 3. RECEPTION can add fixed charge and inspect Night Audit precheck, but is strictly 403 on management reports
    const addFc = await fetch(`${baseUrl}/fixed-charges/${reservationId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-user-id': '2', 'x-user-role': 'RECEPTION' },
      body: JSON.stringify({
        transactionCodeId: 3,
        amountMinor: 50_000,
        quantity: 1,
        startDate: '2026-06-15',
        endDate: '2026-06-16',
      }),
    });
    assert.equal(addFc.status, 201);

    const recPre = await fetch(`${baseUrl}/night-audit/precheck`, {
      headers: { 'x-user-id': '2', 'x-user-role': 'RECEPTION' },
    });
    assert.equal(recPre.status, 200);

    for (const path of ['/reports/manager-flash', '/reports/trial-balance', '/reports/statutory']) {
      const r = await fetch(`${baseUrl}${path}`, {
        headers: { 'x-user-id': '2', 'x-user-role': 'RECEPTION' },
      });
      assert.equal(r.status, 403, `RECEPTION must be 403 on ${path}`);
    }

    // RECEPTION attempting overdue override without Manager PIN -> 403 MANAGER_PIN_REQUIRED
    const recOverdueNoPin = await fetch(`${baseUrl}/night-audit/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-user-id': '2', 'x-user-role': 'RECEPTION' },
      body: JSON.stringify({ allowOverdueDepartures: true }),
    });
    assert.equal(recOverdueNoPin.status, 403);

    // 4. AUDITOR can read precheck & reports (200); overdue override without PIN also -> 403
    const audPre = await fetch(`${baseUrl}/night-audit/precheck`, {
      headers: { 'x-user-id': '4', 'x-user-role': 'AUDITOR' },
    });
    assert.equal(audPre.status, 200);
    const audOverdueNoPin = await fetch(`${baseUrl}/night-audit/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-user-id': '4', 'x-user-role': 'AUDITOR' },
      body: JSON.stringify({ allowOverdueDepartures: true }),
    });
    assert.equal(audOverdueNoPin.status, 403);

    // 5. RECEPTION (veilleur de nuit) runs unblocked Night Audit atomically -> 201!
    const mgrRun = await fetch(`${baseUrl}/night-audit/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-user-id': '2', 'x-user-role': 'RECEPTION' },
      body: JSON.stringify({}),
    });
    assert.equal(mgrRun.status, 201);
    const runData = (await mgrRun.json()) as {
      businessDate: string;
      summary: { nextBusinessDate: string; roomRevenueMinor: number; fixedChargesMinor: number };
    };
    assert.equal(runData.businessDate, '2026-06-15');
    assert.equal(runData.summary.nextBusinessDate, '2026-06-16');
    assert.equal(runData.summary.roomRevenueMinor, 1_000_000);
    assert.equal(runData.summary.fixedChargesMinor, 50_000);

    const flashRes = await fetch(`${baseUrl}/reports/manager-flash?businessDate=2026-06-15`, {
      headers: { 'x-user-id': '4', 'x-user-role': 'AUDITOR' },
    });
    assert.equal(flashRes.status, 200);
    const flash = (await flashRes.json()) as { kpis: { occupancyPct: number; adrMinor: number; revParMinor: number } };
    assert.equal(flash.kpis.occupancyPct, 100);
    assert.equal(flash.kpis.adrMinor, 1_000_000);
    assert.equal(flash.kpis.revParMinor, 1_000_000);

    const statRes = await fetch(`${baseUrl}/reports/statutory?businessDate=2026-06-15`, {
      headers: { 'x-user-id': '1', 'x-user-role': 'MANAGER' },
    });
    assert.equal(statRes.status, 200);
    const stat = (await statRes.json()) as { f36RoomOccupancyRevenue: { totalRoomRevenueMinor: number } };
    assert.equal(stat.f36RoomOccupancyRevenue.totalRoomRevenueMinor, 1_000_000);

    const chainRes = await fetch(`${baseUrl}/night-audit/chain/verify`, {
      headers: { 'x-user-id': '4', 'x-user-role': 'AUDITOR' },
    });
    assert.equal(chainRes.status, 200);
    const chain = (await chainRes.json()) as { valid: boolean; checkedRunsCount: number; ledgerChainValid: boolean };
    assert.equal(chain.valid, true);
    assert.equal(chain.checkedRunsCount, 1);
    assert.equal(chain.ledgerChainValid, true);
  } finally {
    server.close();
    db.close();
  }
});
