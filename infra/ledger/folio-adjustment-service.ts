import type { DatabaseSync } from 'node:sqlite';
import { verifyManagerPin } from '../../core/ledger/accounting.ts';
import type { LedgerEntryType, UserRole } from '../../core/ledger/types.ts';
import {
  getCurrentBusinessDate,
  hasColumn,
  insertAuditLog,
  resolveFolioWindowPropertyId,
  withTransaction,
} from '../inventory/db-tx.ts';
import {
  appendChainedLedgerEntry,
  insertManagerNotification,
  loadSecurityPolicyWithHash,
} from './ledger-helpers.ts';
import { isCashTransactionCode } from './cash-code.ts';

export function postAdjustmentOrVoid(
  db: DatabaseSync,
  input: {
    readonly parentEntryId: number;
    readonly entryType: 'ADJUSTMENT' | 'VOID';
    readonly transactionCodeId: number;
    /** Optional for VOID (defaults to exact opposite of parent). Required non-zero integer for ADJUSTMENT. */
    readonly amountMinor?: number;
    readonly reasonCode: string;
    readonly managerPin?: string;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
  }
) {
  const reasonCode = input.reasonCode.trim();
  if (!reasonCode) {
    throw new Error('REASON_CODE_REQUIRED: reason_code obligatoire pour ADJUSTMENT ou VOID.');
  }

  return withTransaction(db, () => {
    const parent = db
      .prepare(
        `SELECT id, folio_window_id, counterparty_profile_id, cashier_session_id,
                transaction_code_id, amount_minor, entry_type
         FROM ledger_entries WHERE id = ?`
      )
      .get(input.parentEntryId) as
      | {
          id: number;
          folio_window_id: number;
          counterparty_profile_id: number;
          cashier_session_id: number | null;
          transaction_code_id: number;
          amount_minor: number;
          entry_type: LedgerEntryType;
        }
      | undefined;

    if (!parent) throw new Error(`PARENT_ENTRY_NOT_FOUND: ecriture parente ${input.parentEntryId} introuvable.`);

    const propertyId = resolveFolioWindowPropertyId(db, parent.folio_window_id);
    const businessDate = getCurrentBusinessDate(db, propertyId);

    if (input.entryType === 'VOID') {
      const alreadyVoided = db
        .prepare(`SELECT id FROM ledger_entries WHERE parent_entry_id = ? AND entry_type = 'VOID' LIMIT 1`)
        .get(parent.id);
      if (alreadyVoided) throw new Error('ALREADY_VOIDED: cette ecriture a deja ete annulee (VOID).');
    }

    const amountMinor =
      input.entryType === 'VOID' ? -parent.amount_minor : (input.amountMinor ?? 0);
    if (!Number.isSafeInteger(amountMinor) || amountMinor === 0) {
      throw new Error('INVALID_AMOUNT_MINOR: montant non nul requis pour ADJUSTMENT.');
    }

    if (input.actorRole === 'RECEPTION') {
      const { managerPinHash } = loadSecurityPolicyWithHash(db, propertyId);
      if (!verifyManagerPin(input.managerPin, managerPinHash)) {
        throw new Error(
          `MANAGER_PIN_REQUIRED: X-Manager-PIN requis pour toute operation ${input.entryType} en reception.`
        );
      }
    }

    let targetCashierSessionId: number | null = parent.cashier_session_id;
    let shouldAdjustCashDrawer = false;

    if (
      input.entryType === 'VOID' &&
      (parent.entry_type === 'PAYMENT' ||
        parent.entry_type === 'DEPOSIT' ||
        String(parent.entry_type) === 'REFUND')
    ) {
      const tcRow = db
        .prepare(`SELECT code FROM transaction_codes WHERE id = ?`)
        .get(parent.transaction_code_id) as { code: string } | undefined;
      if (isCashTransactionCode(tcRow?.code)) {
        shouldAdjustCashDrawer = true;
        const origSession =
          parent.cashier_session_id !== null
            ? (db
                .prepare(`SELECT id, status FROM cashier_sessions WHERE id = ?`)
                .get(parent.cashier_session_id) as { id: number; status: string } | undefined)
            : undefined;

        if (origSession && origSession.status === 'OPEN') {
          targetCashierSessionId = origSession.id;
        } else {
          // Ne JAMAIS muter une session CLOSED ou AUTO_CLOSED : imputer sur la session OPEN courante.
          const hasCsProp = hasColumn(db, 'cashier_sessions', 'property_id');
          const currentOpen = (
            hasCsProp
              ? db
                  .prepare(
                    `SELECT id FROM cashier_sessions WHERE property_id = ? AND user_id = ? AND status = 'OPEN'`
                  )
                  .get(propertyId, input.actorUserId)
              : db
                  .prepare(`SELECT id FROM cashier_sessions WHERE user_id = ? AND status = 'OPEN'`)
                  .get(input.actorUserId)
          ) as { id: number } | undefined;
          if (!currentOpen) {
            throw new Error(
              'CASHIER_SESSION_REQUIRED: session d origine fermee — une session de caisse OPEN est requise pour effectuer ce VOID especes.'
            );
          }
          targetCashierSessionId = currentOpen.id;
        }
      }
    }

    const appended = appendChainedLedgerEntry(db, {
      propertyId,
      businessDate,
      folioWindowId: parent.folio_window_id,
      // Un VOID doit conserver le code de l'ecriture originale : changer de code
      // desequilibre HT/TVA/CA et rend la reconciliation impossible.
      transactionCodeId:
        input.entryType === 'VOID' ? parent.transaction_code_id : input.transactionCodeId,
      cashierSessionId: targetCashierSessionId,
      agentUserId: input.actorUserId,
      counterpartyProfileId: parent.counterparty_profile_id,
      entryType: input.entryType,
      amountMinor,
      reasonCode,
      parentEntryId: parent.id,
    });

    const cascadedVoidEntryIds: number[] = [];
    let cashierDrawerAdjusted = false;

    if (input.entryType === 'VOID') {
      const children = db
        .prepare(
          `SELECT c.id, c.folio_window_id, c.counterparty_profile_id, c.cashier_session_id, c.amount_minor, c.transaction_code_id
           FROM ledger_entries c
           WHERE c.parent_entry_id = ?
             AND c.id != ?
             AND c.entry_type != 'VOID'
             AND NOT EXISTS (
               SELECT 1 FROM ledger_entries v
               WHERE v.parent_entry_id = c.id AND v.entry_type = 'VOID'
             )
           ORDER BY c.id ASC`
        )
        .all(parent.id, parent.id) as Array<{
          id: number;
          folio_window_id: number;
          counterparty_profile_id: number;
          cashier_session_id: number | null;
          amount_minor: number;
          transaction_code_id: number;
        }>;

      for (const child of children) {
        if (child.amount_minor === 0) continue;
        const childVoid = appendChainedLedgerEntry(db, {
          propertyId,
          businessDate,
          folioWindowId: child.folio_window_id,
          transactionCodeId: child.transaction_code_id,
          cashierSessionId: child.cashier_session_id,
          agentUserId: input.actorUserId,
          counterpartyProfileId: child.counterparty_profile_id,
          entryType: 'VOID',
          amountMinor: -child.amount_minor,
          reasonCode: `${reasonCode} (cascade #${parent.id})`,
          parentEntryId: child.id,
        });
        cascadedVoidEntryIds.push(childVoid.id);
      }

      if (shouldAdjustCashDrawer && targetCashierSessionId !== null) {
        // PAYMENT/DEPOSIT ont parent.amount_minor < 0 -> annuler diminue expected_drop_minor.
        // REFUND a parent.amount_minor > 0 -> annuler ré-augmente expected_drop_minor.
        db.prepare(
          `UPDATE cashier_sessions SET expected_drop_minor = expected_drop_minor + ? WHERE id = ?`
        ).run(parent.amount_minor, targetCashierSessionId);
        cashierDrawerAdjusted = true;
      }
    }

    insertManagerNotification(db, {
      propertyId,
      eventType: 'VOID_ENTRY',
      severity: input.entryType === 'VOID' ? 'WARNING' : 'INFO',
      actorUserId: input.actorUserId,
      entityType: 'ledger_entries',
      entityId: appended.id,
      message: `${input.entryType} sur ecriture #${parent.id} (${amountMinor} centimes) — motif: ${reasonCode}.`,
    });

    insertAuditLog(db, {
      propertyId,
      entityType: 'ledger_entries',
      entityId: appended.id,
      action: `LEDGER_${input.entryType}`,
      userId: input.actorUserId,
      payload: {
        parentEntryId: parent.id,
        amountMinor,
        reasonCode,
        cascadedVoidEntryIds,
        cashierDrawerAdjusted,
        chainSeq: appended.chainSeq,
      },
    });

    return {
      ...appended,
      amountMinor,
      parentEntryId: parent.id,
      reasonCode,
      cascadedVoidEntryIds,
      cashierDrawerAdjusted,
    };
  });
}
