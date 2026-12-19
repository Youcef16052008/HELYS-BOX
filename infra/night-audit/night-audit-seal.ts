import type { DatabaseSync } from 'node:sqlite';
import { computeNightAuditHash } from '../../core/night-audit/calculations.ts';
import type { NightAuditRunRecord, NightAuditSummary } from '../../core/night-audit/types.ts';
import { hasTable, insertAuditLog } from '../inventory/db-tx.ts';
import { appendFiscalZSeal } from './fiscal-z-service.ts';

export interface NightAuditRevenueBreakdown {
  readonly room_rev: number;
  readonly other_rev: number;
  readonly tourist_tax: number;
  readonly payments: number;
  readonly tax_other: number;
  readonly net_day: number;
}

export function computeImbalanceCentimes(
  revRows: NightAuditRevenueBreakdown,
  cashierVarianceMinor: number
): number {
  const recognizedMinor =
    revRows.room_rev +
    revRows.other_rev +
    revRows.tourist_tax +
    revRows.tax_other -
    revRows.payments;
  const unclassifiedMinor = revRows.net_day - recognizedMinor;
  return unclassifiedMinor + cashierVarianceMinor;
}

export function loadLastLedgerAnchor(
  db: DatabaseSync,
  propertyId: number,
  hasLeProp: boolean
): { readonly chainSeq: number; readonly entryHash: string | null } {
  const lastLedger = (
    hasLeProp
      ? db
          .prepare(
            `SELECT chain_seq, entry_hash FROM ledger_entries
             WHERE property_id = ? AND chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1`
          )
          .get(propertyId)
      : db
          .prepare(
            `SELECT chain_seq, entry_hash FROM ledger_entries
             WHERE chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1`
          )
          .get()
  ) as { chain_seq: number; entry_hash: string } | undefined;

  return {
    chainSeq: lastLedger ? lastLedger.chain_seq : 0,
    entryHash: lastLedger ? lastLedger.entry_hash : null,
  };
}

export function sealNightAuditRunAndAdvanceDate(
  db: DatabaseSync,
  params: {
    readonly propertyId: number;
    readonly runId: number;
    readonly businessDate: string;
    readonly nextBusinessDate: string;
    readonly completedAt: string;
    readonly actorUserId: number;
    readonly prevHash: string | null;
    readonly summary: NightAuditSummary;
    readonly autoClosedCashiersCount: number;
    readonly now?: Date;
  }
): NightAuditRunRecord {
  const summaryJson = JSON.stringify(params.summary);
  const auditHash = computeNightAuditHash({
    businessDate: params.businessDate,
    prevHash: params.prevHash,
    ranByUserId: params.actorUserId,
    summaryJson,
    ledgerLastChainSeq: params.summary.ledgerLastChainSeq,
    ledgerLastHash: params.summary.ledgerLastHash,
  });

  // Seal night_audit_runs & advance business_date irreversibly
  db.prepare(
    `UPDATE night_audit_runs
     SET status = 'COMPLETED', summary_json = ?, audit_hash = ?, completed_at = ?
     WHERE id = ?`
  ).run(summaryJson, auditHash, params.completedAt, params.runId);

  // Scellé fiscal Z perpétuel (ID-119) dans la même transaction atomique
  appendFiscalZSeal(db, {
    propertyId: params.propertyId,
    businessDate: params.businessDate,
    nightAuditRunId: params.runId,
    now: params.now,
  });

  if (hasTable(db, 'properties')) {
    db.prepare(`UPDATE properties SET current_business_date = ? WHERE id = ?`).run(
      params.nextBusinessDate,
      params.propertyId
    );
  }
  const hsCols = (
    db.prepare(`PRAGMA table_info(hotel_state)`).all() as Array<{ name: string }>
  ).map((c) => c.name);
  const hsRow = hsCols.includes('active_property_id')
    ? (db
        .prepare(`SELECT current_business_date, active_property_id FROM hotel_state WHERE id = 1`)
        .get() as { current_business_date: string; active_property_id: number | null } | undefined)
    : (db
        .prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`)
        .get() as { current_business_date: string; active_property_id?: number | null } | undefined);

  const shouldSyncHotelState =
    hsRow &&
    hsRow.current_business_date === params.businessDate &&
    (params.propertyId === 1 || hsRow.active_property_id === params.propertyId);

  if (shouldSyncHotelState) {
    db.prepare(
      `UPDATE hotel_state
       SET current_business_date = ?, updated_at = datetime('now')
       WHERE id = 1`
    ).run(params.nextBusinessDate);
  }

  const saved = db.prepare(`SELECT started_at FROM night_audit_runs WHERE id = ?`).get(params.runId) as {
    started_at: string;
  };

  insertAuditLog(db, {
    propertyId: params.propertyId,
    entityType: 'night_audit_runs',
    entityId: params.runId,
    action: 'NIGHT_AUDIT_COMPLETED',
    userId: params.actorUserId,
    payload: {
      propertyId: params.propertyId,
      businessDate: params.businessDate,
      nextBusinessDate: params.nextBusinessDate,
      auditHash,
      roomNightsPostedCount: params.summary.roomNightsPostedCount,
      fixedChargesPostedCount: params.summary.fixedChargesPostedCount,
      noShowsMarkedCount: params.summary.noShowsMarkedCount,
      autoClosedCashiersCount: params.autoClosedCashiersCount,
    },
  });

  return {
    id: params.runId,
    businessDate: params.businessDate,
    status: 'COMPLETED',
    ranByUserId: params.actorUserId,
    summary: params.summary,
    prevHash: params.prevHash,
    auditHash,
    startedAt: saved.started_at,
    completedAt: params.completedAt,
  };
}
