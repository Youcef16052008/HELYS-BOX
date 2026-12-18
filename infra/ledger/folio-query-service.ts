import type { DatabaseSync } from 'node:sqlite';
import { assertValidYmd } from '../../core/inventory/availability-and-pricing.ts';
import { computeBalanceMinor } from '../../core/ledger/accounting.ts';
import type {
  FolioSummary,
  FolioWindowSummary,
  LedgerEntryRecord,
  LedgerEntryType,
  RoutingRuleRecord,
} from '../../core/ledger/types.ts';
import { insertAuditLog, hasColumn, hasTable, withTransaction } from '../inventory/db-tx.ts';

export function loadReservationFolio(db: DatabaseSync, reservationId: number) {
  const row = db
    .prepare(
      `SELECT f.id AS folio_id, f.status AS folio_status, r.id AS reservation_id,
              r.confirmation_no, r.no_post_flag, r.payment_method
       FROM folios f
       JOIN reservations r ON r.id = f.reservation_id
       WHERE r.id = ?`
    )
    .get(reservationId) as
    | {
        folio_id: number;
        folio_status: 'OPEN' | 'SETTLED';
        reservation_id: number;
        confirmation_no: string;
        no_post_flag: number;
        payment_method: string;
      }
    | undefined;
  if (!row) throw new Error(`FOLIO_NOT_FOUND: folio introuvable pour la reservation ${reservationId}.`);
  return row;
}

export function loadFolioWindows(db: DatabaseSync, folioId: number) {
  return db
    .prepare(
      `SELECT fw.id, fw.window_no, fw.payer_profile_id,
              TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS payer_name,
              p.direct_bill_enabled
       FROM folio_windows fw
       JOIN profiles p ON p.id = fw.payer_profile_id
       WHERE fw.folio_id = ?
       ORDER BY fw.window_no ASC`
    )
    .all(folioId) as Array<{
    id: number;
    window_no: 1 | 2;
    payer_profile_id: number;
    payer_name: string;
    direct_bill_enabled: number;
  }>;
}

export function listRoutingRules(db: DatabaseSync, reservationId: number): RoutingRuleRecord[] {
  const rows = db
    .prepare(
      `SELECT id, reservation_id, transaction_code_id, target_window_no, start_date, end_date
       FROM routing_rules
       WHERE reservation_id = ?
       ORDER BY id ASC`
    )
    .all(reservationId) as Array<{
    id: number;
    reservation_id: number;
    transaction_code_id: number;
    target_window_no: 1 | 2;
    start_date: string;
    end_date: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    reservationId: r.reservation_id,
    transactionCodeId: r.transaction_code_id,
    targetWindowNo: r.target_window_no,
    startDate: r.start_date,
    endDate: r.end_date,
  }));
}

export function createRoutingRule(
  db: DatabaseSync,
  input: {
    readonly reservationId: number;
    readonly transactionCodeId: number;
    readonly targetWindowNo: 1 | 2;
    readonly startDate: string;
    readonly endDate: string;
    readonly actorUserId: number;
  }
): RoutingRuleRecord {
  assertValidYmd(input.startDate, 'startDate');
  assertValidYmd(input.endDate, 'endDate');
  if (input.endDate < input.startDate) throw new Error('INVALID_DATE_RANGE: endDate < startDate.');
  if (input.targetWindowNo !== 1 && input.targetWindowNo !== 2) {
    throw new Error('INVALID_WINDOW_NO: targetWindowNo doit etre 1 ou 2.');
  }

  return withTransaction(db, () => {
    const folio = loadReservationFolio(db, input.reservationId);
    const windows = loadFolioWindows(db, folio.folio_id);
    if (input.targetWindowNo === 2 && !windows.some((w) => w.window_no === 2)) {
      throw new Error('FOLIO_WINDOW_2_MISSING: impossible de router vers la fenetre 2 inexistante.');
    }

    const res = db
      .prepare(
        `INSERT INTO routing_rules (reservation_id, transaction_code_id, target_window_no, start_date, end_date)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        input.reservationId,
        input.transactionCodeId,
        input.targetWindowNo,
        input.startDate,
        input.endDate
      );
    const id = Number(res.lastInsertRowid);

    insertAuditLog(db, {
      entityType: 'routing_rules',
      entityId: id,
      action: 'ROUTING_RULE_CREATE',
      userId: input.actorUserId,
      payload: {
        reservationId: input.reservationId,
        transactionCodeId: input.transactionCodeId,
        targetWindowNo: input.targetWindowNo,
        startDate: input.startDate,
        endDate: input.endDate,
      },
    });

    return {
      id,
      reservationId: input.reservationId,
      transactionCodeId: input.transactionCodeId,
      targetWindowNo: input.targetWindowNo,
      startDate: input.startDate,
      endDate: input.endDate,
    };
  });
}

export function getFolioSummary(db: DatabaseSync, reservationId: number): FolioSummary {
  const folio = loadReservationFolio(db, reservationId);
  const windows = loadFolioWindows(db, folio.folio_id);

  const rawEntries = db
    .prepare(
      `SELECT le.id, le.business_date, le.folio_window_id, fw.window_no,
              le.transaction_code_id, tc.code AS transaction_code, tc.label AS transaction_label,
              le.cashier_session_id, le.agent_user_id, le.counterparty_profile_id,
              le.entry_type, le.amount_minor, le.quantity, le.reference, le.supplement,
              le.reason_code, le.parent_entry_id, le.chain_seq, le.prev_hash, le.entry_hash, le.created_at
       FROM ledger_entries le
       JOIN folio_windows fw ON fw.id = le.folio_window_id
       JOIN transaction_codes tc ON tc.id = le.transaction_code_id
       WHERE fw.folio_id = ?
       ORDER BY le.id ASC`
    )
    .all(folio.folio_id) as Array<{
    id: number;
    business_date: string;
    folio_window_id: number;
    window_no: 1 | 2;
    transaction_code_id: number;
    transaction_code: string;
    transaction_label: string;
    cashier_session_id: number | null;
    agent_user_id: number;
    counterparty_profile_id: number;
    entry_type: LedgerEntryType;
    amount_minor: number;
    quantity: number;
    reference: string | null;
    supplement: string | null;
    reason_code: string | null;
    parent_entry_id: number | null;
    chain_seq: number;
    prev_hash: string | null;
    entry_hash: string;
    created_at: string;
  }>;

  const entriesByWindow = new Map<number, LedgerEntryRecord[]>();
  for (const e of rawEntries) {
    const list = entriesByWindow.get(e.folio_window_id) ?? [];
    list.push({
      id: e.id,
      businessDate: e.business_date,
      folioWindowId: e.folio_window_id,
      windowNo: e.window_no,
      transactionCodeId: e.transaction_code_id,
      transactionCode: e.transaction_code,
      transactionLabel: e.transaction_label,
      cashierSessionId: e.cashier_session_id,
      agentUserId: e.agent_user_id,
      counterpartyProfileId: e.counterparty_profile_id,
      entryType: e.entry_type,
      amountMinor: e.amount_minor,
      quantity: e.quantity,
      reference: e.reference,
      supplement: e.supplement,
      reasonCode: e.reason_code,
      parentEntryId: e.parent_entry_id,
      chainSeq: e.chain_seq,
      prevHash: e.prev_hash,
      entryHash: e.entry_hash,
      createdAt: e.created_at,
    });
    entriesByWindow.set(e.folio_window_id, list);
  }

  const windowSummaries: FolioWindowSummary[] = windows.map((w) => {
    const entries = entriesByWindow.get(w.id) ?? [];
    return {
      id: w.id,
      windowNo: w.window_no,
      payerProfileId: w.payer_profile_id,
      payerName: w.payer_name,
      directBillEnabled: w.direct_bill_enabled === 1,
      balanceMinor: computeBalanceMinor(entries.map((e) => e.amountMinor)),
      entries,
    };
  });

  return {
    folioId: folio.folio_id,
    reservationId: folio.reservation_id,
    confirmationNo: folio.confirmation_no,
    status: folio.folio_status,
    noPostFlag: folio.no_post_flag === 1,
    windows: windowSummaries,
    totalBalanceMinor: computeBalanceMinor(windowSummaries.map((w) => w.balanceMinor)),
  };
}

/**
 * True si la fenetre possede une facture finale (INV/CN). Apres emission,
 * aucune nouvelle prestation/encaissement ne doit modifier le document imprime:
 * les corrections passent par un AVOIR (CN) ou par des AJUSTEMENTS/AVOIR lies.
 */
export function hasFinalInvoice(db: DatabaseSync, folioWindowId: number): boolean {
  if (!hasTable(db, 'invoices')) return false;
  if (hasColumn(db, 'invoices', 'is_final')) {
    const row = db
      .prepare(`SELECT id FROM invoices WHERE folio_window_id = ? AND is_final = 1 LIMIT 1`)
      .get(folioWindowId) as { id: number } | undefined;
    return row !== undefined;
  }
  if (hasColumn(db, 'invoices', 'doc_type')) {
    const row = db
      .prepare(
        `SELECT id FROM invoices
         WHERE folio_window_id = ? AND UPPER(doc_type) IN ('INV', 'CN')
         LIMIT 1`
      )
      .get(folioWindowId) as { id: number } | undefined;
    return row !== undefined;
  }
  const row = db
    .prepare(`SELECT id FROM invoices WHERE folio_window_id = ? LIMIT 1`)
    .get(folioWindowId) as { id: number } | undefined;
  return row !== undefined;
}
