import type { DatabaseSync } from 'node:sqlite';
import { addDaysYmd } from '../../core/inventory/availability-and-pricing.ts';
import { computeDailyHotelKpis, computeNightAuditHash } from '../../core/night-audit/calculations.ts';
import type { NightAuditRunRecord, NightAuditSummary } from '../../core/night-audit/types.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import {
  getCurrentBusinessDate,
  getPropertyFiscalContext,
  hasColumn,
  hasTable,
  insertAuditLog,
  withTransaction,
} from '../inventory/db-tx.ts';
import { insertManagerNotification } from '../ledger/ledger-helpers.ts';
import {
  postActiveFixedCharges,
  postInHouseRoomNights,
  processPendingNoShows,
} from './night-audit-postings.ts';
import { getNightAuditPrecheck, resolveSystemTxCodes } from './precheck-and-chain.ts';
import { maybeCreateAutoBackupAfterNightAudit } from '../db/backup-service.ts';
import type { WalSafeBackupResult } from '../db/backup-service.ts';

export interface RunNightAuditInput {
  readonly propertyId?: number;
  readonly actorUserId: number;
  readonly allowOverdueDepartures?: boolean;
  readonly chargeNoShowFirstNight?: boolean;
  readonly roomTransactionCodeId?: number;
  readonly taxTransactionCodeId?: number;
  readonly now?: Date;
}

export interface RunNightAuditResult extends NightAuditRunRecord {
  readonly autoBackup?: WalSafeBackupResult | null;
}

/**
 * Exécute le Night Audit complet en UNE SEULE transaction SQL atomique (`BEGIN IMMEDIATE`)
 * strictement isolée par établissement (`propertyId`).
 */
export function runAtomicNightAudit(
  db: DatabaseSync,
  input: RunNightAuditInput
): RunNightAuditResult {
  const propertyId = input.propertyId ?? 1;
  const record = withTransaction(db, () => {
    const precheck = getNightAuditPrecheck(db, {
      propertyId,
      allowOverdueDepartures: input.allowOverdueDepartures,
      roomTransactionCodeId: input.roomTransactionCodeId,
    });
    if (!precheck.canRun) {
      throw new Error(precheck.blockers[0] ?? 'NIGHT_AUDIT_BLOCKED: pre-requis non satisfaits.');
    }

    const businessDate = getCurrentBusinessDate(db, propertyId);
    const fiscalCtx = getPropertyFiscalContext(db, propertyId);
    const nextBusinessDate = addDaysYmd(businessDate, 1);
    const completedAt = nowAlgiersIso(input.now);

    const txCodes = resolveSystemTxCodes(db, {
      roomTransactionCodeId: input.roomTransactionCodeId,
      taxTransactionCodeId: input.taxTransactionCodeId,
    });
    const roomTx = txCodes.roomTxCode!;
    const taxTxCodeId = txCodes.taxTxCodeId;

    const hasNaProp = hasColumn(db, 'night_audit_runs', 'property_id');
    const hasCsProp = hasColumn(db, 'cashier_sessions', 'property_id');
    const hasRmProp = hasColumn(db, 'rooms', 'property_id');
    const hasResProp = hasColumn(db, 'reservations', 'property_id');
    const hasLeProp = hasColumn(db, 'ledger_entries', 'property_id');
    const hasOooProp = hasColumn(db, 'room_blocks_ooo', 'property_id');

    const prevRun = (
      hasNaProp
        ? db
            .prepare(`SELECT audit_hash FROM night_audit_runs WHERE property_id = ? AND status = 'COMPLETED' ORDER BY id DESC LIMIT 1`)
            .get(propertyId)
        : db
            .prepare(`SELECT audit_hash FROM night_audit_runs WHERE status = 'COMPLETED' ORDER BY id DESC LIMIT 1`)
            .get()
    ) as { audit_hash: string } | undefined;
    const prevHash = prevRun ? prevRun.audit_hash : null;

    const runInsert = hasNaProp
      ? db
          .prepare(
            `INSERT INTO night_audit_runs (property_id, business_date, status, ran_by_user_id, summary_json, prev_hash)
             VALUES (?, ?, 'RUNNING', ?, '{}', ?)`
          )
          .run(propertyId, businessDate, input.actorUserId, prevHash)
      : db
          .prepare(
            `INSERT INTO night_audit_runs (business_date, status, ran_by_user_id, summary_json, prev_hash)
             VALUES (?, 'RUNNING', ?, '{}', ?)`
          )
          .run(businessDate, input.actorUserId, prevHash);
    const runId = Number(runInsert.lastInsertRowid);

    if (precheck.overdueDepartures.length > 0 && input.allowOverdueDepartures) {
      insertManagerNotification(db, {
        propertyId,
        eventType: 'NIGHT_AUDIT_WARNING',
        severity: 'WARNING',
        actorUserId: input.actorUserId,
        entityType: 'night_audit_runs',
        entityId: runId,
        message: `Night Audit ${businessDate} force avec ${precheck.overdueDepartures.length} depart(s) en retard.`,
      });
    }

    // 1. Auto-close remaining OPEN cashier sessions for this property
    const openCashiers = (
      hasCsProp
        ? db.prepare(`SELECT id FROM cashier_sessions WHERE property_id = ? AND status = 'OPEN' ORDER BY id ASC`).all(propertyId)
        : db.prepare(`SELECT id FROM cashier_sessions WHERE status = 'OPEN' ORDER BY id ASC`).all()
    ) as Array<{ id: number }>;

    const autoClosedCashierIds: number[] = [];
    for (const cs of openCashiers) {
      db.prepare(`UPDATE cashier_sessions SET status = 'AUTO_CLOSED', closed_at = ? WHERE id = ?`).run(
        completedAt,
        cs.id
      );
      autoClosedCashierIds.push(cs.id);
      insertManagerNotification(db, {
        propertyId,
        eventType: 'NIGHT_AUDIT_WARNING',
        severity: 'WARNING',
        actorUserId: input.actorUserId,
        entityType: 'cashier_sessions',
        entityId: cs.id,
        message: `Session caisse #${cs.id} fermee automatiquement au Night Audit (${businessDate}) sans comptage.`,
      });
    }

    // 2. Post Room + Tax + Tourist Tax for active IN_HOUSE nights
    const roomPost = postInHouseRoomNights(db, {
      propertyId,
      taxRegime: fiscalCtx.taxRegime,
      touristTaxMinorPerAdultNight: fiscalCtx.touristTaxMinor,
      businessDate,
      actorUserId: input.actorUserId,
      roomTx,
      taxTxCodeId,
    });

    // 3. Post active fixed_charges
    const fixedPost = postActiveFixedCharges(db, {
      propertyId,
      taxRegime: fiscalCtx.taxRegime,
      businessDate,
      actorUserId: input.actorUserId,
      taxTxCodeId,
    });

    // 4. Process pending arrivals -> NO_SHOW
    const noShowResult = processPendingNoShows(db, {
      propertyId,
      businessDate,
      actorUserId: input.actorUserId,
      roomTxId: roomTx.id,
      chargeNoShowFirstNight: Boolean(input.chargeNoShowFirstNight),
    });

    // 5. Mark stayover occupied rooms DIRTY for next day housekeeping turnover
    const stayoverResult = hasRmProp
      ? db
          .prepare(
            `UPDATE rooms
             SET hk_status = 'DIRTY'
             WHERE property_id = ? AND fo_status = 'OCCUPIED'
               AND id IN (
                 SELECT room_id FROM reservations
                 WHERE property_id = ? AND status = 'CHECKED_IN' AND room_id IS NOT NULL AND departure_date > ?
               )`
          )
          .run(propertyId, propertyId, businessDate)
      : db
          .prepare(
            `UPDATE rooms
             SET hk_status = 'DIRTY'
             WHERE fo_status = 'OCCUPIED'
               AND id IN (
                 SELECT room_id FROM reservations
                 WHERE status = 'CHECKED_IN' AND room_id IS NOT NULL AND departure_date > ?
               )`
          )
          .run(businessDate);
    const stayoversMarkedDirtyCount = Number(stayoverResult.changes);

    // 6. Compute daily KPIs and ledger chain anchor scoped by property
    const totalActiveRooms = (
      (hasRmProp
        ? db.prepare(`SELECT COUNT(*) AS cnt FROM rooms WHERE property_id = ? AND is_active = 1`).get(propertyId)
        : db.prepare(`SELECT COUNT(*) AS cnt FROM rooms WHERE is_active = 1`).get()) as { cnt: number }
    ).cnt;

    const oooRooms = (
      (hasOooProp
        ? db
            .prepare(
              `SELECT COUNT(DISTINCT room_id) AS cnt FROM room_blocks_ooo
               WHERE property_id = ? AND block_type = 'OOO' AND start_date <= ? AND end_date >= ?`
            )
            .get(propertyId, businessDate, businessDate)
        : db
            .prepare(
              `SELECT COUNT(DISTINCT room_id) AS cnt FROM room_blocks_ooo
               WHERE block_type = 'OOO' AND start_date <= ? AND end_date >= ?`
            )
            .get(businessDate, businessDate)) as { cnt: number }
    ).cnt;

    const occupiedRooms = (
      (hasResProp
        ? db
            .prepare(
              `SELECT COUNT(DISTINCT rn.reservation_id) AS cnt
               FROM reservation_nights rn
               JOIN reservations r ON r.id = rn.reservation_id
               WHERE r.property_id = ? AND rn.stay_date = ?
                 AND rn.status IN ('IN_HOUSE', 'COMPLETED')
                 AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')`
            )
            .get(propertyId, businessDate)
        : db
            .prepare(
              `SELECT COUNT(DISTINCT rn.reservation_id) AS cnt
               FROM reservation_nights rn
               JOIN reservations r ON r.id = rn.reservation_id
               WHERE rn.stay_date = ?
                 AND rn.status IN ('IN_HOUSE', 'COMPLETED')
                 AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')`
            )
            .get(businessDate)) as { cnt: number }
    ).cnt;

    const stayTotals = (
      hasResProp
        ? db
            .prepare(
              `SELECT COUNT(*) AS stay_count,
                      COALESCE(SUM(CASE WHEN r.is_day_use = 1 THEN 1 ELSE CAST(julianday(r.departure_date) - julianday(r.arrival_date) AS INTEGER) END), 0) AS total_nights
               FROM reservations r
               WHERE r.property_id = ?
                 AND r.id IN (
                   SELECT DISTINCT rn.reservation_id FROM reservation_nights rn
                   WHERE rn.stay_date = ? AND rn.status IN ('IN_HOUSE', 'COMPLETED')
                 ) AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')`
            )
            .get(propertyId, businessDate)
        : db
            .prepare(
              `SELECT COUNT(*) AS stay_count,
                      COALESCE(SUM(CASE WHEN r.is_day_use = 1 THEN 1 ELSE CAST(julianday(r.departure_date) - julianday(r.arrival_date) AS INTEGER) END), 0) AS total_nights
               FROM reservations r
               WHERE r.id IN (
                 SELECT DISTINCT rn.reservation_id FROM reservation_nights rn
                 WHERE rn.stay_date = ? AND rn.status IN ('IN_HOUSE', 'COMPLETED')
               ) AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')`
            )
            .get(businessDate)
    ) as { stay_count: number; total_nights: number };

    const revRows = (
      hasLeProp
        ? db
            .prepare(
              `SELECT
                 COALESCE(SUM(CASE WHEN le.transaction_code_id = ? AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID') THEN le.amount_minor ELSE 0 END), 0) AS room_rev,
                 COALESCE(SUM(CASE WHEN le.transaction_code_id != ? AND tc.category IN ('CHARGE', 'ADJUSTMENT') AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID') THEN le.amount_minor ELSE 0 END), 0) AS other_rev,
                 COALESCE(SUM(CASE WHEN UPPER(tc.code) = 'TAXE_SEJOUR' AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID') THEN le.amount_minor ELSE 0 END), 0) AS tourist_tax,
                 COALESCE(SUM(CASE WHEN le.entry_type IN ('PAYMENT', 'DEPOSIT') AND le.amount_minor < 0 THEN -le.amount_minor ELSE 0 END), 0) AS payments,
                 COALESCE(SUM(le.amount_minor), 0) AS net_day
               FROM ledger_entries le
               JOIN transaction_codes tc ON tc.id = le.transaction_code_id
               WHERE le.property_id = ? AND le.business_date = ?`
            )
            .get(roomTx.id, roomTx.id, propertyId, businessDate)
        : db
            .prepare(
              `SELECT
                 COALESCE(SUM(CASE WHEN le.transaction_code_id = ? AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID') THEN le.amount_minor ELSE 0 END), 0) AS room_rev,
                 COALESCE(SUM(CASE WHEN le.transaction_code_id != ? AND tc.category IN ('CHARGE', 'ADJUSTMENT') AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID') THEN le.amount_minor ELSE 0 END), 0) AS other_rev,
                 COALESCE(SUM(CASE WHEN UPPER(tc.code) = 'TAXE_SEJOUR' AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID') THEN le.amount_minor ELSE 0 END), 0) AS tourist_tax,
                 COALESCE(SUM(CASE WHEN le.entry_type IN ('PAYMENT', 'DEPOSIT') AND le.amount_minor < 0 THEN -le.amount_minor ELSE 0 END), 0) AS payments,
                 COALESCE(SUM(le.amount_minor), 0) AS net_day
               FROM ledger_entries le
               JOIN transaction_codes tc ON tc.id = le.transaction_code_id
               WHERE le.business_date = ?`
            )
            .get(roomTx.id, roomTx.id, businessDate)
    ) as { room_rev: number; other_rev: number; tourist_tax: number; payments: number; net_day: number };

    const balCheck = (
      hasLeProp
        ? db
            .prepare(
              `SELECT
                 COALESCE(SUM(CASE WHEN business_date < ? THEN amount_minor ELSE 0 END), 0) AS opening_bal,
                 COALESCE(SUM(CASE WHEN business_date <= ? THEN amount_minor ELSE 0 END), 0) AS closing_bal
               FROM ledger_entries
               WHERE property_id = ?`
            )
            .get(businessDate, businessDate, propertyId)
        : db
            .prepare(
              `SELECT
                 COALESCE(SUM(CASE WHEN business_date < ? THEN amount_minor ELSE 0 END), 0) AS opening_bal,
                 COALESCE(SUM(CASE WHEN business_date <= ? THEN amount_minor ELSE 0 END), 0) AS closing_bal
               FROM ledger_entries`
            )
            .get(businessDate, businessDate)
    ) as { opening_bal: number; closing_bal: number };

    const kpis = computeDailyHotelKpis({
      totalActiveRooms,
      oooRooms,
      occupiedRooms,
      roomRevenueMinor: revRows.room_rev,
      otherRevenueMinor: revRows.other_rev,
      paymentsCollectedMinor: revRows.payments,
      totalStayNights: stayTotals.total_nights,
      stayCount: stayTotals.stay_count,
    });

    const imbalanceCentimes =
      balCheck.closing_bal - balCheck.opening_bal - revRows.net_day +
      (kpis.totalRevenueMinor - (revRows.room_rev + revRows.other_rev));

    const lastLedger = (
      hasLeProp
        ? db
            .prepare(`SELECT chain_seq, entry_hash FROM ledger_entries WHERE property_id = ? AND chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1`)
            .get(propertyId)
        : db
            .prepare(`SELECT chain_seq, entry_hash FROM ledger_entries WHERE chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1`)
            .get()
    ) as { chain_seq: number; entry_hash: string } | undefined;

    const summary: NightAuditSummary = {
      businessDate,
      nextBusinessDate,
      ranByUserId: input.actorUserId,
      completedAt,
      autoClosedCashiersCount: autoClosedCashierIds.length,
      autoClosedCashierIds,
      roomNightsPostedCount: roomPost.roomNightsPostedCount,
      roomRevenueMinor: roomPost.roomRevenueMinor,
      roomTaxMinor: roomPost.roomTaxMinor + fixedPost.fixedTaxMinor,
      touristTaxMinor: Math.max(roomPost.touristTaxMinor, revRows.tourist_tax),
      fixedChargesPostedCount: fixedPost.fixedChargesPostedCount,
      fixedChargesMinor: fixedPost.fixedChargesMinor,
      noShowsMarkedCount: noShowResult.noShowReservationIds.length,
      noShowReservationIds: noShowResult.noShowReservationIds,
      noShowPenaltyMinor: noShowResult.noShowPenaltyMinor,
      stayoversMarkedDirtyCount,
      kpis,
      imbalanceCentimes,
      ledgerLastChainSeq: lastLedger ? lastLedger.chain_seq : 0,
      ledgerLastHash: lastLedger ? lastLedger.entry_hash : null,
    };

    const summaryJson = JSON.stringify(summary);
    const auditHash = computeNightAuditHash({
      businessDate,
      prevHash,
      ranByUserId: input.actorUserId,
      summaryJson,
      ledgerLastChainSeq: summary.ledgerLastChainSeq,
      ledgerLastHash: summary.ledgerLastHash,
    });

    // 7. Seal night_audit_runs & advance business_date irreversibly
    db.prepare(
      `UPDATE night_audit_runs
       SET status = 'COMPLETED', summary_json = ?, audit_hash = ?, completed_at = ?
       WHERE id = ?`
    ).run(summaryJson, auditHash, completedAt, runId);

    if (hasTable(db, 'properties')) {
      db.prepare(`UPDATE properties SET current_business_date = ? WHERE id = ?`).run(
        nextBusinessDate,
        propertyId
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
      hsRow.current_business_date === businessDate &&
      (propertyId === 1 || hsRow.active_property_id === propertyId);

    if (shouldSyncHotelState) {
      db.prepare(
        `UPDATE hotel_state
         SET current_business_date = ?, updated_at = datetime('now')
         WHERE id = 1`
      ).run(nextBusinessDate);
    }

    const saved = db.prepare(`SELECT started_at FROM night_audit_runs WHERE id = ?`).get(runId) as {
      started_at: string;
    };

    insertAuditLog(db, {
      propertyId,
      entityType: 'night_audit_runs',
      entityId: runId,
      action: 'NIGHT_AUDIT_COMPLETED',
      userId: input.actorUserId,
      payload: {
        propertyId,
        businessDate,
        nextBusinessDate,
        auditHash,
        roomNightsPostedCount: roomPost.roomNightsPostedCount,
        fixedChargesPostedCount: fixedPost.fixedChargesPostedCount,
        noShowsMarkedCount: noShowResult.noShowReservationIds.length,
        autoClosedCashiersCount: autoClosedCashierIds.length,
      },
    });

    return {
      id: runId,
      businessDate,
      status: 'COMPLETED',
      ranByUserId: input.actorUserId,
      summary,
      prevHash,
      auditHash,
      startedAt: saved.started_at,
      completedAt,
    };
  });

  let autoBackup: WalSafeBackupResult | null = null;
  try {
    autoBackup = maybeCreateAutoBackupAfterNightAudit(db);
  } catch (err) {
    // L'audit est deja commite et scelle. On remonte une erreur explicite pour alerter.
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`NIGHT_AUDIT_COMPLETED_BUT_BACKUP_FAILED: ${message}`);
  }

  return { ...record, autoBackup };
}
