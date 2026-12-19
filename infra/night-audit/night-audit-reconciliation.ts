import type { DatabaseSync } from 'node:sqlite';
import { resolveEffectiveVatBps } from '../../core/fiscal/dz-fiscal.ts';
import { computeTaxMinor } from '../../core/ledger/accounting.ts';
import type { UserRole } from '../../core/ledger/types.ts';
import { assertReservationTransition } from '../../core/operations/fsm.ts';
import { getPropertyFiscalContext, hasColumn, hasTable } from '../inventory/db-tx.ts';
import { appendChainedLedgerEntry } from '../ledger/ledger-helpers.ts';
import { reversePostedNights } from '../ledger/folio-service.ts';

export function resolveVatCodeIdByBps(
  db: DatabaseSync,
  effectiveBps: number,
  _fallbackTaxCodeId: number | null
): number | null {
  const preferredCode =
    effectiveBps === 900 ? 'TVA9' : effectiveBps === 1900 ? 'TVA19' : null;
  if (preferredCode) {
    const exact = db
      .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = ? AND category = 'TAX' LIMIT 1`)
      .get(preferredCode) as { id: number } | undefined;
    if (exact) return exact.id;
  }
  // Taux non standard : jamais de fallback vers TVA9/TVA19, sinon la
  // ventilation déclarative est fausse. Code dedie TVA_AUTRE.
  const autre = db
    .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'TVA_AUTRE' AND category = 'TAX' LIMIT 1`)
    .get() as { id: number } | undefined;
  if (autre) return autre.id;
  const ins = db
    .prepare(
      `INSERT INTO transaction_codes (code, label, category, default_tax_bps, is_system_only)
       VALUES ('TVA_AUTRE', 'TVA Autre taux (voir snapshot)', 'TAX', 0, 1)`
    )
    .run();
  return Number(ins.lastInsertRowid);
}

export function ensureFolioAndWindow1(
  db: DatabaseSync,
  reservationId: number,
  guestProfileId: number,
  propertyId = 1
): { readonly folioId: number; readonly window1Id: number } {
  let folio = db.prepare(`SELECT id FROM folios WHERE reservation_id = ?`).get(reservationId) as
    | { id: number }
    | undefined;
  if (!folio) {
    const hasProp = hasColumn(db, 'folios', 'property_id');
    const ins = hasProp
      ? db.prepare(`INSERT INTO folios (property_id, reservation_id, status) VALUES (?, ?, 'OPEN')`).run(propertyId, reservationId)
      : db.prepare(`INSERT INTO folios (reservation_id, status) VALUES (?, 'OPEN')`).run(reservationId);
    folio = { id: Number(ins.lastInsertRowid) };
  }
  let win1 = db
    .prepare(`SELECT id FROM folio_windows WHERE folio_id = ? AND window_no = 1`)
    .get(folio.id) as { id: number } | undefined;
  if (!win1) {
    const ins = db
      .prepare(`INSERT INTO folio_windows (folio_id, window_no, payer_profile_id) VALUES (?, 1, ?)`)
      .run(folio.id, guestProfileId);
    win1 = { id: Number(ins.lastInsertRowid) };
  }
  return { folioId: folio.id, window1Id: win1.id };
}

/**
 * Calcule l'écart de tiroir-caisse entre le drop attendu et les mouvements
 * d'encaissement réellement postés (grand livre + règlements AR espèces).
 */
export function computeCashierArVarianceMinor(
  db: DatabaseSync,
  propertyId: number,
  hasCsProp: boolean
): number {
  if (!hasCsProp) return 0;
  const hasArTable = hasTable(db, 'ar_settlements');
  const hasArCsCol = hasArTable && hasColumn(db, 'ar_settlements', 'cashier_session_id');
  const arCashSql = hasArCsCol
    ? `COALESCE((
         SELECT SUM(s.amount_minor + COALESCE(s.stamp_duty_minor, 0))
         FROM ar_settlements s
         WHERE s.cashier_session_id = cs.id AND s.payment_method = 'CASH'
       ), 0)`
    : '0';
  const rows = db
    .prepare(
      `SELECT cs.id, cs.opening_float_minor, cs.expected_drop_minor, cs.status,
              COALESCE(SUM(CASE WHEN UPPER(tc.code) = 'CASH' AND le.entry_type IN ('PAYMENT','DEPOSIT','REFUND','VOID') THEN -le.amount_minor ELSE 0 END), 0) AS ledger_cash_minor,
              ${arCashSql} AS ar_cash_minor
       FROM cashier_sessions cs
       LEFT JOIN ledger_entries le ON le.cashier_session_id = cs.id
       LEFT JOIN transaction_codes tc ON tc.id = le.transaction_code_id
       WHERE cs.property_id = ?
       GROUP BY cs.id`
    )
    .all(propertyId) as Array<{
    id: number;
    opening_float_minor: number;
    expected_drop_minor: number;
    status: string;
    ledger_cash_minor: number;
    ar_cash_minor: number;
  }>;
  let variance = 0;
  for (const row of rows) {
    variance +=
      row.expected_drop_minor -
      (row.opening_float_minor + row.ledger_cash_minor + row.ar_cash_minor);
  }
  return variance;
}

export function processPendingNoShows(
  db: DatabaseSync,
  params: {
    readonly propertyId?: number;
    readonly businessDate: string;
    readonly actorUserId: number;
    readonly roomTxId: number;
    readonly chargeNoShowFirstNight: boolean;
    readonly actorRole?: UserRole;
  }
): { readonly noShowReservationIds: readonly number[]; readonly noShowPenaltyMinor: number } {
  const propertyId = params.propertyId ?? 1;
  const hasProp = hasColumn(db, 'reservations', 'property_id');

  const pendingArrivals = (
    hasProp
      ? db
          .prepare(
            `SELECT r.id, r.status, r.guest_profile_id, r.confirmation_no
             FROM reservations r
             WHERE r.property_id = ? AND r.status = 'CONFIRMED' AND r.arrival_date <= ?
             ORDER BY r.id ASC`
          )
          .all(propertyId, params.businessDate)
      : db
          .prepare(
            `SELECT r.id, r.status, r.guest_profile_id, r.confirmation_no
             FROM reservations r
             WHERE r.status = 'CONFIRMED' AND r.arrival_date <= ?
             ORDER BY r.id ASC`
          )
          .all(params.businessDate)
  ) as Array<{
    id: number;
    status: 'CONFIRMED';
    guest_profile_id: number;
    confirmation_no: string;
  }>;

  const noShowReservationIds: number[] = [];
  let noShowPenaltyMinor = 0;

  for (const res of pendingArrivals) {
    assertReservationTransition(res.status, 'NO_SHOW');
    const firstNight = db
      .prepare(`SELECT rate_minor FROM reservation_nights WHERE reservation_id = ? ORDER BY stay_date ASC LIMIT 1`)
      .get(res.id) as { rate_minor: number } | undefined;

    db.prepare(
      `UPDATE reservations
       SET status = 'NO_SHOW', queue_entered_at = NULL, cancel_reason = 'NIGHT_AUDIT_NO_SHOW'
       WHERE id = ?`
    ).run(res.id);
    db.prepare(`UPDATE reservation_nights SET status = 'CANCELLED' WHERE reservation_id = ?`).run(res.id);
    noShowReservationIds.push(res.id);

    if (params.chargeNoShowFirstNight && firstNight && firstNight.rate_minor > 0) {
      // Contre-passation de toutes les nuits deja publiees (revenus + taxes),
      // puis penalite de no-show recalculee par le meme moteur TVA que le reste.
      reversePostedNights(db, res.id, {
        fromDateExclusive: '0000-00-00',
        actorUserId: params.actorUserId,
        actorRole: params.actorRole ?? 'MANAGER',
        reasonCode: 'NIGHT_AUDIT_NO_SHOW_REVERSAL',
      });
      const { window1Id } = ensureFolioAndWindow1(db, res.id, res.guest_profile_id, propertyId);
      const roomTx = db
        .prepare(`SELECT id, default_tax_bps FROM transaction_codes WHERE id = ?`)
        .get(params.roomTxId) as { id: number; default_tax_bps: number } | undefined;
      if (!roomTx) throw new Error('ROOM_TX_CODE_MISSING: code transaction hebergement introuvable.');
      const fiscal = getPropertyFiscalContext(db, propertyId);
      const effectiveBps = resolveEffectiveVatBps(fiscal.taxRegime, roomTx.default_tax_bps);
      const vatTxId = resolveVatCodeIdByBps(db, effectiveBps, null);
      const roomEntry = appendChainedLedgerEntry(db, {
        propertyId,
        businessDate: params.businessDate,
        folioWindowId: window1Id,
        transactionCodeId: params.roomTxId,
        agentUserId: params.actorUserId,
        counterpartyProfileId: res.guest_profile_id,
        entryType: 'POSTING',
        amountMinor: firstNight.rate_minor,
        quantity: 1,
        reference: `NA:NOSHOW:${params.businessDate}`,
        supplement: `Penalite No-Show ${res.confirmation_no}`,
        isNightAuditAuto: true,
      });
      let penaltyTaxMinor = 0;
      if (effectiveBps > 0 && vatTxId !== null) {
        const taxMinor = computeTaxMinor(firstNight.rate_minor, effectiveBps);
        if (taxMinor > 0) {
          appendChainedLedgerEntry(db, {
            propertyId,
            businessDate: params.businessDate,
            folioWindowId: window1Id,
            transactionCodeId: vatTxId,
            agentUserId: params.actorUserId,
            counterpartyProfileId: res.guest_profile_id,
            entryType: 'POSTING',
            amountMinor: taxMinor,
            quantity: 1,
            reference: `NA:NOSHOW:TAX:${params.businessDate}`,
            parentEntryId: roomEntry.id,
            isNightAuditAuto: true,
          });
          penaltyTaxMinor = taxMinor;
        }
      }
      noShowPenaltyMinor += firstNight.rate_minor + penaltyTaxMinor;
    }
  }

  return { noShowReservationIds, noShowPenaltyMinor };
}
