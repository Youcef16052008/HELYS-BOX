export type UserRole = 'ADMIN' | 'MANAGER' | 'RECEPTION' | 'HOUSEKEEPING' | 'AUDITOR';
export type ReservationStatus = 'OPTION_HOLD' | 'CONFIRMED' | 'CHECKED_IN' | 'CHECKED_OUT' | 'CANCELLED' | 'NO_SHOW';
export type FoStatus = 'VACANT' | 'OCCUPIED';
export type HkStatus = 'DIRTY' | 'PICKUP' | 'CLEAN' | 'INSPECTED';
export type CancelCheckInHkStatus = 'INSPECTED' | 'CLEAN' | 'PICKUP' | 'DIRTY';
export type RoomMoveReturnHkStatus = 'CLEAN' | 'PICKUP' | 'DIRTY';
export type PaymentMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'DIRECT_BILL' | 'CHEQUE';
export type VipLevel = 'NONE' | 'VIP1' | 'VIP2' | 'VIP3';
export type TraceKind = 'ALERT' | 'TRACE';
export type TriggerArea = 'RESERVATION' | 'CHECK_IN' | 'IN_HOUSE' | 'CHECK_OUT' | 'HOUSEKEEPING';

export interface ActorContext {
  readonly userId: number;
  readonly role: UserRole;
  readonly fullName?: string;
}

export interface RoomOperationalState {
  readonly id: number;
  readonly roomNumber: string;
  readonly roomTypeId: number;
  readonly foStatus: FoStatus;
  readonly hkStatus: HkStatus;
  readonly isActive: boolean;
  readonly isOoo: boolean;
}

export interface ArrivalListItem {
  readonly reservationId: number;
  readonly confirmationNo: string;
  readonly status: ReservationStatus;
  readonly guestName: string;
  readonly vipLevel: VipLevel;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly isDayUse: boolean;
  readonly roomTypeId: number;
  readonly roomTypeCode: string;
  readonly rtcRoomTypeId: number;
  readonly rtcRoomTypeCode: string;
  readonly roomId: number | null;
  readonly roomNumber: string | null;
  readonly eta: string | null;
  readonly queueEnteredAt: string | null;
  readonly paymentMethod: PaymentMethod;
  readonly noPostFlag: boolean;
}

export interface TraceAlertRecord {
  readonly id: number;
  readonly reservationId: number;
  readonly kind: TraceKind;
  readonly triggerArea: TriggerArea;
  readonly targetDate: string | null;
  readonly message: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: number | null;
  readonly createdBy: number;
  readonly createdAt: string;
}

export interface CheckInInput {
  readonly reservationId: number;
  readonly roomId: number;
  readonly actorUserId: number;
  readonly actorRole?: UserRole;
  readonly overrideCompanionCheck?: boolean;
  readonly managerPin?: string;
  readonly now?: Date;
}

export interface CheckInResult {
  readonly reservationId: number;
  readonly confirmationNo: string;
  readonly status: 'CHECKED_IN';
  readonly roomId: number;
  readonly roomNumber: string;
  readonly roomTypeId: number;
  readonly rtcRoomTypeId: number;
  readonly folioId: number;
  readonly folioWindowCount: number;
  readonly noPostFlag: boolean;
  readonly checkedInAt: string;
  readonly checkInAlerts: readonly TraceAlertRecord[];
}

export interface WalkInGuestPayload {
  readonly lastName: string;
  readonly firstName?: string | null;
  readonly phone?: string | null;
  readonly email?: string | null;
  readonly nationality?: string | null;
  readonly idDocType?: 'PASSPORT' | 'CNI' | 'PERMIS' | null;
  readonly idDocNumber?: string | null;
}

export interface WalkInInput {
  readonly propertyId?: number;
  readonly guestProfileId?: number;
  readonly newGuest?: WalkInGuestPayload;
  readonly companyProfileId?: number | null;
  readonly departureDate: string;
  readonly isDayUse?: boolean;
  readonly adults: number;
  readonly children?: number;
  readonly roomTypeId: number;
  readonly rtcRoomTypeId?: number;
  readonly roomId: number;
  readonly ratePlanId: number;
  readonly fixedRateMinor?: number | null;
  readonly paymentMethod?: PaymentMethod;
  readonly paymentReference?: string;
  readonly actorUserId: number;
  readonly now?: Date;
}

export interface WalkInResult extends CheckInResult {
  readonly guestProfileId: number;
  readonly totalMinor: number;
  readonly nightsCount: number;
}

export interface QueueActionResult {
  readonly reservationId: number;
  readonly confirmationNo: string;
  readonly queueEnteredAt: string | null;
}

export interface CancelCheckInInput {
  readonly reservationId: number;
  readonly returnHkStatus: CancelCheckInHkStatus;
  readonly reason: string;
  readonly actorUserId: number;
}

export interface CancelCheckInResult {
  readonly reservationId: number;
  readonly confirmationNo: string;
  readonly status: 'CONFIRMED';
  readonly roomId: number;
  readonly roomFoStatus: 'VACANT';
  readonly roomHkStatus: CancelCheckInHkStatus;
}

export interface RoomMoveInput {
  readonly reservationId: number;
  readonly toRoomId: number;
  readonly returnHkStatus: RoomMoveReturnHkStatus;
  readonly reason: string;
  readonly actorUserId: number;
}

export interface RoomMoveResult {
  readonly reservationId: number;
  readonly confirmationNo: string;
  readonly fromRoomId: number;
  readonly fromRoomHkStatus: RoomMoveReturnHkStatus;
  readonly toRoomId: number;
  readonly toRoomNumber: string;
  readonly movedStayDates: readonly string[];
}

export interface HousekeepingBoardRow {
  readonly roomId: number;
  readonly roomNumber: string;
  readonly floor: string | null;
  readonly roomTypeCode: string;
  readonly hkStatus: HkStatus;
  readonly foStatus: FoStatus;
  readonly isOoo?: boolean;
  readonly dirtySince?: string | null;
  readonly oooSince?: string | null;
  readonly oooReason?: string | null;
  readonly hkReportedOccupancy?: FoStatus | null;
  readonly hkReportedPersons?: number | null;
  readonly hkReportedAt?: string | null;
  readonly nextArrivalEta: string | null;
  readonly queueEnteredAt: string | null;
  readonly vipLevel: VipLevel | null;
}
