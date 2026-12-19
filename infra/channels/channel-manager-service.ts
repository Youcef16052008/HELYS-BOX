import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { hasColumn, withTransaction } from '../inventory/db-tx.ts';
import type { AriUpdatePayload, InboundOtaReservation } from './channel-adapter.ts';
import { OpenTravelXmlAdapter } from './opentravel-xml-adapter.ts';

export interface PolicyMasterRecord {
  readonly propertyId: number;
  readonly checkinTime: string;
  readonly checkoutTime: string;
  readonly starRating: number;
  readonly totalRoomsDeclared: number;
  readonly alcoholPolicy: string;
  readonly petsAllowed: boolean;
  readonly minCheckinAge: number;
  readonly shuttlePolicyJson: string;
  readonly updatedAt: string;
}

export function upsertPolicyMaster(
  db: DatabaseSync,
  input: Omit<PolicyMasterRecord, 'updatedAt'>
): PolicyMasterRecord {
  const updatedAt = nowAlgiersIso();
  db.prepare(
    `INSERT INTO property_policy_master (
       property_id, checkin_time, checkout_time, star_rating, total_rooms_declared,
       alcohol_policy, pets_allowed, min_checkin_age, shuttle_policy_json, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(property_id) DO UPDATE SET
       checkin_time = excluded.checkin_time,
       checkout_time = excluded.checkout_time,
       star_rating = excluded.star_rating,
       total_rooms_declared = excluded.total_rooms_declared,
       alcohol_policy = excluded.alcohol_policy,
       pets_allowed = excluded.pets_allowed,
       min_checkin_age = excluded.min_checkin_age,
       shuttle_policy_json = excluded.shuttle_policy_json,
       updated_at = excluded.updated_at`
  ).run(
    input.propertyId,
    input.checkinTime,
    input.checkoutTime,
    input.starRating,
    input.totalRoomsDeclared,
    input.alcoholPolicy,
    input.petsAllowed ? 1 : 0,
    input.minCheckinAge,
    input.shuttlePolicyJson,
    updatedAt
  );
  return { ...input, updatedAt };
}

export function buildPolicyJsonLd(db: DatabaseSync, propertyId: number) {
  const prop = db
    .prepare(`SELECT name, code, city, currency_code FROM properties WHERE id = ?`)
    .get(propertyId) as
    | { name: string; code: string; city: string; currency_code: string }
    | undefined;
  const pol = db
    .prepare(`SELECT * FROM property_policy_master WHERE property_id = ?`)
    .get(propertyId) as
    | {
        checkin_time: string;
        checkout_time: string;
        star_rating: number;
        total_rooms_declared: number;
        alcohol_policy: string;
        pets_allowed: number;
        min_checkin_age: number;
        shuttle_policy_json: string;
      }
    | undefined;

  return {
    '@context': 'https://schema.org',
    '@type': 'Hotel',
    name: prop?.name ?? 'HELYS Property',
    identifier: prop?.code ?? String(propertyId),
    checkinTime: pol?.checkin_time ?? '14:00',
    checkoutTime: pol?.checkout_time ?? '12:00',
    starRating: { '@type': 'Rating', ratingValue: pol?.star_rating ?? 4 },
    numberOfRooms: pol?.total_rooms_declared ?? 0,
    petsAllowed: pol ? pol.pets_allowed === 1 : false,
    currenciesAccepted: prop?.currency_code ?? 'DZD',
    alcoholPolicy: pol?.alcohol_policy ?? 'NO_ALCOHOL',
    minCheckinAge: pol?.min_checkin_age ?? 18,
  };
}

export function upsertChannelMapping(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly channelCode: string;
    readonly externalRoomId: string;
    readonly roomTypeId: number;
    readonly externalRateId: string;
    readonly ratePlanId: number;
    readonly mealPlanCode: 'RO' | 'BB' | 'HB' | 'FB' | 'AI';
  }
) {
  const code = input.channelCode.toUpperCase();
  db.prepare(
    `INSERT INTO channel_mappings (
       property_id, channel_code, external_room_id, room_type_id,
       external_rate_id, rate_plan_id, meal_plan_code, is_active
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT(property_id, channel_code, external_room_id, external_rate_id)
     DO UPDATE SET room_type_id = excluded.room_type_id, rate_plan_id = excluded.rate_plan_id,
                   meal_plan_code = excluded.meal_plan_code, is_active = 1`
  ).run(
    input.propertyId,
    code,
    input.externalRoomId,
    input.roomTypeId,
    input.externalRateId,
    input.ratePlanId,
    input.mealPlanCode
  );
}

export function enqueueOutboundAri(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly channelCode: string;
    readonly idempotencyKey: string;
    readonly items: readonly AriUpdatePayload[];
  }
) {
  const existing = db
    .prepare(`SELECT id, status FROM channel_sync_queue WHERE idempotency_key = ?`)
    .get(input.idempotencyKey) as { id: number; status: string } | undefined;
  if (existing) {
    return { id: existing.id, status: existing.status, idempotentReplay: true };
  }

  const adapter = new OpenTravelXmlAdapter(input.channelCode);
  const payloadJson = JSON.stringify({ xml: adapter.serializeAriPush(input.items), items: input.items });
  const ins = db
    .prepare(
      `INSERT INTO channel_sync_queue (
         property_id, channel_code, direction, idempotency_key, payload_json, status, created_at
       ) VALUES (?, ?, 'OUTBOUND_ARI', ?, ?, 'PENDING', ?)`
    )
    .run(input.propertyId, input.channelCode.toUpperCase(), input.idempotencyKey, payloadJson, nowAlgiersIso());

  return { id: Number(ins.lastInsertRowid), status: 'PENDING', idempotentReplay: false };
}

/**
 * Ingère une réservation OTA entrante avec idempotence stricte (`external_ref`).
 * Si le couple `(external_room_id, external_rate_id)` n'est pas mappé, place le
 * dossier en `ota_unmapped_reservations` (`unmapped_rate_flag = 1`) bloquant check-in.
 */
export function ingestInboundOtaReservation(
  db: DatabaseSync,
  propertyId: number,
  res: InboundOtaReservation,
  actorUserId = 1
) {
  const channel = res.channelCode.toUpperCase();
  const idempotencyKey = `INBOUND:${channel}:${res.externalRef}`;

  return withTransaction(db, () => {
    const existing = db
      .prepare(`SELECT id, status FROM channel_sync_queue WHERE idempotency_key = ?`)
      .get(idempotencyKey) as { id: number; status: string } | undefined;
    if (existing) {
      return { idempotentReplay: true, status: existing.status, unmappedRateFlag: existing.status === 'UNMAPPED' };
    }

    const mapping = db
      .prepare(
        `SELECT room_type_id, rate_plan_id, meal_plan_code
         FROM channel_mappings
         WHERE property_id = ? AND channel_code = ?
           AND external_room_id = ? AND external_rate_id = ? AND is_active = 1
         LIMIT 1`
      )
      .get(propertyId, channel, res.externalRoomId, res.externalRateId) as
      | { room_type_id: number; rate_plan_id: number; meal_plan_code: string }
      | undefined;

    const nowIso = nowAlgiersIso();

    if (!mapping) {
      db.prepare(
        `INSERT INTO ota_unmapped_reservations (
           property_id, channel_code, external_ref, external_room_id, external_rate_id,
           guest_name, arrival_date, departure_date, meal_plan_code, unmapped_rate_flag, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      ).run(
        propertyId,
        channel,
        res.externalRef,
        res.externalRoomId,
        res.externalRateId,
        `${res.guestFirstName ?? ''} ${res.guestLastName}`.trim(),
        res.arrivalDate,
        res.departureDate,
        res.mealPlanCode,
        nowIso
      );

      db.prepare(
        `INSERT INTO channel_sync_queue (
           property_id, channel_code, direction, external_ref, idempotency_key,
           payload_json, status, created_at
         ) VALUES (?, ?, 'INBOUND_RES', ?, ?, ?, 'UNMAPPED', ?)`
      ).run(propertyId, channel, res.externalRef, idempotencyKey, JSON.stringify(res), nowIso);

      return { idempotentReplay: false, status: 'UNMAPPED' as const, unmappedRateFlag: true };
    }

    const profileIns = db
      .prepare(
        `INSERT INTO profiles (profile_type, last_name, first_name, nationality)
         VALUES ('INDIVIDUAL', ?, ?, 'DZ')`
      )
      .run(res.guestLastName, res.guestFirstName ?? null);
    const guestProfileId = Number(profileIns.lastInsertRowid);

    const created = createReservation(db, {
      propertyId,
      guestProfileId,
      roomTypeId: mapping.room_type_id,
      ratePlanId: mapping.rate_plan_id,
      arrivalDate: res.arrivalDate,
      departureDate: res.departureDate,
      adults: res.adults,
      children: res.children,
      paymentMethod: 'CARD',
      sourceChannel: channel === 'BOOKING' ? 'BOOKING' : 'OTA',
      createdByUserId: actorUserId,
    });

    if (hasColumn(db, 'reservations', 'meal_plan_code')) {
      const meal = mapping.meal_plan_code !== 'RO' ? mapping.meal_plan_code : res.mealPlanCode;
      db.prepare(`UPDATE reservations SET meal_plan_code = ? WHERE id = ?`).run(meal, created.id);
    }

    db.prepare(
      `INSERT INTO channel_sync_queue (
         property_id, channel_code, direction, external_ref, idempotency_key,
         payload_json, status, created_at, acked_at
       ) VALUES (?, ?, 'INBOUND_RES', ?, ?, ?, 'ACK', ?, ?)`
    ).run(propertyId, channel, res.externalRef, idempotencyKey, JSON.stringify(res), nowIso, nowIso);

    return {
      idempotentReplay: false,
      status: 'ACK' as const,
      unmappedRateFlag: false,
      reservationId: created.id,
      confirmationNo: created.confirmationNo,
    };
  });
}

export function recordOtaCancellationAckRequired(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly reservationId: number;
    readonly channelCode: string;
    readonly externalRef?: string | null;
  }
) {
  const ins = db
    .prepare(
      `INSERT INTO ota_cancellation_acks (property_id, reservation_id, channel_code, external_ref, status, created_at)
       VALUES (?, ?, ?, ?, 'OTA_CANCELLATION_ACK_REQUIRED', ?)`
    )
    .run(input.propertyId, input.reservationId, input.channelCode.toUpperCase(), input.externalRef ?? null, nowAlgiersIso());
  return { id: Number(ins.lastInsertRowid), status: 'OTA_CANCELLATION_ACK_REQUIRED' as const };
}

export function acknowledgeOtaCancellation(db: DatabaseSync, ackId: number, actorUserId: number) {
  db.prepare(
    `UPDATE ota_cancellation_acks SET status = 'ACKED', acked_at = ?, acked_by = ? WHERE id = ?`
  ).run(nowAlgiersIso(), actorUserId, ackId);
}
