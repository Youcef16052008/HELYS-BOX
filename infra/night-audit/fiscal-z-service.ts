import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { hasColumn, hasTable } from '../inventory/db-tx.ts';

export const FISCAL_Z_GENESIS_HASH = '0'.repeat(64);
export const HELYS_SOFTWARE_VERSION = 'v1.1.0-alpha (Sprint 1.1-A)';

export interface FiscalZSealRecord {
  readonly id: number;
  readonly propertyId: number;
  readonly businessDate: string;
  readonly nightAuditRunId: number;
  readonly seqNo: number;
  readonly totalCashMinor: number;
  readonly totalNonCashMinor: number;
  readonly totalVat9Minor: number;
  readonly totalVat19Minor: number;
  readonly totalStampMinor: number;
  readonly grandTotalCumulativeMinor: number;
  readonly prevSealHash: string;
  readonly sealHash: string;
  readonly createdAt: string;
}

export interface FiscalZChainVerification {
  readonly valid: boolean;
  readonly checkedCount: number;
  readonly latestSeqNo: number;
  readonly grandTotalCumulativeMinor: number;
  readonly latestSealHash: string | null;
  readonly error: string | null;
}

interface SealHashInput {
  readonly prevSealHash: string;
  readonly propertyId: number;
  readonly businessDate: string;
  readonly nightAuditRunId: number;
  readonly seqNo: number;
  readonly totalCashMinor: number;
  readonly totalNonCashMinor: number;
  readonly totalVat9Minor: number;
  readonly totalVat19Minor: number;
  readonly totalStampMinor: number;
  readonly grandTotalCumulativeMinor: number;
}

export function computeFiscalZSealHash(input: SealHashInput): string {
  const payload = [
    input.prevSealHash,
    String(input.propertyId),
    input.businessDate,
    String(input.nightAuditRunId),
    String(input.seqNo),
    String(input.totalCashMinor),
    String(input.totalNonCashMinor),
    String(input.totalVat9Minor),
    String(input.totalVat19Minor),
    String(input.totalStampMinor),
    String(input.grandTotalCumulativeMinor),
  ].join('|');
  return createHash('sha256').update(payload).digest('hex');
}

interface RawSealRow {
  id: number;
  property_id: number;
  business_date: string;
  night_audit_run_id: number;
  seq_no: number;
  total_cash_minor: number;
  total_non_cash_minor: number;
  total_vat9_minor: number;
  total_vat19_minor: number;
  total_stamp_minor: number;
  grand_total_cumulative_minor: number;
  prev_seal_hash: string;
  seal_hash: string;
  created_at: string;
}

function mapRow(row: RawSealRow): FiscalZSealRecord {
  return {
    id: row.id,
    propertyId: row.property_id,
    businessDate: row.business_date,
    nightAuditRunId: row.night_audit_run_id,
    seqNo: row.seq_no,
    totalCashMinor: row.total_cash_minor,
    totalNonCashMinor: row.total_non_cash_minor,
    totalVat9Minor: row.total_vat9_minor,
    totalVat19Minor: row.total_vat19_minor,
    totalStampMinor: row.total_stamp_minor,
    grandTotalCumulativeMinor: row.grand_total_cumulative_minor,
    prevSealHash: row.prev_seal_hash,
    sealHash: row.seal_hash,
    createdAt: row.created_at,
  };
}

/**
 * Insère un scellé fiscal Z perpétuel dans la transaction atomique du Night Audit.
 * `grand_total_cumulative_minor` est strictement cumulatif et jamais remis à zéro.
 */
export function appendFiscalZSeal(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly businessDate: string;
    readonly nightAuditRunId: number;
    readonly now?: Date;
  }
): FiscalZSealRecord | null {
  if (!hasTable(db, 'fiscal_z_seals')) return null;

  const hasLeProp = hasColumn(db, 'ledger_entries', 'property_id');
  const totals = (
    hasLeProp
      ? db
          .prepare(
            `SELECT
               COALESCE(SUM(CASE WHEN UPPER(tc.code) = 'CASH' AND tc.category IN ('PAYMENT','DEPOSIT','REFUND') THEN -le.amount_minor ELSE 0 END), 0) AS total_cash,
               COALESCE(SUM(CASE WHEN UPPER(tc.code) != 'CASH' AND tc.category IN ('PAYMENT','DEPOSIT','REFUND') THEN -le.amount_minor ELSE 0 END), 0) AS total_non_cash,
               COALESCE(SUM(CASE WHEN UPPER(tc.code) = 'TVA9' THEN le.amount_minor ELSE 0 END), 0) AS total_vat9,
               COALESCE(SUM(CASE WHEN UPPER(tc.code) = 'TVA19' THEN le.amount_minor ELSE 0 END), 0) AS total_vat19,
               COALESCE(SUM(CASE WHEN UPPER(tc.code) = 'TIMBRE' THEN le.amount_minor ELSE 0 END), 0) AS total_stamp,
               COALESCE(SUM(CASE WHEN tc.category = 'CHARGE' AND le.entry_type IN ('POSTING','ADJUSTMENT','VOID') THEN le.amount_minor ELSE 0 END), 0) AS day_charges
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE le.property_id = ? AND le.business_date = ?`
          )
          .get(input.propertyId, input.businessDate)
      : db
          .prepare(
            `SELECT
               COALESCE(SUM(CASE WHEN UPPER(tc.code) = 'CASH' AND tc.category IN ('PAYMENT','DEPOSIT','REFUND') THEN -le.amount_minor ELSE 0 END), 0) AS total_cash,
               COALESCE(SUM(CASE WHEN UPPER(tc.code) != 'CASH' AND tc.category IN ('PAYMENT','DEPOSIT','REFUND') THEN -le.amount_minor ELSE 0 END), 0) AS total_non_cash,
               COALESCE(SUM(CASE WHEN UPPER(tc.code) = 'TVA9' THEN le.amount_minor ELSE 0 END), 0) AS total_vat9,
               COALESCE(SUM(CASE WHEN UPPER(tc.code) = 'TVA19' THEN le.amount_minor ELSE 0 END), 0) AS total_vat19,
               COALESCE(SUM(CASE WHEN UPPER(tc.code) = 'TIMBRE' THEN le.amount_minor ELSE 0 END), 0) AS total_stamp,
               COALESCE(SUM(CASE WHEN tc.category = 'CHARGE' AND le.entry_type IN ('POSTING','ADJUSTMENT','VOID') THEN le.amount_minor ELSE 0 END), 0) AS day_charges
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE le.business_date = ?`
          )
          .get(input.businessDate)
  ) as {
    total_cash: number;
    total_non_cash: number;
    total_vat9: number;
    total_vat19: number;
    total_stamp: number;
    day_charges: number;
  };

  const hasArTable = hasTable(db, 'ar_settlements');
  const hasArStamp = hasArTable && hasColumn(db, 'ar_settlements', 'stamp_duty_minor');
  const arTotals = hasArTable
    ? (db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN payment_method = 'CASH' THEN amount_minor + ${hasArStamp ? 'COALESCE(stamp_duty_minor, 0)' : '0'} ELSE 0 END), 0) AS ar_cash,
             COALESCE(SUM(CASE WHEN payment_method != 'CASH' THEN amount_minor ELSE 0 END), 0) AS ar_non_cash,
             COALESCE(SUM(CASE WHEN payment_method = 'CASH' THEN ${hasArStamp ? 'COALESCE(stamp_duty_minor, 0)' : '0'} ELSE 0 END), 0) AS ar_stamp
           FROM ar_settlements
           WHERE property_id = ? AND received_at = ?`
        )
        .get(input.propertyId, input.businessDate) as {
        ar_cash: number;
        ar_non_cash: number;
        ar_stamp: number;
      })
    : { ar_cash: 0, ar_non_cash: 0, ar_stamp: 0 };

  const totalCashMinor = Number(totals.total_cash ?? 0) + Number(arTotals.ar_cash ?? 0);
  const totalNonCashMinor = Number(totals.total_non_cash ?? 0) + Number(arTotals.ar_non_cash ?? 0);
  const totalStampMinor = Number(totals.total_stamp ?? 0) + Number(arTotals.ar_stamp ?? 0);

  const prev = db
    .prepare(
      `SELECT seq_no, grand_total_cumulative_minor, seal_hash
       FROM fiscal_z_seals
       WHERE property_id = ?
       ORDER BY seq_no DESC
       LIMIT 1`
    )
    .get(input.propertyId) as
    | { seq_no: number; grand_total_cumulative_minor: number; seal_hash: string }
    | undefined;

  const seqNo = (prev?.seq_no ?? 0) + 1;
  const prevSealHash = prev?.seal_hash ?? FISCAL_Z_GENESIS_HASH;
  const dayGrossMinor =
    Number(totals.day_charges ?? 0) +
    Number(totals.total_vat9 ?? 0) +
    Number(totals.total_vat19 ?? 0) +
    totalStampMinor;
  const grandTotalCumulativeMinor = Number(prev?.grand_total_cumulative_minor ?? 0) + dayGrossMinor;
  const createdAt = nowAlgiersIso(input.now);

  const sealHash = computeFiscalZSealHash({
    prevSealHash,
    propertyId: input.propertyId,
    businessDate: input.businessDate,
    nightAuditRunId: input.nightAuditRunId,
    seqNo,
    totalCashMinor,
    totalNonCashMinor,
    totalVat9Minor: Number(totals.total_vat9 ?? 0),
    totalVat19Minor: Number(totals.total_vat19 ?? 0),
    totalStampMinor,
    grandTotalCumulativeMinor,
  });

  const ins = db
    .prepare(
      `INSERT INTO fiscal_z_seals (
         property_id, business_date, night_audit_run_id, seq_no,
         total_cash_minor, total_non_cash_minor, total_vat9_minor, total_vat19_minor,
         total_stamp_minor, grand_total_cumulative_minor, prev_seal_hash, seal_hash, created_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.propertyId,
      input.businessDate,
      input.nightAuditRunId,
      seqNo,
      totalCashMinor,
      totalNonCashMinor,
      Number(totals.total_vat9 ?? 0),
      Number(totals.total_vat19 ?? 0),
      totalStampMinor,
      grandTotalCumulativeMinor,
      prevSealHash,
      sealHash,
      createdAt
    );

  return {
    id: Number(ins.lastInsertRowid),
    propertyId: input.propertyId,
    businessDate: input.businessDate,
    nightAuditRunId: input.nightAuditRunId,
    seqNo,
    totalCashMinor,
    totalNonCashMinor,
    totalVat9Minor: Number(totals.total_vat9 ?? 0),
    totalVat19Minor: Number(totals.total_vat19 ?? 0),
    totalStampMinor,
    grandTotalCumulativeMinor,
    prevSealHash,
    sealHash,
    createdAt,
  };
}

export function listFiscalZSeals(
  db: DatabaseSync,
  propertyId: number,
  limit = 60
): FiscalZSealRecord[] {
  if (!hasTable(db, 'fiscal_z_seals')) return [];
  const safeLimit = Math.max(1, Math.min(365, Math.floor(Number(limit) || 60)));
  const rows = db
    .prepare(
      `SELECT id, property_id, business_date, night_audit_run_id, seq_no,
              total_cash_minor, total_non_cash_minor, total_vat9_minor, total_vat19_minor,
              total_stamp_minor, grand_total_cumulative_minor, prev_seal_hash, seal_hash, created_at
       FROM fiscal_z_seals
       WHERE property_id = ?
       ORDER BY seq_no DESC
       LIMIT ?`
    )
    .all(propertyId, safeLimit) as unknown as RawSealRow[];
  return rows.map(mapRow);
}

export function verifyFiscalZChain(db: DatabaseSync, propertyId: number): FiscalZChainVerification {
  if (!hasTable(db, 'fiscal_z_seals')) {
    return {
      valid: true,
      checkedCount: 0,
      latestSeqNo: 0,
      grandTotalCumulativeMinor: 0,
      latestSealHash: null,
      error: null,
    };
  }

  const rows = db
    .prepare(
      `SELECT id, property_id, business_date, night_audit_run_id, seq_no,
              total_cash_minor, total_non_cash_minor, total_vat9_minor, total_vat19_minor,
              total_stamp_minor, grand_total_cumulative_minor, prev_seal_hash, seal_hash, created_at
       FROM fiscal_z_seals
       WHERE property_id = ?
       ORDER BY seq_no ASC`
    )
    .all(propertyId) as unknown as RawSealRow[];

  let expectedPrevHash = FISCAL_Z_GENESIS_HASH;
  let expectedSeq = 1;
  let prevCumulative = 0;

  for (const row of rows) {
    if (row.seq_no !== expectedSeq) {
      return {
        valid: false,
        checkedCount: expectedSeq - 1,
        latestSeqNo: row.seq_no,
        grandTotalCumulativeMinor: row.grand_total_cumulative_minor,
        latestSealHash: row.seal_hash,
        error: `Rupture de séquence Z : attendu ${expectedSeq}, trouvé ${row.seq_no}.`,
      };
    }
    if (row.prev_seal_hash !== expectedPrevHash) {
      return {
        valid: false,
        checkedCount: expectedSeq - 1,
        latestSeqNo: row.seq_no,
        grandTotalCumulativeMinor: row.grand_total_cumulative_minor,
        latestSealHash: row.seal_hash,
        error: `Rupture de chaînage SHA-256 au Z n°${row.seq_no}.`,
      };
    }
    if (row.grand_total_cumulative_minor < prevCumulative) {
      return {
        valid: false,
        checkedCount: expectedSeq - 1,
        latestSeqNo: row.seq_no,
        grandTotalCumulativeMinor: row.grand_total_cumulative_minor,
        latestSealHash: row.seal_hash,
        error: `Régression du grand total perpétuel au Z n°${row.seq_no}.`,
      };
    }
    const recomputed = computeFiscalZSealHash({
      prevSealHash: row.prev_seal_hash,
      propertyId: row.property_id,
      businessDate: row.business_date,
      nightAuditRunId: row.night_audit_run_id,
      seqNo: row.seq_no,
      totalCashMinor: row.total_cash_minor,
      totalNonCashMinor: row.total_non_cash_minor,
      totalVat9Minor: row.total_vat9_minor,
      totalVat19Minor: row.total_vat19_minor,
      totalStampMinor: row.total_stamp_minor,
      grandTotalCumulativeMinor: row.grand_total_cumulative_minor,
    });
    if (recomputed !== row.seal_hash) {
      return {
        valid: false,
        checkedCount: expectedSeq - 1,
        latestSeqNo: row.seq_no,
        grandTotalCumulativeMinor: row.grand_total_cumulative_minor,
        latestSealHash: row.seal_hash,
        error: `Empreinte SHA-256 altérée au Z n°${row.seq_no}.`,
      };
    }

    expectedPrevHash = row.seal_hash;
    prevCumulative = row.grand_total_cumulative_minor;
    expectedSeq += 1;
  }

  const last = rows[rows.length - 1];
  return {
    valid: true,
    checkedCount: rows.length,
    latestSeqNo: last?.seq_no ?? 0,
    grandTotalCumulativeMinor: last?.grand_total_cumulative_minor ?? 0,
    latestSealHash: last?.seal_hash ?? null,
    error: null,
  };
}
