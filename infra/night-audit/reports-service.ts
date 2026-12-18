import type { DatabaseSync } from 'node:sqlite';
import { assertValidYmd } from '../../core/inventory/availability-and-pricing.ts';
import { computeDailyHotelKpis } from '../../core/night-audit/calculations.ts';
import type {
  AlgerianStatutoryReports,
  ManagerFlashReport,
  StatutoryF12Row,
  StatutoryF31Row,
  StatutoryF36Row,
  StatutoryF7Row,
  TrialBalanceReport,
  TrialBalanceRow,
} from '../../core/night-audit/types.ts';
import { getCurrentBusinessDate, hasColumn } from '../inventory/db-tx.ts';
import { resolveSystemTxCodes } from './precheck-and-chain.ts';

function resolveTargetDate(db: DatabaseSync, businessDate?: string, propertyId = 1): string {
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

export function getAlgerianStatutoryReports(
  db: DatabaseSync,
  businessDate?: string,
  propertyId = 1
): AlgerianStatutoryReports {
  const bdate = resolveTargetDate(db, businessDate, propertyId);
  const { roomTxCode } = resolveSystemTxCodes(db);
  const roomTxId = roomTxCode ? roomTxCode.id : -1;

  const hasResProp = hasColumn(db, 'reservations', 'property_id');
  const hasLeProp = hasColumn(db, 'ledger_entries', 'property_id');
  const hasRtProp = hasColumn(db, 'room_types', 'property_id');

  // F12: Paid invoices issued on businessDate (excluding unpaid direct-bill debtor windows)
  const rawF12 = (
    hasResProp
      ? db
          .prepare(
            `SELECT inv.id AS invoice_id, inv.invoice_no, r.confirmation_no,
                    TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS payer_name,
                    inv.total_minor, inv.issued_at
             FROM invoices inv
             JOIN folio_windows fw ON fw.id = inv.folio_window_id
             JOIN folios f ON f.id = fw.folio_id
             JOIN reservations r ON r.id = f.reservation_id
             JOIN profiles p ON p.id = fw.payer_profile_id
             WHERE r.property_id = ? AND inv.business_date = ?
               AND NOT (fw.window_no = 2 AND p.direct_bill_enabled = 1)
             ORDER BY inv.id ASC`
          )
          .all(propertyId, bdate)
      : db
          .prepare(
            `SELECT inv.id AS invoice_id, inv.invoice_no, r.confirmation_no,
                    TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS payer_name,
                    inv.total_minor, inv.issued_at
             FROM invoices inv
             JOIN folio_windows fw ON fw.id = inv.folio_window_id
             JOIN folios f ON f.id = fw.folio_id
             JOIN reservations r ON r.id = f.reservation_id
             JOIN profiles p ON p.id = fw.payer_profile_id
             WHERE inv.business_date = ?
               AND NOT (fw.window_no = 2 AND p.direct_bill_enabled = 1)
             ORDER BY inv.id ASC`
          )
          .all(bdate)
  ) as Array<{
    invoice_id: number;
    invoice_no: string;
    confirmation_no: string;
    payer_name: string;
    total_minor: number;
    issued_at: string;
  }>;

  const f12Rows: StatutoryF12Row[] = rawF12.map((r) => ({
    invoiceId: r.invoice_id,
    invoiceNo: r.invoice_no,
    confirmationNo: r.confirmation_no,
    payerName: r.payer_name,
    totalMinor: r.total_minor,
    issuedAt: r.issued_at,
  }));

  // F7: Debtor / Direct-Bill open receivables as of businessDate
  const rawF7 = (
    hasResProp
      ? db
          .prepare(
            `SELECT r.id AS reservation_id, r.confirmation_no,
                    TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS company_name,
                    p.tax_id, p.ar_account_no,
                    SUM(le.amount_minor) AS outstanding_minor
             FROM folio_windows fw
             JOIN folios f ON f.id = fw.folio_id
             JOIN reservations r ON r.id = f.reservation_id
             JOIN profiles p ON p.id = fw.payer_profile_id
             JOIN ledger_entries le ON le.folio_window_id = fw.id
             WHERE r.property_id = ? AND fw.window_no = 2 AND p.direct_bill_enabled = 1 AND le.business_date <= ?
             GROUP BY r.id, r.confirmation_no, company_name, p.tax_id, p.ar_account_no
             HAVING SUM(le.amount_minor) > 0
             ORDER BY outstanding_minor DESC`
          )
          .all(propertyId, bdate)
      : db
          .prepare(
            `SELECT r.id AS reservation_id, r.confirmation_no,
                    TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS company_name,
                    p.tax_id, p.ar_account_no,
                    SUM(le.amount_minor) AS outstanding_minor
             FROM folio_windows fw
             JOIN folios f ON f.id = fw.folio_id
             JOIN reservations r ON r.id = f.reservation_id
             JOIN profiles p ON p.id = fw.payer_profile_id
             JOIN ledger_entries le ON le.folio_window_id = fw.id
             WHERE fw.window_no = 2 AND p.direct_bill_enabled = 1 AND le.business_date <= ?
             GROUP BY r.id, r.confirmation_no, company_name, p.tax_id, p.ar_account_no
             HAVING SUM(le.amount_minor) > 0
             ORDER BY outstanding_minor DESC`
          )
          .all(bdate)
  ) as Array<{
    reservation_id: number;
    confirmation_no: string;
    company_name: string;
    tax_id: string | null;
    ar_account_no: string | null;
    outstanding_minor: number;
  }>;

  const f7Rows: StatutoryF7Row[] = rawF7.map((r) => ({
    reservationId: r.reservation_id,
    confirmationNo: r.confirmation_no,
    companyName: r.company_name,
    taxId: r.tax_id,
    arAccountNo: r.ar_account_no,
    outstandingMinor: r.outstanding_minor,
  }));

  // F31: Cashier receipts collected on businessDate
  const rawF31 = (
    hasLeProp
      ? db
          .prepare(
            `SELECT le.cashier_session_id,
                    COALESCE(u.full_name, 'SYSTEM') AS cashier_name,
                    tc.code AS payment_code, tc.label AS payment_label,
                    COUNT(le.id) AS cnt,
                    COALESCE(SUM(-le.amount_minor), 0) AS collected_minor
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             LEFT JOIN cashier_sessions cs ON cs.id = le.cashier_session_id
             LEFT JOIN users u ON u.id = cs.user_id
             WHERE le.property_id = ? AND le.business_date = ?
               AND le.entry_type IN ('PAYMENT', 'DEPOSIT')
               AND le.amount_minor < 0
             GROUP BY le.cashier_session_id, cashier_name, tc.code, tc.label
             ORDER BY le.cashier_session_id ASC, tc.code ASC`
          )
          .all(propertyId, bdate)
      : db
          .prepare(
            `SELECT le.cashier_session_id,
                    COALESCE(u.full_name, 'SYSTEM') AS cashier_name,
                    tc.code AS payment_code, tc.label AS payment_label,
                    COUNT(le.id) AS cnt,
                    COALESCE(SUM(-le.amount_minor), 0) AS collected_minor
             FROM ledger_entries le
             JOIN transaction_codes tc ON tc.id = le.transaction_code_id
             LEFT JOIN cashier_sessions cs ON cs.id = le.cashier_session_id
             LEFT JOIN users u ON u.id = cs.user_id
             WHERE le.business_date = ?
               AND le.entry_type IN ('PAYMENT', 'DEPOSIT')
               AND le.amount_minor < 0
             GROUP BY le.cashier_session_id, cashier_name, tc.code, tc.label
             ORDER BY le.cashier_session_id ASC, tc.code ASC`
          )
          .all(bdate)
  ) as Array<{
    cashier_session_id: number | null;
    cashier_name: string;
    payment_code: string;
    payment_label: string;
    cnt: number;
    collected_minor: number;
  }>;

  const f31Rows: StatutoryF31Row[] = rawF31.map((r) => ({
    cashierSessionId: r.cashier_session_id,
    cashierName: r.cashier_name,
    paymentCode: r.payment_code,
    paymentLabel: r.payment_label,
    count: r.cnt,
    collectedMinor: r.collected_minor,
  }));

  // F36: Room occupancy & room revenue by room type
  const roomTypes = (
    hasRtProp
      ? db.prepare(`SELECT id, code, name FROM room_types WHERE property_id = ? ORDER BY id ASC`).all(propertyId)
      : db.prepare(`SELECT id, code, name FROM room_types ORDER BY id ASC`).all()
  ) as Array<{ id: number; code: string; name: string }>;

  const f36Rows: StatutoryF36Row[] = roomTypes.map((rt) => {
    const totalRooms = (
      db.prepare(`SELECT COUNT(*) AS cnt FROM rooms WHERE room_type_id = ? AND is_active = 1`).get(rt.id) as {
        cnt: number;
      }
    ).cnt;
    const oooRooms = (
      db
        .prepare(
          `SELECT COUNT(DISTINCT b.room_id) AS cnt
           FROM room_blocks_ooo b
           JOIN rooms rm ON rm.id = b.room_id
           WHERE rm.room_type_id = ? AND b.block_type = 'OOO' AND b.start_date <= ? AND b.end_date >= ?`
        )
        .get(rt.id, bdate, bdate) as { cnt: number }
    ).cnt;
    const occupiedRooms = (
      (hasResProp
        ? db
            .prepare(
              `SELECT COUNT(DISTINCT rn.reservation_id) AS cnt
               FROM reservation_nights rn
               JOIN reservations r ON r.id = rn.reservation_id
               WHERE r.property_id = ? AND rn.stay_date = ? AND rn.room_type_id = ?
                 AND rn.status IN ('IN_HOUSE', 'COMPLETED')
                 AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')`
            )
            .get(propertyId, bdate, rt.id)
        : db
            .prepare(
              `SELECT COUNT(DISTINCT rn.reservation_id) AS cnt
               FROM reservation_nights rn
               JOIN reservations r ON r.id = rn.reservation_id
               WHERE rn.stay_date = ? AND rn.room_type_id = ?
                 AND rn.status IN ('IN_HOUSE', 'COMPLETED')
                 AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')`
            )
            .get(bdate, rt.id)) as { cnt: number }
    ).cnt;
    const revRow = (
      hasResProp
        ? db
            .prepare(
              `SELECT COALESCE(SUM(le.amount_minor), 0) AS rev
               FROM ledger_entries le
               JOIN folio_windows fw ON fw.id = le.folio_window_id
               JOIN folios f ON f.id = fw.folio_id
               JOIN reservations r ON r.id = f.reservation_id
               WHERE r.property_id = ? AND le.business_date = ? AND le.transaction_code_id = ? AND r.room_type_id = ?`
            )
            .get(propertyId, bdate, roomTxId, rt.id)
        : db
            .prepare(
              `SELECT COALESCE(SUM(le.amount_minor), 0) AS rev
               FROM ledger_entries le
               JOIN folio_windows fw ON fw.id = le.folio_window_id
               JOIN folios f ON f.id = fw.folio_id
               JOIN reservations r ON r.id = f.reservation_id
               WHERE le.business_date = ? AND le.transaction_code_id = ? AND r.room_type_id = ?`
            )
            .get(bdate, roomTxId, rt.id)
    ) as { rev: number };

    const kpi = computeDailyHotelKpis({
      totalActiveRooms: totalRooms,
      oooRooms,
      occupiedRooms,
      roomRevenueMinor: revRow.rev,
      otherRevenueMinor: 0,
      paymentsCollectedMinor: 0,
      totalStayNights: 0,
      stayCount: 0,
    });

    return {
      roomTypeId: rt.id,
      roomTypeCode: rt.code,
      roomTypeName: rt.name,
      totalRooms,
      oooRooms,
      sellableRooms: kpi.sellableRooms,
      occupiedRooms,
      occupancyPct: kpi.occupancyPct,
      roomRevenueMinor: revRow.rev,
      adrMinor: kpi.adrMinor,
      revParMinor: kpi.revParMinor,
    };
  });

  return {
    businessDate: bdate,
    f12PaidInvoices: {
      rows: f12Rows,
      totalMinor: f12Rows.reduce((s, r) => s + r.totalMinor, 0),
    },
    f7DebtorReceivables: {
      rows: f7Rows,
      totalOutstandingMinor: f7Rows.reduce((s, r) => s + r.outstandingMinor, 0),
    },
    f31CashierReceipts: {
      rows: f31Rows,
      totalCollectedMinor: f31Rows.reduce((s, r) => s + r.collectedMinor, 0),
    },
    f36RoomOccupancyRevenue: {
      rows: f36Rows,
      totalRoomRevenueMinor: f36Rows.reduce((s, r) => s + r.roomRevenueMinor, 0),
    },
  };
}
