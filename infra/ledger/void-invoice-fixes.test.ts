import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { postAdjustmentOrVoid } from './folio-adjustment-service.ts';
import { postCharge } from './folio-service.ts';
import { issueInvoice } from './invoice-checkout-service.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';

function setup() {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const res = createReservation(db, {
    guestProfileId: 1,
    arrivalDate: '2026-06-15',
    departureDate: '2026-06-16',
    adults: 1,
    roomTypeId: 1,
    ratePlanId: 1,
    roomId: 101,
    createdByUserId: 1,
  });
  checkInReservation(db, { reservationId: res.id, roomId: 101, actorUserId: 1 });
  const win = db
    .prepare(`SELECT fw.id FROM folio_windows fw JOIN folios f ON f.id=fw.folio_id WHERE f.reservation_id=? AND window_no=1`)
    .get(res.id) as { id: number };
  return { db, reservationId: res.id, windowId: win.id };
}

test('FIN-003: VOID garde le code de l\'ecriture originale et cascade sur le bon code TVA', () => {
  const { db, reservationId } = setup();
  try {
    const post = postCharge(db, {
      reservationId,
      transactionCodeId: 1, // ROOM
      amountMinor: 100_000,
      actorUserId: 1,
      actorRole: 'MANAGER',
    });
    assert.ok(post.taxEntryId !== null, 'la entry ROOM doit avoir une entry TVA enfant');

    // Tenter de annuler avec un code de paiement (CASH) au lieu du code ROOM.
    const voided = postAdjustmentOrVoid(db, {
      parentEntryId: post.id,
      entryType: 'VOID',
      transactionCodeId: 6, // CASH (volontairement faux)
      reasonCode: 'TEST-VOID',
      actorUserId: 1,
      actorRole: 'MANAGER',
    });

    const voidRow = db
      .prepare(
        `SELECT tc.code
         FROM ledger_entries le
         JOIN transaction_codes tc ON tc.id = le.transaction_code_id
         WHERE le.id = ?`
      )
      .get(voided.id) as { code: string };
    assert.equal(voidRow.code, 'ROOM', 'le VOID doit utiliser le code de la parente (ROOM)');

    const childVoid = db
      .prepare(
        `SELECT le.transaction_code_id, tc.code
         FROM ledger_entries le
         JOIN transaction_codes tc ON tc.id = le.transaction_code_id
         WHERE le.parent_entry_id = ? AND le.entry_type = 'VOID'`
      )
      .get(post.taxEntryId!) as { transaction_code_id: number; code: string } | undefined;
    assert.ok(childVoid, 'l entrée TVA enfant doit etre annulée en cascade');
    assert.equal(childVoid.code, 'TVA9', 'la cascade doit utiliser le code TVA de l enfant');
  } finally {
    db.close();
  }
});

test('FIN-004: un avoir (CN) inverse la facture d original et exige une origine', () => {
    const { db, windowId, reservationId } = setup();
  try {
    const post = postCharge(db, {
      reservationId,
      transactionCodeId: 1,
      amountMinor: 100_000,
      actorUserId: 1,
      actorRole: 'MANAGER',
    });
    assert.ok(post.id);

    const inv = issueInvoice(db, { folioWindowId: windowId, actorUserId: 1, actorRole: 'MANAGER' });
    assert.ok(inv.invoice.totalMinor > 0, 'la facture d original doit etre positive');

    // Sans origine : refus, plus d avoir copie positive.
    assert.throws(
      () => issueInvoice(db, { folioWindowId: windowId, docType: 'CN', actorUserId: 1, actorRole: 'MANAGER' }),
      /ORIGIN_INVOICE_REQUIRED/
    );

    const cn = issueInvoice(db, {
      folioWindowId: windowId,
      docType: 'CN',
      originInvoiceId: inv.invoice.id,
      actorUserId: 1,
      actorRole: 'MANAGER',
    });

    assert.equal(cn.invoice.snapshot.originInvoiceId, inv.invoice.id);
    assert.equal(cn.invoice.totalMinor, -inv.invoice.totalMinor, 'l avoir doit annuler le total de la facture');
    assert.ok(
      cn.invoice.snapshot.lines.every((l) => l.amountMinor <= 0),
      'toutes les lignes de l avoir doivent etre négatives'
    );
    assert.equal(cn.invoice.snapshot.totalChargesMinor, -inv.invoice.snapshot.totalChargesMinor);
  } finally {
    db.close();
  }
});


test('HB-018: un avoir de prestation reduit le total des charges, pas le total des paiements', () => {
  const { db, windowId, reservationId } = setup();
  try {
    const post = postCharge(db, {
      reservationId,
      transactionCodeId: 1, // ROOM
      amountMinor: 100_000,
      actorUserId: 1,
      actorRole: 'MANAGER',
    });
    postAdjustmentOrVoid(db, {
      parentEntryId: post.id,
      entryType: 'ADJUSTMENT',
      transactionCodeId: 1, // ROOM -> une enfant TVA est créée
      amountMinor: -20_000,
      reasonCode: 'HB-018',
      actorUserId: 1,
      actorRole: 'MANAGER',
    });

    const inv = issueInvoice(db, {
      folioWindowId: windowId,
      actorUserId: 1,
      actorRole: 'MANAGER',
    });
    // 100 000 + 9 000 (TVA ROOM) - 20 000 - 1 800 (TVA avoir) = 87 200.
    // Avant le correctif, le total des charges était positive-only (109 000)
    // et les avoirs comptaient dans totalPaymentsMinor.
    assert.equal(inv.invoice.snapshot.totalChargesMinor, 89_000);
    assert.equal(inv.invoice.snapshot.totalPaymentsMinor, 0);
    assert.equal(inv.invoice.totalMinor, 89_000);
  } finally {
    db.close();
  }
});

test('HB-010: createReservation refuse 50 adults sur un type max 2', () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  try {
    assert.throws(
      () =>
        createReservation(db, {
          guestProfileId: 1,
          arrivalDate: '2026-06-15',
          departureDate: '2026-06-16',
          adults: 50,
          children: 0,
          roomTypeId: 1,
          ratePlanId: 1,
          roomId: 101,
          createdByUserId: 1,
        }),
      /ROOM_TYPE_OCCUPANCY_EXCEEDED/
    );
  } finally {
    db.close();
  }
});

test('HB-013: allowWhenNoPost n est ouvert qu aux rôles privilégiés', () => {
  const { db, reservationId } = setup();
  try {
    // Le drapeau est sur reservations (schéma 01_core_schema.sql:116).
    db.prepare('UPDATE reservations SET no_post_flag = 1 WHERE id = ?').run(reservationId);
    // Code non système (hors paiements) : le gate doit s'appliquer.
    const extrasCode = (
      db
        .prepare(
          `SELECT id FROM transaction_codes
           WHERE is_system_only = 0
             AND code NOT IN ('CASH', 'CHEQUE', 'CARD', 'BANK_TRANSFER')
           ORDER BY id LIMIT 1`
        )
        .get() as { id: number }
    ).id;

    assert.throws(
      () =>
        postCharge(db, {
          reservationId,
          transactionCodeId: extrasCode,
          amountMinor: 1_000,
          actorUserId: 1,
          actorRole: 'RECEPTION',
          allowWhenNoPost: true,
        }),
      /NO_POST_FLAG_ACTIVE/
    );

    const ok = postCharge(db, {
      reservationId,
      transactionCodeId: extrasCode,
      amountMinor: 1_000,
      actorUserId: 1,
      actorRole: 'MANAGER',
      allowWhenNoPost: true,
    });
    assert.ok(ok.id, 'un MANAGER peut encore contourner la facade avec la préférence explicite');
  } finally {
    db.close();
  }
});
