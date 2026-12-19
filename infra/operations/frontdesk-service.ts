import type { DatabaseSync } from 'node:sqlite';
import { enumerateStayDates } from '../../core/inventory/availability-and-pricing.ts';
import {
  assertReservationTransition,
  assertRoomReadyForCheckIn,
  nowAlgiersIso,
  shouldEnableNoPostFlag,
} from '../../core/operations/fsm.ts';
import type {
  ArrivalListItem,
  CheckInInput,
  CheckInResult,
  PaymentMethod,
  ReservationStatus,
  VipLevel,
} from '../../core/operations/types.ts';
import {
  getCurrentBusinessDate,
  hasColumn,
  insertAuditLog,
  resolveReservationPropertyId,
  resolveRoomPropertyId,
  withTransaction,
} from '../inventory/db-tx.ts';
import { verifyManagerPin } from '../../core/ledger/accounting.ts';
import { insertManagerNotification, loadSecurityPolicyWithHash } from '../ledger/ledger-helpers.ts';
import {
  ensureFolioAndWindows,
  escapeLike,
  fetchActiveCheckInAlerts,
  loadRoomOperationalState,
} from './frontdesk-helpers.ts';
import {
  dequeueReservation,
  enqueueReservation,
  walkInCheckIn,
} from './walkin-queue-service.ts';
import {
  detectForeignOccupantNationality,
  enforceStrictCompanionPoliceGate,
  ensurePrimaryOccupant,
} from './occupants-service.ts';
import { assertRateMappedForCheckIn } from './meal-entitlement-service.ts';

export { dequeueReservation, enqueueReservation, walkInCheckIn };

export function listTodayArrivals(
  db: DatabaseSync,
  options?: { readonly search?: string; readonly propertyId?: number }
): ArrivalListItem[] {
  const businessDate = getCurrentBusinessDate(db, options?.propertyId ?? 1);
  const rawSearch = options?.search?.trim() ?? '';
  const hasSearch = rawSearch.length > 0;
  const pattern = `%${escapeLike(rawSearch)}%`;
  const useProp = options?.propertyId !== undefined && hasColumn(db, 'reservations', 'property_id');
  const hasPoliceDeclared = hasColumn(db, 'reservations', 'police_declared_at');

  const params: Array<string | number> = [businessDate];
  let propSql = '';
  if (useProp) {
    propSql = `AND res.property_id = ?`;
    params.push(options!.propertyId!);
  }
  if (hasSearch) {
    params.push(pattern, pattern, pattern, pattern);
  }

  const sql = `
    SELECT res.id AS reservation_id, res.confirmation_no, res.status,
           TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS guest_name,
           COALESCE(p.vip_level, 'NONE') AS vip_level,
           p.nationality AS nationality,
           res.checked_in_at,
           ${hasPoliceDeclared ? 'res.police_declared_at' : 'NULL AS police_declared_at'},
           res.arrival_date, res.departure_date, res.is_day_use,
           res.room_type_id, rt.code AS room_type_code,
           res.rtc_room_type_id, rtc.code AS rtc_room_type_code,
           res.room_id, rm.room_number, res.eta, res.queue_entered_at,
           res.payment_method, res.no_post_flag
    FROM reservations res
    JOIN profiles p ON p.id = res.guest_profile_id
    JOIN room_types rt ON rt.id = res.room_type_id
    JOIN room_types rtc ON rtc.id = res.rtc_room_type_id
    LEFT JOIN rooms rm ON rm.id = res.room_id
    WHERE res.arrival_date = ?
      ${propSql}
      AND res.status IN ('CONFIRMED', 'CHECKED_IN')
      ${
        hasSearch
          ? `AND (
               p.last_name LIKE ? ESCAPE '\\'
               OR COALESCE(p.first_name, '') LIKE ? ESCAPE '\\'
               OR res.confirmation_no LIKE ? ESCAPE '\\'
               OR COALESCE(rm.room_number, '') LIKE ? ESCAPE '\\'
             )`
          : ''
      }
    ORDER BY (res.queue_entered_at IS NULL) ASC, res.queue_entered_at ASC, res.eta ASC, res.id ASC`;

  const rows = db.prepare(sql).all(...params) as Array<{
    reservation_id: number;
    confirmation_no: string;
    status: ReservationStatus;
    guest_name: string;
    vip_level: VipLevel;
    nationality: string | null;
    checked_in_at: string | null;
    police_declared_at: string | null;
    arrival_date: string;
    departure_date: string;
    is_day_use: number;
    room_type_id: number;
    room_type_code: string;
    rtc_room_type_id: number;
    rtc_room_type_code: string;
    room_id: number | null;
    room_number: string | null;
    eta: string | null;
    queue_entered_at: string | null;
    payment_method: PaymentMethod;
    no_post_flag: number;
  }>;

  return rows.map((r) => ({
    reservationId: r.reservation_id,
    confirmationNo: r.confirmation_no,
    status: r.status,
    guestName: r.guest_name,
    vipLevel: r.vip_level,
    nationality: detectForeignOccupantNationality(db, r.reservation_id, r.nationality) ?? r.nationality,
    checkedInAt: r.checked_in_at,
    policeDeclaredAt: r.police_declared_at,
    arrivalDate: r.arrival_date,
    departureDate: r.departure_date,
    isDayUse: r.is_day_use === 1,
    roomTypeId: r.room_type_id,
    roomTypeCode: r.room_type_code,
    rtcRoomTypeId: r.rtc_room_type_id,
    rtcRoomTypeCode: r.rtc_room_type_code,
    roomId: r.room_id,
    roomNumber: r.room_number,
    eta: r.eta,
    queueEnteredAt: r.queue_entered_at,
    paymentMethod: r.payment_method,
    noPostFlag: r.no_post_flag === 1,
  }));
}

export function checkInReservation(db: DatabaseSync, input: CheckInInput): CheckInResult {
  return withTransaction(db, () => {
    const propertyId = resolveReservationPropertyId(db, input.reservationId);
    const businessDate = getCurrentBusinessDate(db, propertyId);
    const res = db
      .prepare(
        `SELECT id, confirmation_no, guest_profile_id, company_profile_id, status,
                arrival_date, departure_date, is_day_use, adults, room_type_id, rtc_room_type_id,
                payment_method, no_post_flag, queue_entered_at
         FROM reservations WHERE id = ?`
      )
      .get(input.reservationId) as
      | {
          id: number;
          confirmation_no: string;
          guest_profile_id: number;
          company_profile_id: number | null;
          status: ReservationStatus;
          arrival_date: string;
          departure_date: string;
          is_day_use: number;
          adults: number;
          room_type_id: number;
          rtc_room_type_id: number;
          payment_method: PaymentMethod;
          no_post_flag: number;
          queue_entered_at: string | null;
        }
      | undefined;

    if (!res) throw new Error(`RESERVATION_NOT_FOUND: reservation ${input.reservationId} introuvable.`);
    assertReservationTransition(res.status, 'CHECKED_IN');
    assertRateMappedForCheckIn(db, res.id);
    if (res.arrival_date !== businessDate) {
      throw new Error(
        `CHECK_IN_WRONG_DATE: arrivee prevue le ${res.arrival_date}, date comptable actuelle ${businessDate}.`
      );
    }

    const roomPropId = resolveRoomPropertyId(db, input.roomId);
    if (roomPropId !== propertyId) {
      throw new Error(`CROSS_PROPERTY_ROOM: chambre #${input.roomId} n appartient pas a l etablissement #${propertyId}.`);
    }

    ensurePrimaryOccupant(db, res.id, propertyId);
    enforceStrictCompanionPoliceGate(db, {
      propertyId,
      reservationId: res.id,
      adults: res.adults,
      actorRole: input.actorRole,
      bypassByManager: input.overrideCompanionCheck,
    });

    if (hasColumn(db, 'profiles', 'is_restricted')) {
      const guest = db
        .prepare(`SELECT is_restricted, TRIM(COALESCE(first_name, '') || ' ' || last_name) AS name FROM profiles WHERE id = ?`)
        .get(res.guest_profile_id) as { is_restricted: number; name: string } | undefined;
      if (guest?.is_restricted === 1) {
        const { managerPinHash } = loadSecurityPolicyWithHash(db, propertyId);
        if (!verifyManagerPin(input.managerPin, managerPinHash)) {
          throw new Error(
            `GUEST_RESTRICTED: le profil client ${guest.name} est restreint (X-Manager-PIN obligatoire pour check-in).`
          );
        }
        insertManagerNotification(db, {
          propertyId,
          eventType: 'RESTRICTED_GUEST_OVERRIDE',
          severity: 'CRITICAL',
          actorUserId: input.actorUserId,
          entityType: 'reservations',
          entityId: res.id,
          message: `Check-in autorise par PIN Gerant pour client restreint ${guest.name} (${res.confirmation_no}).`,
        });
      }
    }

    const stayDates = enumerateStayDates(res.arrival_date, res.departure_date, res.is_day_use === 1);
    const first = stayDates[0];
    const last = stayDates[stayDates.length - 1];

    const room = loadRoomOperationalState(db, input.roomId, first, last);
    assertRoomReadyForCheckIn(room, res.room_type_id);

    const conflict = db
      .prepare(
        `SELECT stay_date FROM reservation_nights
         WHERE room_id = ? AND status IN ('RESERVED', 'IN_HOUSE')
           AND reservation_id != ? AND stay_date >= ? AND stay_date <= ? LIMIT 1`
      )
      .get(room.id, res.id, first, last) as { stay_date: string } | undefined;
    if (conflict) {
      throw new Error(`ROOM_DOUBLE_BOOKING: chambre ${room.roomNumber} deja reservee le ${conflict.stay_date}.`);
    }

    const { folioId, windowCount } = ensureFolioAndWindows(
      db,
      res.id,
      res.guest_profile_id,
      res.company_profile_id
    );

    // Routage automatique Spec v1.1 : si Fenêtre 2 Société active, nuitées & taxes hébergement -> Fenêtre 2 (extras -> Fenêtre 1)
    if (windowCount >= 2) {
      const existingRules = db
        .prepare(`SELECT COUNT(*) AS cnt FROM routing_rules WHERE reservation_id = ?`)
        .get(res.id) as { cnt: number };
      if (existingRules.cnt === 0) {
        const autoCodes = db
          .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) IN ('ROOM', 'TVA9', 'TAXE_SEJOUR')`)
          .all() as Array<{ id: number }>;
        const insRule = db.prepare(
          `INSERT INTO routing_rules (reservation_id, transaction_code_id, target_window_no, start_date, end_date)
           VALUES (?, ?, 2, ?, ?)`
        );
        for (const tc of autoCodes) {
          insRule.run(res.id, tc.id, res.arrival_date, res.departure_date);
        }
      }
    }

    const depositRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM ledger_entries le
         JOIN folio_windows fw ON fw.id = le.folio_window_id
         WHERE fw.folio_id = ? AND le.entry_type = 'DEPOSIT'`
      )
      .get(folioId) as { cnt: number };

    const autoNoPost = shouldEnableNoPostFlag(res.payment_method, depositRow.cnt > 0);
    const finalNoPostFlag = res.no_post_flag === 1 || autoNoPost;
    const checkedInAt = nowAlgiersIso(input.now);

    db.prepare(
      `UPDATE reservations
       SET status = 'CHECKED_IN', room_id = ?, checked_in_at = ?,
           queue_entered_at = NULL, no_post_flag = ?
       WHERE id = ?`
    ).run(room.id, checkedInAt, finalNoPostFlag ? 1 : 0, res.id);

    db.prepare(
      `UPDATE reservation_nights
       SET room_id = ?, status = 'IN_HOUSE'
       WHERE reservation_id = ? AND status = 'RESERVED'`
    ).run(room.id, res.id);

    db.prepare(`UPDATE rooms SET fo_status = 'OCCUPIED' WHERE id = ?`).run(room.id);

    const checkInAlerts = fetchActiveCheckInAlerts(db, res.id);
    insertAuditLog(db, {
      propertyId,
      entityType: 'reservations',
      entityId: res.id,
      action: 'CHECK_IN',
      userId: input.actorUserId,
      payload: {
        confirmationNo: res.confirmation_no,
        roomId: room.id,
        roomNumber: room.roomNumber,
        rtcRoomTypeId: res.rtc_room_type_id,
        folioId,
        folioWindowCount: windowCount,
        noPostFlag: finalNoPostFlag,
        dequeuedFrom: res.queue_entered_at,
      },
    });

    return {
      reservationId: res.id,
      confirmationNo: res.confirmation_no,
      status: 'CHECKED_IN',
      roomId: room.id,
      roomNumber: room.roomNumber,
      roomTypeId: res.room_type_id,
      rtcRoomTypeId: res.rtc_room_type_id,
      folioId,
      folioWindowCount: windowCount,
      noPostFlag: finalNoPostFlag,
      checkedInAt,
      checkInAlerts,
    };
  });
}
