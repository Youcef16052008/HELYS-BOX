import type { DatabaseSync } from 'node:sqlite';
import { addDaysYmd } from '../../core/inventory/availability-and-pricing.ts';
import {
  computeNightAuditHash,
  evaluatePrecheckReadiness,
} from '../../core/night-audit/calculations.ts';
import type {
  NightAuditChainVerification,
  NightAuditPrecheckReport,
  NightAuditRunRecord,
  NightAuditSummary,
} from '../../core/night-audit/types.ts';
import { getCurrentBusinessDate, hasColumn } from '../inventory/db-tx.ts';
import { verifyLedgerChain } from '../ledger/ledger-helpers.ts';
import { listHousekeepingDiscrepancies } from '../operations/housekeeping-discrepancy-service.ts';

export { createFixedCharge, listFixedCharges } from './fixed-charges-service.ts';

export interface ResolvedNightAuditTxCodes {
  readonly roomTxCode: { readonly id: number; readonly code: string; readonly defaultTaxBps: number } | null;
  readonly taxTxCodeId: number | null;
}

export function resolveSystemTxCodes(
  db: DatabaseSync,
  overrides?: { readonly roomTransactionCodeId?: number; readonly taxTransactionCodeId?: number }
): ResolvedNightAuditTxCodes {
  const roomRow = (
    overrides?.roomTransactionCodeId !== undefined
      ? db
          .prepare(`SELECT id, code, default_tax_bps FROM transaction_codes WHERE id = ? AND category = 'CHARGE'`)
          .get(overrides.roomTransactionCodeId)
      : db
          .prepare(
            `SELECT id, code, default_tax_bps FROM transaction_codes
             WHERE category = 'CHARGE'
             ORDER BY CASE WHEN UPPER(code) IN ('ROOM', 'CHB', 'HEB', '1000') THEN 0 ELSE 1 END, id ASC
             LIMIT 1`
          )
          .get()
  ) as { id: number; code: string; default_tax_bps: number } | undefined;

  const taxRow = (
    overrides?.taxTransactionCodeId !== undefined
      ? db
          .prepare(`SELECT id FROM transaction_codes WHERE id = ? AND category = 'TAX'`)
          .get(overrides.taxTransactionCodeId)
      : db.prepare(`SELECT id FROM transaction_codes WHERE category = 'TAX' ORDER BY id ASC LIMIT 1`).get()
  ) as { id: number } | undefined;

  return {
    roomTxCode: roomRow
      ? { id: roomRow.id, code: roomRow.code, defaultTaxBps: roomRow.default_tax_bps }
      : null,
    taxTxCodeId: taxRow ? taxRow.id : null,
  };
}

export function getNightAuditPrecheck(
  db: DatabaseSync,
  options?: {
    readonly propertyId?: number;
    readonly allowOverdueDepartures?: boolean;
    readonly roomTransactionCodeId?: number;
  }
): NightAuditPrecheckReport {
  const propertyId = options?.propertyId ?? 1;
  const businessDate = getCurrentBusinessDate(db, propertyId);
  const nextBusinessDate = addDaysYmd(businessDate, 1);

  const hasNaProp = hasColumn(db, 'night_audit_runs', 'property_id');
  const hasCsProp = hasColumn(db, 'cashier_sessions', 'property_id');
  const hasResProp = hasColumn(db, 'reservations', 'property_id');

  const completedRow = hasNaProp
    ? db
        .prepare(`SELECT id FROM night_audit_runs WHERE property_id = ? AND business_date = ? AND status = 'COMPLETED'`)
        .get(propertyId, businessDate)
    : db
        .prepare(`SELECT id FROM night_audit_runs WHERE business_date = ? AND status = 'COMPLETED'`)
        .get(businessDate);
  const alreadyCompleted = Boolean(completedRow);

  const openCashiers = (
    hasCsProp
      ? db
          .prepare(
            `SELECT cs.id, cs.user_id, u.full_name, cs.opened_at
             FROM cashier_sessions cs
             JOIN users u ON u.id = cs.user_id
             WHERE cs.property_id = ? AND cs.status = 'OPEN'
             ORDER BY cs.id ASC`
          )
          .all(propertyId)
      : db
          .prepare(
            `SELECT cs.id, cs.user_id, u.full_name, cs.opened_at
             FROM cashier_sessions cs
             JOIN users u ON u.id = cs.user_id
             WHERE cs.status = 'OPEN'
             ORDER BY cs.id ASC`
          )
          .all()
  ) as Array<{ id: number; user_id: number; full_name: string; opened_at: string }>;

  const pendingArrivals = (
    hasResProp
      ? db
          .prepare(
            `SELECT r.id AS reservation_id, r.confirmation_no,
                    TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS guest_name,
                    rm.room_number, r.arrival_date
             FROM reservations r
             JOIN profiles p ON p.id = r.guest_profile_id
             LEFT JOIN rooms rm ON rm.id = r.room_id
             WHERE r.property_id = ? AND r.status = 'CONFIRMED' AND r.arrival_date <= ?
             ORDER BY r.arrival_date ASC, r.id ASC`
          )
          .all(propertyId, businessDate)
      : db
          .prepare(
            `SELECT r.id AS reservation_id, r.confirmation_no,
                    TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS guest_name,
                    rm.room_number, r.arrival_date
             FROM reservations r
             JOIN profiles p ON p.id = r.guest_profile_id
             LEFT JOIN rooms rm ON rm.id = r.room_id
             WHERE r.status = 'CONFIRMED' AND r.arrival_date <= ?
             ORDER BY r.arrival_date ASC, r.id ASC`
          )
          .all(businessDate)
  ) as Array<{
    reservation_id: number;
    confirmation_no: string;
    guest_name: string;
    room_number: string | null;
    arrival_date: string;
  }>;

  const overdueDepartures = (
    hasResProp
      ? db
          .prepare(
            `SELECT r.id AS reservation_id, r.confirmation_no,
                    TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS guest_name,
                    rm.room_number, r.departure_date,
                    COALESCE((
                      SELECT SUM(le.amount_minor)
                      FROM folios f
                      JOIN folio_windows fw ON fw.folio_id = f.id
                      JOIN ledger_entries le ON le.folio_window_id = fw.id
                      WHERE f.reservation_id = r.id
                    ), 0) AS total_balance_minor
             FROM reservations r
             JOIN profiles p ON p.id = r.guest_profile_id
             LEFT JOIN rooms rm ON rm.id = r.room_id
             WHERE r.property_id = ? AND r.status = 'CHECKED_IN' AND r.departure_date <= ?
             ORDER BY r.departure_date ASC, r.id ASC`
          )
          .all(propertyId, businessDate)
      : db
          .prepare(
            `SELECT r.id AS reservation_id, r.confirmation_no,
                    TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS guest_name,
                    rm.room_number, r.departure_date,
                    COALESCE((
                      SELECT SUM(le.amount_minor)
                      FROM folios f
                      JOIN folio_windows fw ON fw.folio_id = f.id
                      JOIN ledger_entries le ON le.folio_window_id = fw.id
                      WHERE f.reservation_id = r.id
                    ), 0) AS total_balance_minor
             FROM reservations r
             JOIN profiles p ON p.id = r.guest_profile_id
             LEFT JOIN rooms rm ON rm.id = r.room_id
             WHERE r.status = 'CHECKED_IN' AND r.departure_date <= ?
             ORDER BY r.departure_date ASC, r.id ASC`
          )
          .all(businessDate)
  ) as Array<{
    reservation_id: number;
    confirmation_no: string;
    guest_name: string;
    room_number: string | null;
    departure_date: string;
    total_balance_minor: number;
  }>;

  const inHouseToPostRow = (
    hasResProp
      ? db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM reservation_nights rn
             JOIN reservations r ON r.id = rn.reservation_id
             WHERE r.property_id = ? AND r.status = 'CHECKED_IN'
               AND rn.stay_date = ? AND rn.status IN ('IN_HOUSE', 'RESERVED')`
          )
          .get(propertyId, businessDate)
      : db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM reservation_nights rn
             JOIN reservations r ON r.id = rn.reservation_id
             WHERE r.status = 'CHECKED_IN' AND rn.stay_date = ? AND rn.status IN ('IN_HOUSE', 'RESERVED')`
          )
          .get(businessDate)
  ) as { cnt: number };

  const fixedDueRow = (
    hasResProp
      ? db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM fixed_charges fc
             JOIN reservations r ON r.id = fc.reservation_id
             WHERE r.property_id = ? AND r.status = 'CHECKED_IN'
               AND fc.is_active = 1 AND fc.start_date <= ? AND fc.end_date >= ?`
          )
          .get(propertyId, businessDate, businessDate)
      : db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM fixed_charges fc
             JOIN reservations r ON r.id = fc.reservation_id
             WHERE r.status = 'CHECKED_IN' AND fc.is_active = 1
               AND fc.start_date <= ? AND fc.end_date >= ?`
          )
          .get(businessDate, businessDate)
  ) as { cnt: number };

  const txCodes = resolveSystemTxCodes(db, {
    roomTransactionCodeId: options?.roomTransactionCodeId,
  });

  const gate = evaluatePrecheckReadiness({
    alreadyCompleted,
    hasRoomTransactionCode: txCodes.roomTxCode !== null,
    openCashiersCount: openCashiers.length,
    pendingArrivalsCount: pendingArrivals.length,
    overdueDeparturesCount: overdueDepartures.length,
    allowOverdueDepartures: options?.allowOverdueDepartures,
  });

  const roomDiscrepancies = listHousekeepingDiscrepancies(db, propertyId);
  const warnings = [...gate.warnings];
  if (roomDiscrepancies.length > 0) {
    warnings.push(
      `R7_ROOM_DISCREPANCIES: ${roomDiscrepancies.length} ecart(s) physique(s) etages (SLEEP/SKIP/PERSONS) a verifier.`
    );
  }

  return {
    businessDate,
    nextBusinessDate,
    alreadyCompleted,
    openCashierSessions: openCashiers.map((c) => ({
      id: c.id,
      userId: c.user_id,
      fullName: c.full_name,
      openedAt: c.opened_at,
    })),
    pendingArrivals: pendingArrivals.map((a) => ({
      reservationId: a.reservation_id,
      confirmationNo: a.confirmation_no,
      guestName: a.guest_name,
      roomNumber: a.room_number,
      arrivalDate: a.arrival_date,
    })),
    overdueDepartures: overdueDepartures.map((d) => ({
      reservationId: d.reservation_id,
      confirmationNo: d.confirmation_no,
      guestName: d.guest_name,
      roomNumber: d.room_number,
      departureDate: d.departure_date,
      totalBalanceMinor: d.total_balance_minor,
    })),
    roomDiscrepancies,
    inHouseToPostCount: inHouseToPostRow.cnt,
    fixedChargesDueCount: fixedDueRow.cnt,
    blockers: gate.blockers,
    warnings,
    canRun: gate.canRun,
  };
}

export function listNightAuditRuns(
  db: DatabaseSync,
  limit = 30,
  propertyId?: number
): NightAuditRunRecord[] {
  const safeLimit = Math.min(365, Math.max(1, Math.trunc(limit)));
  const useProp = propertyId !== undefined && hasColumn(db, 'night_audit_runs', 'property_id');
  const rows = (
    useProp
      ? db
          .prepare(
            `SELECT id, business_date, status, ran_by_user_id, summary_json, prev_hash, audit_hash, started_at, completed_at
             FROM night_audit_runs
             WHERE property_id = ?
             ORDER BY id DESC LIMIT ?`
          )
          .all(propertyId!, safeLimit)
      : db
          .prepare(
            `SELECT id, business_date, status, ran_by_user_id, summary_json, prev_hash, audit_hash, started_at, completed_at
             FROM night_audit_runs
             ORDER BY id DESC LIMIT ?`
          )
          .all(safeLimit)
  ) as Array<{
    id: number;
    business_date: string;
    status: 'RUNNING' | 'COMPLETED' | 'FAILED';
    ran_by_user_id: number;
    summary_json: string;
    prev_hash: string | null;
    audit_hash: string | null;
    started_at: string;
    completed_at: string | null;
  }>;

  return rows.map((r) => ({
    id: r.id,
    businessDate: r.business_date,
    status: r.status,
    ranByUserId: r.ran_by_user_id,
    summary: JSON.parse(r.summary_json) as NightAuditSummary,
    prevHash: r.prev_hash,
    auditHash: r.audit_hash,
    startedAt: r.started_at,
    completedAt: r.completed_at,
  }));
}

export function verifyNightAuditChain(db: DatabaseSync, propertyId = 1): NightAuditChainVerification {
  const ledgerCheck = verifyLedgerChain(db, propertyId);
  const hasProp = hasColumn(db, 'night_audit_runs', 'property_id');
  const runs = (
    hasProp
      ? db
          .prepare(
            `SELECT business_date, ran_by_user_id, summary_json, prev_hash, audit_hash
             FROM night_audit_runs
             WHERE property_id = ? AND status = 'COMPLETED'
             ORDER BY id ASC`
          )
          .all(propertyId)
      : db
          .prepare(
            `SELECT business_date, ran_by_user_id, summary_json, prev_hash, audit_hash
             FROM night_audit_runs
             WHERE status = 'COMPLETED'
             ORDER BY id ASC`
          )
          .all()
  ) as Array<{
    business_date: string;
    ran_by_user_id: number;
    summary_json: string;
    prev_hash: string | null;
    audit_hash: string | null;
  }>;

  let expectedPrev: string | null = null;
  let checked = 0;

  for (const run of runs) {
    if ((run.prev_hash ?? null) !== expectedPrev) {
      return {
        valid: false,
        checkedRunsCount: checked,
        lastAuditHash: expectedPrev,
        brokenAtBusinessDate: run.business_date,
        ledgerChainValid: ledgerCheck.valid,
        ledgerCheckedCount: ledgerCheck.checkedCount,
        error: `Rupture de chainage Night Audit sur ${run.business_date}.`,
      };
    }

    const summary = JSON.parse(run.summary_json) as NightAuditSummary;
    const expectedHash = computeNightAuditHash({
      businessDate: run.business_date,
      prevHash: run.prev_hash,
      ranByUserId: run.ran_by_user_id,
      summaryJson: run.summary_json,
      ledgerLastChainSeq: summary.ledgerLastChainSeq,
      ledgerLastHash: summary.ledgerLastHash,
    });

    if (run.audit_hash !== expectedHash) {
      return {
        valid: false,
        checkedRunsCount: checked,
        lastAuditHash: expectedPrev,
        brokenAtBusinessDate: run.business_date,
        ledgerChainValid: ledgerCheck.valid,
        ledgerCheckedCount: ledgerCheck.checkedCount,
        error: `Empreinte SHA-256 Night Audit invalide sur ${run.business_date}.`,
      };
    }

    expectedPrev = run.audit_hash;
    checked += 1;
  }

  return {
    valid: ledgerCheck.valid,
    checkedRunsCount: checked,
    lastAuditHash: expectedPrev,
    brokenAtBusinessDate: null,
    ledgerChainValid: ledgerCheck.valid,
    ledgerCheckedCount: ledgerCheck.checkedCount,
    error: ledgerCheck.valid ? null : ledgerCheck.error,
  };
}
