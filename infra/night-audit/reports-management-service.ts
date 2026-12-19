import type { DatabaseSync } from 'node:sqlite';
import { assertValidYmd } from '../../core/inventory/availability-and-pricing.ts';
import { computeDailyHotelKpis } from '../../core/night-audit/calculations.ts';
import type {
  ManagerFlashReport,
  TrialBalanceReport,
  TrialBalanceRow,
} from '../../core/night-audit/types.ts';
import { getCurrentBusinessDate, hasColumn } from '../inventory/db-tx.ts';
import { resolveSystemTxCodes } from './precheck-and-chain.ts';

export function resolveTargetDate(db: DatabaseSync, businessDate?: string, propertyId = 1): string {
  if (!businessDate) return getCurrentBusinessDate(db, propertyId);
  assertValidYmd(businessDate, 'businessDate');
  return businessDate;
}

export function getManagerFlashReport(
  db: DatabaseSync,
  businessDate?: string,
  propertyId = 1
): ManagerFlashReport {
  const bdate = resolveTargetDate(db, businessDate, propertyId);
  const { roomTxCode } = resolveSystemTxCodes(db);
  const roomTxId = roomTxCode ? roomTxCode.id : -1;

  const hasRmProp = hasColumn(db, 'rooms', 'property_id');
  const hasOooProp = hasColumn(db, 'room_blocks_ooo', 'property_id');
  const hasResProp = hasColumn(db, 'reservations', 'property_id');
  const hasLeProp = hasColumn(db, 'ledger_entries', 'property_id');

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
          .get(propertyId, bdate, bdate)
      : db
          .prepare(
            `SELECT COUNT(DISTINCT room_id) AS cnt FROM room_blocks_ooo
             WHERE block_type = 'OOO' AND start_date <= ? AND end_date >= ?`
          )
          .get(bdate, bdate)) as { cnt: number }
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
          .get(propertyId, bdate)
      : db
          .prepare(
            `SELECT COUNT(DISTINCT rn.reservation_id) AS cnt
             FROM reservation_nights rn
             JOIN reservations r ON r.id = rn.reservation_id
             WHERE rn.stay_date = ?
               AND rn.status IN ('IN_HOUSE', 'COMPLETED')
               AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')`
          )
          .get(bdate)) as { cnt: number }
  ).cnt;

  const stayStats = (
    hasResProp
      ? db
          .prepare(
            `SELECT COUNT(*) AS stay_count,
                    COALESCE(SUM(CASE WHEN r.is_day_use = 1 THEN 1 WHEN r.status = 'CHECKED_OUT' THEN CAST(julianday(r.departure_date) - julianday(r.arrival_date) AS INTEGER) ELSE CAST(julianday(?) - julianday(r.arrival_date) AS INTEGER) + 1 END), 0) AS total_nights
             FROM reservations r
             WHERE r.property_id = ?
               AND r.id IN (
                 SELECT DISTINCT rn.reservation_id FROM reservation_nights rn
                 WHERE rn.stay_date = ? AND rn.status IN ('IN_HOUSE', 'COMPLETED')
               ) AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')`
          )
          .get(propertyId, bdate, bdate)
      : db
          .prepare(
            `SELECT COUNT(*) AS stay_count,
                    COALESCE(SUM(CASE WHEN r.is_day_use = 1 THEN 1 WHEN r.status = 'CHECKED_OUT' THEN CAST(julianday(r.departure_date) - julianday(r.arrival_date) AS INTEGER) ELSE CAST(julianday(?) - julianday(r.arrival_date) AS INTEGER) + 1 END), 0) AS total_nights
             FROM reservations r
             WHERE r.id IN (
               SELECT DISTINCT rn.reservation_id FROM reservation_nights rn
               WHERE rn.stay_date = ? AND rn.status IN ('IN_HOUSE', 'COMPLETED')
             ) AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')`
          )
          .get(bdate, bdate)
  ) as { stay_count: number; total_nights: number };

  const rev = (
    hasLeProp
      ? db
          .prepare(
            `SELECT
               COALESCE(SUM(CASE WHEN le.transaction_code_id = ? AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID') THEN le.amount_minor ELSE 0 END), 0) AS room_rev,
               COALESCE(SUM(CASE WHEN le.transaction_code_id != ? AND tc.category IN ('CHARGE', 'ADJUSTMENT') AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID') THEN le.amount_minor ELSE 0 END), 0) AS other_rev,
               COALESCE(SUM(CASE WHEN le.entry_type IN ('PAYMENT', 'DEPOSIT') AND le.amount_minor < 0 THEN -le.amount_minor ELSE 0 END), 0) AS payments
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE le.property_id = ? AND le.business_date = ?`
          )
          .get(roomTxId, roomTxId, propertyId, bdate)
      : db
          .prepare(
            `SELECT
               COALESCE(SUM(CASE WHEN le.transaction_code_id = ? AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID') THEN le.amount_minor ELSE 0 END), 0) AS room_rev,
               COALESCE(SUM(CASE WHEN le.transaction_code_id != ? AND tc.category IN ('CHARGE', 'ADJUSTMENT') AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID') THEN le.amount_minor ELSE 0 END), 0) AS other_rev,
               COALESCE(SUM(CASE WHEN le.entry_type IN ('PAYMENT', 'DEPOSIT') AND le.amount_minor < 0 THEN -le.amount_minor ELSE 0 END), 0) AS payments
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE le.business_date = ?`
          )
          .get(roomTxId, roomTxId, bdate)
  ) as { room_rev: number; other_rev: number; payments: number };

  const ops = (
    hasResProp
      ? db
          .prepare(
            `SELECT
               SUM(CASE WHEN arrival_date = ? AND status IN ('CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT') THEN 1 ELSE 0 END) AS arrivals,
               SUM(CASE WHEN departure_date = ? AND status IN ('CHECKED_IN', 'CHECKED_OUT') THEN 1 ELSE 0 END) AS departures,
               SUM(CASE WHEN status = 'CHECKED_IN' THEN 1 ELSE 0 END) AS in_house,
               SUM(CASE WHEN arrival_date = ? AND status = 'NO_SHOW' THEN 1 ELSE 0 END) AS no_shows
             FROM reservations
             WHERE property_id = ?`
          )
          .get(bdate, bdate, bdate, propertyId)
      : db
          .prepare(
            `SELECT
               SUM(CASE WHEN arrival_date = ? AND status IN ('CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT') THEN 1 ELSE 0 END) AS arrivals,
               SUM(CASE WHEN departure_date = ? AND status IN ('CHECKED_IN', 'CHECKED_OUT') THEN 1 ELSE 0 END) AS departures,
               SUM(CASE WHEN status = 'CHECKED_IN' THEN 1 ELSE 0 END) AS in_house,
               SUM(CASE WHEN arrival_date = ? AND status = 'NO_SHOW' THEN 1 ELSE 0 END) AS no_shows
             FROM reservations`
          )
          .get(bdate, bdate, bdate)
  ) as {
    arrivals: number | null;
    departures: number | null;
    in_house: number | null;
    no_shows: number | null;
  };

  const directBillRow = (
    hasLeProp
      ? db
          .prepare(
            `SELECT COALESCE(SUM(win_bal), 0) AS total
             FROM (
               SELECT fw.id, SUM(le.amount_minor) AS win_bal
               FROM folio_windows fw
               JOIN profiles p ON p.id = fw.payer_profile_id
               JOIN ledger_entries le ON le.folio_window_id = fw.id
               WHERE le.property_id = ? AND fw.window_no = 2 AND p.direct_bill_enabled = 1 AND le.business_date <= ?
               GROUP BY fw.id
               HAVING SUM(le.amount_minor) > 0
             )`
          )
          .get(propertyId, bdate)
      : db
          .prepare(
            `SELECT COALESCE(SUM(win_bal), 0) AS total
             FROM (
               SELECT fw.id, SUM(le.amount_minor) AS win_bal
               FROM folio_windows fw
               JOIN profiles p ON p.id = fw.payer_profile_id
               JOIN ledger_entries le ON le.folio_window_id = fw.id
               WHERE fw.window_no = 2 AND p.direct_bill_enabled = 1 AND le.business_date <= ?
               GROUP BY fw.id
               HAVING SUM(le.amount_minor) > 0
             )`
          )
          .get(bdate)
  ) as { total: number };

  return {
    businessDate: bdate,
    kpis: computeDailyHotelKpis({
      totalActiveRooms,
      oooRooms,
      occupiedRooms,
      roomRevenueMinor: rev.room_rev,
      otherRevenueMinor: rev.other_rev,
      paymentsCollectedMinor: rev.payments,
      totalStayNights: stayStats.total_nights,
      stayCount: stayStats.stay_count,
    }),
    arrivalsCount: ops.arrivals ?? 0,
    departuresCount: ops.departures ?? 0,
    inHouseCount: ops.in_house ?? 0,
    noShowsCount: ops.no_shows ?? 0,
    directBillOutstandingMinor: directBillRow.total,
  };
}

export function getTrialBalanceReport(
  db: DatabaseSync,
  businessDate?: string,
  propertyId = 1
): TrialBalanceReport {
  const bdate = resolveTargetDate(db, businessDate, propertyId);
  const hasLeProp = hasColumn(db, 'ledger_entries', 'property_id');
  const raw = (
    hasLeProp
      ? db
          .prepare(
            `SELECT tc.id AS transaction_code_id, tc.code, tc.label, tc.category,
                    COUNT(le.id) AS entry_count,
                    COALESCE(SUM(CASE WHEN le.amount_minor > 0 THEN le.amount_minor ELSE 0 END), 0) AS debit_minor,
                    COALESCE(SUM(CASE WHEN le.amount_minor < 0 THEN -le.amount_minor ELSE 0 END), 0) AS credit_minor,
                    COALESCE(SUM(le.amount_minor), 0) AS net_minor
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE le.property_id = ? AND le.business_date = ?
             GROUP BY tc.id, tc.code, tc.label, tc.category
             ORDER BY tc.category ASC, tc.code ASC`
          )
          .all(propertyId, bdate)
      : db
          .prepare(
            `SELECT tc.id AS transaction_code_id, tc.code, tc.label, tc.category,
                    COUNT(le.id) AS entry_count,
                    COALESCE(SUM(CASE WHEN le.amount_minor > 0 THEN le.amount_minor ELSE 0 END), 0) AS debit_minor,
                    COALESCE(SUM(CASE WHEN le.amount_minor < 0 THEN -le.amount_minor ELSE 0 END), 0) AS credit_minor,
                    COALESCE(SUM(le.amount_minor), 0) AS net_minor
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             WHERE le.business_date = ?
             GROUP BY tc.id, tc.code, tc.label, tc.category
             ORDER BY tc.category ASC, tc.code ASC`
          )
          .all(bdate)
  ) as Array<{
    transaction_code_id: number;
    code: string;
    label: string;
    category: string;
    entry_count: number;
    debit_minor: number;
    credit_minor: number;
    net_minor: number;
  }>;

  const rows: TrialBalanceRow[] = raw.map((r) => ({
    transactionCodeId: r.transaction_code_id,
    code: r.code,
    label: r.label,
    category: r.category,
    entryCount: r.entry_count,
    debitMinor: r.debit_minor,
    creditMinor: r.credit_minor,
    netMinor: r.net_minor,
  }));

  const totalDebitMinor = rows.reduce((s, r) => s + r.debitMinor, 0);
  const totalCreditMinor = rows.reduce((s, r) => s + r.creditMinor, 0);

  return {
    businessDate: bdate,
    rows,
    totalDebitMinor,
    totalCreditMinor,
    netBalanceMinor: totalDebitMinor - totalCreditMinor,
  };
}
