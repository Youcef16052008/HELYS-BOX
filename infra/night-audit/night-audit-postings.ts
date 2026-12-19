import type { DatabaseSync } from 'node:sqlite';
import { computeTouristTaxMinor, resolveEffectiveVatBps } from '../../core/fiscal/dz-fiscal.ts';
import type { TaxRegime } from '../../core/fiscal/dz-fiscal.ts';
import { computeTaxMinor, resolveTargetWindowNo } from '../../core/ledger/accounting.ts';
import type { UserRole } from '../../core/ledger/types.ts';
import { assertReservationTransition } from '../../core/operations/fsm.ts';
import { hasColumn, getPropertyFiscalContext, insertAuditLog } from '../inventory/db-tx.ts';
import { isBreakfastIncludedOnStay } from '../operations/meal-entitlement-service.ts';
import { listRoutingRules, loadFolioWindows } from '../ledger/folio-query-service.ts';
import { appendChainedLedgerEntry } from '../ledger/ledger-helpers.ts';
import { reversePostedNights } from '../ledger/folio-service.ts';

function resolveVatCodeIdByBps(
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
  const autre =
    db.prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'TVA_AUTRE' AND category = 'TAX' LIMIT 1`)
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

export function postInHouseRoomNights(
  db: DatabaseSync,
  params: {
    readonly propertyId?: number;
    readonly taxRegime?: TaxRegime;
    readonly touristTaxMinorPerAdultNight?: number;
    readonly businessDate: string;
    readonly actorUserId: number;
    readonly roomTx: { readonly id: number; readonly code: string; readonly defaultTaxBps: number };
    readonly taxTxCodeId: number | null;
  }
): {
  readonly roomNightsPostedCount: number;
  readonly roomRevenueMinor: number;
  readonly roomTaxMinor: number;
  readonly touristTaxMinor: number;
} {
  const propertyId = params.propertyId ?? 1;
  const taxRegime: TaxRegime = params.taxRegime ?? 'REEL';
  const touristTaxRate = params.touristTaxMinorPerAdultNight ?? 0;
  const hasProp = hasColumn(db, 'reservations', 'property_id');

  const nightsToPost = (
    hasProp
      ? db
          .prepare(
            `SELECT rn.id AS night_id, rn.reservation_id, rn.rate_minor,
                    r.confirmation_no, r.guest_profile_id, r.adults, r.is_day_use
             FROM reservation_nights rn
             JOIN reservations r ON r.id = rn.reservation_id
             WHERE r.property_id = ?
               AND r.status = 'CHECKED_IN'
               AND rn.stay_date = ?
               AND rn.status IN ('IN_HOUSE', 'RESERVED')
             ORDER BY rn.reservation_id ASC`
          )
          .all(propertyId, params.businessDate)
      : db
          .prepare(
            `SELECT rn.id AS night_id, rn.reservation_id, rn.rate_minor,
                    r.confirmation_no, r.guest_profile_id, r.adults, r.is_day_use
             FROM reservation_nights rn
             JOIN reservations r ON r.id = rn.reservation_id
             WHERE r.status = 'CHECKED_IN'
               AND rn.stay_date = ?
               AND rn.status IN ('IN_HOUSE', 'RESERVED')
             ORDER BY rn.reservation_id ASC`
          )
          .all(params.businessDate)
  ) as Array<{
    night_id: number;
    reservation_id: number;
    rate_minor: number;
    confirmation_no: string;
    guest_profile_id: number;
    adults: number;
    is_day_use: number;
  }>;

  const touristTx = db
    .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'TAXE_SEJOUR' AND category = 'TAX' LIMIT 1`)
    .get() as { id: number } | undefined;

  let roomNightsPostedCount = 0;
  let roomRevenueMinor = 0;
  let roomTaxMinor = 0;
  let touristTaxMinor = 0;

  for (const night of nightsToPost) {
    const { folioId } = ensureFolioAndWindow1(db, night.reservation_id, night.guest_profile_id, propertyId);
    const roomRef = `NA:ROOM:${params.businessDate}`;
    const stayRoomRef = `STAY:ROOM:${params.businessDate}`;
    const existingRoom = db
      .prepare(
        `SELECT le.id FROM ledger_entries le
         JOIN folio_windows fw ON fw.id = le.folio_window_id
         WHERE fw.folio_id = ?
           AND le.reference IN (?, ?)
           AND NOT EXISTS (
             SELECT 1 FROM ledger_entries v WHERE v.parent_entry_id = le.id AND v.entry_type = 'VOID'
           )
         LIMIT 1`
      )
      .get(folioId, roomRef, stayRoomRef);

    const windows = loadFolioWindows(db, folioId);
    const rules = listRoutingRules(db, night.reservation_id);
    const targetNo = resolveTargetWindowNo({
      routingRules: rules,
      transactionCodeId: params.roomTx.id,
      businessDate: params.businessDate,
      hasWindow2: windows.some((w) => w.window_no === 2),
    });
    const targetWin = windows.find((w) => w.window_no === targetNo)!;

    if (!existingRoom && night.rate_minor > 0) {
      const roomEntry = appendChainedLedgerEntry(db, {
        propertyId,
        businessDate: params.businessDate,
        folioWindowId: targetWin.id,
        transactionCodeId: params.roomTx.id,
        agentUserId: params.actorUserId,
        counterpartyProfileId: targetWin.payer_profile_id,
        entryType: 'POSTING',
        amountMinor: night.rate_minor,
        quantity: 1,
        reference: roomRef,
        supplement: `Nuitee ${params.businessDate} (${night.confirmation_no})`,
        isNightAuditAuto: true,
      });
      roomNightsPostedCount += 1;
      roomRevenueMinor += night.rate_minor;

      const effectiveBps = resolveEffectiveVatBps(taxRegime, params.roomTx.defaultTaxBps);
      const vatTxId = resolveVatCodeIdByBps(db, effectiveBps, params.taxTxCodeId);
      if (effectiveBps > 0 && vatTxId !== null) {
        const taxMinor = computeTaxMinor(night.rate_minor, effectiveBps);
        if (taxMinor > 0) {
          appendChainedLedgerEntry(db, {
            propertyId,
            businessDate: params.businessDate,
            folioWindowId: targetWin.id,
            transactionCodeId: vatTxId,
            agentUserId: params.actorUserId,
            counterpartyProfileId: targetWin.payer_profile_id,
            entryType: 'POSTING',
            amountMinor: taxMinor,
            quantity: 1,
            reference: `NA:TAX:${params.businessDate}`,
            parentEntryId: roomEntry.id,
            isNightAuditAuto: true,
          });
          roomTaxMinor += taxMinor;
        }
      }
    }

    if (night.is_day_use === 0 && touristTx && touristTaxRate > 0 && night.adults > 0) {
      const naTtRef = `NA:TOURIST_TAX:${params.businessDate}`;
      const stayTtRef = `STAY:TOURIST_TAX:${params.businessDate}`;
      const existingTt = db
        .prepare(
          `SELECT le.id FROM ledger_entries le
           JOIN folio_windows fw ON fw.id = le.folio_window_id
           WHERE fw.folio_id = ?
             AND le.reference IN (?, ?)
             AND NOT EXISTS (
               SELECT 1 FROM ledger_entries v WHERE v.parent_entry_id = le.id AND v.entry_type = 'VOID'
             )
           LIMIT 1`
        )
        .get(folioId, naTtRef, stayTtRef);
      if (!existingTt) {
        const ttMinor = computeTouristTaxMinor(night.adults, 1, touristTaxRate);
        if (ttMinor > 0) {
          appendChainedLedgerEntry(db, {
            propertyId,
            businessDate: params.businessDate,
            folioWindowId: targetWin.id,
            transactionCodeId: touristTx.id,
            agentUserId: params.actorUserId,
            counterpartyProfileId: targetWin.payer_profile_id,
            entryType: 'POSTING',
            amountMinor: ttMinor,
            quantity: night.adults,
            reference: naTtRef,
            supplement: `Taxe de sejour ${params.businessDate} (${night.adults} ad.)`,
            isNightAuditAuto: true,
          });
          touristTaxMinor += ttMinor;
        }
      }
    }

    db.prepare(`UPDATE reservation_nights SET status = 'COMPLETED' WHERE id = ?`).run(night.night_id);
  }

  return { roomNightsPostedCount, roomRevenueMinor, roomTaxMinor, touristTaxMinor };
}

export function postActiveFixedCharges(
  db: DatabaseSync,
  params: {
    readonly propertyId?: number;
    readonly taxRegime?: TaxRegime;
    readonly businessDate: string;
    readonly actorUserId: number;
    readonly taxTxCodeId: number | null;
  }
): {
  readonly fixedChargesPostedCount: number;
  readonly fixedChargesMinor: number;
  readonly fixedTaxMinor: number;
} {
  const propertyId = params.propertyId ?? 1;
  const taxRegime: TaxRegime = params.taxRegime ?? 'REEL';
  const hasProp = hasColumn(db, 'reservations', 'property_id');
  const hasMealCol = hasColumn(db, 'reservations', 'meal_plan_code');
  const hasFcConfirm = hasColumn(db, 'fixed_charges', 'confirm_duplicate_meal');

  const dueFixedCharges = (
    hasProp
      ? db
          .prepare(
            `SELECT fc.id, fc.reservation_id, fc.transaction_code_id, fc.amount_minor, fc.quantity,
                    ${hasFcConfirm ? 'COALESCE(fc.confirm_duplicate_meal, 0)' : '0'} AS confirm_duplicate_meal,
                    tc.code AS tx_code, tc.default_tax_bps, r.guest_profile_id,
                    ${hasMealCol ? "COALESCE(r.meal_plan_code, 'RO')" : "'RO'"} AS meal_plan_code,
                    COALESCE(rp.includes_breakfast, 0) AS includes_breakfast
             FROM fixed_charges fc
             JOIN reservations r ON r.id = fc.reservation_id
             LEFT JOIN rate_plans rp ON rp.id = r.rate_plan_id
             JOIN transaction_codes tc ON tc.id = fc.transaction_code_id
             WHERE r.property_id = ?
               AND r.status = 'CHECKED_IN'
               AND fc.is_active = 1
               AND fc.start_date <= ?
               AND fc.end_date >= ?
             ORDER BY fc.id ASC`
          )
          .all(propertyId, params.businessDate, params.businessDate)
      : db
          .prepare(
            `SELECT fc.id, fc.reservation_id, fc.transaction_code_id, fc.amount_minor, fc.quantity,
                    ${hasFcConfirm ? 'COALESCE(fc.confirm_duplicate_meal, 0)' : '0'} AS confirm_duplicate_meal,
                    tc.code AS tx_code, tc.default_tax_bps, r.guest_profile_id,
                    ${hasMealCol ? "COALESCE(r.meal_plan_code, 'RO')" : "'RO'"} AS meal_plan_code,
                    COALESCE(rp.includes_breakfast, 0) AS includes_breakfast
             FROM fixed_charges fc
             JOIN reservations r ON r.id = fc.reservation_id
             LEFT JOIN rate_plans rp ON rp.id = r.rate_plan_id
             JOIN transaction_codes tc ON tc.id = fc.transaction_code_id
             WHERE r.status = 'CHECKED_IN'
               AND fc.is_active = 1
               AND fc.start_date <= ?
               AND fc.end_date >= ?
             ORDER BY fc.id ASC`
          )
          .all(params.businessDate, params.businessDate)
  ) as Array<{
    id: number;
    reservation_id: number;
    transaction_code_id: number;
    amount_minor: number;
    quantity: number;
    confirm_duplicate_meal: number;
    tx_code: string;
    default_tax_bps: number;
    guest_profile_id: number;
    meal_plan_code: string;
    includes_breakfast: number;
  }>;

  let fixedChargesPostedCount = 0;
  let fixedChargesMinor = 0;
  let fixedTaxMinor = 0;

  for (const fc of dueFixedCharges) {
    if (
      fc.tx_code.trim().toUpperCase() === 'BKF' &&
      fc.confirm_duplicate_meal !== 1 &&
      isBreakfastIncludedOnStay(fc.meal_plan_code, fc.includes_breakfast)
    ) {
      insertAuditLog(db, {
        propertyId,
        entityType: 'fixed_charges',
        entityId: fc.id,
        action: 'SKIPPED_INCLUDED_BREAKFAST_FIXED_CHARGE',
        userId: params.actorUserId,
        payload: {
          reservationId: fc.reservation_id,
          businessDate: params.businessDate,
          mealPlanCode: fc.meal_plan_code,
          includesBreakfast: fc.includes_breakfast === 1,
          amountMinor: fc.amount_minor * fc.quantity,
        },
      });
      continue;
    }
    const { folioId } = ensureFolioAndWindow1(db, fc.reservation_id, fc.guest_profile_id, propertyId);
    const fcRef = `NA:FIXED:${fc.id}:${params.businessDate}`;
    const existing = db
      .prepare(
        `SELECT le.id FROM ledger_entries le
         JOIN folio_windows fw ON fw.id = le.folio_window_id
         WHERE fw.folio_id = ? AND le.reference = ? AND le.is_night_audit_auto = 1
         LIMIT 1`
      )
      .get(folioId, fcRef);
    if (existing) continue;

    const windows = loadFolioWindows(db, folioId);
    const rules = listRoutingRules(db, fc.reservation_id);
    const targetNo = resolveTargetWindowNo({
      routingRules: rules,
      transactionCodeId: fc.transaction_code_id,
      businessDate: params.businessDate,
      hasWindow2: windows.some((w) => w.window_no === 2),
    });
    const targetWin = windows.find((w) => w.window_no === targetNo)!;
    const totalMinor = fc.amount_minor * fc.quantity;

    const fcEntry = appendChainedLedgerEntry(db, {
      propertyId,
      businessDate: params.businessDate,
      folioWindowId: targetWin.id,
      transactionCodeId: fc.transaction_code_id,
      agentUserId: params.actorUserId,
      counterpartyProfileId: targetWin.payer_profile_id,
      entryType: 'POSTING',
      amountMinor: totalMinor,
      quantity: fc.quantity,
      reference: fcRef,
      isNightAuditAuto: true,
    });
    fixedChargesPostedCount += 1;
    fixedChargesMinor += totalMinor;

    const effectiveBps = resolveEffectiveVatBps(taxRegime, fc.default_tax_bps);
    const vatTxId = resolveVatCodeIdByBps(db, effectiveBps, params.taxTxCodeId);
    if (effectiveBps > 0 && vatTxId !== null) {
      const taxMinor = computeTaxMinor(totalMinor, effectiveBps);
      if (taxMinor > 0) {
        appendChainedLedgerEntry(db, {
          propertyId,
          businessDate: params.businessDate,
          folioWindowId: targetWin.id,
          transactionCodeId: vatTxId,
          agentUserId: params.actorUserId,
          counterpartyProfileId: targetWin.payer_profile_id,
          entryType: 'POSTING',
          amountMinor: taxMinor,
          quantity: 1,
          reference: `NA:FIXED_TAX:${fc.id}:${params.businessDate}`,
          parentEntryId: fcEntry.id,
          isNightAuditAuto: true,
        });
        fixedTaxMinor += taxMinor;
      }
    }
  }

  return { fixedChargesPostedCount, fixedChargesMinor, fixedTaxMinor };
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
      const _reversal = reversePostedNights(db, res.id, {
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
