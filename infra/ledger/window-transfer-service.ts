import type { DatabaseSync } from 'node:sqlite';
import {
  hasColumn,
  insertAuditLog,
  withTransaction,
} from '../inventory/db-tx.ts';
import { appendChainedLedgerEntry } from './ledger-helpers.ts';

export interface TransferEntryWindowInput {
  readonly entryId: number;
  readonly targetWindowNo: 1 | 2;
  readonly propertyId: number;
  readonly actorUserId: number;
  readonly reasonCode?: string;
}

export interface TransferEntryWindowResult {
  readonly sourceEntryId: number;
  readonly adjustmentEntryId: number;
  readonly repostedEntryId: number;
  readonly targetWindowId: number;
  readonly targetWindowNo: 1 | 2;
  readonly transferredChildCount: number;
}

export function transferEntryBetweenWindows(
  db: DatabaseSync,
  input: TransferEntryWindowInput
): TransferEntryWindowResult {
  if (input.targetWindowNo !== 1 && input.targetWindowNo !== 2) {
    throw new Error('INVALID_WINDOW_NO: targetWindowNo doit etre 1 ou 2.');
  }

  return withTransaction(db, () => {
    const hasProp = hasColumn(db, 'ledger_entries', 'property_id');
    const entry = db
      .prepare(
        `SELECT le.id, ${hasProp ? 'le.property_id, ' : ''}le.folio_window_id, le.transaction_code_id,
                le.entry_type, le.amount_minor, le.quantity, le.business_date,
                fw.folio_id, fw.window_no, fw.payer_profile_id,
                tc.category
         FROM ledger_entries le
         JOIN folio_windows fw ON fw.id = le.folio_window_id
         JOIN transaction_codes tc ON tc.id = le.transaction_code_id
         WHERE le.id = ?`
      )
      .get(input.entryId) as
      | {
          id: number;
          property_id?: number;
          folio_window_id: number;
          transaction_code_id: number;
          entry_type: string;
          amount_minor: number;
          quantity: number;
          business_date: string;
          folio_id: number;
          window_no: 1 | 2;
          payer_profile_id: number;
          category: string;
        }
      | undefined;

    if (!entry) {
      throw new Error(`LEDGER_ENTRY_NOT_FOUND: ecriture #${input.entryId} introuvable.`);
    }
    if (hasProp && (entry.property_id ?? 1) !== input.propertyId) {
      throw new Error('FORBIDDEN_PROPERTY_ACCESS: ecriture hors etablissement actif.');
    }
    if (entry.entry_type !== 'POSTING' || entry.amount_minor <= 0) {
      throw new Error('INVALID_TRANSFER_ENTRY: seuls les debits (POSTING > 0) sont transferables.');
    }
    if (entry.window_no === input.targetWindowNo) {
      throw new Error('SAME_WINDOW: l ecriture est deja sur cette fenetre.');
    }

    const alreadyVoided = db
      .prepare(`SELECT id FROM ledger_entries WHERE parent_entry_id = ? AND entry_type = 'VOID' LIMIT 1`)
      .get(entry.id) as { id: number } | undefined;
    if (alreadyVoided) {
      throw new Error('ALREADY_VOIDED: impossible de transferer une ecriture annulee.');
    }

    const targetWindow = db
      .prepare(`SELECT id, window_no, payer_profile_id FROM folio_windows WHERE folio_id = ? AND window_no = ?`)
      .get(entry.folio_id, input.targetWindowNo) as
      | { id: number; window_no: 1 | 2; payer_profile_id: number }
      | undefined;

    if (!targetWindow) {
      throw new Error(
        `TARGET_WINDOW_NOT_FOUND: fenetre ${input.targetWindowNo} absente sur ce folio (societe non liee).`
      );
    }

    const reason = (input.reasonCode ?? '').trim() || `Transfert F${entry.window_no} -> F${input.targetWindowNo}`;

    // 1. Contre-ecriture tracable sur la fenetre source
    const adj = appendChainedLedgerEntry(db, {
      propertyId: input.propertyId,
      businessDate: entry.business_date,
      folioWindowId: entry.folio_window_id,
      transactionCodeId: entry.transaction_code_id,
      agentUserId: input.actorUserId,
      counterpartyProfileId: entry.payer_profile_id,
      entryType: 'ADJUSTMENT',
      amountMinor: -entry.amount_minor,
      quantity: entry.quantity,
      reference: `XFER-OUT:F${input.targetWindowNo}:${entry.id}`,
      parentEntryId: entry.id,
      reasonCode: reason,
    });

    // 2. Re-imputation sur la fenetre cible
    const repost = appendChainedLedgerEntry(db, {
      propertyId: input.propertyId,
      businessDate: entry.business_date,
      folioWindowId: targetWindow.id,
      transactionCodeId: entry.transaction_code_id,
      agentUserId: input.actorUserId,
      counterpartyProfileId: targetWindow.payer_profile_id,
      entryType: 'POSTING',
      amountMinor: entry.amount_minor,
      quantity: entry.quantity,
      reference: `XFER-IN:F${entry.window_no}:${entry.id}`,
      reasonCode: reason,
    });

    // 3. Transfert des eventuelles taxes enfants non annulees
    const children = db
      .prepare(
        `SELECT c.id, c.transaction_code_id, c.amount_minor, c.quantity
         FROM ledger_entries c
         LEFT JOIN ledger_entries v ON v.parent_entry_id = c.id AND v.entry_type = 'VOID'
         WHERE c.parent_entry_id = ? AND c.entry_type = 'POSTING' AND v.id IS NULL`
      )
      .all(entry.id) as Array<{
      id: number;
      transaction_code_id: number;
      amount_minor: number;
      quantity: number;
    }>;

    for (const child of children) {
      appendChainedLedgerEntry(db, {
        propertyId: input.propertyId,
        businessDate: entry.business_date,
        folioWindowId: entry.folio_window_id,
        transactionCodeId: child.transaction_code_id,
        agentUserId: input.actorUserId,
        counterpartyProfileId: entry.payer_profile_id,
        entryType: 'ADJUSTMENT',
        amountMinor: -child.amount_minor,
        quantity: child.quantity,
        reference: `XFER-TAX-OUT:F${input.targetWindowNo}:${child.id}`,
        parentEntryId: child.id,
        reasonCode: reason,
      });
      appendChainedLedgerEntry(db, {
        propertyId: input.propertyId,
        businessDate: entry.business_date,
        folioWindowId: targetWindow.id,
        transactionCodeId: child.transaction_code_id,
        agentUserId: input.actorUserId,
        counterpartyProfileId: targetWindow.payer_profile_id,
        entryType: 'POSTING',
        amountMinor: child.amount_minor,
        quantity: child.quantity,
        reference: `XFER-TAX-IN:F${entry.window_no}:${child.id}`,
        parentEntryId: repost.id,
        reasonCode: reason,
      });
    }

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'ledger_entries',
      entityId: entry.id,
      action: 'WINDOW_TRANSFER',
      userId: input.actorUserId,
      payload: {
        fromWindowNo: entry.window_no,
        toWindowNo: input.targetWindowNo,
        adjustmentEntryId: adj.id,
        repostedEntryId: repost.id,
        transferredChildCount: children.length,
        reasonCode: reason,
      },
    });

    return {
      sourceEntryId: entry.id,
      adjustmentEntryId: adj.id,
      repostedEntryId: repost.id,
      targetWindowId: targetWindow.id,
      targetWindowNo: input.targetWindowNo,
      transferredChildCount: children.length,
    };
  });
}
