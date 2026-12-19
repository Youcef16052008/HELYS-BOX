import type { DatabaseSync } from 'node:sqlite';
import {
  computeTouristTaxMinor,
  resolveEffectiveVatBps,
  splitTtcToHtAndTaxMinor,
} from '../../core/fiscal/dz-fiscal.ts';
import { assertMealChargeNotDuplicated } from '../operations/meal-entitlement-service.ts';
import {
  computeTaxMinor,
  evaluateReceptionSecurityGate,
  resolveTargetWindowNo,
  verifyManagerPin,
} from '../../core/ledger/accounting.ts';
import type { TransactionCategory, UserRole } from '../../core/ledger/types.ts';
import {
  getCurrentBusinessDate,
  getPropertyFiscalContext,
  insertAuditLog,
  resolveReservationPropertyId,
  withTransaction,
} from '../inventory/db-tx.ts';
import {
  appendChainedLedgerEntry,
  insertManagerNotification,
  loadSecurityPolicyWithHash,
} from './ledger-helpers.ts';
import {
  hasFinalInvoice,
  listRoutingRules,
  loadFolioWindows,
  loadReservationFolio,
} from './folio-query-service.ts';
import {
  ensureLocalFolioAndWindow1,
  hasActiveNightEntry,
  resolveVatTxCodeId,
  reversePostedNights,
} from './folio-night-helpers.ts';

export { reversePostedNights };

export function postCharge(
  db: DatabaseSync,
  input: {
    readonly reservationId: number;
    readonly transactionCodeId: number;
    readonly amountMinor: number;
    readonly priceMode?: 'HT' | 'TTC';
    readonly quantity?: number;
    readonly discountPct?: number;
    readonly windowNo?: 1 | 2;
    readonly reference?: string | null;
    readonly supplement?: string | null;
    readonly allowWhenNoPost?: boolean;
    readonly confirmDuplicateMeal?: boolean;
    readonly taxTransactionCodeId?: number;
    readonly managerPin?: string;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
  }
) {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new Error('INVALID_AMOUNT_MINOR: le montant d un posting doit etre un entier > 0.');
  }
  const quantity = input.quantity ?? 1;
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new Error('INVALID_QUANTITY: quantity doit etre >= 1.');
  }
  const priceMode: 'HT' | 'TTC' = input.priceMode === 'TTC' ? 'TTC' : 'HT';

  return withTransaction(db, () => {
    const propertyId = resolveReservationPropertyId(db, input.reservationId);
    const businessDate = getCurrentBusinessDate(db, propertyId);
    const fiscal = getPropertyFiscalContext(db, propertyId);
    const folio = loadReservationFolio(db, input.reservationId);
    if (folio.folio_status !== 'OPEN') {
      throw new Error('FOLIO_SETTLED: impossible de poster sur un folio deja solde.');
    }

    const tc = db
      .prepare(`SELECT id, code, category, default_tax_bps, is_system_only FROM transaction_codes WHERE id = ?`)
      .get(input.transactionCodeId) as
      | { id: number; code: string; category: TransactionCategory; default_tax_bps: number; is_system_only: number }
      | undefined;
    if (!tc) throw new Error(`TX_CODE_NOT_FOUND: code transaction ${input.transactionCodeId} introuvable.`);
    if (tc.category !== 'CHARGE') {
      throw new Error(
        `INVALID_TX_CATEGORY: postCharge n accepte que les codes de prestation CHARGE (recu: ${tc.category}).`
      );
    }
    assertMealChargeNotDuplicated(db, {
      reservationId: input.reservationId,
      txCode: tc.code,
      confirmDuplicateMeal: input.confirmDuplicateMeal,
      actorRole: input.actorRole,
      actorUserId: input.actorUserId,
      managerPin: input.managerPin,
      propertyId,
    });

    const noPostOverrideAuthorized =
      input.allowWhenNoPost === true &&
      (input.actorRole === 'MANAGER' || input.actorRole === 'ADMIN');
    if (folio.no_post_flag === 1 && !noPostOverrideAuthorized && tc.is_system_only !== 1) {
      throw new Error(
        'NO_POST_FLAG_ACTIVE: prestations extras bloquees (no_post_flag = true) — exigez un encaissement immediat, un acompte ou un PIN manager.'
      );
    }

    const { policy, managerPinHash } = loadSecurityPolicyWithHash(db, propertyId);
    const pinOk = verifyManagerPin(input.managerPin, managerPinHash);
    const gate = evaluateReceptionSecurityGate({
      role: input.actorRole,
      policy,
      discountPct: input.discountPct,
      managerPinVerified: pinOk,
    });

    const windows = loadFolioWindows(db, folio.folio_id);
    const rules = listRoutingRules(db, input.reservationId);
    const targetWindowNo = resolveTargetWindowNo({
      routingRules: rules,
      transactionCodeId: tc.id,
      businessDate,
      hasWindow2: windows.some((w) => w.window_no === 2),
      explicitWindowNo: input.windowNo,
    });
    const targetWindow = windows.find((w) => w.window_no === targetWindowNo)!;
    if (hasFinalInvoice(db, targetWindow.id)) {
      throw new Error(
        'INVOICE_FINAL_IMMUTABLE: une facture finale existe sur cette fenetre; toute nouvelle prestations est bloquee (utiliser un avoir/CN).'
      );
    }

    const grossInputMinor = input.amountMinor * quantity;
    const discountPct = input.discountPct ?? 0;
    if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 100) {
      throw new Error('INVALID_DISCOUNT_PCT: la remise doit etre un pourcentage entre 0 et 100.');
    }
    const netInputMinor =
      discountPct > 0
        ? Math.round((grossInputMinor * (100 - discountPct)) / 100)
        : grossInputMinor;
    if (netInputMinor <= 0) {
      throw new Error('INVALID_DISCOUNT_AMOUNT: une remise de 100% ne peut pas generer une charge nulle.');
    }

    const effectiveTaxBps = resolveEffectiveVatBps(fiscal.taxRegime, tc.default_tax_bps);
    const resolvedTaxTxId =
      effectiveTaxBps > 0 && tc.category === 'CHARGE'
        ? resolveVatTxCodeId(db, effectiveTaxBps, input.taxTransactionCodeId)
        : null;

    let netAmountMinor = netInputMinor;
    let computedTaxMinor = 0;
    if (effectiveTaxBps > 0 && tc.category === 'CHARGE' && resolvedTaxTxId !== null) {
      if (priceMode === 'TTC') {
        const split = splitTtcToHtAndTaxMinor(netInputMinor, effectiveTaxBps);
        netAmountMinor = split.htMinor;
        computedTaxMinor = split.taxMinor;
      } else {
        computedTaxMinor = computeTaxMinor(netInputMinor, effectiveTaxBps);
      }
    }

    const appended = appendChainedLedgerEntry(db, {
      propertyId,
      businessDate,
      folioWindowId: targetWindow.id,
      transactionCodeId: tc.id,
      agentUserId: input.actorUserId,
      counterpartyProfileId: targetWindow.payer_profile_id,
      entryType: 'POSTING',
      amountMinor: netAmountMinor,
      quantity,
      reference: input.reference ?? null,
      supplement: input.supplement ?? null,
    });

    let taxEntryId: number | null = null;
    let taxAmountMinor = 0;
    if (resolvedTaxTxId !== null && computedTaxMinor > 0) {
      const taxAppended = appendChainedLedgerEntry(db, {
        propertyId,
        businessDate,
        folioWindowId: targetWindow.id,
        transactionCodeId: resolvedTaxTxId,
        agentUserId: input.actorUserId,
        counterpartyProfileId: targetWindow.payer_profile_id,
        entryType: 'POSTING',
        amountMinor: computedTaxMinor,
        quantity: 1,
        reference: `TAX:${tc.code}`,
        parentEntryId: appended.id,
      });
      taxEntryId = taxAppended.id;
      taxAmountMinor = computedTaxMinor;
    }

    if (gate.requiresOverrideNotification) {
      insertManagerNotification(db, {
        propertyId,
        eventType: 'RECEPTION_DISCOUNT_OVERRIDE',
        severity: 'WARNING',
        actorUserId: input.actorUserId,
        entityType: 'ledger_entries',
        entityId: appended.id,
        message: gate.overrideReason ?? `Remise exceptionnelle ${discountPct}% sur ${folio.confirmation_no}.`,
      });
    }

    insertAuditLog(db, {
      propertyId,
      entityType: 'ledger_entries',
      entityId: appended.id,
      action: 'LEDGER_POSTING',
      userId: input.actorUserId,
      payload: {
        reservationId: input.reservationId,
        windowNo: targetWindowNo,
        transactionCode: tc.code,
        priceMode,
        amountMinor: netAmountMinor,
        discountPct,
        taxRegime: fiscal.taxRegime,
        effectiveTaxBps,
        taxAmountMinor,
        taxEntryId,
        chainSeq: appended.chainSeq,
      },
    });

    return {
      ...appended,
      windowNo: targetWindowNo,
      amountMinor: netAmountMinor,
      taxEntryId,
      taxAmountMinor,
      totalTtcMinor: netAmountMinor + taxAmountMinor,
    };
  });
}

export function postStayChargesUpfront(
  db: DatabaseSync,
  input: { readonly reservationId: number; readonly actorUserId: number; readonly actorRole: UserRole }
): {
  readonly nightsPostedCount: number;
  readonly roomRevenueMinor: number;
  readonly roomTaxMinor: number;
  readonly touristTaxMinor: number;
  readonly totalPostedMinor: number;
} {
  return withTransaction(db, () => {
    const resv = db
      .prepare(
        `SELECT id, property_id, guest_profile_id, confirmation_no, status, adults, is_day_use
         FROM reservations WHERE id = ?`
      )
      .get(input.reservationId) as
      | { id: number; property_id?: number; guest_profile_id: number; confirmation_no: string; status: string; adults: number; is_day_use: number }
      | undefined;

    if (!resv) throw new Error(`RESERVATION_NOT_FOUND: reservation ${input.reservationId} introuvable.`);
    if (resv.status !== 'CONFIRMED' && resv.status !== 'CHECKED_IN') {
      throw new Error(`INVALID_STATUS: impossible de poster les nuitees sur un dossier ${resv.status}.`);
    }

    const propertyId = resv.property_id ?? resolveReservationPropertyId(db, input.reservationId);
    const businessDate = getCurrentBusinessDate(db, propertyId);
    const fiscal = getPropertyFiscalContext(db, propertyId);

    ensureLocalFolioAndWindow1(db, input.reservationId, resv.guest_profile_id, propertyId);
    const folio = loadReservationFolio(db, input.reservationId);
    if (folio.folio_status !== 'OPEN') throw new Error('FOLIO_SETTLED: impossible de poster sur un folio deja solde.');

    const roomTx = db
      .prepare(
        `SELECT id, code, default_tax_bps FROM transaction_codes WHERE category = 'CHARGE'
         ORDER BY CASE WHEN UPPER(code) IN ('ROOM', 'CHB', 'HEB', '1000') THEN 0 ELSE 1 END, id ASC LIMIT 1`
      )
      .get() as { id: number; code: string; default_tax_bps: number } | undefined;
    if (!roomTx) throw new Error('ROOM_TX_CODE_MISSING: aucun code transaction hebergement configure.');

    const touristTx = db
      .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'TAXE_SEJOUR' AND category = 'TAX' LIMIT 1`)
      .get() as { id: number } | undefined;

    const nights = db
      .prepare(
        `SELECT id, stay_date, rate_minor FROM reservation_nights
         WHERE reservation_id = ? AND status IN ('RESERVED', 'IN_HOUSE') ORDER BY stay_date ASC`
      )
      .all(input.reservationId) as Array<{ id: number; stay_date: string; rate_minor: number }>;

    const windows = loadFolioWindows(db, folio.folio_id);
    const rules = listRoutingRules(db, input.reservationId);
    const effectiveBps = resolveEffectiveVatBps(fiscal.taxRegime, roomTx.default_tax_bps);
    const vatTxId = effectiveBps > 0 ? resolveVatTxCodeId(db, effectiveBps) : null;

    let nightsPostedCount = 0;
    let roomRevenueMinor = 0;
    let roomTaxMinor = 0;
    let touristTaxMinor = 0;

    for (const night of nights) {
      const targetNo = resolveTargetWindowNo({
        routingRules: rules,
        transactionCodeId: roomTx.id,
        businessDate: night.stay_date,
        hasWindow2: windows.some((w) => w.window_no === 2),
      });
      const targetWin = windows.find((w) => w.window_no === targetNo) ?? windows[0];

      if (!hasActiveNightEntry(db, folio.folio_id, `STAY:ROOM:${night.stay_date}`, `NA:ROOM:${night.stay_date}`) && night.rate_minor > 0) {
        const roomEntry = appendChainedLedgerEntry(db, {
          propertyId, businessDate, folioWindowId: targetWin.id, transactionCodeId: roomTx.id,
          agentUserId: input.actorUserId, counterpartyProfileId: targetWin.payer_profile_id,
          entryType: 'POSTING', amountMinor: night.rate_minor, quantity: 1,
          reference: `STAY:ROOM:${night.stay_date}`, supplement: `Nuitee ${night.stay_date} (${resv.confirmation_no})`,
        });
        nightsPostedCount += 1;
        roomRevenueMinor += night.rate_minor;

        if (effectiveBps > 0 && vatTxId !== null) {
          const taxMinor = computeTaxMinor(night.rate_minor, effectiveBps);
          if (taxMinor > 0) {
            appendChainedLedgerEntry(db, {
              propertyId, businessDate, folioWindowId: targetWin.id, transactionCodeId: vatTxId,
              agentUserId: input.actorUserId, counterpartyProfileId: targetWin.payer_profile_id,
              entryType: 'POSTING', amountMinor: taxMinor, quantity: 1,
              reference: `STAY:TAX:${night.stay_date}`, parentEntryId: roomEntry.id,
            });
            roomTaxMinor += taxMinor;
          }
        }
      }

      if (resv.is_day_use === 0 && touristTx && fiscal.touristTaxMinor > 0 && resv.adults > 0 &&
          !hasActiveNightEntry(db, folio.folio_id, `STAY:TOURIST_TAX:${night.stay_date}`, `NA:TOURIST_TAX:${night.stay_date}`)) {
        const ttMinor = computeTouristTaxMinor(resv.adults, 1, fiscal.touristTaxMinor);
        if (ttMinor > 0) {
          appendChainedLedgerEntry(db, {
            propertyId, businessDate, folioWindowId: targetWin.id, transactionCodeId: touristTx.id,
            agentUserId: input.actorUserId, counterpartyProfileId: targetWin.payer_profile_id,
            entryType: 'POSTING', amountMinor: ttMinor, quantity: resv.adults,
            reference: `STAY:TOURIST_TAX:${night.stay_date}`, supplement: `Taxe de sejour ${night.stay_date} (${resv.adults} ad.)`,
          });
          touristTaxMinor += ttMinor;
        }
      }
    }

    if (nightsPostedCount > 0 || touristTaxMinor > 0) {
      insertAuditLog(db, {
        propertyId, entityType: 'reservations', entityId: input.reservationId,
        action: 'STAY_CHARGES_UPFRONT_POSTED', userId: input.actorUserId,
        payload: { nightsPostedCount, roomRevenueMinor, roomTaxMinor, touristTaxMinor },
      });
    }

    return { nightsPostedCount, roomRevenueMinor, roomTaxMinor, touristTaxMinor, totalPostedMinor: roomRevenueMinor + roomTaxMinor + touristTaxMinor };
  });
}
