import type { DatabaseSync } from 'node:sqlite';
import {
  buildGuestChangeFrame,
  buildGuestCheckInFrame,
  buildGuestCheckOutFrame,
  buildKeyRequestFrame,
} from '../../core/hardware/fias-protocol.ts';
import { dispatchHardwareCommand } from './fias-bridge-service.ts';
import type { HardwareEndpointKind } from './fias-bridge-service.ts';

export async function encodeCheckInKeycard(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly reservationId: number;
    readonly roomNumber: string;
    readonly guestName: string;
    readonly arrivalYmd: string;
    readonly departureYmd: string;
    readonly encoderId?: string;
    readonly keyCount?: number;
    readonly accessZones?: readonly string[];
    readonly kind?: HardwareEndpointKind;
  }
) {
  const kind: HardwareEndpointKind = input.kind ?? 'ONITY_FIAS';
  const giFrame = buildGuestCheckInFrame({
    roomNumber: input.roomNumber,
    reservationId: input.reservationId,
    guestName: input.guestName,
    arrivalYmd: input.arrivalYmd,
    departureYmd: input.departureYmd,
  });
  await dispatchHardwareCommand(db, {
    propertyId: input.propertyId,
    kind,
    commandType: 'GI',
    reservationId: input.reservationId,
    frame: giFrame,
  });

  const krFrame = buildKeyRequestFrame({
    roomNumber: input.roomNumber,
    encoderId: input.encoderId ?? 'ENC1',
    keyType: 'N',
    keyCount: input.keyCount ?? 1,
    arrivalYmd: input.arrivalYmd,
    departureYmd: input.departureYmd,
    accessZones: input.accessZones,
  });
  return dispatchHardwareCommand(db, {
    propertyId: input.propertyId,
    kind,
    commandType: 'KR',
    reservationId: input.reservationId,
    frame: krFrame,
  });
}

export async function sendRoomMoveOrExtendKeyUpdate(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly reservationId: number;
    readonly oldRoomNumber: string;
    readonly newRoomNumber: string;
    readonly newDepartureYmd?: string;
    readonly kind?: HardwareEndpointKind;
  }
) {
  const gcFrame = buildGuestChangeFrame({
    oldRoomNumber: input.oldRoomNumber,
    newRoomNumber: input.newRoomNumber,
    reservationId: input.reservationId,
    newDepartureYmd: input.newDepartureYmd,
  });
  return dispatchHardwareCommand(db, {
    propertyId: input.propertyId,
    kind: input.kind ?? 'ONITY_FIAS',
    commandType: 'GC',
    reservationId: input.reservationId,
    frame: gcFrame,
  });
}

export async function revokeKeycardOnCheckOut(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly reservationId: number;
    readonly roomNumber: string;
    readonly kind?: HardwareEndpointKind;
  }
) {
  const goFrame = buildGuestCheckOutFrame(input.roomNumber, input.reservationId);
  return dispatchHardwareCommand(db, {
    propertyId: input.propertyId,
    kind: input.kind ?? 'ONITY_FIAS',
    commandType: 'GO',
    reservationId: input.reservationId,
    frame: goFrame,
  });
}
