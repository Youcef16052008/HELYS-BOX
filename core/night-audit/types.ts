import type { RoomDiscrepancyResult } from '../operations/discrepancies-and-rules.ts';

export interface OpenCashierPrecheckItem {
  readonly id: number;
  readonly userId: number;
  readonly fullName: string;
  readonly openedAt: string;
}

export interface PendingArrivalPrecheckItem {
  readonly reservationId: number;
  readonly confirmationNo: string;
  readonly guestName: string;
  readonly roomNumber: string | null;
  readonly arrivalDate: string;
}

export interface OverdueDeparturePrecheckItem {
  readonly reservationId: number;
  readonly confirmationNo: string;
  readonly guestName: string;
  readonly roomNumber: string | null;
  readonly departureDate: string;
  readonly totalBalanceMinor: number;
}

export interface NightAuditPrecheckReport {
  readonly businessDate: string;
  readonly nextBusinessDate: string;
  readonly alreadyCompleted: boolean;
  readonly openCashierSessions: readonly OpenCashierPrecheckItem[];
  readonly pendingArrivals: readonly PendingArrivalPrecheckItem[];
  readonly overdueDepartures: readonly OverdueDeparturePrecheckItem[];
  readonly roomDiscrepancies?: readonly RoomDiscrepancyResult[];
  readonly inHouseToPostCount: number;
  readonly fixedChargesDueCount: number;
  readonly blockers: readonly string[];
  readonly warnings: readonly string[];
  readonly canRun: boolean;
}

export interface DailyHotelKpis {
  readonly totalActiveRooms: number;
  readonly oooRooms: number;
  readonly sellableRooms: number;
  readonly occupiedRooms: number;
  readonly occupancyPct: number;
  readonly roomRevenueMinor: number;
  readonly otherRevenueMinor: number;
  readonly totalRevenueMinor: number;
  readonly adrMinor: number;
  readonly revParMinor: number;
  readonly trevParMinor: number;
  readonly alosNights: number;
  readonly paymentsCollectedMinor: number;
}

export interface NightAuditSummary {
  readonly businessDate: string;
  readonly nextBusinessDate: string;
  readonly ranByUserId: number;
  readonly completedAt: string;
  readonly autoClosedCashiersCount: number;
  readonly autoClosedCashierIds: readonly number[];
  readonly roomNightsPostedCount: number;
  readonly roomRevenueMinor: number;
  readonly roomTaxMinor: number;
  readonly touristTaxMinor?: number;
  readonly fixedChargesPostedCount: number;
  readonly fixedChargesMinor: number;
  readonly noShowsMarkedCount: number;
  readonly noShowReservationIds: readonly number[];
  readonly noShowPenaltyMinor: number;
  readonly stayoversMarkedDirtyCount: number;
  readonly kpis: DailyHotelKpis;
  readonly imbalanceCentimes?: number;
  readonly ledgerLastChainSeq: number;
  readonly ledgerLastHash: string | null;
}

export interface NightAuditRunRecord {
  readonly id: number;
  readonly businessDate: string;
  readonly status: 'RUNNING' | 'COMPLETED' | 'FAILED';
  readonly ranByUserId: number;
  readonly summary: NightAuditSummary;
  readonly prevHash: string | null;
  readonly auditHash: string | null;
  readonly startedAt: string;
  readonly completedAt: string | null;
}

export interface NightAuditChainVerification {
  readonly valid: boolean;
  readonly checkedRunsCount: number;
  readonly lastAuditHash: string | null;
  readonly brokenAtBusinessDate: string | null;
  readonly ledgerChainValid: boolean;
  readonly ledgerCheckedCount: number;
  readonly error: string | null;
}

export interface FixedChargeRecord {
  readonly id: number;
  readonly reservationId: number;
  readonly transactionCodeId: number;
  readonly amountMinor: number;
  readonly quantity: number;
  readonly startDate: string;
  readonly endDate: string;
  readonly isActive: boolean;
}

export interface ManagerFlashReport {
  readonly businessDate: string;
  readonly kpis: DailyHotelKpis;
  readonly arrivalsCount: number;
  readonly departuresCount: number;
  readonly inHouseCount: number;
  readonly noShowsCount: number;
  readonly directBillOutstandingMinor: number;
}

export interface TrialBalanceRow {
  readonly transactionCodeId: number;
  readonly code: string;
  readonly label: string;
  readonly category: string;
  readonly entryCount: number;
  readonly debitMinor: number;
  readonly creditMinor: number;
  readonly netMinor: number;
}

export interface TrialBalanceReport {
  readonly businessDate: string;
  readonly rows: readonly TrialBalanceRow[];
  readonly totalDebitMinor: number;
  readonly totalCreditMinor: number;
  readonly netBalanceMinor: number;
}

export interface StatutoryF12Row {
  readonly invoiceId: number;
  readonly invoiceNo: string;
  readonly confirmationNo: string;
  readonly payerName: string;
  readonly totalMinor: number;
  readonly issuedAt: string;
}

export interface StatutoryF7Row {
  readonly reservationId: number;
  readonly confirmationNo: string;
  readonly companyName: string;
  readonly taxId: string | null;
  readonly arAccountNo: string | null;
  readonly outstandingMinor: number;
}

export interface StatutoryF31Row {
  readonly cashierSessionId: number | null;
  readonly cashierName: string;
  readonly paymentCode: string;
  readonly paymentLabel: string;
  readonly count: number;
  readonly collectedMinor: number;
}

export interface StatutoryF36Row {
  readonly roomTypeId: number;
  readonly roomTypeCode: string;
  readonly roomTypeName: string;
  readonly totalRooms: number;
  readonly oooRooms: number;
  readonly sellableRooms: number;
  readonly occupiedRooms: number;
  readonly occupancyPct: number;
  readonly roomRevenueMinor: number;
  readonly adrMinor: number;
  readonly revParMinor: number;
}

export interface AlgerianStatutoryReports {
  readonly businessDate: string;
  readonly f12PaidInvoices: {
    readonly rows: readonly StatutoryF12Row[];
    readonly totalMinor: number;
  };
  readonly f7DebtorReceivables: {
    readonly rows: readonly StatutoryF7Row[];
    readonly totalOutstandingMinor: number;
  };
  readonly f31CashierReceipts: {
    readonly rows: readonly StatutoryF31Row[];
    readonly totalCollectedMinor: number;
  };
  readonly f36RoomOccupancyRevenue: {
    readonly rows: readonly StatutoryF36Row[];
    readonly totalRoomRevenueMinor: number;
  };
}
