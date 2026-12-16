import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import type { ActorContext, UserRole } from '../../core/operations/types.ts';
import { createOperationsRouter } from './operations-router.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { createTraceAlert } from '../operations/housekeeping-service.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_01 = readFileSync(join(__dirname, '..', 'db', '01_core_schema.sql'), 'utf8');
const MIGRATION_02 = readFileSync(join(__dirname, '..', 'db', '02_security_hardening.sql'), 'utf8');

function setupTestServer() {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_01);
  db.exec(MIGRATION_02);

  db.prepare(
    `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date)
     VALUES (1, 'Helys API Test', 'DZD', '2026-06-15')`
  ).run();

  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no)
     VALUES (1, 'rec', 'scrypt$demo', 'Rec User', 'RECEPTION', 1),
            (2, 'hk',  'scrypt$demo', 'HK User',  'HOUSEKEEPING', NULL),
            (3, 'aud', 'scrypt$demo', 'Aud User', 'AUDITOR', NULL)`
  ).run();

  db.prepare(`INSERT INTO room_types (id, code, name, base_rate_minor) VALUES (1, 'STD', 'Standard', 1200000)`).run();
  db.prepare(
    `INSERT INTO rooms (id, room_number, room_type_id, floor, hk_status, fo_status)
     VALUES (101, '101', 1, '1', 'CLEAN', 'VACANT'),
            (102, '102', 1, '1', 'INSPECTED', 'VACANT')`
  ).run();
  db.prepare(`INSERT INTO rate_plans (id, code, name) VALUES (1, 'BAR', 'BAR')`).run();
  db.prepare(`INSERT INTO profiles (id, profile_type, last_name, first_name) VALUES (1, 'INDIVIDUAL', 'Ali', 'Karim')`).run();

  const actors: Record<string, ActorContext> = {
    'token-rec': { userId: 1, role: 'RECEPTION' as UserRole },
    'token-hk': { userId: 2, role: 'HOUSEKEEPING' as UserRole },
    'token-aud': { userId: 3, role: 'AUDITOR' as UserRole },
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/operations',
    createOperationsRouter(db, {
      resolveActor: (req) => {
        const token = req.header('x-test-token') ?? '';
        return actors[token] ?? null;
      },
    })
  );

  const server = http.createServer(app);
  return { db, server };
}

async function startServer(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port');
  return `http://127.0.0.1:${addr.port}`;
}

test('Operations REST API enforces strict RBAC (HOUSEKEEPING zero financial leak, AUDITOR read-only, RECEPTION full flow)', async () => {
  const { db, server } = setupTestServer();
  const baseUrl = await startServer(server);
  try {
    const res = createReservation(db, {
      confirmationNo: 'HLY-API-01',
      guestProfileId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-17',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      paymentMethod: 'CARD',
      createdByUserId: 1,
    });

    createTraceAlert(db, {
      reservationId: res.id,
      kind: 'ALERT',
      triggerArea: 'CHECK_IN',
      message: 'Verifier caution CB 15000 DA',
      createdByUserId: 1,
    });
    createTraceAlert(db, {
      reservationId: res.id,
      kind: 'TRACE',
      triggerArea: 'HOUSEKEEPING',
      message: 'Oreiller supplementaire',
      createdByUserId: 1,
    });

    // 1. Unauthenticated -> 401
    const unauth = await fetch(`${baseUrl}/api/v2/operations/housekeeping/board`);
    assert.equal(unauth.status, 401);

    // 2. HOUSEKEEPING gets housekeeping board with ZERO financial keys, blocked (403) on Front Desk
    const hkBoardRes = await fetch(`${baseUrl}/api/v2/operations/housekeeping/board`, {
      headers: { 'x-test-token': 'token-hk' },
    });
    assert.equal(hkBoardRes.status, 200);
    const hkBoardJson = (await hkBoardRes.json()) as { rooms: unknown[] };
    assert.equal(hkBoardJson.rooms.length, 2);
    assert.equal(/rate|minor|balance|price|amount|cost|caution/i.test(JSON.stringify(hkBoardJson)), false);

    // HOUSEKEEPING traces endpoint ONLY returns HOUSEKEEPING traces (never CHECK_IN financial alerts!)
    const hkTracesRes = await fetch(`${baseUrl}/api/v2/operations/traces-alerts`, {
      headers: { 'x-test-token': 'token-hk' },
    });
    assert.equal(hkTracesRes.status, 200);
    const hkTraces = (await hkTracesRes.json()) as { tracesAlerts: Array<{ triggerArea: string }> };
    assert.equal(hkTraces.tracesAlerts.length, 1);
    assert.equal(hkTraces.tracesAlerts[0].triggerArea, 'HOUSEKEEPING');

    // HOUSEKEEPING cannot call /arrivals or /check-in -> 403
    const hkArrivals = await fetch(`${baseUrl}/api/v2/operations/arrivals`, {
      headers: { 'x-test-token': 'token-hk' },
    });
    assert.equal(hkArrivals.status, 403);

    const hkCheckIn = await fetch(`${baseUrl}/api/v2/operations/reservations/${res.id}/check-in`, {
      method: 'POST',
      headers: { 'x-test-token': 'token-hk', 'content-type': 'application/json' },
      body: JSON.stringify({ roomId: 101 }),
    });
    assert.equal(hkCheckIn.status, 403);

    // 3. AUDITOR can read arrivals (200) but cannot mutate (403)
    const audArrivals = await fetch(`${baseUrl}/api/v2/operations/arrivals`, {
      headers: { 'x-test-token': 'token-aud' },
    });
    assert.equal(audArrivals.status, 200);

    const audCheckIn = await fetch(`${baseUrl}/api/v2/operations/reservations/${res.id}/check-in`, {
      method: 'POST',
      headers: { 'x-test-token': 'token-aud', 'content-type': 'application/json' },
      body: JSON.stringify({ roomId: 101 }),
    });
    assert.equal(audCheckIn.status, 403);

    // 4. RECEPTION performs Check-in -> Room Move -> Cancel C/I over HTTP
    const recCheckIn = await fetch(`${baseUrl}/api/v2/operations/reservations/${res.id}/check-in`, {
      method: 'POST',
      headers: { 'x-test-token': 'token-rec', 'content-type': 'application/json' },
      body: JSON.stringify({ roomId: 101 }),
    });
    assert.equal(recCheckIn.status, 200);

    const recMove = await fetch(`${baseUrl}/api/v2/operations/reservations/${res.id}/room-move`, {
      method: 'POST',
      headers: { 'x-test-token': 'token-rec', 'content-type': 'application/json' },
      body: JSON.stringify({ toRoomId: 102, returnHkStatus: 'PICKUP', reason: 'Preference etage' }),
    });
    assert.equal(recMove.status, 200);
    const moveJson = (await recMove.json()) as { toRoomNumber: string; fromRoomHkStatus: string };
    assert.equal(moveJson.toRoomNumber, '102');
    assert.equal(moveJson.fromRoomHkStatus, 'PICKUP');

    const recCancelCi = await fetch(`${baseUrl}/api/v2/operations/reservations/${res.id}/cancel-check-in`, {
      method: 'POST',
      headers: { 'x-test-token': 'token-rec', 'content-type': 'application/json' },
      body: JSON.stringify({ returnHkStatus: 'CLEAN', reason: 'Erreur enregistrement' }),
    });
    assert.equal(recCancelCi.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
