import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createHelysApiBundle } from './core-v2-app.ts';

process.env.NODE_ENV = 'test';

async function withServer(
  fn: (baseUrl: string, db: ReturnType<typeof bootstrapCoreV2Database>) => Promise<void>
) {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-12-30', seedMode: 'demo' });
  const passHash = hashManagerPin(process.env.HELYS_SEED_PASSWORD ?? 'helys2026');
  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no)
     VALUES (99, 'admin', ?, 'Admin Test', 'ADMIN', NULL)`
  ).run(passHash);
  db.prepare(
    `INSERT INTO user_properties (user_id, property_id, role) VALUES (99, 1, 'ADMIN')`
  ).run();

  const app = express();
  app.use(express.json());
  const { v2Router } = createHelysApiBundle(db, {
    sessionSecret: 'sprint-1-1-b-test-secret-32-chars-min',
  });
  app.use('/api/v2', v2Router);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;
  try {
    await fn(baseUrl, db);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
}

async function login(baseUrl: string, username: string): Promise<string> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: process.env.HELYS_SEED_PASSWORD ?? 'helys2026' }),
  });
  assert.equal(res.status, 200, `login failed for ${username}`);
  const data = (await res.json()) as { token: string };
  return data.token;
}

test('Sprint 1.1-B #1 (ID-005/006/120): Refus BKF sur BB, blocage unmapped_rate_flag & pointage petit-déj sans fuite financière', async () => {
  await withServer(async (baseUrl, db) => {
    const managerToken = await login(baseUrl, 'manager');
    const hkToken = await login(baseUrl, 'housekeeping');

    // Réservation CHECKED_IN existante (id=1) passée en BB
    const inHouse = db
      .prepare(`SELECT id FROM reservations WHERE status = 'CHECKED_IN' LIMIT 1`)
      .get() as { id: number };
    db.prepare(`UPDATE reservations SET meal_plan_code = 'BB' WHERE id = ?`).run(inHouse.id);
    const bkfTx = db.prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'BKF'`).get() as { id: number };

    // 1. POST BKF sans confirmDuplicateMeal -> 409 MEAL_ALREADY_INCLUDED
    const dupRes = await fetch(`${baseUrl}/folios/${inHouse.id}/charges`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'bkf-dup-1',
      },
      body: JSON.stringify({ transactionCodeId: bkfTx.id, amountMinor: 150_000 }),
    });
    assert.equal(dupRes.status, 409);
    const dupBody = (await dupRes.json()) as { error: string };
    assert.equal(dupBody.error, 'MEAL_ALREADY_INCLUDED');

    // 2. Avec confirmDuplicateMeal: true -> autorisé
    const okRes = await fetch(`${baseUrl}/folios/${inHouse.id}/charges`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'bkf-ok-1',
      },
      body: JSON.stringify({ transactionCodeId: bkfTx.id, amountMinor: 150_000, confirmDuplicateMeal: true }),
    });
    assert.equal(okRes.status, 201);

    // 3. Blocage check-in si unmapped_rate_flag = 1
    const pending = db
      .prepare(`SELECT id FROM reservations WHERE status = 'CONFIRMED' LIMIT 1`)
      .get() as { id: number };
    db.prepare(`UPDATE reservations SET unmapped_rate_flag = 1 WHERE id = ?`).run(pending.id);
    const blockedCi = await fetch(`${baseUrl}/reservations/${pending.id}/check-in`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'ci-unmapped-1',
      },
      body: JSON.stringify({ roomId: 102 }),
    });
    assert.equal(blockedCi.status, 409);
    const blockedBody = (await blockedCi.json()) as { error: string };
    assert.equal(blockedBody.error, 'UNMAPPED_RATE_REQUIRES_REVIEW');

    // 4. Pointage petit-déjeuner (zéro donnée financière exposée)
    const boardRes = await fetch(`${baseUrl}/operations/breakfast-board`, {
      headers: { Authorization: `Bearer ${hkToken}` },
    });
    assert.equal(boardRes.status, 200);
    const boardJson = (await boardRes.json()) as { rows: Array<Record<string, unknown>> };
    assert.ok(boardJson.rows.length > 0);
    const serialized = JSON.stringify(boardJson.rows);
    assert.equal(serialized.includes('amountMinor'), false);
    assert.equal(serialized.includes('balanceMinor'), false);
    assert.equal(serialized.includes('rateMinor'), false);

    const checkinRes = await fetch(`${baseUrl}/operations/breakfast-board/${inHouse.id}/checkin`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hkToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paxServed: 1 }),
    });
    assert.equal(checkinRes.status, 200);
    const ciData = (await checkinRes.json()) as { paxServed: number; breakfastIncluded: boolean };
    assert.equal(ciData.paxServed, 1);
    assert.equal(ciData.breakfastIncluded, true);
  });
});

test('Sprint 1.1-B #2 (ID-015/034): Groupe 3 chambres atomique + rollback, import rooming CSV & PDF consolidé', async () => {
  await withServer(async (baseUrl, db) => {
    const managerToken = await login(baseUrl, 'manager');

    // 1. Rollback complet si une chambre échoue (room_type_id=999 inexistant sur la 3e)
    const beforeCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM reservation_groups`).get() as { cnt: number }).cnt;
    const beforeRes = (db.prepare(`SELECT COUNT(*) AS cnt FROM reservations`).get() as { cnt: number }).cnt;

    const failGrp = await fetch(`${baseUrl}/inventory/groups`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        groupName: 'Groupe Rollback Test',
        groupType: 'FAMILY',
        payerProfileId: 10,
        rooms: [
          { guestProfileId: 1, roomTypeId: 1, arrivalDate: '2026-12-30', departureDate: '2027-01-01', mealPlanCode: 'BB' },
          { guestProfileId: 2, roomTypeId: 1, arrivalDate: '2026-12-30', departureDate: '2027-01-01', mealPlanCode: 'BB' },
          { guestProfileId: 3, roomTypeId: 999, arrivalDate: '2026-12-30', departureDate: '2027-01-01', mealPlanCode: 'BB' },
        ],
      }),
    });
    assert.ok(failGrp.status >= 400);
    assert.equal((db.prepare(`SELECT COUNT(*) AS cnt FROM reservation_groups`).get() as { cnt: number }).cnt, beforeCount);
    assert.equal((db.prepare(`SELECT COUNT(*) AS cnt FROM reservations`).get() as { cnt: number }).cnt, beforeRes);

    // 2. Création réussie 2 chambres (dates libres 2027-01-05 -> 2027-01-07)
    const okGrp = await fetch(`${baseUrl}/inventory/groups`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        groupName: 'Famille Benali',
        groupType: 'FAMILY',
        payerProfileId: 10,
        rooms: [
          { guestProfileId: 1, roomTypeId: 1, arrivalDate: '2027-01-05', departureDate: '2027-01-07', mealPlanCode: 'BB' },
          { guestProfileId: 2, roomTypeId: 1, arrivalDate: '2027-01-05', departureDate: '2027-01-07', mealPlanCode: 'HB' },
        ],
      }),
    });
    assert.equal(okGrp.status, 201);
    const grp = (await okGrp.json()) as { id: number; groupCode: string };

    // 3. Import rooming CSV
    const csv = [
      'last_name,first_name,id_doc_number,room_type_code,adults,children,meal_plan_code',
      'Saidi,Nabil,P998877,STD,1,0,BB',
    ].join('\n');
    const imp = await fetch(`${baseUrl}/inventory/groups/${grp.id}/import-rooming`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ csv, arrivalDate: '2027-01-05', departureDate: '2027-01-07' }),
    });
    assert.equal(imp.status, 201);
    const impData = (await imp.json()) as { importedCount: number };
    assert.equal(impData.importedCount, 1);

    // 4. PDF consolidé
    const pdfRes = await fetch(`${baseUrl}/folios/groups/${grp.id}/consolidated-invoice/pdf`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(pdfRes.status, 200);
    const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
    assert.equal(new TextDecoder().decode(pdfBytes.slice(0, 5)), '%PDF-');
    assert.ok(pdfBytes.byteLength > 1000);
  });
});

test('Sprint 1.1-B #3 (ID-014/373): Balance âgée AR, lettrage partiel puis total, rejet sans ref & 403 RECEPTION', async () => {
  await withServer(async (baseUrl, db) => {
    const managerToken = await login(baseUrl, 'manager');
    const receptionToken = await login(baseUrl, 'reception');

    // Créer 2 factures société Direct Bill (window 2, payer_profile_id=10 Sonatrach)
    const win2 = db.prepare(`SELECT id FROM folio_windows WHERE window_no = 2 LIMIT 1`).get() as { id: number };
    db.prepare(
      `INSERT INTO invoices (property_id, invoice_no, folio_window_id, business_date, total_minor, snapshot_json, issued_by, doc_type, due_date, ar_status)
       VALUES (1, 'INV-AR-001', ?, '2026-12-20', 100000, '{}', 1, 'INV', '2026-12-25', 'UNPAID'),
              (1, 'INV-AR-002', ?, '2026-08-01', 200000, '{}', 1, 'INV', '2026-09-01', 'UNPAID')`
    ).run(win2.id, win2.id);
    const inv1 = db.prepare(`SELECT id FROM invoices WHERE invoice_no = 'INV-AR-001'`).get() as { id: number };

    // RECEPTION bloqué en 403 sur /ar/aging
    const denied = await fetch(`${baseUrl}/ar/aging`, {
      headers: { Authorization: `Bearer ${receptionToken}` },
    });
    assert.equal(denied.status, 403);

    // Balance âgée 0-30 et >90j
    const agingRes = await fetch(`${baseUrl}/ar/aging?asOfDate=2026-12-30`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(agingRes.status, 200);
    const aging = (await agingRes.json()) as {
      totals: { bucket0to30Minor: number; bucketOver90Minor: number; totalOutstandingMinor: number };
    };
    assert.equal(aging.totals.bucket0to30Minor, 100_000);
    assert.equal(aging.totals.bucketOver90Minor, 200_000);
    assert.equal(aging.totals.totalOutstandingMinor, 300_000);

    // Rejet virement sans référence
    const noRef = await fetch(`${baseUrl}/ar/settlements`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoiceId: inv1.id, amountMinor: 40_000, paymentMethod: 'BANK_TRANSFER' }),
    });
    assert.equal(noRef.status, 400);

    // Lettrage partiel puis total
    const part = await fetch(`${baseUrl}/ar/settlements`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceId: inv1.id,
        amountMinor: 40_000,
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'VIR-SON-001',
      }),
    });
    assert.equal(part.status, 201);
    const partData = (await part.json()) as { arStatus: string; remainingMinor: number };
    assert.equal(partData.arStatus, 'PARTIAL');
    assert.equal(partData.remainingMinor, 60_000);

    const full = await fetch(`${baseUrl}/ar/settlements`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceId: inv1.id,
        amountMinor: 60_000,
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'VIR-SON-002',
      }),
    });
    assert.equal(full.status, 201);
    const fullData = (await full.json()) as { arStatus: string; remainingMinor: number };
    assert.equal(fullData.arStatus, 'PAID');
    assert.equal(fullData.remainingMinor, 0);

    // Relevé PDF
    const stmtPdf = await fetch(`${baseUrl}/ar/companies/10/statement/pdf?asOfDate=2026-12-30`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(stmtPdf.status, 200);
    const bytes = new Uint8Array(await stmtPdf.arrayBuffer());
    assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
  });
});

test('Sprint 1.1-B #4 (ID-399/401/411): Anti-rejeu BaridiMob/virement & cycle lien d acompte', async () => {
  await withServer(async (baseUrl, db) => {
    const managerToken = await login(baseUrl, 'reception');
    const inHouse = db
      .prepare(`SELECT id FROM reservations WHERE status = 'CHECKED_IN' LIMIT 1`)
      .get() as { id: number };

    // 1. Créer un lien d'acompte BaridiMob offline
    const createLink = await fetch(`${baseUrl}/payments/links`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reservationId: inHouse.id,
        provider: 'MANUAL_BARIDIMOB',
        amountMinor: 500_000,
      }),
    });
    assert.equal(createLink.status, 201);
    const link = (await createLink.json()) as { id: number; qrPayload: string; status: string };
    assert.equal(link.status, 'PENDING');
    assert.ok(link.qrPayload.includes('MANUAL_BARIDIMOB'));

    // 2. Confirmer manuellement avec référence unique -> POST DEPOSIT
    const confirm = await fetch(`${baseUrl}/payments/links/${link.id}/confirm-manual`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentReference: 'BMOB-2026-99999' }),
    });
    assert.equal(confirm.status, 200);

    // 3. Rejouer la même référence BaridiMob/virement sur un autre paiement -> 409 DUPLICATE_PAYMENT_REFERENCE
    const txTransfer = db
      .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'BANK_TRANSFER'`)
      .get() as { id: number };
    const replay = await fetch(`${baseUrl}/folios/${inHouse.id}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'replay-test-1',
      },
      body: JSON.stringify({
        transactionCodeId: txTransfer.id,
        entryType: 'PAYMENT',
        amountMinor: 100_000,
        reference: 'bmob-2026-99999',
        isCashMovement: false,
      }),
    });
    assert.equal(replay.status, 409);
    const replayBody = (await replay.json()) as { error: string };
    assert.equal(replayBody.error, 'DUPLICATE_PAYMENT_REFERENCE');
  });
});
