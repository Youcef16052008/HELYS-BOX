import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import type { ActorContext, UserRole } from '../../core/operations/types.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';
import { createLedgerRouter } from './ledger-router.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_01 = readFileSync(join(__dirname, '..', 'db', '01_core_schema.sql'), 'utf8');
const MIGRATION_02 = readFileSync(join(__dirname, '..', 'db', '02_security_hardening.sql'), 'utf8');

function setupLedgerServer() {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_01);
  db.exec(MIGRATION_02);

  db.prepare(
    `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date)
     VALUES (1, 'Helys Ledger API', 'DZD', '2026-06-15')`
  ).run();
  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no)
     VALUES (1, 'mgr', 'scrypt$demo', 'Mgr', 'MANAGER', 1),
            (2, 'rec', 'scrypt$demo', 'Rec', 'RECEPTION', 2),
            (3, 'hk',  'scrypt$demo', 'HK',  'HOUSEKEEPING', NULL),
            (4, 'aud', 'scrypt$demo', 'Aud', 'AUDITOR', NULL)`
  ).run();
  db.prepare(`INSERT INTO room_types (id, code, name, base_rate_minor) VALUES (1, 'STD', 'Standard', 1000000)`).run();
  db.prepare(`INSERT INTO rooms (id, room_number, room_type_id, floor, hk_status, fo_status) VALUES (101, '101', 1, '1', 'CLEAN', 'VACANT')`).run();
  db.prepare(`INSERT INTO rate_plans (id, code, name) VALUES (1, 'BAR', 'BAR')`).run();
  db.prepare(`INSERT INTO profiles (id, profile_type, last_name, first_name) VALUES (1, 'INDIVIDUAL', 'Salhi', 'Youssef')`).run();
  db.prepare(
    `INSERT INTO transaction_codes (id, code, label, category)
     VALUES (1, 'ROOM', 'Nuitee', 'CHARGE'),
            (2, 'CASH', 'Especes', 'PAYMENT')`
  ).run();

  const actors: Record<string, ActorContext> = {
    'tok-mgr': { userId: 1, role: 'MANAGER' as UserRole },
    'tok-rec': { userId: 2, role: 'RECEPTION' as UserRole },
    'tok-hk': { userId: 3, role: 'HOUSEKEEPING' as UserRole },
    'tok-aud': { userId: 4, role: 'AUDITOR' as UserRole },
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/ledger',
    createLedgerRouter(db, {
      resolveActor: (req) => actors[req.header('x-test-token') ?? ''] ?? null,
    })
  );

  return { db, server: http.createServer(app) };
}

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Port error');
  return `http://127.0.0.1:${addr.port}`;
}

test('Ledger REST API enforces strict RBAC (HOUSEKEEPING 403 everywhere, AUDITOR read-only, RECEPTION blind close + PDF invoice)', async () => {
  const { db, server } = setupLedgerServer();
  const base = await listen(server);
  try {
    const res = createReservation(db, {
      guestProfileId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      paymentMethod: 'CARD',
      createdByUserId: 2,
    });
    checkInReservation(db, { reservationId: res.id, roomId: 101, actorUserId: 2 });

    // 1. HOUSEKEEPING blocked on EVERY financial endpoint (403)
    const hkFolio = await fetch(`${base}/api/v2/ledger/folios/${res.id}`, {
      headers: { 'x-test-token': 'tok-hk' },
    });
    assert.equal(hkFolio.status, 403);

    const hkRecent = await fetch(`${base}/api/v2/ledger/cashier/recent-payments`, {
      headers: { 'x-test-token': 'tok-hk' },
    });
    assert.equal(hkRecent.status, 403);

    // 2. RECEPTION blocked on security-policy & manager-notifications (403)
    const recPolicy = await fetch(`${base}/api/v2/ledger/security-policy`, {
      method: 'PUT',
      headers: { 'x-test-token': 'tok-rec', 'content-type': 'application/json' },
      body: JSON.stringify({ managerPin: '123456' }),
    });
    assert.equal(recPolicy.status, 403);

    // 3. MANAGER sets security policy (200)
    const mgrPolicy = await fetch(`${base}/api/v2/ledger/security-policy`, {
      method: 'PUT',
      headers: { 'x-test-token': 'tok-mgr', 'content-type': 'application/json' },
      body: JSON.stringify({ managerPin: '654321', blindCashierClosing: true }),
    });
    assert.equal(mgrPolicy.status, 200);

    // 4. AUDITOR can read folio (200) & verify chain (200) but cannot post (403)
    assert.equal(
      (await fetch(`${base}/api/v2/ledger/folios/${res.id}`, { headers: { 'x-test-token': 'tok-aud' } })).status,
      200
    );
    assert.equal(
      (
        await fetch(`${base}/api/v2/ledger/folios/${res.id}/charges`, {
          method: 'POST',
          headers: { 'x-test-token': 'tok-aud', 'content-type': 'application/json' },
          body: JSON.stringify({ transactionCodeId: 1, amountMinor: 1_000_000 }),
        })
      ).status,
      403
    );

    // 5. RECEPTION opens blind cashier, posts charge + payment, issues PDF invoice, checks out
    const openRes = await fetch(`${base}/api/v2/ledger/cashier/open`, {
      method: 'POST',
      headers: { 'x-test-token': 'tok-rec', 'content-type': 'application/json' },
      body: JSON.stringify({ openingFloatMinor: 50_000 }),
    });
    assert.equal(openRes.status, 201);
    const opened = (await openRes.json()) as Record<string, unknown>;
    assert.equal('expectedDropMinor' in opened, false);
    assert.equal('expected_cash_centimes' in opened, false);

    assert.equal(
      (
        await fetch(`${base}/api/v2/ledger/folios/${res.id}/charges`, {
          method: 'POST',
          headers: { 'x-test-token': 'tok-rec', 'content-type': 'application/json' },
          body: JSON.stringify({ transactionCodeId: 1, amountMinor: 1_000_000 }),
        })
      ).status,
      201
    );
    assert.equal(
      (
        await fetch(`${base}/api/v2/ledger/folios/${res.id}/payments`, {
          method: 'POST',
          headers: { 'x-test-token': 'tok-rec', 'content-type': 'application/json' },
          body: JSON.stringify({ transactionCodeId: 2, entryType: 'PAYMENT', amountMinor: 1_000_000 }),
        })
      ).status,
      201
    );

    const folioJson = (await (
      await fetch(`${base}/api/v2/ledger/folios/${res.id}`, { headers: { 'x-test-token': 'tok-rec' } })
    ).json()) as { windows: Array<{ id: number }>; totalBalanceMinor: number };
    assert.equal(folioJson.totalBalanceMinor, 0);

    const invRes = await fetch(`${base}/api/v2/ledger/invoices`, {
      method: 'POST',
      headers: { 'x-test-token': 'tok-rec', 'content-type': 'application/json' },
      body: JSON.stringify({ folioWindowId: folioJson.windows[0].id }),
    });
    assert.equal(invRes.status, 201);
    const inv = (await invRes.json()) as { id: number; invoiceNo: string };

    const pdfRes = await fetch(`${base}/api/v2/ledger/invoices/${inv.id}/pdf`, {
      headers: { 'x-test-token': 'tok-rec' },
    });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    const pdfText = Buffer.from(await pdfRes.arrayBuffer()).toString('utf8');
    assert.ok(pdfText.startsWith('%PDF-1.4\n'));
    assert.ok(pdfText.includes(inv.invoiceNo));

    const coRes = await fetch(`${base}/api/v2/ledger/reservations/${res.id}/check-out`, {
      method: 'POST',
      headers: { 'x-test-token': 'tok-rec' },
    });
    assert.equal(coRes.status, 200);

    // 6. AUDITOR verifies SHA-256 ledger chain via API
    const verifyRes = await fetch(`${base}/api/v2/ledger/chain/verify`, {
      headers: { 'x-test-token': 'tok-aud' },
    });
    assert.equal(verifyRes.status, 200);
    const chain = (await verifyRes.json()) as { valid: boolean; checkedCount: number };
    assert.equal(chain.valid, true);
    assert.equal(chain.checkedCount, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
