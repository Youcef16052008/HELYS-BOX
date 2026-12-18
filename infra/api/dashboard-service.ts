import type { DatabaseSync } from 'node:sqlite';
import {
  buildComparisonWindows,
  computeAdrMinor,
  computeDeltaPct,
  computeOccupancyPct,
  computeRevparMinor,
  makeKpiDelta,
} from '../../core/dashboard/dashboard-math.ts';
import { enumerateInclusiveDates } from '../../core/inventory/availability-and-pricing.ts';
import type {
  DashboardPeriod,
  DashboardSummaryResponse,
  DateWindow,
  FinancePerformanceSummary,
  PropertyComparisonRow,
} from '../../core/dashboard/dashboard-math.ts';
import {
  inPlaceholders,
  queryBalancesAndBreakdowns,
  queryOperationsLive,
} from './dashboard-queries.ts';

interface PeriodFinancialSnapshot {
  readonly soldNights: number;
  readonly availableRoomNights: number;
  readonly accommodationRevenueMinor: number;
  readonly restaurantExtrasRevenueMinor: number;
  readonly totalRevenueMinor: number;
  readonly collectionsMinor: number;
  readonly occupancyPct: number;
  readonly adrMinor: number;
  readonly revparMinor: number;
}

function queryWindowOooNights(
  db: DatabaseSync,
  propertyIds: readonly number[],
  window: DateWindow
): number {
  const ph = inPlaceholders(propertyIds);
  const rows = db
    .prepare(
      `SELECT b.room_id, b.start_date, b.end_date
       FROM room_blocks_ooo b
       JOIN rooms r ON r.id = b.room_id
       WHERE r.property_id IN (${ph})
         AND r.is_active = 1
         AND b.block_type = 'OOO'
         AND b.start_date <= ?
         AND b.end_date >= ?`
    )
    .all(...propertyIds, window.end, window.start) as Array<{
    room_id: number;
    start_date: string;
    end_date: string;
  }>;

  const uniqueRoomDays = new Set<string>();
  for (const row of rows) {
    const overlapStart = row.start_date > window.start ? row.start_date : window.start;
    const overlapEnd = row.end_date < window.end ? row.end_date : window.end;
    const dates = enumerateInclusiveDates(overlapStart, overlapEnd);
    for (const d of dates) {
      uniqueRoomDays.add(`${row.room_id}:${d}`);
    }
  }
  return uniqueRoomDays.size;
}

function queryPeriodFinancials(
  db: DatabaseSync,
  propertyIds: readonly number[],
  window: DateWindow
): PeriodFinancialSnapshot {
  const ph = inPlaceholders(propertyIds);

  const activeRoomsRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM rooms
       WHERE property_id IN (${ph}) AND is_active = 1`
    )
    .get(...propertyIds) as { cnt: number };

  const totalRoomNights = activeRoomsRow.cnt * window.days;
  const oooNights = queryWindowOooNights(db, propertyIds, window);
  const availableRoomNights = Math.max(0, totalRoomNights - oooNights);

  const soldRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM reservation_nights rn
       JOIN reservations r ON r.id = rn.reservation_id
       WHERE r.property_id IN (${ph})
         AND rn.stay_date BETWEEN ? AND ?
         AND rn.status IN ('IN_HOUSE', 'COMPLETED')
         AND r.status NOT IN ('CANCELLED', 'NO_SHOW')`
    )
    .get(...propertyIds, window.start, window.end) as { cnt: number };

  // Revenue is recognised per SERVED night (stay_date), capped at the window end
  // (the property business date), and keyed on the night's own posting date.
  // A room night posted early for a future stay is therefore not recognised in an
  // earlier period, and prepaid future nights cannot inflate the current day.
  const servedRoomRow = db
    .prepare(
      `SELECT COALESCE(SUM(le.amount_minor), 0) AS total
       FROM reservation_nights rn
       JOIN reservations r ON r.id = rn.reservation_id
       JOIN folios f ON f.reservation_id = r.id
       JOIN folio_windows fw ON fw.folio_id = f.id
       JOIN ledger_entries le ON le.folio_window_id = fw.id
       JOIN transaction_codes tc ON tc.id = le.transaction_code_id
       WHERE r.property_id IN (${ph})
         AND rn.stay_date BETWEEN ? AND ?
         AND rn.stay_date <= ?
         AND rn.status IN ('IN_HOUSE', 'COMPLETED')
         AND r.status NOT IN ('CANCELLED', 'NO_SHOW')
         AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID')
         AND tc.code = 'ROOM'
         AND COALESCE(
           CASE
             WHEN le.reference GLOB 'STAY:ROOM:[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
               THEN substr(le.reference, 11)
             WHEN le.reference GLOB 'NA:ROOM:[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
               THEN substr(le.reference, 8)
             ELSE le.business_date
           END,
           le.business_date
         ) = rn.stay_date`
    )
    .get(...propertyIds, window.start, window.end, window.end) as { total: number };

  const unpostedRoomRow = db
    .prepare(
      `SELECT COALESCE(SUM(rn.rate_minor), 0) AS total
       FROM reservation_nights rn
       JOIN reservations r ON r.id = rn.reservation_id
       WHERE r.property_id IN (${ph})
         AND rn.stay_date BETWEEN ? AND ?
         AND rn.status IN ('IN_HOUSE', 'COMPLETED')
         AND r.status NOT IN ('CANCELLED', 'NO_SHOW')
         AND NOT EXISTS (
           SELECT 1
           FROM folios f
           JOIN folio_windows fw ON fw.folio_id = f.id
           JOIN ledger_entries le ON le.folio_window_id = fw.id
           JOIN transaction_codes tc ON tc.id = le.transaction_code_id
           WHERE f.reservation_id = r.id
             AND le.business_date = rn.stay_date
             AND le.entry_type = 'POSTING'
             AND tc.code = 'ROOM'
         )`
    )
    .get(...propertyIds, window.start, window.end) as { total: number };

  // Signed totals: a day with more credits/refunds than charges must show a
  // negative net revenue, never a clamped zero.
  const accommodationRevenueMinor = servedRoomRow.total + unpostedRoomRow.total;

  // Strictly non-bar extras (BKF, REST, LND, CONF, excluding ROOM)
  const extrasRow = db
    .prepare(
      `SELECT COALESCE(SUM(le.amount_minor), 0) AS total
       FROM ledger_entries le
       JOIN folio_windows fw ON fw.id = le.folio_window_id
       JOIN folios f ON f.id = fw.folio_id
       JOIN reservations r ON r.id = f.reservation_id
       JOIN transaction_codes tc ON tc.id = le.transaction_code_id
       WHERE r.property_id IN (${ph})
         AND le.business_date BETWEEN ? AND ?
         AND le.entry_type IN ('POSTING', 'ADJUSTMENT', 'VOID')
         AND tc.category = 'CHARGE'
         AND tc.code != 'ROOM'`
    )
    .get(...propertyIds, window.start, window.end) as { total: number };

  const restaurantExtrasRevenueMinor = extrasRow.total;
  const totalRevenueMinor = accommodationRevenueMinor + restaurantExtrasRevenueMinor;

  const collectionsRow = db
    .prepare(
      `SELECT COALESCE(-SUM(le.amount_minor), 0) AS total
       FROM ledger_entries le
       JOIN folio_windows fw ON fw.id = le.folio_window_id
       JOIN folios f ON f.id = fw.folio_id
       JOIN reservations r ON r.id = f.reservation_id
       WHERE r.property_id IN (${ph})
         AND le.business_date BETWEEN ? AND ?
         AND le.entry_type IN ('PAYMENT', 'DEPOSIT')`
    )
    .get(...propertyIds, window.start, window.end) as { total: number };

  const soldNights = soldRow.cnt;
  const collectionsMinor = collectionsRow.total;

  return {
    soldNights,
    availableRoomNights,
    accommodationRevenueMinor,
    restaurantExtrasRevenueMinor,
    totalRevenueMinor,
    collectionsMinor,
    occupancyPct: computeOccupancyPct(soldNights, availableRoomNights),
    adrMinor: computeAdrMinor(accommodationRevenueMinor, soldNights),
    revparMinor: computeRevparMinor(accommodationRevenueMinor, availableRoomNights),
  };
}

/**
 * Date de consolidation du tableau de bord : on aligne sur la date la plus
 * ancienne des propriétés autorisées pour qu'un écart de clôture ne mélange
 * jamais des journées comptables différentes dans un même consolidé.
 */
export function resolveDashboardBusinessDate(
  targetProps: ReadonlyArray<{ readonly currentBusinessDate: string }>
): string {
  if (targetProps.length === 0) throw new Error('DASHBOARD_NO_PROPERTY: aucune propriété autorisée.');
  return targetProps.map((p) => p.currentBusinessDate).sort()[0]!;
}

export function buildDashboardSummary(
  db: DatabaseSync,
  params: {
    readonly authorizedProperties: ReadonlyArray<{
      readonly id: number;
      readonly code: string;
      readonly name: string;
      readonly wilaya: string;
      readonly city: string;
      readonly starRating: number;
      readonly currentBusinessDate: string;
    }>;
    readonly structureMode: 'SINGLE' | 'MULTI';
    readonly selectedPropertyId: 'all' | number;
    readonly period: DashboardPeriod;
    readonly includeFinance: boolean;
  }
): DashboardSummaryResponse {
  const targetProps =
    params.selectedPropertyId === 'all'
      ? params.authorizedProperties
      : params.authorizedProperties.filter((p) => p.id === params.selectedPropertyId);

  const propertyIds = targetProps.map((p) => p.id);
  // Consolidation alignée sur la date la plus ancienne : un écart de clôture
  // entre hôtels ne doit pas mélanger des journées comptables différentes.
  const businessDate = resolveDashboardBusinessDate(targetProps);

  const windows = buildComparisonWindows(businessDate, params.period);
  const operationsLive = queryOperationsLive(db, propertyIds, businessDate);

  const baseResponse: DashboardSummaryResponse = {
    period: params.period,
    scope: {
      mode: params.structureMode,
      selectedPropertyId: params.selectedPropertyId,
      propertyCount: params.authorizedProperties.length,
      businessDate,
      currentWindow: windows.current,
      previousWindow: windows.previous,
    },
    operationsLive,
  };

  if (!params.includeFinance) {
    return baseResponse;
  }

  const curFin = queryPeriodFinancials(db, propertyIds, windows.current);
  const prevFin = queryPeriodFinancials(db, propertyIds, windows.previous);
  const { outstandingMinor, directBillMinor, paymentMethods, bookingSources } =
    queryBalancesAndBreakdowns(db, propertyIds, windows.current);

  const series = windows.seriesWindows.map((sw) => {
    const c = queryPeriodFinancials(db, propertyIds, sw.current);
    const p = sw.previous ? queryPeriodFinancials(db, propertyIds, sw.previous) : null;
    return {
      key: sw.key,
      label: sw.label,
      currentRevenueMinor: c.totalRevenueMinor,
      previousRevenueMinor: p?.totalRevenueMinor ?? 0,
      currentOccupancyPct: c.occupancyPct,
      previousOccupancyPct: p?.occupancyPct ?? 0,
    };
  });

  let nMinusOneMonthMarker: FinancePerformanceSummary['nMinusOneMonthMarker'] = null;
  if (windows.nMinusOneMonth) {
    const n1 = queryPeriodFinancials(db, propertyIds, windows.nMinusOneMonth);
    if (n1.soldNights > 0 || n1.totalRevenueMinor > 0) {
      nMinusOneMonthMarker = {
        start: windows.nMinusOneMonth.start,
        end: windows.nMinusOneMonth.end,
        occupancyPct: n1.occupancyPct,
        revenueMinor: n1.totalRevenueMinor,
      };
    }
  }

  let propertyComparison: PropertyComparisonRow[] | null = null;
  if (
    params.structureMode === 'MULTI' &&
    params.selectedPropertyId === 'all' &&
    params.authorizedProperties.length > 1
  ) {
    propertyComparison = params.authorizedProperties.map((prop) => {
      const pCur = queryPeriodFinancials(db, [prop.id], windows.current);
      const pPrev = queryPeriodFinancials(db, [prop.id], windows.previous);
      const pOps = queryOperationsLive(db, [prop.id], prop.currentBusinessDate);
      return {
        propertyId: prop.id,
        code: prop.code,
        name: prop.name,
        wilaya: prop.wilaya,
        city: prop.city,
        starRating: prop.starRating,
        occupancyPct: pCur.occupancyPct,
        adrMinor: pCur.adrMinor,
        revparMinor: pCur.revparMinor,
        revenueMinor: pCur.totalRevenueMinor,
        deltaPct: computeDeltaPct(pCur.totalRevenueMinor, pPrev.totalRevenueMinor),
        activeAlerts: pOps.alerts.total,
      };
    });
  }

  const financePerformance: FinancePerformanceSummary = {
    occupancyPct: makeKpiDelta(curFin.occupancyPct, prevFin.occupancyPct),
    adrMinor: makeKpiDelta(curFin.adrMinor, prevFin.adrMinor),
    revparMinor: makeKpiDelta(curFin.revparMinor, prevFin.revparMinor),
    totalRevenueMinor: makeKpiDelta(curFin.totalRevenueMinor, prevFin.totalRevenueMinor),
    accommodationRevenueMinor: curFin.accommodationRevenueMinor,
    restaurantExtrasRevenueMinor: curFin.restaurantExtrasRevenueMinor,
    collectionsMinor: makeKpiDelta(curFin.collectionsMinor, prevFin.collectionsMinor),
    outstandingMinor,
    directBillMinor,
    soldNightsCurrent: curFin.soldNights,
    availableRoomNightsCurrent: curFin.availableRoomNights,
    nMinusOneMonthMarker,
    series,
    paymentMethods,
    bookingSources,
    propertyComparison,
  };

  return {
    ...baseResponse,
    financePerformance,
  };
}
