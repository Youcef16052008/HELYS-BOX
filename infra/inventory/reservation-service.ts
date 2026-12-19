import type { DatabaseSync } from 'node:sqlite';
import {
  enumerateStayDates,
  resolveNightlyRates,
} from '../../core/inventory/availability-and-pricing.ts';
import type {
  CreateReservationInput,
  DailyRateRecord,
  InventoryRoomTypeRecord,
  ModifyReservationInput,
  PaymentMethod,
  ReservationStatus,
  ReservationSummaryResult,
  ResolvedNightRate,
} from '../../core/inventory/types.ts';
import { getNightlyAvailability } from './availability-service.ts';
import {
  generateConfirmationNo,
  getCurrentBusinessDate,
  hasColumn,
  insertAuditLog,
  withTransaction,
} from './db-tx.ts';
import { cancelReservation, movePreblock } from './preblock-service.ts';

export { cancelReservation, movePreblock };

const VALID_PAYMENT_METHODS: ReadonlySet<string> = new Set<PaymentMethod>([
  'CASH',
  'CARD',
  'BANK_TRANSFER',
  'DIRECT_BILL',
  'CHEQUE',
]);

function loadRoomTypeOrThrow(
  db: DatabaseSync,
  roomTypeId: number
): InventoryRoomTypeRecord & { readonly propertyId: number; readonly maxAdults: number; readonly maxChildren: number } {
  const hasProp = hasColumn(db, 'room_types', 'property_id');
  const row = db
    .prepare(
      `SELECT id, code, name, base_rate_minor, max_adults, max_children${hasProp ? ', property_id' : ''}
       FROM room_types WHERE id = ?`
    )
    .get(roomTypeId) as {
    id: number;
    code: string;
    name: string;
    base_rate_minor: number;
    max_adults: number;
    max_children: number;
    property_id?: number;
  } | undefined;
  if (!row) throw new Error(`ROOM_TYPE_NOT_FOUND: type de chambre ${roomTypeId} introuvable.`);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    baseRateMinor: row.base_rate_minor,
    maxAdults: row.max_adults,
    maxChildren: row.max_children,
    propertyId: row.property_id ?? 1,
  };
}

function loadDailyPrices(
  db: DatabaseSync,
  ratePlanId: number,
  rtcRoomTypeId: number,
  startDate: string,
  endDate: string
): DailyRateRecord[] {
  const rows = db
    .prepare(
      `SELECT rate_plan_id, room_type_id, stay_date, amount_minor, is_closed
       FROM rate_daily_prices
       WHERE rate_plan_id = ? AND room_type_id = ? AND stay_date >= ? AND stay_date <= ?`
    )
    .all(ratePlanId, rtcRoomTypeId, startDate, endDate) as Array<{
    rate_plan_id: number;
    room_type_id: number;
    stay_date: string;
    amount_minor: number;
    is_closed: number;
  }>;
  return rows.map((r) => ({
    ratePlanId: r.rate_plan_id,
    roomTypeId: r.room_type_id,
    stayDate: r.stay_date,
    amountMinor: r.amount_minor,
    isClosed: r.is_closed === 1,
  }));
}

function assertPhysicalRoomFree(
  db: DatabaseSync,
  roomId: number,
  expectedRoomTypeId: number,
  stayDates: readonly string[],
  excludeReservationId?: number
): void {
  const room = db
    .prepare(`SELECT id, room_number, room_type_id, is_active FROM rooms WHERE id = ?`)
    .get(roomId) as { id: number; room_number: string; room_type_id: number; is_active: number } | undefined;

  if (!room) throw new Error(`ROOM_NOT_FOUND: chambre ${roomId} introuvable.`);
  if (room.is_active !== 1) throw new Error(`ROOM_INACTIVE: chambre ${room.room_number} inactive.`);
  if (room.room_type_id !== expectedRoomTypeId) {
    throw new Error(`ROOM_TYPE_MISMATCH: chambre ${room.room_number} ne correspond pas au type physique demande.`);
  }

  const first = stayDates[0];
  const last = stayDates[stayDates.length - 1];
  const ooo = db
    .prepare(
      `SELECT start_date, end_date FROM room_blocks_ooo
       WHERE room_id = ? AND block_type = 'OOO' AND end_date >= ? AND start_date <= ? LIMIT 1`
    )
    .get(roomId, first, last) as { start_date: string; end_date: string } | undefined;
  if (ooo) {
    throw new Error(`TARGET_ROOM_OOO: chambre ${room.room_number} bloquee OOO (${ooo.start_date}..${ooo.end_date}).`);
  }

  const conflict = db
    .prepare(
      `SELECT stay_date FROM reservation_nights
       WHERE room_id = ? AND status IN ('RESERVED', 'IN_HOUSE')
         AND reservation_id != ? AND stay_date >= ? AND stay_date <= ? LIMIT 1`
    )
    .get(roomId, excludeReservationId ?? -1, first, last) as { stay_date: string } | undefined;
  if (conflict) {
    throw new Error(`ROOM_DOUBLE_BOOKING: chambre ${room.room_number} deja reservee le ${conflict.stay_date}.`);
  }
}

function assertTypeAvailability(
  db: DatabaseSync,
  roomTypeId: number,
  stayDates: readonly string[],
  excludeReservationId?: number
): void {
  const availability = getNightlyAvailability(db, {
    startDate: stayDates[0],
    endDate: stayDates[stayDates.length - 1],
    roomTypeId,
    excludeReservationId,
  });
  const unavailable = availability.find((row) => row.availableRooms <= 0);
  if (unavailable) {
    throw new Error(
      `NO_AVAILABILITY: aucune disponibilite pour ${unavailable.roomTypeCode} le ${unavailable.stayDate}.`
    );
  }
}

export function createReservation(
  db: DatabaseSync,
  input: CreateReservationInput
): ReservationSummaryResult {
  const isDayUse = input.isDayUse ?? false;
  const stayDates = enumerateStayDates(input.arrivalDate, input.departureDate, isDayUse);
  const children = input.children ?? 0;
  const paymentMethod: PaymentMethod = input.paymentMethod ?? 'CASH';

  if (!Number.isSafeInteger(input.adults) || input.adults < 1) {
    throw new Error('INVALID_GUEST_COUNT: adults doit etre >= 1.');
  }
  if (!Number.isSafeInteger(children) || children < 0) {
    throw new Error('INVALID_GUEST_COUNT: children doit etre >= 0.');
  }
  if (!VALID_PAYMENT_METHODS.has(paymentMethod)) {
    throw new Error(`INVALID_PAYMENT_METHOD: ${paymentMethod}`);
  }

  return withTransaction(db, () => {
    const roomType = loadRoomTypeOrThrow(db, input.roomTypeId);
    if (input.adults > roomType.maxAdults || children > roomType.maxChildren) {
      throw new Error(
        `ROOM_TYPE_OCCUPANCY_EXCEEDED: ${roomType.code} accepte au plus ${roomType.maxAdults} adulte(s) et ${roomType.maxChildren} enfant(s).`
      );
    }
    const propertyId = input.propertyId ?? roomType.propertyId;
    const businessDate = getCurrentBusinessDate(db, propertyId);
    const rtcRoomTypeId = input.rtcRoomTypeId ?? input.roomTypeId;
    const rtcRoomType = loadRoomTypeOrThrow(db, rtcRoomTypeId);

    const ratePlan = db
      .prepare(`SELECT id, is_active FROM rate_plans WHERE id = ?`)
      .get(input.ratePlanId) as { id: number; is_active: number } | undefined;
    if (!ratePlan || ratePlan.is_active !== 1) {
      throw new Error(`RATE_PLAN_UNAVAILABLE: plan tarifaire ${input.ratePlanId} introuvable ou inactif.`);
    }

    assertTypeAvailability(db, input.roomTypeId, stayDates);
    const roomId = input.roomId ?? null;
    if (roomId !== null) {
      assertPhysicalRoomFree(db, roomId, input.roomTypeId, stayDates);
    }

    const dailyPrices = loadDailyPrices(
      db,
      input.ratePlanId,
      rtcRoomTypeId,
      stayDates[0],
      stayDates[stayDates.length - 1]
    );
    const resolvedNights: ResolvedNightRate[] = resolveNightlyRates({
      stayDates,
      roomTypeId: input.roomTypeId,
      rtcRoomType,
      ratePlanId: input.ratePlanId,
      dailyPrices,
      fixedRateMinor: input.fixedRateMinor,
    });

    const confirmationNo = input.confirmationNo?.trim() || generateConfirmationNo(businessDate);
    const isRoomLocked = input.isRoomLocked ? 1 : 0;
    const hasProp = hasColumn(db, 'reservations', 'property_id');

    const insertRes = db
      .prepare(
        `INSERT INTO reservations (
           ${hasProp ? 'property_id, ' : ''}confirmation_no, guest_profile_id, company_profile_id, agent_profile_id, status,
           arrival_date, departure_date, is_day_use, adults, children,
           room_type_id, rtc_room_type_id, room_id, rate_plan_id, fixed_rate_minor,
           payment_method, no_post_flag, eta, source_channel, is_room_locked, created_by
         ) VALUES (${hasProp ? '?, ' : ''}?, ?, ?, ?, 'CONFIRMED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ...(hasProp ? [propertyId] : []),
        confirmationNo, input.guestProfileId, input.companyProfileId ?? null, input.agentProfileId ?? null,
        input.arrivalDate, input.departureDate, isDayUse ? 1 : 0, input.adults, children,
        input.roomTypeId, rtcRoomTypeId, roomId, input.ratePlanId, input.fixedRateMinor ?? null,
        paymentMethod, input.noPostFlag ? 1 : 0, input.eta ?? null, input.sourceChannel ?? 'DIRECT',
        isRoomLocked, input.createdByUserId
      );

    const reservationId = Number(insertRes.lastInsertRowid);
    if (hasColumn(db, 'reservations', 'meal_plan_code')) {
      const rpRow = db
        .prepare(`SELECT includes_breakfast FROM rate_plans WHERE id = ?`)
        .get(input.ratePlanId) as { includes_breakfast: number } | undefined;
      const derivedMealPlan = rpRow?.includes_breakfast === 1 ? 'BB' : 'RO';
      db.prepare(`UPDATE reservations SET meal_plan_code = ? WHERE id = ?`).run(
        derivedMealPlan,
        reservationId
      );
    }
    const hasNightProp = hasColumn(db, 'reservation_nights', 'property_id');
    const insertNight = db.prepare(
      `INSERT INTO reservation_nights (${hasNightProp ? 'property_id, ' : ''}reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
       VALUES (${hasNightProp ? '?, ' : ''}?, ?, ?, ?, ?, 'RESERVED')`
    );
    for (const night of resolvedNights) {
      insertNight.run(...(hasNightProp ? [propertyId] : []), reservationId, night.stayDate, input.roomTypeId, roomId, night.rateMinor);
    }

    const hasFolioProp = hasColumn(db, 'folios', 'property_id');
    const folioRes = db
      .prepare(`INSERT INTO folios (${hasFolioProp ? 'property_id, ' : ''}reservation_id, status) VALUES (${hasFolioProp ? '?, ' : ''}?, 'OPEN')`)
      .run(...(hasFolioProp ? [propertyId] : []), reservationId);
    const folioId = Number(folioRes.lastInsertRowid);

    db.prepare(`INSERT INTO folio_windows (folio_id, window_no, payer_profile_id) VALUES (?, 1, ?)`).run(
      folioId,
      input.guestProfileId
    );
    if (input.companyProfileId) {
      db.prepare(`INSERT INTO folio_windows (folio_id, window_no, payer_profile_id) VALUES (?, 2, ?)`).run(
        folioId,
        input.companyProfileId
      );
    }

    const totalMinor = resolvedNights.reduce((sum, n) => sum + n.rateMinor, 0);
    insertAuditLog(db, {
      propertyId,
      entityType: 'reservations',
      entityId: reservationId,
      action: 'RESERVATION_CREATE',
      userId: input.createdByUserId,
      payload: {
        confirmationNo,
        arrivalDate: input.arrivalDate,
        departureDate: input.departureDate,
        isDayUse,
        roomTypeId: input.roomTypeId,
        rtcRoomTypeId,
        roomId,
        totalMinor,
      },
    });

    return {
      id: reservationId,
      confirmationNo,
      status: 'CONFIRMED',
      arrivalDate: input.arrivalDate,
      departureDate: input.departureDate,
      isDayUse,
      roomTypeId: input.roomTypeId,
      rtcRoomTypeId,
      roomId,
      isRoomLocked: isRoomLocked === 1,
      folioId,
      nights: resolvedNights,
      totalMinor,
    };
  });
}

export function modifyReservation(
  db: DatabaseSync,
  input: ModifyReservationInput
): ReservationSummaryResult {
  return withTransaction(db, () => {
    const existing = db
      .prepare(
        `SELECT r.id, r.confirmation_no, r.status, r.arrival_date, r.departure_date, r.is_day_use,
                r.adults, r.children, r.room_type_id, r.rtc_room_type_id, r.room_id, r.is_room_locked,
                r.rate_plan_id, r.fixed_rate_minor, r.payment_method, r.eta, f.id AS folio_id
         FROM reservations r
         JOIN folios f ON f.reservation_id = r.id
         WHERE r.id = ?`
      )
      .get(input.reservationId) as
      | {
          id: number;
          confirmation_no: string;
          status: ReservationStatus;
          arrival_date: string;
          departure_date: string;
          is_day_use: number;
          adults: number;
          children: number;
          room_type_id: number;
          rtc_room_type_id: number;
          room_id: number | null;
          is_room_locked: number;
          rate_plan_id: number;
          fixed_rate_minor: number | null;
          payment_method: PaymentMethod;
          eta: string | null;
          folio_id: number;
        }
      | undefined;

    if (!existing) throw new Error(`RESERVATION_NOT_FOUND: reservation ${input.reservationId} introuvable.`);
    if (existing.status !== 'CONFIRMED' && existing.status !== 'CHECKED_IN') {
      throw new Error(`RESERVATION_IMMUTABLE_STATUS: modification interdite en statut ${existing.status}.`);
    }

    const arrivalDate = input.arrivalDate ?? existing.arrival_date;
    const departureDate = input.departureDate ?? existing.departure_date;
    const isDayUse = input.isDayUse ?? existing.is_day_use === 1;
    const roomTypeId = input.roomTypeId ?? existing.room_type_id;
    const rtcRoomTypeId = input.rtcRoomTypeId ?? existing.rtc_room_type_id;
    const roomId = input.roomId !== undefined ? input.roomId : existing.room_id;
    const isRoomLocked = input.isRoomLocked ?? existing.is_room_locked === 1;
    const ratePlanId = input.ratePlanId ?? existing.rate_plan_id;
    const fixedRateMinor =
      input.fixedRateMinor !== undefined ? input.fixedRateMinor : existing.fixed_rate_minor;
    const adults = input.adults ?? existing.adults;
    const children = input.children ?? existing.children;
    const paymentMethod = input.paymentMethod ?? existing.payment_method;
    const eta = input.eta !== undefined ? input.eta : existing.eta;

    if (existing.status === 'CHECKED_IN') {
      if (arrivalDate !== existing.arrival_date) {
        throw new Error('CHECKED_IN_IMMUTABLE_ARRIVAL: impossible de modifier arrival_date apres check-in.');
      }
      if (roomId !== existing.room_id || roomTypeId !== existing.room_type_id) {
        throw new Error('CHECKED_IN_USE_ROOM_MOVE: changer de chambre apres check-in requiert Room Move.');
      }
    }

    const stayDates = enumerateStayDates(arrivalDate, departureDate, isDayUse);
    loadRoomTypeOrThrow(db, roomTypeId);
    const rtcRoomType = loadRoomTypeOrThrow(db, rtcRoomTypeId);

    assertTypeAvailability(db, roomTypeId, stayDates, existing.id);
    if (roomId !== null) assertPhysicalRoomFree(db, roomId, roomTypeId, stayDates, existing.id);

    const dailyPrices = loadDailyPrices(
      db,
      ratePlanId,
      rtcRoomTypeId,
      stayDates[0],
      stayDates[stayDates.length - 1]
    );
    const resolvedNights = resolveNightlyRates({
      stayDates,
      roomTypeId,
      rtcRoomType,
      ratePlanId,
      dailyPrices,
      fixedRateMinor,
    });

    db.prepare(
      `UPDATE reservations
       SET arrival_date = ?, departure_date = ?, is_day_use = ?, adults = ?, children = ?,
           room_type_id = ?, rtc_room_type_id = ?, room_id = ?, is_room_locked = ?,
           rate_plan_id = ?, fixed_rate_minor = ?, payment_method = ?, eta = ?
       WHERE id = ?`
    ).run(
      arrivalDate,
      departureDate,
      isDayUse ? 1 : 0,
      adults,
      children,
      roomTypeId,
      rtcRoomTypeId,
      roomId,
      isRoomLocked ? 1 : 0,
      ratePlanId,
      fixedRateMinor,
      paymentMethod,
      eta,
      existing.id
    );

    const nightStatus = existing.status === 'CHECKED_IN' ? 'IN_HOUSE' : 'RESERVED';
    db.prepare(`DELETE FROM reservation_nights WHERE reservation_id = ?`).run(existing.id);
    const insertNight = db.prepare(
      `INSERT INTO reservation_nights (reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const night of resolvedNights) {
      insertNight.run(existing.id, night.stayDate, roomTypeId, roomId, night.rateMinor, nightStatus);
    }

    const totalMinor = resolvedNights.reduce((sum, n) => sum + n.rateMinor, 0);
    insertAuditLog(db, {
      entityType: 'reservations',
      entityId: existing.id,
      action: 'RESERVATION_MODIFY',
      userId: input.actorUserId,
      payload: { arrivalDate, departureDate, roomTypeId, rtcRoomTypeId, roomId, isRoomLocked, totalMinor },
    });

    return {
      id: existing.id,
      confirmationNo: existing.confirmation_no,
      status: existing.status,
      arrivalDate,
      departureDate,
      isDayUse,
      roomTypeId,
      rtcRoomTypeId,
      roomId,
      isRoomLocked,
      folioId: existing.folio_id,
      nights: resolvedNights,
      totalMinor,
    };
  });
}
