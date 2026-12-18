import type { DatabaseSync } from 'node:sqlite';
import { computeLedgerEntryHash } from '../../core/ledger/accounting.ts';
import type {
  LedgerChainAuditResult,
  LedgerEntryType,
  NotificationEventType,
  NotificationSeverity,
  SecurityPolicyRecord,
} from '../../core/ledger/types.ts';
import { hasColumn, resolveFolioWindowPropertyId } from '../inventory/db-tx.ts';

export interface AppendLedgerEntryParams {
  readonly propertyId?: number;
  readonly businessDate: string;
  readonly folioWindowId: number;
  readonly transactionCodeId: number;
  readonly cashierSessionId?: number | null;
  readonly agentUserId: number;
  readonly counterpartyProfileId: number;
  readonly entryType: LedgerEntryType;
  readonly amountMinor: number;
  readonly quantity?: number;
  readonly reference?: string | null;
  readonly supplement?: string | null;
  readonly reasonCode?: string | null;
  readonly parentEntryId?: number | null;
  readonly isNightAuditAuto?: boolean;
}

export interface AppendedLedgerEntry {
  readonly id: number;
  readonly propertyId: number;
  readonly chainSeq: number;
  readonly prevHash: string | null;
  readonly entryHash: string;
}

/**
 * Insère une écriture strictement append-only dans `ledger_entries` avec chaînage SHA-256
 * isolé par établissement (`property_id`). Doit être appelé dans `BEGIN IMMEDIATE`.
 */
export function appendChainedLedgerEntry(
  db: DatabaseSync,
  input: AppendLedgerEntryParams
): AppendedLedgerEntry {
  const hasProp = hasColumn(db, 'ledger_entries', 'property_id');
  const propertyId = input.propertyId ?? resolveFolioWindowPropertyId(db, input.folioWindowId);

  const last = (
    hasProp
      ? db
          .prepare(
            `SELECT chain_seq, entry_hash
             FROM ledger_entries
             WHERE property_id = ? AND chain_seq IS NOT NULL
             ORDER BY chain_seq DESC
             LIMIT 1`
          )
          .get(propertyId)
      : db
          .prepare(
            `SELECT chain_seq, entry_hash
             FROM ledger_entries
             WHERE chain_seq IS NOT NULL
             ORDER BY chain_seq DESC
             LIMIT 1`
          )
          .get()
  ) as { chain_seq: number; entry_hash: string } | undefined;

  const chainSeq = last ? last.chain_seq + 1 : 1;
  const prevHash = last ? last.entry_hash : null;
  const quantity = input.quantity ?? 1;

  const entryHash = computeLedgerEntryHash({
    chainSeq,
    prevHash,
    businessDate: input.businessDate,
    folioWindowId: input.folioWindowId,
    transactionCodeId: input.transactionCodeId,
    agentUserId: input.agentUserId,
    counterpartyProfileId: input.counterpartyProfileId,
    entryType: input.entryType,
    amountMinor: input.amountMinor,
    quantity,
    reference: input.reference ?? null,
    reasonCode: input.reasonCode ?? null,
    parentEntryId: input.parentEntryId ?? null,
  });

  const inserted = db
    .prepare(
      `INSERT INTO ledger_entries (
         ${hasProp ? 'property_id, ' : ''}business_date, folio_window_id, transaction_code_id, cashier_session_id,
         agent_user_id, counterparty_profile_id, entry_type, amount_minor, quantity,
         reference, supplement, reason_code, parent_entry_id, is_night_audit_auto,
         chain_seq, prev_hash, entry_hash
       ) VALUES (${hasProp ? '?, ' : ''}?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      ...(hasProp ? [propertyId] : []),
      input.businessDate,
      input.folioWindowId,
      input.transactionCodeId,
      input.cashierSessionId ?? null,
      input.agentUserId,
      input.counterpartyProfileId,
      input.entryType,
      input.amountMinor,
      quantity,
      input.reference ?? null,
      input.supplement ?? null,
      input.reasonCode ?? null,
      input.parentEntryId ?? null,
      input.isNightAuditAuto ? 1 : 0,
      chainSeq,
      prevHash,
      entryHash
    );

  return {
    id: Number(inserted.lastInsertRowid),
    propertyId,
    chainSeq,
    prevHash,
    entryHash,
  };
}

export function verifyLedgerChain(db: DatabaseSync, propertyId = 1): LedgerChainAuditResult {
  const hasProp = hasColumn(db, 'ledger_entries', 'property_id');
  const rows = (
    hasProp
      ? db
          .prepare(
            `SELECT chain_seq, prev_hash, entry_hash, business_date, folio_window_id,
                    transaction_code_id, agent_user_id, counterparty_profile_id,
                    entry_type, amount_minor, quantity, reference, reason_code, parent_entry_id
             FROM ledger_entries
             WHERE property_id = ? AND chain_seq IS NOT NULL
             ORDER BY chain_seq ASC`
          )
          .all(propertyId)
      : db
          .prepare(
            `SELECT chain_seq, prev_hash, entry_hash, business_date, folio_window_id,
                    transaction_code_id, agent_user_id, counterparty_profile_id,
                    entry_type, amount_minor, quantity, reference, reason_code, parent_entry_id
             FROM ledger_entries
             WHERE chain_seq IS NOT NULL
             ORDER BY chain_seq ASC`
          )
          .all()
  ) as Array<{
    chain_seq: number;
    prev_hash: string | null;
    entry_hash: string | null;
    business_date: string;
    folio_window_id: number;
    transaction_code_id: number;
    agent_user_id: number;
    counterparty_profile_id: number;
    entry_type: LedgerEntryType;
    amount_minor: number;
    quantity: number;
    reference: string | null;
    reason_code: string | null;
    parent_entry_id: number | null;
  }>;

  const unchainedRow = (
    hasProp
      ? db
          .prepare(`SELECT COUNT(*) AS cnt FROM ledger_entries WHERE property_id = ? AND chain_seq IS NULL`)
          .get(propertyId)
      : db.prepare(`SELECT COUNT(*) AS cnt FROM ledger_entries WHERE chain_seq IS NULL`).get()
  ) as { cnt: number };
  const unchainedCount = Number(unchainedRow.cnt);
  if (unchainedCount > 0) {
    // HB-021: exclure silencieusement les écritures non chaînées produisait
    // valid:true avec checkedCount:0. Une base incomplète ne doit jamais être certifiée.
    return {
      valid: false,
      checkedCount: 0,
      lastSeq: 0,
      lastHash: null,
      brokenAtSeq: null,
      unchainedCount,
      error: `${unchainedCount} entrée(s) de ledger non chaînée(s) : la chaîne ne peut pas être certifiée.`,
    };
  }

  let expectedSeq = 1;
  let expectedPrev: string | null = null;

  for (const row of rows) {
    if (row.chain_seq !== expectedSeq || (row.prev_hash ?? null) !== expectedPrev) {
      return {
        valid: false,
        checkedCount: expectedSeq - 1,
        lastSeq: expectedSeq - 1,
        lastHash: expectedPrev,
        brokenAtSeq: row.chain_seq,
        unchainedCount: 0,
        error: `Rupture de sequence ou de chainage au rang ${row.chain_seq}.`,
      };
    }

    const recomputed = computeLedgerEntryHash({
      chainSeq: row.chain_seq,
      prevHash: row.prev_hash,
      businessDate: row.business_date,
      folioWindowId: row.folio_window_id,
      transactionCodeId: row.transaction_code_id,
      agentUserId: row.agent_user_id,
      counterpartyProfileId: row.counterparty_profile_id,
      entryType: row.entry_type,
      amountMinor: row.amount_minor,
      quantity: row.quantity,
      reference: row.reference,
      reasonCode: row.reason_code,
      parentEntryId: row.parent_entry_id,
    });

    if (row.entry_hash !== recomputed) {
      return {
        valid: false,
        checkedCount: expectedSeq - 1,
        lastSeq: expectedSeq - 1,
        lastHash: expectedPrev,
        brokenAtSeq: row.chain_seq,
        unchainedCount: 0,
        error: `Empreinte SHA-256 invalide au rang ${row.chain_seq}.`,
      };
    }

    expectedPrev = row.entry_hash;
    expectedSeq += 1;
  }

  return {
    valid: true,
    checkedCount: rows.length,
    lastSeq: rows.length,
    lastHash: expectedPrev,
    brokenAtSeq: null,
    unchainedCount: 0,
    error: null,
  };
}

export function loadSecurityPolicyWithHash(
  db: DatabaseSync,
  propertyId = 1
): {
  readonly policy: SecurityPolicyRecord;
  readonly managerPinHash: string | null;
} {
  const hasProp = hasColumn(db, 'hotel_security_policy', 'property_id');
  const row = (
    hasProp
      ? db
          .prepare(
            `SELECT manager_pin_hash, reception_max_discount_pct, reception_max_cashout_minor,
                    reception_daily_cashout_limit_minor, blind_cashier_closing
             FROM hotel_security_policy WHERE property_id = ?`
          )
          .get(propertyId)
      : db
          .prepare(
            `SELECT manager_pin_hash, reception_max_discount_pct, reception_max_cashout_minor,
                    reception_daily_cashout_limit_minor, blind_cashier_closing
             FROM hotel_security_policy WHERE id = 1`
          )
          .get()
  ) as
    | {
        manager_pin_hash: string | null;
        reception_max_discount_pct: number;
        reception_max_cashout_minor: number;
        reception_daily_cashout_limit_minor: number;
        blind_cashier_closing: number;
      }
    | undefined;

  if (!row) {
    return {
      managerPinHash: null,
      policy: {
        hasManagerPin: false,
        receptionMaxDiscountPct: 0,
        receptionMaxCashoutMinor: 200_000,
        receptionDailyCashoutLimitMinor: 500_000,
        blindCashierClosing: true,
      },
    };
  }

  return {
    managerPinHash: row.manager_pin_hash,
    policy: {
      hasManagerPin: Boolean(row.manager_pin_hash),
      receptionMaxDiscountPct: row.reception_max_discount_pct,
      receptionMaxCashoutMinor: row.reception_max_cashout_minor,
      receptionDailyCashoutLimitMinor: row.reception_daily_cashout_limit_minor,
      blindCashierClosing: row.blind_cashier_closing === 1,
    },
  };
}

export function insertManagerNotification(
  db: DatabaseSync,
  params: {
    readonly propertyId?: number;
    readonly eventType: NotificationEventType;
    readonly severity: NotificationSeverity;
    readonly actorUserId: number;
    readonly entityType: string;
    readonly entityId: number;
    readonly message: string;
  }
): number {
  const hasProp = hasColumn(db, 'manager_notifications', 'property_id');
  const res = hasProp
    ? db
        .prepare(
          `INSERT INTO manager_notifications (property_id, event_type, severity, actor_user_id, entity_type, entity_id, message)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          params.propertyId ?? 1,
          params.eventType,
          params.severity,
          params.actorUserId,
          params.entityType,
          params.entityId,
          params.message
        )
    : db
        .prepare(
          `INSERT INTO manager_notifications (event_type, severity, actor_user_id, entity_type, entity_id, message)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          params.eventType,
          params.severity,
          params.actorUserId,
          params.entityType,
          params.entityId,
          params.message
        );
  return Number(res.lastInsertRowid);
}

export function getTodayUserCashoutMinor(
  db: DatabaseSync,
  userId: number,
  businessDate: string,
  propertyId = 1
): number {
  const hasProp = hasColumn(db, 'ledger_entries', 'property_id');
  const row = (
    hasProp
      ? db
          .prepare(
            `SELECT COALESCE(SUM(le.amount_minor), 0) AS total
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE le.property_id = ?
               AND le.agent_user_id = ?
               AND le.business_date = ?
               AND le.entry_type IN ('PAYMENT', 'DEPOSIT')
               AND le.amount_minor > 0
               AND (
                 tc.category = 'REFUND'
                 OR (tc.category IN ('PAYMENT', 'DEPOSIT') AND UPPER(tc.code) NOT IN ('CARD', 'CHEQUE', 'CHECK', 'BANK_TRANSFER', 'VIREMENT', 'TRANSFER'))
               )`
          )
          .get(propertyId, userId, businessDate)
      : db
          .prepare(
            `SELECT COALESCE(SUM(le.amount_minor), 0) AS total
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE le.agent_user_id = ?
               AND le.business_date = ?
               AND le.entry_type IN ('PAYMENT', 'DEPOSIT')
               AND le.amount_minor > 0
               AND (
                 tc.category = 'REFUND'
                 OR (tc.category IN ('PAYMENT', 'DEPOSIT') AND UPPER(tc.code) NOT IN ('CARD', 'CHEQUE', 'CHECK', 'BANK_TRANSFER', 'VIREMENT', 'TRANSFER'))
               )`
          )
          .get(userId, businessDate)
  ) as { total: number };
  return row.total;
}
