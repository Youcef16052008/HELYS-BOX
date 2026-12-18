import type { DatabaseSync } from 'node:sqlite';
import {
  enumerateStayDates,
  resolveNightlyRates,
} from '../../core/inventory/availability-and-pricing.ts';
import type { DailyRateRecord, InventoryRoomTypeRecord } from '../../core/inventory/types.ts';
import {
  assertRoomReadyForCheckIn,
  nowAlgiersIso,
  shouldEnableNoPostFlag,
} from '../../core/operations/fsm.ts';
import type {
  PaymentMethod,
  QueueActionResult,
  ReservationStatus,
  WalkInInput,
  WalkInResult,
} from '../../core/operations/types.ts';
import {
  generateConfirmationNo,
  getCurrentBusinessDate,
  insertAuditLog,
  withTransaction,
} from '../inventory/db-tx.ts';
import { ensureFolioAndWindows, loadRoomOperationalState } from './frontdesk-helpers.ts';

const VALID_PAYMENT_METHODS: ReadonlySet<string> = new Set<PaymentMethod>([
  'CASH',
  'CARD',
  'BANK_TRANSFER',
  'DIRECT_BILL',
  'CHEQUE',
]);

export function walkInCheckIn(db: DatabaseSync, input: WalkInInput): WalkInResult {
  const paymentMethod: PaymentMethod = input.paymentMethod ?? 'CASH';
  const children = input.children ?? 0;
  if (!VALID_PAYMENT_METHODS.has(paymentMethod)) {
    throw new Error(`INVALID_PAYMENT_METHOD: ${paymentMethod}`);
  }
  if (
    (paymentMethod === 'BANK_TRANSFER' || paymentMethod === 'CHEQUE') &&
    !input.paymentReference?.trim()
  ) {
    throw new Error('PAYMENT_REFERENCE_REQUIRED: reference obligatoire pour cheque ou virement.');
  }
  if (!Number.isSafeInteger(input.adults) || input.adults < 1) {
    throw new Error('INVALID_GUEST_COUNT: adults doit etre >= 1.');
  }
  if (!Number.isSafeInteger(children) || children < 0) {
    throw new Error('INVALID_GUEST_COUNT: children doit etre >= 0.');
  }

  return withTransaction(db, () => {
    const businessDate = getCurrentBusinessDate(db, input.propertyId ?? 1);
    const isDayUse = input.isDayUse ?? false;
    const stayDates = enumerateStayDates(businessDate, input.departureDate, isDayUse);
    const first = stayDates[0];
    const last = stayDates[stayDates.length - 1];

    let guestProfileId = input.guestProfileId;
    if (guestProfileId === undefined) {
      if (!input.newGuest?.lastName?.trim()) {
        throw new Error('INVALID_GUEST: guestProfileId ou newGuest.lastName requis pour Walk-in.');
      }
      const g = input.newGuest;
      const inserted = db
        .prepare(
          `INSERT INTO profiles (profile_type, last_name, first_name, phone, email, nationality, id_doc_type, id_doc_number)
           VALUES ('INDIVIDUAL', ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          g.lastName.trim(),
          g.firstName?.trim() ?? null,
          g.phone?.trim() ?? null,
          g.email?.trim() ?? null,
          g.nationality?.trim() ?? null,
          g.idDocType ?? null,
          g.idDocNumber?.trim() ?? null
        );
      guestProfileId = Number(inserted.lastInsertRowid);
    }

    const rtcRoomTypeId = input.rtcRoomTypeId ?? input.roomTypeId;
    const rtcRow = db
      .prepare(`SELECT id, code, name, base_rate_minor FROM room_types WHERE id = ?`)
      .get(rtcRoomTypeId) as { id: number; code: string; name: string; base_rate_minor: number } | undefined;
    if (!rtcRow) throw new Error(`ROOM_TYPE_NOT_FOUND: type RTC ${rtcRoomTypeId} introuvable.`);

    const rtcRoomType: InventoryRoomTypeRecord = {
      id: rtcRow.id,
      code: rtcRow.code,
      name: rtcRow.name,
      baseRateMinor: rtcRow.base_rate_minor,
    };

    const room = loadRoomOperationalState(db, input.roomId, first, last);
    assertRoomReadyForCheckIn(room, input.roomTypeId);

    const dailyRows = db
      .prepare(
        `SELECT rate_plan_id, room_type_id, stay_date, amount_minor, is_closed
         FROM rate_daily_prices
         WHERE rate_plan_id = ? AND room_type_id = ? AND stay_date >= ? AND stay_date <= ?`
      )
      .all(input.ratePlanId, rtcRoomTypeId, first, last) as Array<{
      rate_plan_id: number;
      room_type_id: number;
      stay_date: string;
      amount_minor: number;
      is_closed: number;
    }>;

    const dailyPrices: DailyRateRecord[] = dailyRows.map((d) => ({
      ratePlanId: d.rate_plan_id,
      roomTypeId: d.room_type_id,
      stayDate: d.stay_date,
      amountMinor: d.amount_minor,
      isClosed: d.is_closed === 1,
    }));

    const resolvedNights = resolveNightlyRates({
      stayDates,
      roomTypeId: input.roomTypeId,
      rtcRoomType,
      ratePlanId: input.ratePlanId,
      dailyPrices,
      fixedRateMinor: input.fixedRateMinor,
    });

    const confirmationNo = generateConfirmationNo(businessDate);
    const checkedInAt = nowAlgiersIso(input.now);
    const noPostFlag = shouldEnableNoPostFlag(paymentMethod, false);

    const hasResProp = (
      db.prepare(`PRAGMA table_info(reservations)`).all() as Array<{ name: string }>
    ).some((c) => c.name === 'property_id');
    const hasRoomProp = (
      db.prepare(`PRAGMA table_info(rooms)`).all() as Array<{ name: string }>
    ).some((c) => c.name === 'property_id');
    const roomPropRow = hasRoomProp
      ? (db.prepare(`SELECT property_id FROM rooms WHERE id = ?`).get(room.id) as
          | { property_id?: number }
          | undefined)
      : undefined;
    const propertyId = input.propertyId ?? roomPropRow?.property_id ?? 1;
    if (
      input.propertyId !== undefined &&
      roomPropRow?.property_id !== undefined &&
      roomPropRow.property_id !== input.propertyId
    ) {
      throw new Error('ROOM_NOT_FOUND: chambre hors etablissement actif.');
    }

    const resInsert = db
      .prepare(
        `INSERT INTO reservations (
           ${hasResProp ? 'property_id, ' : ''}confirmation_no, guest_profile_id, company_profile_id, status,
           arrival_date, departure_date, is_day_use, adults, children,
           room_type_id, rtc_room_type_id, room_id, rate_plan_id, fixed_rate_minor,
           payment_method, no_post_flag, source_channel, checked_in_at, created_by
         ) VALUES (${hasResProp ? '?, ' : ''}?, ?, ?, 'CHECKED_IN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WALK_IN', ?, ?)`
      )
      .run(
        ...(hasResProp ? [propertyId] : []),
        confirmationNo,
        guestProfileId,
        input.companyProfileId ?? null,
        businessDate,
        input.departureDate,
        isDayUse ? 1 : 0,
        input.adults,
        children,
        input.roomTypeId,
        rtcRoomTypeId,
        room.id,
        input.ratePlanId,
        input.fixedRateMinor ?? null,
        paymentMethod,
        noPostFlag ? 1 : 0,
        checkedInAt,
        input.actorUserId
      );

    const reservationId = Number(resInsert.lastInsertRowid);
    const hasNightProp = (
      db.prepare(`PRAGMA table_info(reservation_nights)`).all() as Array<{ name: string }>
    ).some((c) => c.name === 'property_id');
    const insertNight = db.prepare(
      `INSERT INTO reservation_nights (${hasNightProp ? 'property_id, ' : ''}reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
       VALUES (${hasNightProp ? '?, ' : ''}?, ?, ?, ?, ?, 'IN_HOUSE')`
    );
    for (const night of resolvedNights) {
      insertNight.run(
        ...(hasNightProp ? [propertyId] : []),
        reservationId,
        night.stayDate,
        input.roomTypeId,
        room.id,
        night.rateMinor
      );
    }

    db.prepare(`UPDATE rooms SET fo_status = 'OCCUPIED' WHERE id = ?`).run(room.id);
    const { folioId, windowCount } = ensureFolioAndWindows(
      db,
      reservationId,
      guestProfileId,
      input.companyProfileId ?? null,
      propertyId
    );
    const totalMinor = resolvedNights.reduce((sum, n) => sum + n.rateMinor, 0);

    insertAuditLog(db, {
      entityType: 'reservations',
      entityId: reservationId,
      action: 'WALK_IN_CHECK_IN',
      userId: input.actorUserId,
      payload: {
        confirmationNo,
        guestProfileId,
        roomId: room.id,
        roomNumber: room.roomNumber,
        totalMinor,
        noPostFlag,
      },
    });

    return {
      reservationId,
      confirmationNo,
      guestProfileId,
      status: 'CHECKED_IN',
      roomId: room.id,
      roomNumber: room.roomNumber,
      roomTypeId: input.roomTypeId,
      rtcRoomTypeId,
      folioId,
      folioWindowCount: windowCount,
      noPostFlag,
      checkedInAt,
      checkInAlerts: [],
      totalMinor,
      nightsCount: resolvedNights.length,
    };
  });
}

export function enqueueReservation(
  db: DatabaseSync,
  params: { readonly reservationId: number; readonly actorUserId: number; readonly now?: Date }
): QueueActionResult {
  return withTransaction(db, () => {
    const businessDate = getCurrentBusinessDate(db);
    const res = db
      .prepare(
        `SELECT id, confirmation_no, status, arrival_date, departure_date, is_day_use, room_type_id
         FROM reservations WHERE id = ?`
      )
      .get(params.reservationId) as
      | {
          id: number;
          confirmation_no: string;
          status: ReservationStatus;
          arrival_date: string;
          departure_date: string;
          is_day_use: number;
          room_type_id: number;
        }
      | undefined;

    if (!res) throw new Error(`RESERVATION_NOT_FOUND: reservation ${params.reservationId} introuvable.`);
    if (res.status !== 'CONFIRMED') {
      throw new Error(`QUEUE_INVALID_STATUS: seule une reservation CONFIRMED peut entrer en file.`);
    }
    if (res.arrival_date !== businessDate) {
      throw new Error(`QUEUE_WRONG_DATE: mise en file autorisee uniquement le jour d'arrivee.`);
    }

    const stayDates = enumerateStayDates(res.arrival_date, res.departure_date, res.is_day_use === 1);
    const readyRoom = db
      .prepare(
        `SELECT r.id, r.room_number
         FROM rooms r
         WHERE r.room_type_id = ?
           AND r.is_active = 1
           AND r.fo_status = 'VACANT'
           AND r.hk_status IN ('CLEAN', 'INSPECTED')
           AND NOT EXISTS (
             SELECT 1 FROM room_blocks_ooo b
             WHERE b.room_id = r.id AND b.block_type = 'OOO'
               AND b.end_date >= ? AND b.start_date <= ?
           )
           AND NOT EXISTS (
             SELECT 1 FROM reservation_nights rn
             WHERE rn.room_id = r.id AND rn.status IN ('RESERVED', 'IN_HOUSE')
               AND rn.reservation_id != ?
               AND rn.stay_date >= ? AND rn.stay_date <= ?
           )
         LIMIT 1`
      )
      .get(
        res.room_type_id,
        stayDates[0],
        stayDates[stayDates.length - 1],
        res.id,
        stayDates[0],
        stayDates[stayDates.length - 1]
      ) as { id: number; room_number: string } | undefined;

    if (readyRoom) {
      throw new Error(
        `CLEAN_ROOM_AVAILABLE: chambre ${readyRoom.room_number} est deja propre et disponible pour check-in immediat.`
      );
    }

    const enteredAt = nowAlgiersIso(params.now);
    db.prepare(`UPDATE reservations SET queue_entered_at = ? WHERE id = ?`).run(enteredAt, res.id);
    insertAuditLog(db, {
      entityType: 'reservations',
      entityId: res.id,
      action: 'QUEUE_ENTER',
      userId: params.actorUserId,
      payload: { confirmationNo: res.confirmation_no, queueEnteredAt: enteredAt },
    });

    return { reservationId: res.id, confirmationNo: res.confirmation_no, queueEnteredAt: enteredAt };
  });
}

export function dequeueReservation(
  db: DatabaseSync,
  params: { readonly reservationId: number; readonly actorUserId: number; readonly reason?: string }
): QueueActionResult {
  return withTransaction(db, () => {
    const res = db
      .prepare(`SELECT id, confirmation_no, queue_entered_at FROM reservations WHERE id = ?`)
      .get(params.reservationId) as
      | { id: number; confirmation_no: string; queue_entered_at: string | null }
      | undefined;
    if (!res) throw new Error(`RESERVATION_NOT_FOUND: reservation ${params.reservationId} introuvable.`);

    db.prepare(`UPDATE reservations SET queue_entered_at = NULL WHERE id = ?`).run(res.id);
    insertAuditLog(db, {
      entityType: 'reservations',
      entityId: res.id,
      action: 'QUEUE_REMOVE',
      userId: params.actorUserId,
      payload: {
        confirmationNo: res.confirmation_no,
        previousQueueEnteredAt: res.queue_entered_at,
        reason: params.reason ?? 'MANUAL_REMOVE',
      },
    });

    return { reservationId: res.id, confirmationNo: res.confirmation_no, queueEnteredAt: null };
  });
}
