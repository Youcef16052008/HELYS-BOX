export type DashboardPeriod = 'day' | 'week' | 'month' | 'year';

export interface DateWindow {
  readonly start: string;
  readonly end: string;
  readonly days: number;
}

export interface ComparisonWindows {
  readonly period: DashboardPeriod;
  readonly businessDate: string;
  readonly current: DateWindow;
  readonly previous: DateWindow;
  readonly nMinusOneMonth?: DateWindow;
  readonly seriesWindows: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly current: DateWindow;
    /** Null when the previous period has no comparable day (short previous month). */
    readonly previous: DateWindow | null;
  }>;
}

export interface KpiDeltaMetric {
  readonly current: number;
  readonly previous: number;
  readonly deltaPct: number | null;
}

export interface OperationsLiveSummary {
  readonly businessDate: string;
  readonly arrivals: {
    readonly checkedIn: number;
    readonly expected: number;
    readonly pending: number;
    readonly progressPct: number;
  };
  readonly departures: {
    readonly checkedOut: number;
    readonly expected: number;
    readonly pending: number;
    readonly unpaidCount: number;
    readonly unpaidBalanceMinor: number;
  };
  readonly occupancyNow: {
    readonly totalActiveRooms: number;
    readonly sellableRooms: number;
    readonly occupied: number;
    readonly vacantCleanInspected: number;
    readonly vacantDirtyPickup: number;
    readonly ooo: number;
    readonly oos: number;
    readonly occupancyPct: number;
  };
  readonly alerts: {
    readonly total: number;
    readonly queueGuests: number;
    readonly unsettledDepartures: number;
    readonly openCashierSessions: number;
    readonly unresolvedTracesToday: number;
    readonly skipSleepDiscrepancies: number;
  };
}

export interface FinanceSeriesPoint {
  readonly key: string;
  readonly label: string;
  readonly currentRevenueMinor: number;
  readonly previousRevenueMinor: number;
  readonly currentOccupancyPct: number;
  readonly previousOccupancyPct: number;
}

export interface PaymentMethodSlice {
  readonly key: 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'DIRECT_BILL';
  readonly amountMinor: number;
  readonly sharePct: number;
}

export interface BookingSourceSlice {
  readonly key: 'DIRECT' | 'WALK_IN' | 'CORPORATE' | 'OTA';
  readonly count: number;
  readonly revenueMinor: number;
  readonly sharePct: number;
}

export interface PropertyComparisonRow {
  readonly propertyId: number;
  readonly code: string;
  readonly name: string;
  readonly wilaya: string;
  readonly city: string;
  readonly starRating: number;
  readonly occupancyPct: number;
  readonly adrMinor: number;
  readonly revparMinor: number;
  readonly revenueMinor: number;
  readonly deltaPct: number | null;
  readonly activeAlerts: number;
}

export interface FinancePerformanceSummary {
  readonly occupancyPct: KpiDeltaMetric;
  readonly adrMinor: KpiDeltaMetric;
  readonly revparMinor: KpiDeltaMetric;
  readonly totalRevenueMinor: KpiDeltaMetric;
  readonly accommodationRevenueMinor: number;
  readonly restaurantExtrasRevenueMinor: number;
  readonly collectionsMinor: KpiDeltaMetric;
  readonly outstandingMinor: number;
  readonly directBillMinor: number;
  readonly soldNightsCurrent: number;
  readonly availableRoomNightsCurrent: number;
  readonly nMinusOneMonthMarker: {
    readonly start: string;
    readonly end: string;
    readonly occupancyPct: number;
    readonly revenueMinor: number;
  } | null;
  readonly series: readonly FinanceSeriesPoint[];
  readonly paymentMethods: readonly PaymentMethodSlice[];
  readonly bookingSources: readonly BookingSourceSlice[];
  readonly propertyComparison: readonly PropertyComparisonRow[] | null;
}

export interface DashboardSummaryResponse {
  readonly period: DashboardPeriod;
  readonly scope: {
    readonly mode: 'SINGLE' | 'MULTI';
    readonly selectedPropertyId: 'all' | number;
    readonly propertyCount: number;
    readonly businessDate: string;
    readonly currentWindow: DateWindow;
    readonly previousWindow: DateWindow;
  };
  readonly operationsLive: OperationsLiveSummary;
  readonly financePerformance?: FinancePerformanceSummary;
}

function parseIsoUtc(ymd: string): Date {
  if (typeof ymd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    throw new Error(`INVALID_DATE: date ISO attendue (AAAA-MM-JJ), recu "${ymd}".`);
  }
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`INVALID_DATE: date calendrier impossible ("${ymd}").`);
  }
  return dt;
}

function formatIsoUtc(dt: Date): string {
  const y = String(dt.getUTCFullYear()).padStart(4, '0');
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftIsoDays(ymd: string, deltaDays: number): string {
  const dt = parseIsoUtc(ymd);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return formatIsoUtc(dt);
}

export function diffDaysInclusive(start: string, end: string): number {
  const a = parseIsoUtc(start).getTime();
  const b = parseIsoUtc(end).getTime();
  if (b < a) return 0;
  return Math.round((b - a) / 86_400_000) + 1;
}

function clampDate(year: number, monthIndex0: number, day: number): string {
  const lastDay = new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
  const safeDay = Math.min(day, lastDay);
  return formatIsoUtc(new Date(Date.UTC(year, monthIndex0, safeDay)));
}

export function computeOccupancyPct(soldNights: number, availableRoomNightsExclOoo: number): number {
  if (availableRoomNightsExclOoo <= 0 || soldNights <= 0) return 0;
  // Une vente supérieure à la capacité est une anomalie de surréservation : on
  // plafonne l'affichage à 100 % plutôt que d'afficher 105 %.
  const effectiveSold = Math.min(soldNights, availableRoomNightsExclOoo);
  const pct = (effectiveSold / availableRoomNightsExclOoo) * 100;
  return Math.round(pct * 10) / 10;
}

export function computeAdrMinor(accommodationRevenueMinor: number, soldNights: number): number {
  if (soldNights <= 0) return 0;
  // Un jour à caisse négative (remboursements > encaissements) garde un ADR négatif.
  return Math.round(accommodationRevenueMinor / soldNights);
}

export function computeRevparMinor(
  accommodationRevenueMinor: number,
  availableRoomNightsExclOoo: number
): number {
  if (availableRoomNightsExclOoo <= 0) return 0;
  // Comme l'ADR, un RevPAR négatif est significatif et ne doit pas être masqué.
  return Math.round(accommodationRevenueMinor / availableRoomNightsExclOoo);
}

export function computeDeltaPct(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  const raw = ((current - previous) / Math.abs(previous)) * 100;
  return Math.round(raw * 10) / 10;
}

export function makeKpiDelta(current: number, previous: number): KpiDeltaMetric {
  return {
    current,
    previous,
    deltaPct: computeDeltaPct(current, previous),
  };
}

export function buildComparisonWindows(
  businessDate: string,
  period: DashboardPeriod
): ComparisonWindows {
  const dt = parseIsoUtc(businessDate);
  const year = dt.getUTCFullYear();
  const month0 = dt.getUTCMonth();
  const day = dt.getUTCDate();

  if (period === 'day') {
    const prevDate = shiftIsoDays(businessDate, -1);
    const seriesWindows = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const curD = shiftIsoDays(businessDate, -offset);
      // Série journée par journée : même base que le résumé (D-1), pas D-7.
      const prevD = shiftIsoDays(curD, -1);
      seriesWindows.push({
        key: curD,
        label: curD.slice(5),
        current: { start: curD, end: curD, days: 1 },
        previous: { start: prevD, end: prevD, days: 1 },
      });
    }
    return {
      period,
      businessDate,
      current: { start: businessDate, end: businessDate, days: 1 },
      previous: { start: prevDate, end: prevDate, days: 1 },
      seriesWindows,
    };
  }

  if (period === 'week') {
    const curStart = shiftIsoDays(businessDate, -6);
    const prevStart = shiftIsoDays(businessDate, -13);
    const prevEnd = shiftIsoDays(businessDate, -7);
    const seriesWindows = [];
    for (let i = 0; i < 7; i += 1) {
      const curD = shiftIsoDays(curStart, i);
      const prevD = shiftIsoDays(prevStart, i);
      seriesWindows.push({
        key: curD,
        label: curD.slice(5),
        current: { start: curD, end: curD, days: 1 },
        previous: { start: prevD, end: prevD, days: 1 },
      });
    }
    return {
      period,
      businessDate,
      current: { start: curStart, end: businessDate, days: 7 },
      previous: { start: prevStart, end: prevEnd, days: 7 },
      seriesWindows,
    };
  }

  if (period === 'month') {
    const curStart = formatIsoUtc(new Date(Date.UTC(year, month0, 1)));
    const prevMonthDt = new Date(Date.UTC(year, month0 - 1, 1));
    const prevStart = formatIsoUtc(prevMonthDt);
    const prevEnd = clampDate(prevMonthDt.getUTCFullYear(), prevMonthDt.getUTCMonth(), day);
    const n1Start = formatIsoUtc(new Date(Date.UTC(year - 1, month0, 1)));
    const n1End = clampDate(year - 1, month0, day);

    // 4-5 bucket chunks across the month up to businessDate.
    // Previous-month windows stay strictly inside [prevStart, prevEnd]: a short
    // previous month (28/30 days) must neither leak into the next month nor
    // produce overlapping buckets when the current month is longer. When a
    // bucket has no comparable day left, `previous` is null (never a leak).
    const totalDays = diffDaysInclusive(curStart, businessDate);
    const bucketSize = Math.max(1, Math.ceil(totalDays / 6));
    const prevTotalDays = diffDaysInclusive(prevStart, prevEnd);
    const seriesWindows = [];
    for (let d = 0; d < totalDays; d += bucketSize) {
      const cS = shiftIsoDays(curStart, d);
      const cE = shiftIsoDays(curStart, Math.min(totalDays - 1, d + bucketSize - 1));
      const span = diffDaysInclusive(cS, cE);
      const pS = shiftIsoDays(prevStart, d);
      const previous: DateWindow | null =
        pS > prevEnd
          ? null
          : (() => {
              const pE = shiftIsoDays(prevStart, Math.min(prevTotalDays - 1, d + span - 1));
              return { start: pS, end: pE, days: diffDaysInclusive(pS, pE) };
            })();
      seriesWindows.push({
        key: cS,
        label: cS.slice(5),
        current: { start: cS, end: cE, days: span },
        previous,
      });
    }

    return {
      period,
      businessDate,
      current: { start: curStart, end: businessDate, days: totalDays },
      previous: { start: prevStart, end: prevEnd, days: diffDaysInclusive(prevStart, prevEnd) },
      nMinusOneMonth: { start: n1Start, end: n1End, days: diffDaysInclusive(n1Start, n1End) },
      seriesWindows,
    };
  }

  // period === 'year'
  const curStart = formatIsoUtc(new Date(Date.UTC(year, 0, 1)));
  const prevStart = formatIsoUtc(new Date(Date.UTC(year - 1, 0, 1)));
  const prevEnd = clampDate(year - 1, month0, day);
  const seriesWindows = [];
  for (let m = 0; m <= month0; m += 1) {
    const cS = formatIsoUtc(new Date(Date.UTC(year, m, 1)));
    const cE = m === month0 ? businessDate : clampDate(year, m, 31);
    const pS = formatIsoUtc(new Date(Date.UTC(year - 1, m, 1)));
    const pE = m === month0 ? prevEnd : clampDate(year - 1, m, 31);
    const mLabel = String(m + 1).padStart(2, '0');
    seriesWindows.push({
      key: `${year}-${mLabel}`,
      label: mLabel,
      current: { start: cS, end: cE, days: diffDaysInclusive(cS, cE) },
      previous: { start: pS, end: pE, days: diffDaysInclusive(pS, pE) },
    });
  }

  return {
    period,
    businessDate,
    current: { start: curStart, end: businessDate, days: diffDaysInclusive(curStart, businessDate) },
    previous: { start: prevStart, end: prevEnd, days: diffDaysInclusive(prevStart, prevEnd) },
    seriesWindows,
  };
}
