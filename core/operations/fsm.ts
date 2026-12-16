import type {
  CancelCheckInHkStatus,
  FoStatus,
  HkStatus,
  PaymentMethod,
  ReservationStatus,
  RoomMoveReturnHkStatus,
  RoomOperationalState,
  TraceKind,
  TriggerArea,
} from './types.ts';

export const HOTEL_TIMEZONE = 'Africa/Algiers';

export const ALLOWED_RESERVATION_TRANSITIONS: Readonly<
  Record<ReservationStatus, readonly ReservationStatus[]>
> = {
  OPTION_HOLD: ['CONFIRMED', 'CHECKED_IN', 'CANCELLED'],
  CONFIRMED: ['CHECKED_IN', 'CANCELLED', 'NO_SHOW'],
  CHECKED_IN: ['CHECKED_OUT'],
  CHECKED_OUT: [],
  CANCELLED: [],
  NO_SHOW: [],
};

const VALID_HK_STATUSES: ReadonlySet<string> = new Set<HkStatus>([
  'DIRTY',
  'PICKUP',
  'CLEAN',
  'INSPECTED',
]);

const CHECK_IN_READY_HK: ReadonlySet<HkStatus> = new Set<HkStatus>(['CLEAN', 'INSPECTED']);

const VALID_ROOM_MOVE_RETURN_HK: ReadonlySet<string> = new Set<RoomMoveReturnHkStatus>([
  'CLEAN',
  'PICKUP',
  'DIRTY',
]);

const VALID_TRIGGER_AREAS: ReadonlySet<string> = new Set<TriggerArea>([
  'RESERVATION',
  'CHECK_IN',
  'IN_HOUSE',
  'CHECK_OUT',
  'HOUSEKEEPING',
]);

const VALID_TRACE_KINDS: ReadonlySet<string> = new Set<TraceKind>(['ALERT', 'TRACE']);

/**
 * Horodatage ISO en heure d'Alger (UTC+01:00, sans changement d'heure).
 */
export function nowAlgiersIso(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: HOTEL_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const rawHour = get('hour');
  const hh = rawHour === '24' ? '00' : rawHour;
  return `${get('year')}-${get('month')}-${get('day')}T${hh}:${get('minute')}:${get('second')}+01:00`;
}

export function isValidReservationTransition(
  from: ReservationStatus,
  to: ReservationStatus
): boolean {
  return ALLOWED_RESERVATION_TRANSITIONS[from].includes(to);
}

export function assertReservationTransition(
  from: ReservationStatus,
  to: ReservationStatus
): void {
  if (!isValidReservationTransition(from, to)) {
    throw new Error(
      `ILLEGAL_RESERVATION_TRANSITION: transition ${from} -> ${to} interdite.`
    );
  }
}

export function assertValidHkStatus(status: string): asserts status is HkStatus {
  if (!VALID_HK_STATUSES.has(status)) {
    throw new Error(`INVALID_HK_STATUS: statut menage invalide "${status}".`);
  }
}

export function assertValidRoomMoveReturnHkStatus(
  status: string
): asserts status is RoomMoveReturnHkStatus {
  if (!VALID_ROOM_MOVE_RETURN_HK.has(status)) {
    throw new Error(
      `INVALID_ROOM_MOVE_HK_STATUS: statut menage retour invalide "${status}" (attendu CLEAN, PICKUP ou DIRTY).`
    );
  }
}

export function assertValidTraceInput(kind: string, triggerArea: string): void {
  if (!VALID_TRACE_KINDS.has(kind)) {
    throw new Error(`INVALID_TRACE_KIND: kind invalide "${kind}" (attendu ALERT ou TRACE).`);
  }
  if (!VALID_TRIGGER_AREAS.has(triggerArea)) {
    throw new Error(`INVALID_TRIGGER_AREA: zone invalide "${triggerArea}".`);
  }
}

export function assertRoomReadyForCheckIn(
  room: RoomOperationalState,
  expectedRoomTypeId: number
): void {
  if (!room.isActive) {
    throw new Error(`ROOM_INACTIVE: chambre ${room.roomNumber} inactive.`);
  }
  if (room.roomTypeId !== expectedRoomTypeId) {
    throw new Error(
      `ROOM_TYPE_MISMATCH: chambre ${room.roomNumber} ne correspond pas au type physique attendu.`
    );
  }
  if (room.isOoo) {
    throw new Error(`ROOM_OOO: chambre ${room.roomNumber} hors service (OOO).`);
  }
  if (room.foStatus !== 'VACANT') {
    throw new Error(`ROOM_NOT_VACANT: chambre ${room.roomNumber} deja occupee (${room.foStatus}).`);
  }
  if (!CHECK_IN_READY_HK.has(room.hkStatus)) {
    throw new Error(
      `ROOM_NOT_CLEAN: chambre ${room.roomNumber} non prete pour check-in (statut menage: ${room.hkStatus}).`
    );
  }
}

export function shouldEnableNoPostFlag(
  paymentMethod: PaymentMethod,
  hasDepositOnFolio: boolean
): boolean {
  return paymentMethod === 'CASH' && !hasDepositOnFolio;
}

export function assertCanCancelCheckIn(params: {
  readonly status: ReservationStatus;
  readonly arrivalDate: string;
  readonly businessDate: string;
  readonly ledgerEntryCount: number;
  readonly returnHkStatus: string;
}): asserts params is {
  readonly status: 'CHECKED_IN';
  readonly arrivalDate: string;
  readonly businessDate: string;
  readonly ledgerEntryCount: number;
  readonly returnHkStatus: CancelCheckInHkStatus;
} {
  if (params.status !== 'CHECKED_IN') {
    throw new Error(
      `CANCEL_CI_INVALID_STATUS: Cancel C/I exige le statut CHECKED_IN (actuel: ${params.status}).`
    );
  }
  if (params.arrivalDate !== params.businessDate) {
    throw new Error(
      `CANCEL_CI_WRONG_DATE: Cancel C/I autorise uniquement le jour d'arrivee (${params.arrivalDate} != ${params.businessDate}).`
    );
  }
  if (params.ledgerEntryCount > 0) {
    throw new Error(
      `CANCEL_CI_BLOCKED_LEDGER_ENTRIES: impossible d'annuler le check-in (${params.ledgerEntryCount} ecriture(s) presente(s) sur le folio).`
    );
  }
  assertValidHkStatus(params.returnHkStatus);
}

export function assertCanRoomMove(params: {
  readonly status: ReservationStatus;
  readonly currentRoomId: number | null;
  readonly targetRoom: RoomOperationalState | null;
  readonly returnHkStatus: string;
  readonly hasNightConflict: boolean;
  readonly remainingNightsCount: number;
  readonly doNotMove?: boolean;
}): void {
  if (params.status !== 'CHECKED_IN') {
    throw new Error(
      `ROOM_MOVE_INVALID_STATUS: Room Move autorise uniquement sur reservation CHECKED_IN (actuel: ${params.status}).`
    );
  }
  if (params.doNotMove) {
    throw new Error(
      'ROOM_MOVE_LOCKED: deplacement refuse car la chambre est verrouillee (do_not_move = true).'
    );
  }
  if (params.currentRoomId === null) {
    throw new Error('ROOM_MOVE_NO_CURRENT_ROOM: aucune chambre actuelle assignee.');
  }
  if (params.remainingNightsCount <= 0) {
    throw new Error('ROOM_MOVE_NO_REMAINING_NIGHTS: aucune nuitee restante a transferer.');
  }
  assertValidRoomMoveReturnHkStatus(params.returnHkStatus);

  if (!params.targetRoom) {
    throw new Error('TARGET_ROOM_NOT_FOUND: chambre cible introuvable.');
  }
  if (params.targetRoom.id === params.currentRoomId) {
    throw new Error('ROOM_MOVE_SAME_ROOM: la chambre cible est identique a la chambre actuelle.');
  }
  if (!params.targetRoom.isActive) {
    throw new Error(`TARGET_ROOM_INACTIVE: chambre cible ${params.targetRoom.roomNumber} inactive.`);
  }
  if (params.targetRoom.isOoo) {
    throw new Error(`TARGET_ROOM_OOO: chambre cible ${params.targetRoom.roomNumber} bloquee OOO.`);
  }
  if (params.targetRoom.foStatus !== 'VACANT') {
    throw new Error(
      `TARGET_ROOM_OCCUPIED: chambre cible ${params.targetRoom.roomNumber} deja occupee.`
    );
  }
  if (!CHECK_IN_READY_HK.has(params.targetRoom.hkStatus)) {
    throw new Error(
      `TARGET_ROOM_NOT_CLEAN: chambre cible ${params.targetRoom.roomNumber} non prete (${params.targetRoom.hkStatus}).`
    );
  }
  if (params.hasNightConflict) {
    throw new Error(
      `TARGET_ROOM_CONFLICT: chambre cible ${params.targetRoom.roomNumber} deja reservee sur une nuitee restante.`
    );
  }
}

export function syncRoomStateForEvent(
  event: 'CHECK_IN' | 'CHECK_OUT' | 'CANCEL_CHECK_IN' | 'ROOM_MOVE_OLD' | 'ROOM_MOVE_NEW',
  returnHkStatus?: HkStatus
): { readonly foStatus: FoStatus; readonly hkStatus?: HkStatus } {
  switch (event) {
    case 'CHECK_IN':
    case 'ROOM_MOVE_NEW':
      return { foStatus: 'OCCUPIED' };
    case 'CHECK_OUT':
      return { foStatus: 'VACANT', hkStatus: 'DIRTY' };
    case 'CANCEL_CHECK_IN':
    case 'ROOM_MOVE_OLD':
      if (!returnHkStatus) {
        throw new Error('RETURN_HK_STATUS_REQUIRED: statut menage retour obligatoire.');
      }
      assertValidHkStatus(returnHkStatus);
      return { foStatus: 'VACANT', hkStatus: returnHkStatus };
  }
}
