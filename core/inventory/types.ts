export type BlockType = 'OOO' | 'OOS';
export type PaymentMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'DIRECT_BILL' | 'CHEQUE';
export type ReservationStatus = 'CONFIRMED' | 'CHECKED_IN' | 'CHECKED_OUT' | 'CANCELLED' | 'NO_SHOW';
export type NightStatus = 'RESERVED' | 'IN_HOUSE' | 'COMPLETED' | 'CANCELLED';

export interface InventoryRoomRecord {
  readonly id: number;
  readonly roomNumber: string;
  readonly roomTypeId: number;
  readonly isActive: boolean;
}

export interface InventoryRoomTypeRecord {
  readonly id: number;
  readonly code: string;
  readonly name: string;
  readonly baseRateMinor: number;
}

export interface RoomBlockRecord {
  readonly id: number;
  readonly roomId: number;
  readonly blockType: BlockType;
  readonly startDate: string; // YYYY-MM-DD inclusive
  readonly endDate: string; // YYYY-MM-DD inclusive
  readonly reason: string;
}

export interface ActiveNightRecord {
  readonly reservationId: number;
  readonly stayDate: string;
  readonly roomTypeId: number;
  readonly roomId: number | null;
  readonly status: 'RESERVED' | 'IN_HOUSE';
}

export interface DailyRateRecord {
  readonly ratePlanId: number;
  readonly roomTypeId: number;
  readonly stayDate: string;
  readonly amountMinor: number;
  readonly isClosed: boolean;
}

export interface NightlyAvailabilityRow {
  readonly stayDate: string;
  readonly roomTypeId: number;
  readonly roomTypeCode: string;
  readonly totalActiveRooms: number;
  readonly oooRooms: number;
  readonly oosRooms: number;
  readonly sellableRooms: number;
  readonly soldRooms: number;
  readonly availableRooms: number;
}

export interface ResolvedNightRate {
  readonly stayDate: string;
  readonly roomTypeId: number;
  readonly rtcRoomTypeId: number;
  readonly rateMinor: number;
  readonly source: 'FIXED_OVERRIDE' | 'DAILY_PRICE' | 'BASE_RATE';
}

export interface MovePreblockValidationInput {
  readonly reservationId: number;
  readonly reservationStatus: ReservationStatus;
  readonly isRoomLocked: boolean;
  readonly reservationRoomTypeId: number;
  readonly currentRoomId: number | null;
  readonly targetRoom: InventoryRoomRecord | null;
  readonly stayDates: readonly string[];
  readonly targetRoomOooBlocks: readonly RoomBlockRecord[];
  readonly targetRoomActiveNights: readonly ActiveNightRecord[];
}

export interface MovePreblockValidationResult {
  readonly ok: boolean;
  readonly errorCode?:
    | 'CANNOT_MOVE_CHECKED_IN'
    | 'INVALID_RESERVATION_STATUS'
    | 'ROOM_LOCKED'
    | 'TARGET_ROOM_NOT_FOUND'
    | 'TARGET_ROOM_INACTIVE'
    | 'ROOM_TYPE_MISMATCH'
    | 'TARGET_ROOM_OOO'
    | 'TARGET_ROOM_CONFLICT'
    | 'NO_STAY_DATES';
  readonly message?: string;
}

export interface CreateRoomBlockInput {
  readonly propertyId?: number;
  readonly roomId: number;
  readonly blockType: BlockType;
  readonly startDate: string;
  readonly endDate: string;
  readonly reason: string;
  readonly createdByUserId: number;
}

export interface CreateReservationInput {
  readonly propertyId?: number;
  readonly confirmationNo?: string;
  readonly guestProfileId: number;
  readonly companyProfileId?: number | null;
  readonly agentProfileId?: number | null;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly isDayUse?: boolean;
  readonly adults: number;
  readonly children?: number;
  /** Physical room type deducted from inventory. */
  readonly roomTypeId: number;
  /** Room Type to Charge (RTC): defaults to roomTypeId; differs for upgrades/downgrades. */
  readonly rtcRoomTypeId?: number;
  readonly roomId?: number | null;
  readonly isRoomLocked?: boolean;
  readonly ratePlanId: number;
  readonly fixedRateMinor?: number | null;
  readonly paymentMethod?: PaymentMethod;
  readonly noPostFlag?: boolean;
  readonly eta?: string | null;
  readonly sourceChannel?: string;
  readonly createdByUserId: number;
}

export interface ModifyReservationInput {
  readonly reservationId: number;
  readonly actorUserId: number;
  readonly arrivalDate?: string;
  readonly departureDate?: string;
  readonly isDayUse?: boolean;
  readonly adults?: number;
  readonly children?: number;
  readonly roomTypeId?: number;
  readonly rtcRoomTypeId?: number;
  readonly roomId?: number | null;
  readonly isRoomLocked?: boolean;
  readonly ratePlanId?: number;
  readonly fixedRateMinor?: number | null;
  readonly paymentMethod?: PaymentMethod;
  readonly eta?: string | null;
}

export interface ReservationSummaryResult {
  readonly id: number;
  readonly confirmationNo: string;
  readonly status: ReservationStatus;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly isDayUse: boolean;
  readonly roomTypeId: number;
  readonly rtcRoomTypeId: number;
  readonly roomId: number | null;
  readonly isRoomLocked: boolean;
  readonly folioId: number;
  readonly nights: readonly ResolvedNightRate[];
  readonly totalMinor: number;
}
