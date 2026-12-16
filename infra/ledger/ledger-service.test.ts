import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createReservation } from '../inventory/reservation-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';
import {
  createRoutingRule,
  getFolioSummary,
  postAdjustmentOrVoid,
  postCharge,
  postPaymentOrDeposit,
} from './folio-service.ts';
import { verifyLedgerChain } from './ledger-helpers.ts';
import {
  checkOutReservation,
  closeCashierSession,
  getOpenCashierSession,
  getReceptionRecentPayments,
  issueInvoice,
  listManagerNotifications,
  openCashierSession,
  upsertSecurityPolicy,
} from './cashier-invoice-service.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_01 = readFileSync(join(__dirname, '..', 'db', '01_core_schema.sql'), 'utf8');
const MIGRATION_02 = readFileSync(join(__dirname, '..', 'db', '02_security_hardening.sql'), 'utf8');

function setupLedgerDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_01);
  db.exec(MIGRATION_02);

  db.prepare(
    `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date)
     VALUES (1, 'Helys Annaba Palace', 'DZD', '2026-06-15')`
  ).run();

  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no)
     VALUES (1, 'mgr', 'scrypt$demo', 'Leila Manager',   'MANAGER',   1),
            (2, 'rec', 'scrypt$demo', 'Omar Reception',  'RECEPTION', 2)`
  ).run();

  db.prepare(`INSERT INTO room_types (id, code, name, base_rate_minor) VALUES (1, 'STD', 'Standard', 1000000)`).run();
  db.prepare(`INSERT INTO rooms (id, room_number, room_type_id, floor, hk_status, fo_status) VALUES (101, '101', 1, '1', 'INSPECTED', 'VACANT')`).run();
  db.prepare(`INSERT INTO rate_plans (id, code, name) VALUES (1, 'BAR', 'BAR')`).run();

  db.prepare(
    `INSERT INTO profiles (id, profile_type, last_name, first_name, direct_bill_enabled, tax_id)
     VALUES (1, 'INDIVIDUAL', 'Bensaid', 'Riad', 0, NULL),
            (2, 'COMPANY',    'Cevital SPA', NULL, 1, 'NIF-00123456')`
  ).run();

  db.prepare(
    `INSERT INTO transaction_codes (id, code, label, category, default_tax_bps, is_system_only)
     VALUES (1, 'ROOM',   'Hebergement Nuit', 'CHARGE',     900, 1),
            (2, 'MINI',   'Minibar',          'CHARGE',     0,   0),
            (3, 'TVA9',   'TVA Hebergement',  'TAX',        0,   1),
            (4, 'CASH',   'Reglement Especes','PAYMENT',    0,   0),
            (5, 'DEP',    'Acompte Especes',  'DEPOSIT',    0,   0),
            (6, 'ADJ',    'Ajustement/Void',  'ADJUSTMENT', 0,   0),
            (7, 'REFUND', 'Remboursement',    'REFUND',     0,   0)`
  ).run();

  upsertSecurityPolicy(db, {
    managerPin: '951753',
    receptionMaxDiscountPct: 5,
    receptionMaxCashoutMinor: 200_000,
    receptionDailyCashoutLimitMinor: 350_000,
    blindCashierClosing: true,
    actorUserId: 1,
  });

  return db;
}

test('2-window folio routing, no_post_flag lift on DEPOSIT, manager PIN override, SHA-256 chain, invoice PDF, and Direct-Bill Check-out', () => {
  const db = setupLedgerDb();
  try {
    const res = createReservation(db, {
      confirmationNo: 'HLY-FIN-01',
      guestProfileId: 1,
      companyProfileId: 2, // direct_bill_enabled = 1 -> Window 2
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      paymentMethod: 'CASH',
      createdByUserId: 2,
    });

    const ci = checkInReservation(db, { reservationId: res.id, roomId: 101, actorUserId: 2 });
    assert.equal(ci.folioWindowCount, 2);
    assert.equal(ci.noPostFlag, true); // CASH without deposit -> no_post_flag = 1

    // Route ROOM charges to Window 2 (Company)
    createRoutingRule(db, {
      reservationId: res.id,
      transactionCodeId: 1,
      targetWindowNo: 2,
      startDate: '2026-06-15',
      endDate: '2026-06-16',
      actorUserId: 2,
    });

    // Incidental charge (Minibar) blocked by no_post_flag = 1
    assert.throws(
      () =>
        postCharge(db, {
          reservationId: res.id,
          transactionCodeId: 2,
          amountMinor: 150_000,
          actorUserId: 2,
          actorRole: 'RECEPTION',
        }),
      /NO_POST_FLAG_ACTIVE/
    );

    // Open reception cashier session (blind: expectedDropMinor must be null for RECEPTION)
    const session = openCashierSession(db, {
      userId: 2,
      openingFloatMinor: 500_000,
      actorRole: 'RECEPTION',
    });
    assert.equal('expectedDropMinor' in session, false);
    assert.equal('expected_cash_centimes' in session, false);
    const openRec = getOpenCashierSession(db, { userId: 2, role: 'RECEPTION' });
    assert.ok(openRec);
    assert.equal('expectedDropMinor' in openRec, false);
    assert.equal(getOpenCashierSession(db, { userId: 2, role: 'MANAGER' })?.expectedDropMinor, 500_000);

    // Deposit lifts no_post_flag automatically
    postPaymentOrDeposit(db, {
      reservationId: res.id,
      transactionCodeId: 5,
      entryType: 'DEPOSIT',
      amountMinor: 150_000,
      windowNo: 1,
      reference: 'DEP-01',
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });

    // Now Minibar charge with 10% discount (> 5% reception cap): blocked without PIN, succeeds with PIN!
    assert.throws(
      () =>
        postCharge(db, {
          reservationId: res.id,
          transactionCodeId: 2,
          amountMinor: 200_000,
          discountPct: 10,
          actorUserId: 2,
          actorRole: 'RECEPTION',
        }),
      /MANAGER_PIN_REQUIRED/
    );

    const miniPost = postCharge(db, {
      reservationId: res.id,
      transactionCodeId: 2,
      amountMinor: 200_000,
      discountPct: 10, // net = 180 000
      managerPin: '951753',
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });
    assert.equal(miniPost.windowNo, 1);
    assert.equal(miniPost.amountMinor, 180_000);

    // ROOM charge auto-routes to Window 2 + auto-posts 9% TVA (90 000)
    const roomPost = postCharge(db, {
      reservationId: res.id,
      transactionCodeId: 1,
      amountMinor: 1_000_000,
      taxTransactionCodeId: 3,
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });
    assert.equal(roomPost.windowNo, 2);
    assert.ok(roomPost.taxEntryId !== null);

    // Check-out blocked because Window 1 still owes 30 000 (180 000 - 150 000)
    assert.throws(
      () => checkOutReservation(db, { reservationId: res.id, actorUserId: 2 }),
      /CHECK_OUT_UNSETTLED_FOLIO/
    );

    // Settle remaining 30 000 on Window 1
    postPaymentOrDeposit(db, {
      reservationId: res.id,
      transactionCodeId: 4,
      entryType: 'PAYMENT',
      amountMinor: 30_000,
      windowNo: 1,
      reference: 'PAY-FINAL',
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });

    const folio = getFolioSummary(db, res.id);
    assert.equal(folio.windows[0].balanceMinor, 0);
    assert.equal(folio.windows[1].balanceMinor, 1_090_000); // Company Direct Bill

    // Issue immutable invoice PDF for Window 2 (Company)
    const { invoice, pdfBuffer } = issueInvoice(db, {
      folioWindowId: folio.windows[1].id,
      actorUserId: 2,
    });
    assert.equal(invoice.invoiceNo, 'INV-2026-000001');
    assert.equal(invoice.totalMinor, 1_090_000);
    assert.ok(pdfBuffer.toString('utf8').startsWith('%PDF-1.4\n'));
    assert.ok(pdfBuffer.toString('utf8').includes('NIF-00123456'));

    // Check-out succeeds (Window 1 = 0, Window 2 = Direct Bill enabled!) -> Room VACANT + DIRTY
    const co = checkOutReservation(db, { reservationId: res.id, actorUserId: 2 });
    assert.equal(co.status, 'CHECKED_OUT');
    assert.equal(co.folioStatus, 'SETTLED');
    const roomAfter = db.prepare(`SELECT fo_status, hk_status FROM rooms WHERE id = 101`).get() as {
      fo_status: string;
      hk_status: string;
    };
    assert.equal(roomAfter.fo_status, 'VACANT');
    assert.equal(roomAfter.hk_status, 'DIRTY');

    // Verify full SHA-256 ledger hash chain integrity
    const chain = verifyLedgerChain(db);
    assert.equal(chain.valid, true);
    assert.equal(chain.checkedCount, 5);
  } finally {
    db.close();
  }
});

test('VOID/ADJUSTMENT tracing, blind cashier closing variance alert, and v_reception_recent_payments cap at 3', () => {
  const db = setupLedgerDb();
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

    const session = openCashierSession(db, { userId: 2, openingFloatMinor: 100_000, actorRole: 'RECEPTION' });

    const charge = postCharge(db, {
      reservationId: res.id,
      transactionCodeId: 2,
      amountMinor: 500_000,
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });

    // VOID requires reasonCode AND manager PIN (500 000 > reception_max_cashout_minor 200 000)
    assert.throws(
      () =>
        postAdjustmentOrVoid(db, {
          parentEntryId: charge.id,
          entryType: 'VOID',
          transactionCodeId: 6,
          reasonCode: '   ',
          actorUserId: 2,
          actorRole: 'RECEPTION',
        }),
      /REASON_CODE_REQUIRED/
    );
    assert.throws(
      () =>
        postAdjustmentOrVoid(db, {
          parentEntryId: charge.id,
          entryType: 'VOID',
          transactionCodeId: 6,
          reasonCode: 'DOUBLE_POST',
          actorUserId: 2,
          actorRole: 'RECEPTION',
        }),
      /MANAGER_PIN_REQUIRED/
    );

    const voided = postAdjustmentOrVoid(db, {
      parentEntryId: charge.id,
      entryType: 'VOID',
      transactionCodeId: 6,
      reasonCode: 'DOUBLE_POST',
      managerPin: '951753',
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });
    assert.equal(voided.amountMinor, -500_000);

    // Double-VOID forbidden
    assert.throws(
      () =>
        postAdjustmentOrVoid(db, {
          parentEntryId: charge.id,
          entryType: 'VOID',
          transactionCodeId: 6,
          reasonCode: 'REPEAT',
          managerPin: '951753',
          actorUserId: 2,
          actorRole: 'RECEPTION',
        }),
      /ALREADY_VOIDED/
    );

    // Post 4 cash payments (4 x 100 000 = 400 000 -> expected drop = 100 000 float + 400 000 = 500 000)
    for (let i = 1; i <= 4; i++) {
      postPaymentOrDeposit(db, {
        reservationId: res.id,
        transactionCodeId: 4,
        entryType: 'PAYMENT',
        amountMinor: 100_000,
        reference: `REC-${i}`,
        actorUserId: 2,
        actorRole: 'RECEPTION',
      });
    }

    // Reception view MUST cap at 3 most recent payments
    const recent = getReceptionRecentPayments(db);
    assert.equal(recent.length, 3);
    assert.deepEqual(
      recent.map((p) => p.reference),
      ['REC-4', 'REC-3', 'REC-2']
    );

    // Blind close with 350 000 (variance = -150 000 -> CRITICAL alert, hidden from RECEPTION response!)
    const closed = closeCashierSession(db, {
      sessionId: session.id,
      actualDropMinor: 350_000,
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });
    assert.equal(closed.status, 'CLOSED');
    assert.equal('expectedDropMinor' in closed, false);
    assert.equal('expected_cash_centimes' in closed, false);
    assert.equal('varianceMinor' in closed, false);
    assert.equal('variance_centimes' in closed, false);

    const alerts = listManagerNotifications(db, { unacknowledgedOnly: true });
    assert.ok(alerts.some((a) => a.eventType === 'CASH_VARIANCE' && a.severity === 'CRITICAL'));
    assert.ok(alerts.some((a) => a.eventType === 'VOID_ENTRY'));

    // SHA-256 chain remains 100% valid
    assert.equal(verifyLedgerChain(db).valid, true);
  } finally {
    db.close();
  }
});
