import type { DatabaseSync } from 'node:sqlite';
import { computeOccupancyPct } from '../../core/dashboard/dashboard-math.ts';
import type {
  BookingSourceSlice,
  DateWindow,
  OperationsLiveSummary,
  PaymentMethodSlice,
} from '../../core/dashboard/dashboard-math.ts';

import { listHousekeepingDiscrepancies } from '../operations/housekeeping-discrepancy-service.ts';

export function inPlaceholders(ids: readonly number[]): string {
  return ids.map(() => '?').join(', ');
}

export function queryOperationsLive(
  db: DatabaseSync,
  propertyIds: readonly number[],
  businessDate: string
): OperationsLiveSummary {
  const ph = inPlaceholders(propertyIds);

  const arrivalsRow = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'CHECKED_IN' THEN 1 ELSE 0 END) AS checked_in,
         SUM(CASE WHEN status IN ('CONFIRMED', 'CHECKED_IN') THEN 1 ELSE 0 END) AS expected
       FROM reservations
       WHERE property_id IN (${ph})
         AND arrival_date = ?
         AND status NOT IN ('CANCELLED', 'NO_SHOW')`
    )
    .get(...propertyIds, businessDate) as { checked_in: number | null; expected: number | null };

  const arrCheckedIn = arrivalsRow.checked_in ?? 0;
  const arrExpected = arrivalsRow.expected ?? 0;
  const arrPending = Math.max(0, arrExpected - arrCheckedIn);
  const arrProgress = arrExpected > 0 ? Math.round((arrCheckedIn / arrExpected) * 100) : 100;

  const depRows = db
    .prepare(
      `SELECT r.id, r.status,
              COALESCE((
                SELECT SUM(le.amount_minor)
                FROM folios f
                JOIN folio_windows fw ON fw.folio_id = f.id
                JOIN ledger_entries le ON le.folio_window_id = fw.id
                WHERE f.reservation_id = r.id
              ), 0) AS balance_minor
       FROM reservations r
       WHERE r.property_id IN (${ph})
         AND r.departure_date = ?
         AND r.status IN ('CHECKED_IN', 'CHECKED_OUT')`
    )
    .all(...propertyIds, businessDate) as Array<{
    id: number;
    status: string;
    balance_minor: number;
  }>;

  let depCheckedOut = 0;
  let depUnpaidCount = 0;
  let depUnpaidMinor = 0;
  for (const d of depRows) {
    if (d.status === 'CHECKED_OUT') depCheckedOut += 1;
    if (d.balance_minor > 0) {
      depUnpaidCount += 1;
      depUnpaidMinor += d.balance_minor;
    }
  }

  const roomRows = db
    .prepare(
      `SELECT r.id, r.hk_status, r.fo_status,
              (SELECT b.block_type FROM room_blocks_ooo b
               WHERE b.room_id = r.id AND ? BETWEEN b.start_date AND b.end_date
               ORDER BY CASE b.block_type WHEN 'OOO' THEN 1 ELSE 2 END LIMIT 1) AS active_block
       FROM rooms r
       WHERE r.property_id IN (${ph}) AND r.is_active = 1`
    )
    .all(businessDate, ...propertyIds) as Array<{
    id: number;
    hk_status: string;
    fo_status: string;
    active_block: string | null;
  }>;

  let occupied = 0;
  let vacantCleanInspected = 0;
  let vacantDirtyPickup = 0;
  let ooo = 0;
  let oos = 0;

  for (const rm of roomRows) {
    if (rm.active_block === 'OOO') {
      ooo += 1;
      continue;
    }
    if (rm.active_block === 'OOS') {
      oos += 1;
    }
    if (rm.fo_status === 'OCCUPIED') {
      occupied += 1;
    } else if (rm.hk_status === 'CLEAN' || rm.hk_status === 'INSPECTED') {
      vacantCleanInspected += 1;
    } else {
      vacantDirtyPickup += 1;
    }
  }

  const totalActiveRooms = roomRows.length;
  const sellableRooms = Math.max(0, totalActiveRooms - ooo);
  const occupancyPct = computeOccupancyPct(occupied, sellableRooms);

  const queueRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM reservations
       WHERE property_id IN (${ph})
         AND status = 'CONFIRMED'
         AND queue_entered_at IS NOT NULL`
    )
    .get(...propertyIds) as { cnt: number };

  const cashierRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM cashier_sessions
       WHERE property_id IN (${ph}) AND status = 'OPEN'`
    )
    .get(...propertyIds) as { cnt: number };

  const tracesRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM traces_alerts ta
       JOIN reservations r ON r.id = ta.reservation_id
       WHERE r.property_id IN (${ph})
         AND ta.resolved_at IS NULL
         AND (ta.target_date IS NULL OR ta.target_date <= ?)`
    )
    .get(...propertyIds, businessDate) as { cnt: number };

  const foMismatchRows = db
    .prepare(
      `SELECT r.id
       FROM rooms r
       WHERE r.property_id IN (${ph}) AND r.is_active = 1
         AND (
           (r.fo_status = 'OCCUPIED' AND NOT EXISTS (
             SELECT 1 FROM reservations res WHERE res.room_id = r.id AND res.status = 'CHECKED_IN'
           ))
           OR
           (r.fo_status = 'VACANT' AND EXISTS (
             SELECT 1 FROM reservations res WHERE res.room_id = r.id AND res.status = 'CHECKED_IN'
           ))
         )`
    )
    .all(...propertyIds) as Array<{ id: number }>;

  const physicalDiscrepancies = listHousekeepingDiscrepancies(db, propertyIds);
  const discrepancyRoomIds = new Set<number>([
    ...foMismatchRows.map((r) => r.id),
    ...physicalDiscrepancies.map((d) => d.roomId),
  ]);
  const skipSleepCount = discrepancyRoomIds.size;

  const alertsTotal =
    queueRow.cnt + depUnpaidCount + cashierRow.cnt + tracesRow.cnt + skipSleepCount;

  return {
    businessDate,
    arrivals: {
      checkedIn: arrCheckedIn,
      expected: arrExpected,
      pending: arrPending,
      progressPct: arrProgress,
    },
    departures: {
      checkedOut: depCheckedOut,
      expected: depRows.length,
      pending: Math.max(0, depRows.length - depCheckedOut),
      unpaidCount: depUnpaidCount,
      unpaidBalanceMinor: depUnpaidMinor,
    },
    occupancyNow: {
      totalActiveRooms,
      sellableRooms,
      occupied,
      vacantCleanInspected,
      vacantDirtyPickup,
      ooo,
      oos,
      occupancyPct,
    },
    alerts: {
      total: alertsTotal,
      queueGuests: queueRow.cnt,
      unsettledDepartures: depUnpaidCount,
      openCashierSessions: cashierRow.cnt,
      unresolvedTracesToday: tracesRow.cnt,
      skipSleepDiscrepancies: skipSleepCount,
    },
  };
}

export function queryBalancesAndBreakdowns(
  db: DatabaseSync,
  propertyIds: readonly number[],
  window: DateWindow
): {
  outstandingMinor: number;
  directBillMinor: number;
  paymentMethods: PaymentMethodSlice[];
  bookingSources: BookingSourceSlice[];
} {
  const ph = inPlaceholders(propertyIds);

  const balanceRows = db
    .prepare(
      `SELECT fw.window_no, r.payment_method, COALESCE(SUM(le.amount_minor), 0) AS bal
       FROM folio_windows fw
       JOIN folios f ON f.id = fw.folio_id
       JOIN reservations r ON r.id = f.reservation_id
       LEFT JOIN ledger_entries le ON le.folio_window_id = fw.id
       WHERE r.property_id IN (${ph})
         AND r.status IN ('CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT')
       GROUP BY fw.id`
    )
    .all(...propertyIds) as Array<{ window_no: number; payment_method: string; bal: number }>;

  let outstandingMinor = 0;
  let directBillMinor = 0;
  for (const row of balanceRows) {
    if (row.bal > 0) {
      outstandingMinor += row.bal;
      if (row.window_no === 2 || row.payment_method === 'DIRECT_BILL') {
        directBillMinor += row.bal;
      }
    }
  }

  const payRows = db
    .prepare(
      `SELECT tc.code, COALESCE(-SUM(le.amount_minor), 0) AS amount_minor
       FROM ledger_entries le
       JOIN folio_windows fw ON fw.id = le.folio_window_id
       JOIN folios f ON f.id = fw.folio_id
       JOIN reservations r ON r.id = f.reservation_id
       JOIN transaction_codes tc ON tc.id = le.transaction_code_id
       WHERE r.property_id IN (${ph})
         AND le.business_date BETWEEN ? AND ?
         AND le.entry_type IN ('PAYMENT', 'DEPOSIT')
       GROUP BY tc.code`
    )
    .all(...propertyIds, window.start, window.end) as Array<{ code: string; amount_minor: number }>;

  const methodTotals: Record<'CASH' | 'CARD' | 'BANK_TRANSFER' | 'DIRECT_BILL', number> = {
    CASH: 0,
    CARD: 0,
    BANK_TRANSFER: 0,
    DIRECT_BILL: 0,
  };

  // The chart must represent PERIODS COLLECTIONS only. Direct Bill / folio
  // receivables (outstanding balances) are reported separately in
  // `directBillMinor` and must never be mixed into a payment method.
  for (const pr of payRows) {
    // Keep the sign: a refund/credit entry reduces its method (never clamped).
    const amt = pr.amount_minor;
    if (pr.code === 'CASH') methodTotals.CASH += amt;
    else if (pr.code === 'CARD') methodTotals.CARD += amt;
    else if (
      pr.code === 'WIRE' ||
      pr.code === 'BANK_TRANSFER' ||
      pr.code === 'CHEQUE' ||
      pr.code === 'CHECK'
    ) {
      methodTotals.BANK_TRANSFER += amt;
    } else {
      // DIRECT_BILL or any other receipt code: still a real collection.
      methodTotals.DIRECT_BILL += amt;
    }
  }

  // Sum of the slices == total collected in the period (no receivables injected).
  const totalPayVol =
    methodTotals.CASH +
    methodTotals.CARD +
    methodTotals.BANK_TRANSFER +
    methodTotals.DIRECT_BILL;

  const paymentMethods: PaymentMethodSlice[] = (
    ['CASH', 'CARD', 'BANK_TRANSFER', 'DIRECT_BILL'] as const
  ).map((key) => ({
    key,
    amountMinor: methodTotals[key],
    sharePct:
      totalPayVol > 0 ? Math.round((methodTotals[key] / totalPayVol) * 1000) / 10 : 0,
  }));

  const sourceRows = db
    .prepare(
      `SELECT r.source_channel, r.company_profile_id,
              COUNT(DISTINCT r.id) AS res_count,
              COALESCE(SUM(rn.rate_minor), 0) AS rev_minor
       FROM reservations r
       JOIN reservation_nights rn ON rn.reservation_id = r.id
       WHERE r.property_id IN (${ph})
         AND rn.stay_date BETWEEN ? AND ?
         AND rn.status IN ('RESERVED', 'IN_HOUSE', 'COMPLETED')
         AND r.status NOT IN ('CANCELLED', 'NO_SHOW')
       GROUP BY r.source_channel, CASE WHEN r.company_profile_id IS NOT NULL THEN 1 ELSE 0 END`
    )
    .all(...propertyIds, window.start, window.end) as Array<{
    source_channel: string;
    company_profile_id: number | null;
    res_count: number;
    rev_minor: number;
  }>;

  const srcBuckets: Record<'DIRECT' | 'WALK_IN' | 'CORPORATE' | 'OTA', { count: number; rev: number }> = {
    DIRECT: { count: 0, rev: 0 },
    WALK_IN: { count: 0, rev: 0 },
    CORPORATE: { count: 0, rev: 0 },
    OTA: { count: 0, rev: 0 },
  };

  for (const sr of sourceRows) {
    const ch = (sr.source_channel || 'DIRECT').toUpperCase();
    let key: 'DIRECT' | 'WALK_IN' | 'CORPORATE' | 'OTA' = 'DIRECT';
    if (ch === 'WALK_IN' || ch === 'WALKIN') key = 'WALK_IN';
    else if (ch === 'OTA' || ch === 'BOOKING' || ch === 'EXPEDIA') key = 'OTA';
    else if (ch === 'CORPORATE' || sr.company_profile_id !== null) key = 'CORPORATE';
    srcBuckets[key].count += sr.res_count;
    srcBuckets[key].rev += sr.rev_minor;
  }

  const totalSrcCount =
    srcBuckets.DIRECT.count +
    srcBuckets.WALK_IN.count +
    srcBuckets.CORPORATE.count +
    srcBuckets.OTA.count;

  const bookingSources: BookingSourceSlice[] = (
    ['DIRECT', 'WALK_IN', 'CORPORATE', 'OTA'] as const
  ).map((key) => ({
    key,
    count: srcBuckets[key].count,
    revenueMinor: srcBuckets[key].rev,
    sharePct:
      totalSrcCount > 0 ? Math.round((srcBuckets[key].count / totalSrcCount) * 1000) / 10 : 0,
  }));

  return { outstandingMinor, directBillMinor, paymentMethods, bookingSources };
}
