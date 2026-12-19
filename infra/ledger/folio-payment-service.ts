import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_DZ_STAMP_DUTY_BRACKETS,
  assertPaymentReferenceIfRequired,
  computeStampDutyMinor,
} from '../../core/fiscal/dz-fiscal.ts';
import type { StampDutyBracket } from '../../core/fiscal/dz-fiscal.ts';
import { extractFiscalActiveFlags } from '../../core/fiscal/feature-flags.ts';
import { loadPropertyFeatureFlags } from '../fiscal/property-flags-service.ts';
import { assertPaymentReferenceNotReplayed } from './payment-replay-shield.ts';
import { isCashTransactionCode } from './cash-code.ts';
import {
  evaluateReceptionSecurityGate,
  verifyManagerPin,
} from '../../core/ledger/accounting.ts';
import type { TransactionCategory, UserRole } from '../../core/ledger/types.ts';
import {
  getCurrentBusinessDate,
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
  loadFolioWindows,
  loadReservationFolio,
} from './folio-query-service.ts';

function loadActiveStampDutyBrackets(
  db: DatabaseSync,
  businessDate: string
): readonly StampDutyBracket[] {
  if (!hasTable(db, 'stamp_duty_brackets')) return DEFAULT_DZ_STAMP_DUTY_BRACKETS;
  const rows = db
    .prepare(
      `SELECT id, effective_from, min_amount_minor, max_amount_minor, rate_bps,
              min_duty_minor, max_duty_minor, is_active
       FROM stamp_duty_brackets
       WHERE is_active = 1 AND effective_from <= ?
       ORDER BY effective_from ASC, min_amount_minor ASC`
    )
    .all(businessDate) as Array<{
    id: number;
    effective_from: string;
    min_amount_minor: number;
    max_amount_minor: number | null;
    rate_bps: number;
    min_duty_minor: number;
    max_duty_minor: number | null;
    is_active: number;
  }>;
  if (rows.length === 0) return [];
  // Une tranche recurrentes ne remplace pas la precedente que si elle est plus recentre
  // (meme tranche de montant, nouvelle date d'application).
  const latestByMin = new Map<number, (typeof rows)[number]>();
  for (const row of rows) {
    const prev = latestByMin.get(row.min_amount_minor);
    if (!prev || row.effective_from >= prev.effective_from) latestByMin.set(row.min_amount_minor, row);
  }
  return [...latestByMin.values()]
    .sort((a, b) => a.min_amount_minor - b.min_amount_minor)
    .map((r) => ({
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

    // Seuls les codes d'encaissement/remboursement peuvent devenir un paiement.
    // Un code CHARGE/TAX poste ici crediterait le folio comme s'il etait paye.
    const paymentCategories = new Set<TransactionCategory>(['PAYMENT', 'DEPOSIT', 'REFUND']);
    if (!paymentCategories.has(tc.category)) {
      throw new Error(
        `INVALID_TX_CATEGORY: postPaymentOrDeposit n accepte que PAYMENT/DEPOSIT/REFUND (recu: ${tc.category}).`
      );
    }

    const isRefund = input.isRefund === true || tc.category === 'REFUND';

    // Un folio solde ne peut plus encaisser de nouveau paiement/depot.
    // Seuls les remboursements restent possibles, avec approbation manager en reception.
    if (folio.folio_status === 'SETTLED' && !isRefund) {
      throw new Error('FOLIO_SETTLED: folio deja solde, encaissement refuse.');
    }
    if (isRefund && input.actorRole === 'RECEPTION') {
      const { managerPinHash } = loadSecurityPolicyWithHash(db, propertyId);
      if (!verifyManagerPin(input.managerPin, managerPinHash)) {
        throw new Error('MANAGER_PIN_REQUIRED: X-Manager-PIN requis pour un remboursement en reception.');
      }
    }

    // Règle R4 (Spec v1.1) : référence obligatoire sur Chèque et Virement bancaire
    assertPaymentReferenceIfRequired(tc.code, input.reference);
    // Bouclier anti-rejeu (ID-411) : interdit la réutilisation d'une référence bancaire / CCP / BaridiMob
    if (!isRefund) {
      assertPaymentReferenceNotReplayed(db, {
        propertyId,
        paymentCodeOrMethod: tc.code,
        reference: input.reference,
      });
    }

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

    // Déduction stricte côté serveur : l'override client `isCashMovement` est ignoré.
    const isCash = isCashTransactionCode(tc.code);

    let stampDutyMinor = 0;
    let stampDutyEntryId: number | null = null;
    let timbreTxId: number | null = null;

    if (input.applyStampDuty && isCash && !isRefund) {
      const brackets = loadActiveStampDutyBrackets(db, businessDate);
      const stampMethod = isCash ? 'CASH' : 'NON_CASH';
      const propFlags = loadPropertyFeatureFlags(db, propertyId);
      const activeFlags = extractFiscalActiveFlags(propFlags, businessDate);
      const computed = computeStampDutyMinor(input.amountMinor, brackets, stampMethod, activeFlags);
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
