import type {
  ActiveNightRecord,
  DailyRateRecord,
  InventoryRoomRecord,
  InventoryRoomTypeRecord,
  MovePreblockValidationInput,
  MovePreblockValidationResult,
  NightlyAvailabilityRow,
  ResolvedNightRate,
  RoomBlockRecord,
} from './types.ts';

const YMD_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidYmd(value: string): boolean {
  const match = YMD_PATTERN.exec(value);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function assertValidYmd(value: string, fieldName: string): void {
  if (!isValidYmd(value)) {
    throw new Error(`INVALID_DATE: ${fieldName} doit etre au format YYYY-MM-DD valide ("${value}").`);
  }
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  assertValidYmd(ymd, 'date');
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Enumère les nuitées de séjour :
 * - Séjour classique : [arrivalDate, departureDate) (strictement departureDate > arrivalDate)
 * - Day-Use : arrivalDate === departureDate => 1 date de séjour [arrivalDate]
 */
export function enumerateStayDates(
  arrivalDate: string,
  departureDate: string,
  isDayUse = false
): string[] {
  assertValidYmd(arrivalDate, 'arrivalDate');
  assertValidYmd(departureDate, 'departureDate');

  if (isDayUse) {
    if (departureDate !== arrivalDate) {
      throw new Error('INVALID_DAY_USE_DATES: un Day-Use impose departureDate === arrivalDate.');
    }
    return [arrivalDate];
  }

  if (departureDate <= arrivalDate) {
    throw new Error('INVALID_STAY_DATES: departureDate doit etre strictement apres arrivalDate.');
  }

  const dates: string[] = [];
  let cursor = arrivalDate;
  let guard = 0;
  while (cursor < departureDate) {
    dates.push(cursor);
    cursor = addDaysYmd(cursor, 1);
    guard += 1;
    if (guard > 366) {
      throw new Error('STAY_TOO_LONG: duree maximale de reservation depassee (366 nuits).');
    }
  }
  return dates;
}

export function enumerateInclusiveDates(startDate: string, endDate: string): string[] {
  assertValidYmd(startDate, 'startDate');
  assertValidYmd(endDate, 'endDate');
  if (endDate < startDate) {
    throw new Error('INVALID_DATE_RANGE: endDate doit etre >= startDate.');
  }
  const dates: string[] = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= endDate) {
    dates.push(cursor);
    cursor = addDaysYmd(cursor, 1);
    guard += 1;
    if (guard > 366) {
      throw new Error('RANGE_TOO_LONG: plage maximale depassee (366 jours).');
    }
  }
  return dates;
}

export function isDateInInclusiveRange(date: string, startDate: string, endDate: string): boolean {
  return date >= startDate && date <= endDate;
}

/**
 * Calcule la disponibilité nuit par nuit pour chaque type de chambre.
 * Règle Opera PMS :
 * - OOO (Out Of Order) déduit la chambre de l'inventaire vendable (`sellableRooms`).
 * - OOS (Out Of Service) est comptabilisé à titre informatif mais NE réduit PAS `sellableRooms`.
 */
export function computeNightlyAvailability(params: {
  readonly dates: readonly string[];
  readonly roomTypes: readonly InventoryRoomTypeRecord[];
  readonly rooms: readonly InventoryRoomRecord[];
  readonly blocks: readonly RoomBlockRecord[];
  readonly activeNights: readonly ActiveNightRecord[];
  readonly excludeReservationId?: number;
}): NightlyAvailabilityRow[] {
  const activeRoomsByType = new Map<number, InventoryRoomRecord[]>();
  const roomTypeByRoomId = new Map<number, number>();

  for (const room of params.rooms) {
    if (!room.isActive) continue;
    roomTypeByRoomId.set(room.id, room.roomTypeId);
    const list = activeRoomsByType.get(room.roomTypeId) ?? [];
    list.push(room);
    activeRoomsByType.set(room.roomTypeId, list);
  }

  const rows: NightlyAvailabilityRow[] = [];

  for (const stayDate of params.dates) {
    for (const rt of params.roomTypes) {
      const roomsOfType = activeRoomsByType.get(rt.id) ?? [];
      const totalActiveRooms = roomsOfType.length;

      const oooRoomIds = new Set<number>();
      const oosRoomIds = new Set<number>();
      for (const block of params.blocks) {
        if (roomTypeByRoomId.get(block.roomId) !== rt.id) continue;
        if (!isDateInInclusiveRange(stayDate, block.startDate, block.endDate)) continue;
        if (block.blockType === 'OOO') {
          oooRoomIds.add(block.roomId);
        } else {
          oosRoomIds.add(block.roomId);
        }
      }

      let soldRooms = 0;
      for (const night of params.activeNights) {
        if (night.stayDate !== stayDate || night.roomTypeId !== rt.id) continue;
        if (params.excludeReservationId !== undefined && night.reservationId === params.excludeReservationId) {
          continue;
        }
        soldRooms += 1;
      }

      const oooRooms = oooRoomIds.size;
      const oosRooms = oosRoomIds.size;
      const sellableRooms = Math.max(0, totalActiveRooms - oooRooms);
      const availableRooms = sellableRooms - soldRooms;

      rows.push({
        stayDate,
        roomTypeId: rt.id,
        roomTypeCode: rt.code,
        totalActiveRooms,
        oooRooms,
        oosRooms,
        sellableRooms,
        soldRooms,
        availableRooms,
      });
    }
  }

  return rows;
}

/**
 * Résout le tarif nuit par nuit selon le RTC (Room Type to Charge) :
 * 1. `fixedRateMinor` si renseigné (tarif négocié/verrouillé)
 * 2. `rate_daily_prices` pour `(ratePlanId, rtcRoomTypeId, stayDate)` (bloqué si `isClosed = true`)
 * 3. `rtcRoomType.baseRateMinor` en repli
 */
export function resolveNightlyRates(params: {
  readonly stayDates: readonly string[];
  readonly roomTypeId: number;
  readonly rtcRoomType: InventoryRoomTypeRecord;
  readonly ratePlanId: number;
  readonly dailyPrices: readonly DailyRateRecord[];
  readonly fixedRateMinor?: number | null;
}): ResolvedNightRate[] {
  if (params.fixedRateMinor !== undefined && params.fixedRateMinor !== null) {
    if (!Number.isSafeInteger(params.fixedRateMinor) || params.fixedRateMinor < 0) {
      throw new Error('INVALID_RATE: fixedRateMinor doit etre un entier >= 0 en centimes.');
    }
    return params.stayDates.map((stayDate) => ({
      stayDate,
      roomTypeId: params.roomTypeId,
      rtcRoomTypeId: params.rtcRoomType.id,
      rateMinor: params.fixedRateMinor!,
      source: 'FIXED_OVERRIDE',
    }));
  }

  const priceByDate = new Map<string, DailyRateRecord>();
  for (const dp of params.dailyPrices) {
    if (dp.ratePlanId === params.ratePlanId && dp.roomTypeId === params.rtcRoomType.id) {
      priceByDate.set(dp.stayDate, dp);
    }
  }

  return params.stayDates.map((stayDate) => {
    const daily = priceByDate.get(stayDate);
    if (daily) {
      if (daily.isClosed) {
        throw new Error(
          `RATE_CLOSED: plan tarifaire ferme le ${stayDate} pour le type RTC ${params.rtcRoomType.code}.`
        );
      }
      return {
        stayDate,
        roomTypeId: params.roomTypeId,
        rtcRoomTypeId: params.rtcRoomType.id,
        rateMinor: daily.amountMinor,
        source: 'DAILY_PRICE',
      };
    }

    return {
      stayDate,
      roomTypeId: params.roomTypeId,
      rtcRoomTypeId: params.rtcRoomType.id,
      rateMinor: params.rtcRoomType.baseRateMinor,
      source: 'BASE_RATE',
    };
  });
}

/**
 * Validation pure d'un déplacement de pré-assignation (`MOVE_PREBLOCK`).
 * Ne touche jamais un `CHECKED_IN` ni une réservation verrouillée (`isRoomLocked === true`).
 */
export function validateMovePreblockEligibility(
  input: MovePreblockValidationInput
): MovePreblockValidationResult {
  if (input.reservationStatus === 'CHECKED_IN') {
    return {
      ok: false,
      errorCode: 'CANNOT_MOVE_CHECKED_IN',
      message: 'Impossible de deplacer une reservation CHECKED_IN via MOVE_PREBLOCK (utiliser Room Move).',
    };
  }
  if (input.reservationStatus !== 'CONFIRMED') {
    return {
      ok: false,
      errorCode: 'INVALID_RESERVATION_STATUS',
      message: `Seule une reservation CONFIRMED peut etre deplacee (statut actuel: ${input.reservationStatus}).`,
    };
  }
  if (input.isRoomLocked) {
    return {
      ok: false,
      errorCode: 'ROOM_LOCKED',
      message: 'La chambre de cette reservation est verrouillee (is_room_locked = 1).',
    };
  }
  if (input.stayDates.length === 0) {
    return {
      ok: false,
      errorCode: 'NO_STAY_DATES',
      message: 'Aucune nuitee active a deplacer.',
    };
  }
  if (!input.targetRoom) {
    return {
      ok: false,
      errorCode: 'TARGET_ROOM_NOT_FOUND',
      message: 'Chambre cible introuvable.',
    };
  }
  if (!input.targetRoom.isActive) {
    return {
      ok: false,
      errorCode: 'TARGET_ROOM_INACTIVE',
      message: `Chambre cible ${input.targetRoom.roomNumber} inactive.`,
    };
  }
  if (input.targetRoom.roomTypeId !== input.reservationRoomTypeId) {
    return {
      ok: false,
      errorCode: 'ROOM_TYPE_MISMATCH',
      message: 'MOVE_PREBLOCK impose une chambre cible du meme type physique.',
    };
  }

  for (const stayDate of input.stayDates) {
    const oooHit = input.targetRoomOooBlocks.find(
      (b) => b.roomId === input.targetRoom!.id && b.blockType === 'OOO' && isDateInInclusiveRange(stayDate, b.startDate, b.endDate)
    );
    if (oooHit) {
      return {
        ok: false,
        errorCode: 'TARGET_ROOM_OOO',
        message: `Chambre cible ${input.targetRoom.roomNumber} hors service (OOO) le ${stayDate}.`,
      };
    }

    const nightConflict = input.targetRoomActiveNights.find(
      (n) =>
        n.roomId === input.targetRoom!.id &&
        n.stayDate === stayDate &&
        n.reservationId !== input.reservationId
    );
    if (nightConflict) {
      return {
        ok: false,
        errorCode: 'TARGET_ROOM_CONFLICT',
        message: `Chambre cible ${input.targetRoom.roomNumber} deja occupee le ${stayDate}.`,
      };
    }
  }

  return { ok: true };
}
