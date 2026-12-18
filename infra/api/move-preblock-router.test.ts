import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createReservation } from '../inventory/reservation-service.ts';
import { createAuthAndInventoryRouter, createSessionSigner } from './auth-and-inventory-router.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_01 = readFileSync(join(__dirname, '..', 'db', '01_core_schema.sql'), 'utf8');
const MIGRATION_02 = readFileSync(join(__dirname, '..', 'db', '02_security_hardening.sql'), 'utf8');

const SECRET = 'move-preblock-router-secret-32-characters-min';

function setupHotelDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_01);
  db.exec(MIGRATION_02);

  db.prepare(
    `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date)
     VALUES (1, 'Helys Constantine', 'DZD', '2026-06-15')`
  ).run();

  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no)
     VALUES (1, 'rec1', 'scrypt$demo', 'Sami Receveur', 'RECEPTION', 1)`
  ).run();

  db.prepare(
    `INSERT INTO room_types (id, code, name, max_adults, max_children, base_rate_minor, marginal_cost_minor, max_rescue_discount_pct)
     VALUES (1, 'STD', 'Standard Double', 2, 1, 1200000, 350000, 30)`
  ).run();

  db.prepare(
    `INSERT INTO rooms (id, room_number, room_type_id, floor, hk_status, fo_status)
     VALUES (101, '101', 1, '1', 'CLEAN', 'VACANT'),
            (102, '102', 1, '1', 'CLEAN', 'VACANT')`
  ).run();

  db.prepare(
    `INSERT INTO rate_plans (id, code, name, includes_breakfast)
     VALUES (1, 'BAR', 'Best Available Rate', 1)`
  ).run();

  db.prepare(
    `INSERT INTO profiles (id, profile_type, last_name, first_name, vip_level)
     VALUES (1, 'INDIVIDUAL', 'Ziani', 'Yacine', 'VIP1')`
  ).run();

  return db;
}

function tokenFor(signer: ReturnType<typeof createSessionSigner>, userId: number, role: 'RECEPTION' | 'MANAGER' | 'ADMIN') {
  return signer.sign({ userId, role, username: `u${userId}`, fullName: `User ${userId}` });
}

test('FIN-037 POST /api/inventory/reservations/:id/move-preblock accepte un targetRoomId valide', async () => {
  const db = setupHotelDb();
  const signer = createSessionSigner(SECRET);
  const app = express();
  app.use(express.json());
  app.use('/api', createAuthAndInventoryRouter(db, signer));
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    const res = createReservation(db, {
      propertyId: 1,
      guestProfileId: 1,
      arrivalDate: '2026-06-17',
      departureDate: '2026-06-19',
      adults: 2,
      roomTypeId: 1,
      roomId: 101,
      ratePlanId: 1,
      createdByUserId: 1,
    });

    const response = await fetch(`${baseUrl}/inventory/reservations/${res.id}/move-preblock`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokenFor(signer, 1, 'RECEPTION')}`,
        'x-property-id': '1',
      },
      body: JSON.stringify({ targetRoomId: 102 }),
    });

    assert.equal(response.status, 200, `le déplacement vers une chambre valide doit réussir, got ${response.status}`);
    const json = (await response.json()) as { toRoomId: number; fromRoomId: number; stayDates: string[] };
    assert.equal(json.fromRoomId, 101);
    assert.equal(json.toRoomId, 102);
    assert.deepEqual(json.stayDates, ['2026-06-17', '2026-06-18']);

    const row = db.prepare('SELECT room_id FROM reservations WHERE id = ?').get(res.id) as { room_id: number };
    assert.equal(row.room_id, 102);
    const nights = db
      .prepare('SELECT room_id FROM reservation_nights WHERE reservation_id = ? AND status = \'RESERVED\' ORDER BY stay_date')
      .all(res.id) as Array<{ room_id: number }>;
    assert.ok(nights.length > 0);
    assert.ok(nights.every((n) => n.room_id === 102));
  } finally {
    server.close();
    db.close();
  }
});

test('FIN-037 MOVE_PREBLOCK accepte aussi targetRoomName et rejette une chambre inexistante', async () => {
  const db = setupHotelDb();
  const signer = createSessionSigner(SECRET);
  const app = express();
  app.use(express.json());
  app.use('/api', createAuthAndInventoryRouter(db, signer));
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api`;
  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${tokenFor(signer, 1, 'RECEPTION')}`,
    'x-property-id': '1',
  };

  try {
    const res = createReservation(db, {
      propertyId: 1,
      guestProfileId: 1,
      arrivalDate: '2026-06-17',
      departureDate: '2026-06-18',
      adults: 1,
      roomTypeId: 1,
      roomId: 101,
      ratePlanId: 1,
      createdByUserId: 1,
    });

    const byName = await fetch(`${baseUrl}/inventory/reservations/${res.id}/move-preblock`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ targetRoomName: '102' }),
    });
    assert.equal(byName.status, 200, 'un numéro de chambre valide doit être accepté');
    assert.equal(((await byName.json()) as { toRoomId: number }).toRoomId, 102);

    const missing = await fetch(`${baseUrl}/inventory/reservations/${res.id}/move-preblock`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ targetRoomId: 999 }),
    });
    assert.ok(missing.status >= 400 && missing.status < 500, 'une chambre inexistante doit être refusée');
    const body = (await missing.json()) as { error?: string };
    assert.match(String(body.error ?? ''), /ROOM_NOT_FOUND|INVALID_TARGET_ROOM/);
  } finally {
    server.close();
    db.close();
  }
});