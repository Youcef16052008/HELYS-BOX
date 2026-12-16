export type DashboardPeriod = 'day' | 'week' | 'month' | 'year';

export interface DateWindowDto {
  start: string;
  end: string;
  days: number;
}

export interface KpiDeltaDto {
  current: number;
  previous: number;
  deltaPct: number | null;
}

export interface OperationsLiveDto {
  businessDate: string;
  arrivals: {
    checkedIn: number;
    expected: number;
    pending: number;
    progressPct: number;
  };
  departures: {
    checkedOut: number;
    expected: number;
    pending: number;
    unpaidCount: number;
    unpaidBalanceMinor: number;
  };
  occupancyNow: {
    totalActiveRooms: number;
    sellableRooms: number;
    occupied: number;
    vacantCleanInspected: number;
    vacantDirtyPickup: number;
    ooo: number;
    oos: number;
    occupancyPct: number;
  };
  alerts: {
    total: number;
    queueGuests: number;
    unsettledDepartures: number;
    openCashierSessions: number;
    unresolvedTracesToday: number;
    skipSleepDiscrepancies: number;
  };
}

export interface FinanceSeriesPointDto {
  key: string;
  label: string;
  currentRevenueMinor: number;
  previousRevenueMinor: number;
  currentOccupancyPct: number;
  previousOccupancyPct: number;
}

export interface PaymentMethodSliceDto {
  key: 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'DIRECT_BILL';
  amountMinor: number;
  sharePct: number;
}

export interface BookingSourceSliceDto {
  key: 'DIRECT' | 'WALK_IN' | 'CORPORATE' | 'OTA';
  count: number;
  revenueMinor: number;
  sharePct: number;
}

export interface PropertyComparisonRowDto {
  propertyId: number;
  code: string;
  name: string;
  wilaya: string;
  city: string;
  starRating: number;
  occupancyPct: number;
  adrMinor: number;
  revparMinor: number;
  revenueMinor: number;
  deltaPct: number | null;
  activeAlerts: number;
}

export interface FinancePerformanceDto {
  occupancyPct: KpiDeltaDto;
  adrMinor: KpiDeltaDto;
  revparMinor: KpiDeltaDto;
  totalRevenueMinor: KpiDeltaDto;
  accommodationRevenueMinor: number;
  restaurantExtrasRevenueMinor: number;
  collectionsMinor: KpiDeltaDto;
  outstandingMinor: number;
  directBillMinor: number;
  soldNightsCurrent: number;
  availableRoomNightsCurrent: number;
  nMinusOneMonthMarker: {
    start: string;
    end: string;
    occupancyPct: number;
    revenueMinor: number;
  } | null;
  series: FinanceSeriesPointDto[];
  paymentMethods: PaymentMethodSliceDto[];
  bookingSources: BookingSourceSliceDto[];
  propertyComparison: PropertyComparisonRowDto[] | null;
}

export interface DashboardSummaryDto {
  period: DashboardPeriod;
  scope: {
    mode: 'SINGLE' | 'MULTI';
    selectedPropertyId: 'all' | number;
    propertyCount: number;
    businessDate: string;
    currentWindow: DateWindowDto;
    previousWindow: DateWindowDto;
  };
  operationsLive: OperationsLiveDto;
  financePerformance?: FinancePerformanceDto;
}

export type MorningBriefRuleId = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7';
export type MorningBriefSeverity = 'OK' | 'WARNING' | 'CRITICAL';

export interface MorningBriefRuleDto {
  id: MorningBriefRuleId;
  code: string;
  title: string;
  errorCode: string;
  enforcementLayer: string;
  status: MorningBriefSeverity;
  count: number;
  message: string;
  exposureMinor: number;
  exposureDa: string;
  exposureDaValue: number;
}

export interface MorningBriefAlertDto {
  code: string;
  ruleId: MorningBriefRuleId;
  severity: 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  roomId: number | null;
  roomNumber: string | null;
  exposureMinor: number;
  exposureDa: string;
  exposureDaValue: number;
}

export interface MorningBriefDto {
  generatedAt: string;
  businessDate: string;
  property: {
    id: number;
    code: string;
    name: string;
    city: string;
    currencyCode: string;
  };
  rules: MorningBriefRuleDto[];
  alerts: MorningBriefAlertDto[];
  summary: {
    rulesOk: number;
    rulesWarning: number;
    rulesCritical: number;
    alertsCritical: number;
    alertsWarning: number;
    totalExposureMinor: number;
    totalExposureDa: string;
  };
  textSummary: string;
}

export function formatMoneyDzd(minor: number, compact = false): string {
  const major = minor / 100;
  if (compact && Math.abs(major) >= 1_000_000) {
    return `${(major / 1_000_000).toFixed(2)} M DA`;
  }
  return `${Math.round(major).toLocaleString('fr-DZ')} DA`;
}
