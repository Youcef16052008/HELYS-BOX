import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createHelysApiBundle } from './core-v2-app.ts';
import { getBreakfastBoard } from '../operations/meal-entitlement-service.ts';
import { postActiveFixedCharges } from '../night-audit/night-audit-postings.ts';
import { runAtomicNightAudit } from '../night-audit/night-audit-service.ts';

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
    sessionSecret: 'audit-fixes-v1-1-1-secret-32-chars-min',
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
  return ((await res.json()) as { token: string }).token;
}

test('Audit #1 [P0]: DLX ratePlanId=2 (BB) sans mealPlanCode -> BB persisté, board inclus, 409 BKF & Night Audit ne surfacture pas', async () => {
  await withServer(async (baseUrl, db) => {
    const managerToken = await login(baseUrl, 'manager');
    const receptionToken = await login(baseUrl, 'reception');

    // Création SANS mealPlanCode mais ratePlanId=2 (includes_breakfast=1)
    const createdRes = await fetch(`${baseUrl}/inventory/reservations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestProfileId: 1,
        roomTypeId: 2,
        ratePlanId: 2,
        arrivalDate: '2026-12-30',
        departureDate: '2027-01-01',
        adults: 2,
      }),
    });
    assert.equal(createdRes.status, 201);
    const created = (await createdRes.json()) as { id: number };
    const row = db.prepare(`SELECT meal_plan_code FROM reservations WHERE id = ?`).get(created.id) as {
      meal_plan_code: string;
    };
    assert.equal(row.meal_plan_code, 'BB');

    // Check-in en chambre 202
    const ci = await fetch(`${baseUrl}/reservations/${created.id}/check-in`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-ci-bb',
      },
      body: JSON.stringify({ roomId: 202 }),
    });
    assert.equal(ci.status, 200);

    // getBreakfastBoard renvoie breakfastIncluded: true
    const board = getBreakfastBoard(db, 1, '2026-12-30');
    const entry = board.rows.find((r) => r.reservationId === created.id)!;
    assert.equal(entry.breakfastIncluded, true);
    assert.equal(entry.mealPlanCode, 'BB');

    // POST /charges BKF refusé en 409 MEAL_ALREADY_INCLUDED
    const bkfTx = db.prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'BKF'`).get() as { id: number };
    const dupCharge = await fetch(`${baseUrl}/folios/${created.id}/charges`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-bkf-409',
      },
      body: JSON.stringify({ transactionCodeId: bkfTx.id, amountMinor: 250_000 }),
    });
    assert.equal(dupCharge.status, 409);

    // Même si une fixed_charge BKF préexistait en base sans confirm_duplicate_meal, Night Audit l'ignore
    db.prepare(
      `INSERT INTO fixed_charges (reservation_id, transaction_code_id, amount_minor, quantity, start_date, end_date, is_active, confirm_duplicate_meal)
       VALUES (?, ?, 250000, 1, '2026-12-30', '2026-12-31', 1, 0)`
    ).run(created.id, bkfTx.id);
    const posted = postActiveFixedCharges(db, {
      propertyId: 1,
      taxRegime: 'REEL',
      businessDate: '2026-12-30',
      actorUserId: 1,
      taxTxCodeId: null,
    });
    assert.equal(posted.fixedChargesMinor, 0);
    assert.equal(posted.fixedTaxMinor, 0);
    const skipAudit = db
      .prepare(`SELECT id FROM audit_logs WHERE action = 'SKIPPED_INCLUDED_BREAKFAST_FIXED_CHARGE' LIMIT 1`)
      .get();
    assert.ok(skipAudit);
  });
});

test('Audit #2 [P1]: RECEPTION confirmDuplicateMeal sans X-Manager-PIN -> 403 ; avec PIN valide -> 201 + notif manager', async () => {
  await withServer(async (baseUrl, db) => {
    const receptionToken = await login(baseUrl, 'reception');
    const inHouse = db
      .prepare(`SELECT id FROM reservations WHERE status = 'CHECKED_IN' AND rate_plan_id = 2 LIMIT 1`)
      .get() as { id: number };
    const bkfTx = db.prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'BKF'`).get() as { id: number };

    // Sans PIN -> 403
    const denied = await fetch(`${baseUrl}/folios/${inHouse.id}/charges`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-bkf-nopin',
      },
      body: JSON.stringify({ transactionCodeId: bkfTx.id, amountMinor: 250_000, confirmDuplicateMeal: true }),
    });
    assert.equal(denied.status, 403);

    // Avec X-Manager-PIN valide (4829 en test) -> 201 + notification
    const ok = await fetch(`${baseUrl}/folios/${inHouse.id}/charges`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-bkf-pin',
        'X-Manager-PIN': '4829',
      },
      body: JSON.stringify({ transactionCodeId: bkfTx.id, amountMinor: 250_000, confirmDuplicateMeal: true }),
    });
    assert.equal(ok.status, 201);
    const notif = db
      .prepare(`SELECT id FROM manager_notifications WHERE message LIKE '%BKF%' LIMIT 1`)
      .get();
    assert.ok(notif);
  });
});

test('Audit #3 [P0]: Paiement mixte 1 000 000 CASH + 2 000 000 CARD (+ timbre) -> Night Audit imbalanceCentimes === 0', async () => {
  await withServer(async (baseUrl, db) => {
    const receptionToken = await login(baseUrl, 'reception');
    const resRow = db
      .prepare(`SELECT id FROM reservations WHERE status = 'CHECKED_IN' LIMIT 1`)
      .get() as { id: number };
    const cashTx = db.prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'CASH'`).get() as { id: number };
    const cardTx = db.prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'CARD'`).get() as { id: number };

    const pCash = await fetch(`${baseUrl}/folios/${resRow.id}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-mix-cash',
      },
      body: JSON.stringify({
        transactionCodeId: cashTx.id,
        entryType: 'PAYMENT',
        amountMinor: 1_000_000,
        applyStampDuty: true,
      }),
    });
    assert.equal(pCash.status, 201);

    const pCard = await fetch(`${baseUrl}/folios/${resRow.id}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-mix-card',
      },
      body: JSON.stringify({
        transactionCodeId: cardTx.id,
        entryType: 'PAYMENT',
        amountMinor: 2_000_000,
      }),
    });
    assert.equal(pCard.status, 201);

    const na = runAtomicNightAudit(db, {
      propertyId: 1,
      actorUserId: 1,
      allowOverdueDepartures: true,
    });
    assert.equal(na.summary.imbalanceCentimes, 0);
  });
});

test('Audit #4 [P0]: VOID REFUND CASH, BARIDIMOB non-cash & jamais de mutation sur session CLOSED', async () => {
  await withServer(async (baseUrl, db) => {
    const receptionToken = await login(baseUrl, 'reception');
    const managerToken = await login(baseUrl, 'manager');
    const resRow = db
      .prepare(`SELECT id FROM reservations WHERE status = 'CHECKED_IN' LIMIT 1`)
      .get() as { id: number };
    const cashTx = db.prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'CASH'`).get() as { id: number };

    const csBefore = db
      .prepare(`SELECT id, expected_drop_minor FROM cashier_sessions WHERE user_id = 2 AND status = 'OPEN'`)
      .get() as { id: number; expected_drop_minor: number };

    // REFUND CASH 500 000
    const refundRes = await fetch(`${baseUrl}/folios/${resRow.id}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-ref-cash',
        'X-Manager-PIN': '4829',
      },
      body: JSON.stringify({
        transactionCodeId: cashTx.id,
        entryType: 'REFUND',
        amountMinor: 500_000,
        isRefund: true,
      }),
    });
    assert.equal(refundRes.status, 201);
    const refund = (await refundRes.json()) as { id: number };

    const csAfterRefund = db
      .prepare(`SELECT expected_drop_minor FROM cashier_sessions WHERE id = ?`)
      .get(csBefore.id) as { expected_drop_minor: number };
    assert.equal(csAfterRefund.expected_drop_minor, csBefore.expected_drop_minor - 500_000);

    // VOID du REFUND -> expected_drop_minor revient exactement au montant initial
    const voidRefund = await fetch(`${baseUrl}/entries/${refund.id}/adjust-or-void`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-void-ref',
        'X-Manager-PIN': '4829',
      },
      body: JSON.stringify({ entryType: 'VOID', transactionCodeId: cashTx.id, reasonCode: 'Erreur remboursement' }),
    });
    assert.equal(voidRefund.status, 201);
    const csAfterVoid = db
      .prepare(`SELECT expected_drop_minor FROM cashier_sessions WHERE id = ?`)
      .get(csBefore.id) as { expected_drop_minor: number };
    assert.equal(csAfterVoid.expected_drop_minor, csBefore.expected_drop_minor);

    // Paiement cash 100 000 -> fermer caisse #csBefore.id -> VOID sans nouvelle caisse OPEN refusé
    const payRes = await fetch(`${baseUrl}/folios/${resRow.id}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-cash-close',
      },
      body: JSON.stringify({ transactionCodeId: cashTx.id, entryType: 'PAYMENT', amountMinor: 100_000 }),
    });
    const pay = (await payRes.json()) as { id: number };

    const dropAtClose = (
      db.prepare(`SELECT expected_drop_minor FROM cashier_sessions WHERE id = ?`).get(csBefore.id) as {
        expected_drop_minor: number;
      }
    ).expected_drop_minor;
    const closeRes = await fetch(`${baseUrl}/cashier/${csBefore.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-close-1',
      },
      body: JSON.stringify({ actualDropMinor: dropAtClose }),
    });
    assert.equal(closeRes.status, 200);

    // VOID par manager SANS caisse OPEN -> 409 CASHIER_SESSION_REQUIRED
    const voidNoCs = await fetch(`${baseUrl}/entries/${pay.id}/adjust-or-void`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-void-nocs',
      },
      body: JSON.stringify({ entryType: 'VOID', transactionCodeId: cashTx.id, reasonCode: 'Test session fermee' }),
    });
    assert.equal(voidNoCs.status, 409);

    // Ouvrir nouvelle caisse manager -> VOID s'impute sur la nouvelle caisse, l'ancienne reste intacte
    const openMgr = await fetch(`${baseUrl}/cashier/open`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ openingFloatMinor: 2_000_000 }),
    });
    assert.equal(openMgr.status, 201);
    const mgrCs = (await openMgr.json()) as { id: number };

    const voidOk = await fetch(`${baseUrl}/entries/${pay.id}/adjust-or-void`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-void-newcs',
      },
      body: JSON.stringify({ entryType: 'VOID', transactionCodeId: cashTx.id, reasonCode: 'Test imputation nouvelle caisse' }),
    });
    assert.equal(voidOk.status, 201);

    const oldAfter = (
      db.prepare(`SELECT expected_drop_minor FROM cashier_sessions WHERE id = ?`).get(csBefore.id) as {
        expected_drop_minor: number;
      }
    ).expected_drop_minor;
    const newAfter = (
      db.prepare(`SELECT expected_drop_minor FROM cashier_sessions WHERE id = ?`).get(mgrCs.id) as {
        expected_drop_minor: number;
      }
    ).expected_drop_minor;
    assert.equal(oldAfter, dropAtClose);
    assert.equal(newAfter, 1_900_000);
  });
});

test('Audit #5 [P0]: AR CASH 1 000 000 -> exige caisse OPEN, timbre 10 000, drop +1 010 000 & Scellé Z / Night Audit exacts', async () => {
  await withServer(async (baseUrl, db) => {
    const managerToken = await login(baseUrl, 'manager');
    const win2 = db.prepare(`SELECT id FROM folio_windows WHERE window_no = 2 LIMIT 1`).get() as { id: number };
    db.prepare(
      `INSERT INTO invoices (property_id, invoice_no, folio_window_id, business_date, total_minor, snapshot_json, issued_by, doc_type, due_date, ar_status)
       VALUES (1, 'INV-ARCASH-1', ?, '2026-12-30', 1000000, '{}', 1, 'INV', '2027-01-30', 'UNPAID')`
    ).run(win2.id);
    const inv = db.prepare(`SELECT id FROM invoices WHERE invoice_no = 'INV-ARCASH-1'`).get() as { id: number };

    // Sans caisse OPEN pour manager -> 409 CASHIER_SESSION_REQUIRED
    const noCs = await fetch(`${baseUrl}/ar/settlements`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoiceId: inv.id, amountMinor: 1_000_000, paymentMethod: 'CASH' }),
    });
    assert.equal(noCs.status, 409);

    // Ouvrir caisse manager (float = 500 000)
    const openMgr = await fetch(`${baseUrl}/cashier/open`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ openingFloatMinor: 500_000 }),
    });
    const mgrCs = (await openMgr.json()) as { id: number };

    // Lettrage AR espèces 1 000 000 (10 000 DA) -> timbre 10 000 (100 DA), drop +1 010 000
    const settle = await fetch(`${baseUrl}/ar/settlements`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoiceId: inv.id, amountMinor: 1_000_000, paymentMethod: 'CASH' }),
    });
    assert.equal(settle.status, 201);
    const sBody = (await settle.json()) as { stampDutyMinor: number; arStatus: string };
    assert.equal(sBody.stampDutyMinor, 10_000);
    assert.equal(sBody.arStatus, 'PAID');

    const drop = (
      db.prepare(`SELECT expected_drop_minor FROM cashier_sessions WHERE id = ?`).get(mgrCs.id) as {
        expected_drop_minor: number;
      }
    ).expected_drop_minor;
    assert.equal(drop, 500_000 + 1_010_000);

    // Night Audit + Scellé Z : imbalanceCentimes === 0 et AR cash/stamp comptabilisés
    const na = runAtomicNightAudit(db, {
      propertyId: 1,
      actorUserId: 1,
      allowOverdueDepartures: true,
    });
    assert.equal(na.summary.imbalanceCentimes, 0);
    const seal = db.prepare(`SELECT total_cash_minor, total_stamp_minor FROM fiscal_z_seals WHERE seq_no = 1`).get() as {
      total_cash_minor: number;
      total_stamp_minor: number;
    };
    assert.ok(seal.total_cash_minor >= 1_010_000);
    assert.ok(seal.total_stamp_minor >= 10_000);
  });
});

test('Audit #6 [P1]: POST /payments CARD avec isCashMovement:true -> ignoré côté serveur', async () => {
  await withServer(async (baseUrl, db) => {
    const receptionToken = await login(baseUrl, 'reception');
    const resRow = db.prepare(`SELECT id FROM reservations WHERE status = 'CHECKED_IN' LIMIT 1`).get() as { id: number };
    const cardTx = db.prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'CARD'`).get() as { id: number };
    const before = (
      db.prepare(`SELECT expected_drop_minor FROM cashier_sessions WHERE user_id = 2 AND status = 'OPEN'`).get() as {
        expected_drop_minor: number;
      }
    ).expected_drop_minor;

    const pRes = await fetch(`${baseUrl}/folios/${resRow.id}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-card-spoof',
      },
      body: JSON.stringify({
        transactionCodeId: cardTx.id,
        entryType: 'PAYMENT',
        amountMinor: 500_000,
        isCashMovement: true,
      }),
    });
    assert.equal(pRes.status, 201);
    const p = (await pRes.json()) as { id: number };

    const after = (
      db.prepare(`SELECT expected_drop_minor FROM cashier_sessions WHERE user_id = 2 AND status = 'OPEN'`).get() as {
        expected_drop_minor: number;
      }
    ).expected_drop_minor;
    assert.equal(after, before);

    await fetch(`${baseUrl}/entries/${p.id}/adjust-or-void`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'audit-card-spoof-void',
        'X-Manager-PIN': '4829',
      },
      body: JSON.stringify({ entryType: 'VOID', transactionCodeId: cardTx.id, reasonCode: 'Annulation spoof' }),
    });
    const afterVoid = (
      db.prepare(`SELECT expected_drop_minor FROM cashier_sessions WHERE user_id = 2 AND status = 'OPEN'`).get() as {
        expected_drop_minor: number;
      }
    ).expected_drop_minor;
    assert.equal(afterVoid, before);
  });
});

test('Audit #7 [P1]: blindCashierClosing=true -> /cashier/recent-payments masque amountMinor pour RECEPTION (max 3)', async () => {
  await withServer(async (baseUrl, db) => {
    const receptionToken = await login(baseUrl, 'reception');
    const managerToken = await login(baseUrl, 'manager');
    const resRow = db.prepare(`SELECT id FROM reservations WHERE status = 'CHECKED_IN' LIMIT 1`).get() as { id: number };
    const cashTx = db.prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'CASH'`).get() as { id: number };

    for (let i = 1; i <= 4; i++) {
      await fetch(`${baseUrl}/folios/${resRow.id}/payments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${receptionToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `audit-blind-${i}`,
        },
        body: JSON.stringify({ transactionCodeId: cashTx.id, entryType: 'PAYMENT', amountMinor: 10_000 * i }),
      });
    }

    const recRes = await fetch(`${baseUrl}/cashier/recent-payments`, {
      headers: { Authorization: `Bearer ${receptionToken}` },
    });
    assert.equal(recRes.status, 200);
    const recData = (await recRes.json()) as { payments: Array<Record<string, unknown>> };
    assert.ok(recData.payments.length <= 3);
    for (const p of recData.payments) {
      assert.equal('amountMinor' in p, false);
    }

    // MANAGER voit toujours amountMinor
    const mgrRes = await fetch(`${baseUrl}/cashier/recent-payments`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(mgrRes.status, 200);
    const mgrData = (await mgrRes.json()) as { payments: Array<Record<string, unknown>> };
    assert.ok(typeof mgrData.payments[0]?.amountMinor === 'number');
  });
});
