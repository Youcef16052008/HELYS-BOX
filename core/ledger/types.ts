import type { DocumentType, InvoiceFiscalSummary } from '../fiscal/dz-fiscal.ts';

export type UserRole = 'ADMIN' | 'MANAGER' | 'RECEPTION' | 'HOUSEKEEPING' | 'AUDITOR';
export type LedgerEntryType = 'POSTING' | 'PAYMENT' | 'DEPOSIT' | 'ADJUSTMENT' | 'VOID';
export type TransactionCategory = 'CHARGE' | 'TAX' | 'PAYMENT' | 'DEPOSIT' | 'ADJUSTMENT' | 'REFUND';
export type CashierSessionStatus = 'OPEN' | 'CLOSED' | 'AUTO_CLOSED';
export type NotificationEventType =
  | 'RECEPTION_DISCOUNT_OVERRIDE'
  | 'CASH_VARIANCE'
  | 'VOID_ENTRY'
  | 'ECONOMAT_BLOCKER'
  | 'NIGHT_AUDIT_WARNING'
  | 'ROOM_DISCREPANCY'
  | 'AR_CREDIT_OVERRIDE'
  | 'RESTRICTED_GUEST_OVERRIDE'
  | 'OPEN_FOLIO_CHECKOUT';
export type NotificationSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export interface ChainedLedgerHashInput {
  readonly chainSeq: number;
  readonly prevHash: string | null;
  readonly businessDate: string;
  readonly folioWindowId: number;
  readonly transactionCodeId: number;
  readonly agentUserId: number;
  readonly counterpartyProfileId: number;
  readonly entryType: LedgerEntryType;
  readonly amountMinor: number;
  readonly quantity?: number;
  readonly reference?: string | null;
  readonly reasonCode?: string | null;
  readonly parentEntryId?: number | null;
}

export interface LedgerChainAuditResult {
  readonly valid: boolean;
  readonly checkedCount: number;
  readonly lastSeq: number;
  readonly lastHash: string | null;
  readonly brokenAtSeq: number | null;
  readonly error: string | null;
  /** Nombre d'écritures sans chaîne (elles empêchent toute certification). */
  readonly unchainedCount: number;
}

export interface RoutingRuleRecord {
  readonly id: number;
  readonly reservationId: number;
  readonly transactionCodeId: number;
  readonly targetWindowNo: 1 | 2;
  readonly startDate: string;
  readonly endDate: string;
}

export interface LedgerEntryRecord {
  readonly id: number;
  readonly businessDate: string;
  readonly folioWindowId: number;
  readonly windowNo: 1 | 2;
  readonly transactionCodeId: number;
  readonly transactionCode: string;
  readonly transactionLabel: string;
  readonly cashierSessionId: number | null;
  readonly agentUserId: number;
  readonly counterpartyProfileId: number;
  readonly entryType: LedgerEntryType;
  readonly amountMinor: number;
  readonly quantity: number;
  readonly reference: string | null;
  readonly supplement: string | null;
  readonly reasonCode: string | null;
  readonly parentEntryId: number | null;
  readonly chainSeq: number;
  readonly prevHash: string | null;
  readonly entryHash: string;
  readonly createdAt: string;
}

export interface FolioWindowSummary {
  readonly id: number;
  readonly windowNo: 1 | 2;
  readonly payerProfileId: number;
  readonly payerName: string;
  readonly directBillEnabled: boolean;
  readonly balanceMinor: number;
  readonly entries: readonly LedgerEntryRecord[];
}

export interface FolioSummary {
  readonly folioId: number;
  readonly reservationId: number;
  readonly confirmationNo: string;
  readonly status: 'OPEN' | 'SETTLED';
  readonly noPostFlag: boolean;
  readonly windows: readonly FolioWindowSummary[];
  readonly totalBalanceMinor: number;
}

export interface SecurityPolicyRecord {
  readonly hasManagerPin: boolean;
  readonly receptionMaxDiscountPct: number;
  readonly receptionMaxCashoutMinor: number;
  readonly receptionDailyCashoutLimitMinor: number;
  readonly blindCashierClosing: boolean;
}

export interface CashierSessionView {
  readonly id: number;
  readonly userId: number;
  readonly businessDate: string;
  readonly status: CashierSessionStatus;
  readonly openingFloatMinor: number;
  /** Strictly omitted from payload when blind_cashier_closing applies to RECEPTION role. */
  readonly expectedDropMinor?: number;
  readonly expected_cash_centimes?: number;
  readonly actualDropMinor: number | null;
  readonly declared_cash_centimes: number | null;
  /** Strictly omitted from payload when blind_cashier_closing applies to RECEPTION role. */
  readonly varianceMinor?: number | null;
  readonly variance_centimes?: number | null;
  readonly blindMode: boolean;
  readonly openedAt: string;
  readonly closedAt: string | null;
}

export interface RecentPaymentRow {
  readonly id: number;
  readonly businessDate: string;
  readonly cashierSessionId: number | null;
  readonly entryType: 'PAYMENT' | 'DEPOSIT';
  readonly amountMinor: number;
  readonly reference: string | null;
  readonly paymentLabel: string;
  readonly createdAt: string;
}

export interface ManagerNotificationRecord {
  readonly id: number;
  readonly eventType: NotificationEventType;
  readonly severity: NotificationSeverity;
  readonly actorUserId: number;
  readonly entityType: string;
  readonly entityId: number;
  readonly message: string;
  readonly acknowledgedAt: string | null;
  readonly acknowledgedBy: number | null;
  readonly createdAt: string;
}

export interface InvoiceSnapshotPayload {
  readonly invoiceNo: string;
  readonly docType?: DocumentType;
  readonly propertyId?: number;
  readonly hotelName: string;
  readonly currencyCode: string;
  readonly businessDate: string;
  readonly confirmationNo: string;
  readonly windowNo: 1 | 2;
  readonly payerName: string;
  readonly payerTaxId: string | null;
  readonly lines: ReadonlyArray<{
    readonly date: string;
    readonly code: string;
    readonly label: string;
    readonly quantity: number;
    readonly amountMinor: number;
  }>;
  readonly totalChargesMinor: number;
  readonly totalPaymentsMinor: number;
  readonly balanceMinor: number;
  readonly isDuplicate?: boolean;
  readonly fiscal?: InvoiceFiscalSummary;
  /** Origine obligatoire pour un avoir (CN) : facture (INV) inverseee. */
  readonly originInvoiceId?: number;
  readonly originInvoiceNo?: string;
}

export interface IssuedInvoiceResult {
  readonly id: number;
  readonly propertyId?: number;
  readonly docType?: DocumentType;
  readonly invoiceNo: string;
  readonly folioWindowId: number;
  readonly businessDate: string;
  readonly totalMinor: number;
  readonly prevHash?: string | null;
  readonly docHash?: string | null;
  readonly snapshot: InvoiceSnapshotPayload;
  readonly issuedBy: number;
  readonly issuedAt: string;
}
