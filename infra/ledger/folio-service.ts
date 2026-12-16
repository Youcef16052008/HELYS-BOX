import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_DZ_STAMP_DUTY_BRACKETS,
  assertPaymentReferenceIfRequired,
  computeStampDutyMinor,
  computeTouristTaxMinor,
  resolveEffectiveVatBps,
  splitTtcToHtAndTaxMinor,
} from '../../core/fiscal/dz-fiscal.ts';
import type { StampDutyBracket } from '../../core/fiscal/dz-fiscal.ts';
import {
  computeTaxMinor,
  evaluateReceptionSecurityGate,
  resolveTargetWindowNo,
  verifyManagerPin,
} from '../../core/ledger/accounting.ts';
import type {
  TransactionCategory,
  UserRole,
} from '../../core/ledger/types.ts';
import {
  getCurrentBusinessDate,
  getPropertyFiscalContext,
  hasColumn,
  hasTable,
  insertAuditLog,
  resolveReservationPropertyId,
  withTransaction,
} from '../inventory/db-tx.ts';
import {
  appendChainedLedgerEntry,
  getTodayUserCashoutMinor,
  insertManagerNotification,
  loadSecurityPolicyWithHash,
} from './ledger-helpers.ts';
import {
  createRoutingRule,
  getFolioSummary,
  listRoutingRules,
  loadFolioWindows,
  loadReservationFolio,
} from './folio-query-service.ts';

export { createRoutingRule, getFolioSummary, listRoutingRules };
export { postAdjustmentOrVoid } from './folio-adjustment-service.ts';

function resolveVatTxCodeId(
  db: DatabaseSync,
  effectiveTaxBps: number,
  explicitTaxCodeId?: number
): number | null {
  if (explicitTaxCodeId !== undefined) return explicitTaxCodeId;
  const preferredCode =
    effectiveTaxBps === 900 ? 'TVA9' : effectiveTaxBps === 1900 ? 'TVA19' : null;
  if (preferredCode) {
    const exact = db
      .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = ? AND category = 'TAX' LIMIT 1`)
      .get(preferredCode) as { id: number } | undefined;
    if (exact) return exact.id;
  }
  const fallback = db
    .prepare(`SELECT id FROM transaction_codes WHERE category = 'TAX' ORDER BY id ASC LIMIT 1`)
    .get() as { id: number } | undefined;
  return fallback?.id ?? null;
}

function loadActiveStampDutyBrackets(db: DatabaseSync): readonly StampDutyBracket[] {
  if (!hasTable(db, 'stamp_duty_brackets')) return DEFAULT_DZ_STAMP_DUTY_BRACKETS;
  const rows = db
    .prepare(
      `SELECT id, effective_from, min_amount_minor, max_amount_minor, rate_bps,
              min_duty_minor, max_duty_minor, is_active
       FROM stamp_duty_brackets
       WHERE is_active = 1
       ORDER BY min_amount_minor ASC`
    )
    .all() as Array<{
    id: number;
    effective_from: string;
    min_amount_minor: number;
    max_amount_minor: number | null;
    rate_bps: number;
    min_duty_minor: number;
    max_duty_minor: number | null;
    is_active: number;
  }>;
  if (rows.length === 0) return DEFAULT_DZ_STAMP_DUTY_BRACKETS;
  return rows.map((r) => ({
    id: r.id,
    effectiveFrom: r.effective_from,
    minAmountMinor: r.min_amount_minor,
    maxAmountMinor: r.max_amount_minor,
    rateBps: r.rate_bps,
    minDutyMinor: r.min_duty_minor,
    maxDutyMinor: r.max_duty_minor,
    isActive: r.is_active === 1,
  }));
}

function ensureLocalFolioAndWindow1(
  db: DatabaseSync,
  reservationId: number,
  guestProfileId: number,
  propertyId: number
): void {
  let folio = db.prepare(`SELECT id FROM folios WHERE reservation_id = ?`).get(reservationId) as
    | { id: number }
    | undefined;
  if (!folio) {
    const hasProp = hasColumn(db, 'folios', 'property_id');
    const ins = hasProp
      ? db
          .prepare(`INSERT INTO folios (property_id, reservation_id, status) VALUES (?, ?, 'OPEN')`)
          .run(propertyId, reservationId)
      : db.prepare(`INSERT INTO folios (reservation_id, status) VALUES (?, 'OPEN')`).run(reservationId);
    folio = { id: Number(ins.lastInsertRowid) };
  }
  const win1 = db
    .prepare(`SELECT id FROM folio_windows WHERE folio_id = ? AND window_no = 1`)
    .get(folio.id) as { id: number } | undefined;
  if (!win1) {
    db.prepare(`INSERT INTO folio_windows (folio_id, window_no, payer_profile_id) VALUES (?, 1, ?)`).run(
      folio.id,
      guestProfileId
    );
  }
}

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
    if (tc.category !== 'CHARGE' && tc.category !== 'TAX') {
      throw new Error(`INVALID_TX_CATEGORY: postCharge requiert une categorie CHARGE ou TAX (${tc.category}).`);
    }

    if (folio.no_post_flag === 1 && !input.allowWhenNoPost && tc.is_system_only !== 1) {
      throw new Error(
        'NO_POST_FLAG_ACTIVE: prestations extras bloquees (no_post_flag = true) — exigez un encaissement immediat ou un acompte.'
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

    const grossInputMinor = input.amountMinor * quantity;
    const discountPct = input.discountPct ?? 0;
    const netInputMinor =
      discountPct > 0
        ? Math.round((grossInputMinor * (100 - discountPct)) / 100)
        : grossInputMinor;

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

export function postPaymentOrDeposit(
  db: DatabaseSync,
  input: {
    readonly reservationId: number;
    readonly transactionCodeId: number;
    readonly entryType: 'PAYMENT' | 'DEPOSIT';
    /** Always positive principal amount; stored negative (-principal - stampDuty) for client receipt, or positive if isRefund=true. */
    readonly amountMinor: number;
    readonly windowNo?: 1 | 2;
    readonly isCashMovement?: boolean;
    readonly isRefund?: boolean;
    readonly applyStampDuty?: boolean;
    readonly reference?: string | null;
    readonly managerPin?: string;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
  }
) {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new Error('INVALID_AMOUNT_MINOR: le montant doit etre un entier > 0 en centimes.');
  }

  return withTransaction(db, () => {
    const propertyId = resolveReservationPropertyId(db, input.reservationId);
    const businessDate = getCurrentBusinessDate(db, propertyId);
    const folio = loadReservationFolio(db, input.reservationId);
    const hasCsProp = hasColumn(db, 'cashier_sessions', 'property_id');

    const session = (
      hasCsProp
        ? db
            .prepare(
              `SELECT id, expected_drop_minor FROM cashier_sessions
               WHERE property_id = ? AND user_id = ? AND status = 'OPEN'`
            )
            .get(propertyId, input.actorUserId)
        : db
            .prepare(`SELECT id, expected_drop_minor FROM cashier_sessions WHERE user_id = ? AND status = 'OPEN'`)
            .get(input.actorUserId)
    ) as { id: number; expected_drop_minor: number } | undefined;

    if (!session) {
      throw new Error('CASHIER_SESSION_REQUIRED: aucune session de caisse ouverte pour cet utilisateur.');
    }

    const tc = db
      .prepare(`SELECT id, code, category FROM transaction_codes WHERE id = ?`)
      .get(input.transactionCodeId) as { id: number; code: string; category: TransactionCategory } | undefined;
    if (!tc) throw new Error(`TX_CODE_NOT_FOUND: code transaction ${input.transactionCodeId} introuvable.`);

    // Règle R4 (Spec v1.1) : référence obligatoire sur Chèque et Virement bancaire
    assertPaymentReferenceIfRequired(tc.code, input.reference);

    const isRefund = input.isRefund === true || tc.category === 'REFUND';
    if (isRefund) {
      const { policy, managerPinHash } = loadSecurityPolicyWithHash(db, propertyId);
      const todayCashout = getTodayUserCashoutMinor(db, input.actorUserId, businessDate, propertyId);
      const gate = evaluateReceptionSecurityGate({
        role: input.actorRole,
        policy,
        cashoutMinor: input.amountMinor,
        todayCashoutMinor: todayCashout,
        managerPinVerified: verifyManagerPin(input.managerPin, managerPinHash),
      });
      if (gate.requiresOverrideNotification) {
        insertManagerNotification(db, {
          propertyId,
          eventType: 'VOID_ENTRY',
          severity: 'WARNING',
          actorUserId: input.actorUserId,
          entityType: 'cashier_sessions',
          entityId: session.id,
          message: gate.overrideReason ?? `Sortie caisse exceptionnelle de ${input.amountMinor} centimes.`,
        });
      }
    }

    const windows = loadFolioWindows(db, folio.folio_id);
    const windowNo = input.windowNo ?? 1;
    const targetWindow = windows.find((w) => w.window_no === windowNo);
    if (!targetWindow) throw new Error(`FOLIO_WINDOW_NOT_FOUND: fenetre ${windowNo} introuvable.`);

    const upperCode = tc.code.toUpperCase();
    const isNonCashCode =
      upperCode === 'CARD' ||
      upperCode === 'CHEQUE' ||
      upperCode === 'CHECK' ||
      upperCode === 'BANK_TRANSFER' ||
      upperCode === 'VIREMENT' ||
      upperCode === 'TRANSFER';
    const isCash = input.isCashMovement ?? !isNonCashCode;

    let stampDutyMinor = 0;
    let stampDutyEntryId: number | null = null;
    let timbreTxId: number | null = null;

    if (input.applyStampDuty && isCash && !isRefund) {
      const brackets = loadActiveStampDutyBrackets(db);
      const stampMethod = upperCode === 'DEP' ? 'CASH' : tc.code;
      const computed = computeStampDutyMinor(input.amountMinor, brackets, stampMethod);
      const timbreTx = db
        .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'TIMBRE' LIMIT 1`)
        .get() as { id: number } | undefined;
      if (computed > 0 && timbreTx) {
        stampDutyMinor = computed;
        timbreTxId = timbreTx.id;
      }
    }

    // Encaissement non circulaire : le timbre s'ajoute au total espèces encaissé (principal + timbre)
    // de sorte que le solde du folio atteigne exactement 0 DA si le principal correspond au dû.
    const totalCashCollectedMinor = isCash && !isRefund ? input.amountMinor + stampDutyMinor : 0;
    const signedAmountMinor = isRefund ? input.amountMinor : -(input.amountMinor + stampDutyMinor);

    const appended = appendChainedLedgerEntry(db, {
      propertyId,
      businessDate,
      folioWindowId: targetWindow.id,
      transactionCodeId: tc.id,
      cashierSessionId: session.id,
      agentUserId: input.actorUserId,
      counterpartyProfileId: targetWindow.payer_profile_id,
      entryType: input.entryType,
      amountMinor: signedAmountMinor,
      reference: input.reference ?? null,
    });

    if (stampDutyMinor > 0 && timbreTxId !== null) {
      const timbreAppended = appendChainedLedgerEntry(db, {
        propertyId,
        businessDate,
        folioWindowId: targetWindow.id,
        transactionCodeId: timbreTxId,
        cashierSessionId: session.id,
        agentUserId: input.actorUserId,
        counterpartyProfileId: targetWindow.payer_profile_id,
        entryType: 'POSTING',
        amountMinor: stampDutyMinor,
        quantity: 1,
        reference: `TIMBRE:${input.reference ?? businessDate}`,
        parentEntryId: appended.id,
      });
      stampDutyEntryId = timbreAppended.id;
    }

    if (isCash) {
      const cashDelta = isRefund ? -input.amountMinor : totalCashCollectedMinor;
      db.prepare(`UPDATE cashier_sessions SET expected_drop_minor = expected_drop_minor + ? WHERE id = ?`).run(
        cashDelta,
        session.id
      );
    }

    if (input.entryType === 'DEPOSIT' && !isRefund && folio.no_post_flag === 1) {
      db.prepare(`UPDATE reservations SET no_post_flag = 0 WHERE id = ?`).run(folio.reservation_id);
    }

    insertAuditLog(db, {
      propertyId,
      entityType: 'ledger_entries',
      entityId: appended.id,
      action: isRefund ? 'LEDGER_REFUND' : `LEDGER_${input.entryType}`,
      userId: input.actorUserId,
      payload: {
        reservationId: input.reservationId,
        cashierSessionId: session.id,
        windowNo,
        principalMinor: input.amountMinor,
        amountMinor: signedAmountMinor,
        stampDutyMinor,
        stampDutyEntryId,
        totalCashCollectedMinor,
        chainSeq: appended.chainSeq,
      },
    });

    return {
      ...appended,
      windowNo,
      amountMinor: signedAmountMinor,
      principalMinor: input.amountMinor,
      cashierSessionId: session.id,
      stampDutyMinor,
      stampDutyEntryId,
      totalCashCollectedMinor,
    };
  });
}

export function postStayChargesUpfront(
  db: DatabaseSync,
  input: {
    readonly reservationId: number;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
  }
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
      | {
          id: number;
          property_id?: number;
          guest_profile_id: number;
          confirmation_no: string;
          status: string;
          adults: number;
          is_day_use: number;
        }
      | undefined;

    if (!resv) {
      throw new Error(`RESERVATION_NOT_FOUND: reservation ${input.reservationId} introuvable.`);
    }
    if (resv.status !== 'CONFIRMED' && resv.status !== 'CHECKED_IN') {
      throw new Error(`INVALID_STATUS: impossible de poster les nuitees sur un dossier ${resv.status}.`);
    }

    const propertyId = resv.property_id ?? resolveReservationPropertyId(db, input.reservationId);
    const businessDate = getCurrentBusinessDate(db, propertyId);
    const fiscal = getPropertyFiscalContext(db, propertyId);

    ensureLocalFolioAndWindow1(db, input.reservationId, resv.guest_profile_id, propertyId);
    const folio = loadReservationFolio(db, input.reservationId);
    if (folio.folio_status !== 'OPEN') {
      throw new Error('FOLIO_SETTLED: impossible de poster sur un folio deja solde.');
    }

    const roomTx = db
      .prepare(
        `SELECT id, code, default_tax_bps FROM transaction_codes
         WHERE category = 'CHARGE'
         ORDER BY CASE WHEN UPPER(code) IN ('ROOM', 'CHB', 'HEB', '1000') THEN 0 ELSE 1 END, id ASC
         LIMIT 1`
      )
      .get() as { id: number; code: string; default_tax_bps: number } | undefined;
    if (!roomTx) {
      throw new Error('ROOM_TX_CODE_MISSING: aucun code transaction hebergement configure.');
    }

    const touristTx = db
      .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'TAXE_SEJOUR' AND category = 'TAX' LIMIT 1`)
      .get() as { id: number } | undefined;

    const nights = db
      .prepare(
        `SELECT id, stay_date, rate_minor
         FROM reservation_nights
         WHERE reservation_id = ? AND status IN ('RESERVED', 'IN_HOUSE')
         ORDER BY stay_date ASC`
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
      const stayRef = `STAY:ROOM:${night.stay_date}`;
      const naRef = `NA:ROOM:${night.stay_date}`;
      const alreadyRoom = db
        .prepare(
          `SELECT le.id
           FROM ledger_entries le
           JOIN folio_windows fw ON fw.id = le.folio_window_id
           WHERE fw.folio_id = ?
             AND le.reference IN (?, ?)
             AND NOT EXISTS (
               SELECT 1 FROM ledger_entries v WHERE v.parent_entry_id = le.id AND v.entry_type = 'VOID'
             )
           LIMIT 1`
        )
        .get(folio.folio_id, stayRef, naRef);

      const targetNo = resolveTargetWindowNo({
        routingRules: rules,
        transactionCodeId: roomTx.id,
        businessDate: night.stay_date,
        hasWindow2: windows.some((w) => w.window_no === 2),
      });
      const targetWin = windows.find((w) => w.window_no === targetNo) ?? windows[0];

      if (!alreadyRoom && night.rate_minor > 0) {
        const roomEntry = appendChainedLedgerEntry(db, {
          propertyId,
          businessDate,
          folioWindowId: targetWin.id,
          transactionCodeId: roomTx.id,
          agentUserId: input.actorUserId,
          counterpartyProfileId: targetWin.payer_profile_id,
          entryType: 'POSTING',
          amountMinor: night.rate_minor,
          quantity: 1,
          reference: stayRef,
          supplement: `Nuitee ${night.stay_date} (${resv.confirmation_no})`,
        });
        nightsPostedCount += 1;
        roomRevenueMinor += night.rate_minor;

        if (effectiveBps > 0 && vatTxId !== null) {
          const taxMinor = computeTaxMinor(night.rate_minor, effectiveBps);
          if (taxMinor > 0) {
            appendChainedLedgerEntry(db, {
              propertyId,
              businessDate,
              folioWindowId: targetWin.id,
              transactionCodeId: vatTxId,
              agentUserId: input.actorUserId,
              counterpartyProfileId: targetWin.payer_profile_id,
              entryType: 'POSTING',
              amountMinor: taxMinor,
              quantity: 1,
              reference: `STAY:TAX:${night.stay_date}`,
              parentEntryId: roomEntry.id,
            });
            roomTaxMinor += taxMinor;
          }
        }
      }

      if (resv.is_day_use === 0 && touristTx && fiscal.touristTaxMinor > 0 && resv.adults > 0) {
        const stayTtRef = `STAY:TOURIST_TAX:${night.stay_date}`;
        const naTtRef = `NA:TOURIST_TAX:${night.stay_date}`;
        const alreadyTt = db
          .prepare(
            `SELECT le.id
             FROM ledger_entries le
             JOIN folio_windows fw ON fw.id = le.folio_window_id
             WHERE fw.folio_id = ?
               AND le.reference IN (?, ?)
               AND NOT EXISTS (
                 SELECT 1 FROM ledger_entries v WHERE v.parent_entry_id = le.id AND v.entry_type = 'VOID'
               )
             LIMIT 1`
          )
          .get(folio.folio_id, stayTtRef, naTtRef);

        if (!alreadyTt) {
          const ttMinor = computeTouristTaxMinor(resv.adults, 1, fiscal.touristTaxMinor);
          if (ttMinor > 0) {
            appendChainedLedgerEntry(db, {
              propertyId,
              businessDate,
              folioWindowId: targetWin.id,
              transactionCodeId: touristTx.id,
              agentUserId: input.actorUserId,
              counterpartyProfileId: targetWin.payer_profile_id,
              entryType: 'POSTING',
              amountMinor: ttMinor,
              quantity: resv.adults,
              reference: stayTtRef,
              supplement: `Taxe de sejour ${night.stay_date} (${resv.adults} ad.)`,
            });
            touristTaxMinor += ttMinor;
          }
        }
      }
    }

    if (nightsPostedCount > 0 || touristTaxMinor > 0) {
      insertAuditLog(db, {
        propertyId,
        entityType: 'reservations',
        entityId: input.reservationId,
        action: 'STAY_CHARGES_UPFRONT_POSTED',
        userId: input.actorUserId,
        payload: {
          nightsPostedCount,
          roomRevenueMinor,
          roomTaxMinor,
          touristTaxMinor,
        },
      });
    }

    return {
      nightsPostedCount,
      roomRevenueMinor,
      roomTaxMinor,
      touristTaxMinor,
      totalPostedMinor: roomRevenueMinor + roomTaxMinor + touristTaxMinor,
    };
  });
}
