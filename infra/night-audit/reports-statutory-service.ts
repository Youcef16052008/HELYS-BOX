import type { DatabaseSync } from 'node:sqlite';
import { computeDailyHotelKpis } from '../../core/night-audit/calculations.ts';
import type {
  AlgerianStatutoryReports,
  StatutoryF12Row,
  StatutoryF31Row,
  StatutoryF36Row,
  StatutoryF7Row,
} from '../../core/night-audit/types.ts';
import { hasColumn, hasTable } from '../inventory/db-tx.ts';
import { resolveSystemTxCodes } from './precheck-and-chain.ts';
import { resolveTargetDate } from './reports-management-service.ts';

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

  // F31: Cashier receipts collected on businessDate (ledger + AR CASH & stamp duty)
  const hasArTable = hasTable(db, 'ar_settlements');
  const hasArStamp = hasArTable && hasColumn(db, 'ar_settlements', 'stamp_duty_minor');
  const hasArCsCol = hasArTable && hasColumn(db, 'ar_settlements', 'cashier_session_id');
  const arF31Union = hasArTable
    ? `UNION ALL
       SELECT ${hasArCsCol ? 's.cashier_session_id' : 'NULL'} AS cashier_session_id,
              COALESCE(u.full_name, 'SYSTEM') AS cashier_name,
              'CASH' AS payment_code,
              'Especes (AR)' AS payment_label,
              COUNT(s.id) AS cnt,
              COALESCE(SUM(s.amount_minor + ${hasArStamp ? 'COALESCE(s.stamp_duty_minor, 0)' : '0'}), 0) AS collected_minor
       FROM ar_settlements s
       ${hasArCsCol ? 'LEFT JOIN cashier_sessions cs ON cs.id = s.cashier_session_id' : ''}
       LEFT JOIN users u ON u.id = ${hasArCsCol ? 'cs.user_id' : 's.recorded_by'}
       WHERE s.property_id = ? AND s.received_at = ?
         AND s.payment_method = 'CASH'
       GROUP BY ${hasArCsCol ? 's.cashier_session_id,' : ''} cashier_name`
    : '';

  const rawF31 = (
    hasLeProp
      ? db
          .prepare(
            `SELECT cashier_session_id, cashier_name, payment_code, payment_label,
                    SUM(cnt) AS cnt, SUM(collected_minor) AS collected_minor
             FROM (
               SELECT le.cashier_session_id,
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
               ${arF31Union}
             )
             GROUP BY cashier_session_id, cashier_name, payment_code, payment_label
             ORDER BY cashier_session_id ASC, payment_code ASC`
          )
          .all(...(hasArTable ? [propertyId, bdate, propertyId, bdate] : [propertyId, bdate]))
      : db
          .prepare(
            `SELECT cashier_session_id, cashier_name, payment_code, payment_label,
                    SUM(cnt) AS cnt, SUM(collected_minor) AS collected_minor
             FROM (
               SELECT le.cashier_session_id,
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
               ${arF31Union}
             )
             GROUP BY cashier_session_id, cashier_name, payment_code, payment_label
             ORDER BY cashier_session_id ASC, payment_code ASC`
          )
          .all(...(hasArTable ? [bdate, propertyId, bdate] : [bdate]))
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
