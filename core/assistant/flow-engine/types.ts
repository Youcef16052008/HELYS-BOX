export type UserRole = 'ADMIN' | 'MANAGER' | 'RECEPTION' | 'HOUSEKEEPING' | 'AUDITOR';

export type HkStatus = 'DIRTY' | 'PICKUP' | 'CLEAN' | 'INSPECTED';
export type FoStatus = 'VACANT' | 'OCCUPIED';
export type VipLevel = 'NONE' | 'VIP1' | 'VIP2' | 'VIP3';
export type ReservationStatus = 'CONFIRMED' | 'CHECKED_IN' | 'CHECKED_OUT' | 'CANCELLED' | 'NO_SHOW';
export type NightStatus = 'RESERVED' | 'IN_HOUSE' | 'COMPLETED' | 'CANCELLED';

export type EconomatCategory =
  | 'KITCHEN_FOOD'
  | 'BREAKFAST'
  | 'ROOM_AMENITIES'
  | 'LINEN_LAUNDRY'
  | 'HOUSEKEEPING_SUPPLIES';

export type EconomatUnit = 'kg' | 'g' | 'L' | 'ml' | 'pce';

export type EconomatConsumptionBasis =
  | 'PER_BREAKFAST_PAX'
  | 'PER_OCCUPIED_ROOM_NIGHT'
  | 'PER_CHECKOUT_TURNOVER'
  | 'PER_COVERT_RESTAURANT';

export type FlowSource =
  | 'DISTRESSED_ROOM_RESCUE'
  | 'ECONOMAT_RUNWAY_F2'
  | 'ROOM_PLAN_DEFRAG'
  | 'HOUSEKEEPING_WAVES';

export type CardSeverity = 'CRITICAL' | 'WARNING' | 'INFO';
export type ConfidenceLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface RoomTypeSnapshot {
  readonly id: number;
  readonly code: string;
  readonly name: string;
  /** Null when masked by RBAC (RECEPTION / HOUSEKEEPING). */
  readonly baseRateMinor: number | null;
  /** Null when masked by RBAC (RECEPTION / HOUSEKEEPING). */
  readonly marginalCostMinor: number | null;
  readonly maxRescueDiscountPct: number;
}

export interface RoomSnapshot {
  readonly id: number;
  readonly roomNumber: string;
  readonly roomTypeId: number;
  readonly roomTypeCode: string;
  readonly floor: string;
  readonly hkStatus: HkStatus;
  readonly foStatus: FoStatus;
  readonly isActive: boolean;
  readonly isOooToday: boolean;
}

export interface ReservationSnapshot {
  readonly id: number;
  readonly confirmationNo: string;
  readonly status: ReservationStatus;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly isDayUse: boolean;
  readonly adults: number;
  readonly children: number;
  readonly includesBreakfast: boolean;
  readonly roomTypeId: number;
  readonly roomId: number | null;
  readonly isRoomLocked: boolean;
  readonly eta: string | null;
  readonly queueEnteredAt: string | null;
  readonly vipLevel: VipLevel;
}

export interface ReservationNightSnapshot {
  readonly reservationId: number;
  readonly stayDate: string;
  readonly roomTypeId: number;
  readonly roomId: number | null;
  readonly status: NightStatus;
}

export interface EconomatLotSnapshot {
  readonly id: number;
  readonly lotNumber: string;
  readonly qtyRemaining: number;
  readonly expiryDate: string | null;
  readonly isBlocked: boolean;
}

export interface EconomatArticleSnapshot {
  readonly id: number;
  readonly code: string;
  readonly name: string;
  readonly category: EconomatCategory;
  readonly unit: EconomatUnit;
  readonly consumptionBasis: EconomatConsumptionBasis;
  readonly qtyPerUnit: number;
  readonly minSafetyDays: number;
  /** Null when masked by RBAC (RECEPTION / HOUSEKEEPING). */
  readonly lastUnitCostMinor: number | null;
  readonly onOrderQty: number;
  readonly isActive: boolean;
  readonly lots: readonly EconomatLotSnapshot[];
}

export interface HotelSnapshot {
  readonly businessDate: string;
  readonly currencyCode: string;
  readonly closedBusinessDaysCount: number;
  readonly roomTypes: readonly RoomTypeSnapshot[];
  readonly rooms: readonly RoomSnapshot[];
  readonly reservations: readonly ReservationSnapshot[];
  readonly reservationNights: readonly ReservationNightSnapshot[];
  readonly economatArticles: readonly EconomatArticleSnapshot[];
  readonly restaurantCoversByDate: Readonly<Record<string, number>>;
}

export interface HotelDataReadiness {
  readonly closedBusinessDaysCount: number;
  readonly minRequiredClosedDays: number;
  readonly isHighConfidenceReady: boolean;
  readonly confidenceLevel: ConfidenceLevel;
  readonly remainingDaysToHighConfidence: number;
  readonly reason: string;
}

export type HotelActionProposal =
  | {
      readonly kind: 'PUBLISH_RESCUE_RATE';
      readonly roomTypeId: number;
      readonly roomTypeCode: string;
      readonly businessDate: string;
      readonly unsoldRooms: number;
      readonly suggestedRateMinor: number;
      readonly floorRateMinor: number;
      readonly discountPct: number;
    }
  | {
      readonly kind: 'CREATE_ECONOMAT_PO';
      readonly articleId: number;
      readonly articleCode: string;
      readonly recommendedOrderQty: number;
      readonly unit: EconomatUnit;
      readonly urgency: 'BLOCKER' | 'WARNING';
    }
  | {
      readonly kind: 'MOVE_PREBLOCK';
      readonly reservationId: number;
      readonly confirmationNo: string;
      readonly fromRoomId: number;
      readonly toRoomId: number;
      readonly stayDates: readonly string[];
      readonly eliminatesOrphanDate: string;
    }
  | {
      readonly kind: 'DISPATCH_HOUSEKEEPING_WAVE';
      readonly wave: 1 | 2 | 3;
      readonly roomIds: readonly number[];
      readonly roomNumbers: readonly string[];
    };

export interface HotelFlowCard {
  readonly id: string;
  readonly source: FlowSource;
  readonly severity: CardSeverity;
  readonly confidence: ConfidenceLevel;
  readonly title: string;
  readonly summary: string;
  readonly estimatedGainMinor: number;
  readonly proposal: HotelActionProposal;
}

export interface EconomatRunwayInput {
  readonly articleId: number;
  readonly articleCode: string;
  readonly articleName: string;
  readonly category: EconomatCategory;
  readonly unit: EconomatUnit;
  readonly consumptionBasis: EconomatConsumptionBasis;
  readonly usableStock: number;
  readonly blockedOrExpiredStock: number;
  readonly onOrderQty: number;
  readonly confirmedDemand: number;
  readonly safetyBufferQty: number;
  readonly deficitQty: number;
  readonly recommendedOrderQty: number;
  readonly runwayDays: number | null;
  readonly status: 'BLOCKER' | 'WARNING' | 'OK';
}

export interface HousekeepingWaveItem {
  readonly roomId: number;
  readonly roomNumber: string;
  readonly roomTypeCode: string;
  readonly floor: string;
  readonly hkStatus: 'DIRTY' | 'PICKUP';
  readonly foStatus: FoStatus;
  readonly wave: 1 | 2 | 3;
  readonly priorityReason: string;
  readonly vipLevel: VipLevel;
  readonly nextArrivalEta: string | null;
  readonly queueEnteredAt: string | null;
}

export interface HousekeepingWavesResult {
  readonly businessDate: string;
  readonly wave1: readonly HousekeepingWaveItem[];
  readonly wave2: readonly HousekeepingWaveItem[];
  readonly wave3: readonly HousekeepingWaveItem[];
  readonly totalDirtyRooms: number;
}

export interface HotelFlowResult {
  readonly role: UserRole;
  readonly businessDate: string;
  readonly readiness: HotelDataReadiness;
  readonly cards: readonly HotelFlowCard[];
  readonly housekeepingWaves: HousekeepingWavesResult;
}
