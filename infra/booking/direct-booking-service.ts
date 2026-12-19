import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { resolveEffectiveVatBps } from '../../core/fiscal/dz-fiscal.ts';
import { enumerateStayDates } from '../../core/inventory/availability-and-pricing.ts';
import { computeTaxMinor } from '../../core/ledger/accounting.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import {
  getPropertyFiscalContext,
  hasColumn,
  hasTable,
  insertAuditLog,
  withTransaction,
} from '../inventory/db-tx.ts';
import { generateSatimOrderNumber } from '../payments/adapters/satim-adapter.ts';
import { buildBaridPayQrPayload } from '../payments/adapters/baridpay-qr-adapter.ts';
export { confirmDirectBookingHold } from './direct-booking-confirm.ts';

export type DirectMealPlan = 'RO' | 'BB' | 'HB' | 'FB';
export type DirectPaymentProvider = 'SATIM' | 'CHARGILY' | 'BARIDPAY_QR' | 'MANUAL_BARIDIMOB';

const HOLD_TTL_MS = 20 * 60 * 1000;

export interface ResolvedPublicProperty {
  readonly id: number;
  readonly code: string;
  readonly name: string;
  readonly currencyCode: string;
}

export function resolvePropertyByCode(db: DatabaseSync, propertyCode: string): ResolvedPublicProperty {
  const raw = (propertyCode ?? '').trim();
  const normalized = raw.toUpperCase();
  if (hasTable(db, 'properties')) {
    const row = db
      .prepare(
        `SELECT id, code, name, currency_code
         FROM properties
         WHERE UPPER(code) = ? OR CAST(id AS TEXT) = ?
         LIMIT 1`
      )
      .get(normalized, raw) as
      | { id: number; code: string; name: string; currency_code: string }
      | undefined;
    if (row) {
      return { id: row.id, code: row.code, name: row.name, currencyCode: row.currency_code };
    }
    if (normalized === 'DEFAULT' || normalized === 'MAIN') {
      const first = db
        .prepare(`SELECT id, code, name, currency_code FROM properties ORDER BY id ASC LIMIT 1`)
        .get() as { id: number; code: string; name: string; currency_code: string } | undefined;
      if (first) {
        return { id: first.id, code: first.code, name: first.name, currencyCode: first.currency_code };
      }
    }
  }
  const hs = db.prepare(`SELECT hotel_name, currency_code FROM hotel_state WHERE id = 1`).get() as
    | { hotel_name: string; currency_code: string }
    | undefined;
  if (!hs) {
    throw new Error(`PROPERTY_NOT_FOUND: etablissement '${propertyCode}' introuvable.`);
  }
  if (normalized === '1' || normalized === 'DEFAULT' || normalized === 'MAIN') {
    return { id: 1, code: 'DEFAULT', name: hs.hotel_name, currencyCode: hs.currency_code };
  }
  throw new Error(`PROPERTY_NOT_FOUND: etablissement '${propertyCode}' introuvable.`);
}

export function purgeExpiredDirectHolds(db: DatabaseSync, propertyId: number, now: Date = new Date()): number {
  if (!hasTable(db, 'direct_booking_holds')) return 0;
  const nowIso = nowAlgiersIso(now);
  const res = db
    .prepare(
      `UPDATE direct_booking_holds
       SET status = 'EXPIRED'
       WHERE property_id = ? AND status = 'HOLD' AND expires_at <= ?`
    )
    .run(propertyId, nowIso);
  return Number(res.changes);
}

function getEffectiveRoomTypeAvailability(
  db: DatabaseSync,
  propertyId: number,
  roomTypeId: number,
  stayDates: readonly string[]
): number {
  const hasRmProp = hasColumn(db, 'rooms', 'property_id');
  const hasOooProp = hasColumn(db, 'room_blocks_ooo', 'property_id');
  const hasResProp = hasColumn(db, 'reservations', 'property_id');

  const totalRooms = (
    (hasRmProp
      ? db
          .prepare(`SELECT COUNT(*) AS cnt FROM rooms WHERE property_id = ? AND room_type_id = ? AND is_active = 1`)
          .get(propertyId, roomTypeId)
      : db
          .prepare(`SELECT COUNT(*) AS cnt FROM rooms WHERE room_type_id = ? AND is_active = 1`)
          .get(roomTypeId)) as { cnt: number }
  ).cnt;

  let minAvailable = totalRooms;

  for (const d of stayDates) {
    const ooo = (
      (hasOooProp
        ? db
            .prepare(
              `SELECT COUNT(DISTINCT b.room_id) AS cnt
               FROM room_blocks_ooo b JOIN rooms r ON r.id = b.room_id
               WHERE b.property_id = ? AND r.room_type_id = ? AND b.block_type = 'OOO'
                 AND b.start_date <= ? AND b.end_date >= ?`
            )
            .get(propertyId, roomTypeId, d, d)
        : db
            .prepare(
              `SELECT COUNT(DISTINCT b.room_id) AS cnt
               FROM room_blocks_ooo b JOIN rooms r ON r.id = b.room_id
               WHERE r.room_type_id = ? AND b.block_type = 'OOO'
                 AND b.start_date <= ? AND b.end_date >= ?`
            )
            .get(roomTypeId, d, d)) as { cnt: number }
    ).cnt;

    const booked = (
      (hasResProp
        ? db
            .prepare(
              `SELECT COUNT(*) AS cnt
               FROM reservation_nights rn JOIN reservations r ON r.id = rn.reservation_id
               WHERE r.property_id = ? AND rn.room_type_id = ? AND rn.stay_date = ?
                 AND rn.status IN ('RESERVED', 'IN_HOUSE')
                 AND r.status IN ('OPTION_HOLD', 'CONFIRMED', 'CHECKED_IN')`
            )
            .get(propertyId, roomTypeId, d)
        : db
            .prepare(
              `SELECT COUNT(*) AS cnt
               FROM reservation_nights rn JOIN reservations r ON r.id = rn.reservation_id
               WHERE rn.room_type_id = ? AND rn.stay_date = ?
                 AND rn.status IN ('RESERVED', 'IN_HOUSE')
                 AND r.status IN ('OPTION_HOLD', 'CONFIRMED', 'CHECKED_IN')`
            )
            .get(roomTypeId, d)) as { cnt: number }
    ).cnt;

    const held = (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM direct_booking_holds
           WHERE property_id = ? AND room_type_id = ? AND status = 'HOLD'
             AND arrival_date <= ? AND departure_date > ?`
        )
        .get(propertyId, roomTypeId, d, d) as { cnt: number }
    ).cnt;

    const physicalAvail = Math.max(0, totalRooms - ooo - booked - held);

    const quotaRow = db
      .prepare(
        `SELECT max_rooms FROM channel_quotas
         WHERE property_id = ? AND room_type_id = ? AND stay_date = ? AND channel_code = 'DIRECT'`
      )
      .get(propertyId, roomTypeId, d) as { max_rooms: number } | undefined;

    const quotaRemaining = quotaRow ? Math.max(0, quotaRow.max_rooms - booked - held) : physicalAvail;
    const effective = Math.min(physicalAvail, quotaRemaining);
    if (effective < minAvailable) minAvailable = effective;
  }

  return Math.max(0, minAvailable);
}

export function getDirectBookingAvailability(
  db: DatabaseSync,
  input: {
    readonly propertyCode: string;
    readonly arrivalDate: string;
    readonly departureDate: string;
    readonly adults: number;
    readonly children?: number;
    readonly now?: Date;
  }
) {
  const property = resolvePropertyByCode(db, input.propertyCode);
  purgeExpiredDirectHolds(db, property.id, input.now);
  const stayDates = enumerateStayDates(input.arrivalDate, input.departureDate, false);
  const fiscal = getPropertyFiscalContext(db, property.id);
  const adults = Math.max(1, Number(input.adults || 1));
  const children = Math.max(0, Number(input.children || 0));

  const hasRtProp = hasColumn(db, 'room_types', 'property_id');
  const roomTypes = (
    hasRtProp
      ? db
          .prepare(
            `SELECT id, code, name, max_adults, max_children, base_rate_minor
             FROM room_types WHERE property_id = ? ORDER BY base_rate_minor ASC`
          )
          .all(property.id)
      : db
          .prepare(
            `SELECT id, code, name, max_adults, max_children, base_rate_minor
             FROM room_types ORDER BY base_rate_minor ASC`
          )
          .all()
  ) as Array<{
    id: number;
    code: string;
    name: string;
    max_adults: number;
    max_children: number;
    base_rate_minor: number;
  }>;

  const roomTx = db
    .prepare(`SELECT default_tax_bps FROM transaction_codes WHERE UPPER(code) = 'ROOM' LIMIT 1`)
    .get() as { default_tax_bps: number } | undefined;
  const effectiveVatBps = resolveEffectiveVatBps(fiscal.taxRegime, roomTx?.default_tax_bps ?? 900);

  const items = roomTypes
    .filter((rt) => rt.max_adults >= adults && rt.max_children >= children)
    .map((rt) => {
      const availableRooms = getEffectiveRoomTypeAvailability(db, property.id, rt.id, stayDates);
      const totalHtMinor = rt.base_rate_minor * stayDates.length;
      const vatMinor = effectiveVatBps > 0 ? computeTaxMinor(totalHtMinor, effectiveVatBps) : 0;
      const touristTaxMinor = fiscal.touristTaxMinor * adults * stayDates.length;
      const totalTtcMinor = totalHtMinor + vatMinor + touristTaxMinor;
      return {
        roomTypeId: rt.id,
        roomTypeCode: rt.code,
        roomTypeName: rt.name,
        maxAdults: rt.max_adults,
        maxChildren: rt.max_children,
        availableRooms,
        nightsCount: stayDates.length,
        nightlyRateHtMinor: rt.base_rate_minor,
        totalHtMinor,
        vatMinor,
        touristTaxMinor,
        totalTtcMinor,
        stampDutyOnlineMinor: 0,
      };
    })
    .filter((item) => item.availableRooms > 0);

  return {
    property,
    arrivalDate: input.arrivalDate,
    departureDate: input.departureDate,
    nightsCount: stayDates.length,
    adults,
    children,
    currencyCode: property.currencyCode,
    onlineStampDutyMinor: 0,
    roomTypes: items,
  };
}

export function createDirectBookingHold(
  db: DatabaseSync,
  input: {
    readonly propertyCode: string;
    readonly roomTypeId: number;
    readonly ratePlanId?: number;
    readonly arrivalDate: string;
    readonly departureDate: string;
    readonly adults: number;
    readonly children?: number;
    readonly mealPlanCode?: DirectMealPlan;
    readonly guest: {
      readonly lastName: string;
      readonly firstName?: string;
      readonly email?: string;
      readonly phone?: string;
      readonly nationality?: string;
    };
    readonly provider?: DirectPaymentProvider;
    readonly depositRatioPct?: number;
    readonly qrSecret?: string;
    readonly now?: Date;
  }
) {
  if (!input.guest?.lastName?.trim()) {
    throw new Error('INVALID_GUEST: nom du client obligatoire.');
  }
  const property = resolvePropertyByCode(db, input.propertyCode);
  const stayDates = enumerateStayDates(input.arrivalDate, input.departureDate, false);
  const now = input.now ?? new Date();
  const createdAt = nowAlgiersIso(now);
  const expiresAt = nowAlgiersIso(new Date(now.getTime() + HOLD_TTL_MS));
  const mealPlanCode: DirectMealPlan = input.mealPlanCode ?? 'RO';
  const provider: DirectPaymentProvider = input.provider ?? 'SATIM';
  const adults = Math.max(1, Number(input.adults || 1));
  const children = Math.max(0, Number(input.children || 0));

  return withTransaction(db, () => {
    purgeExpiredDirectHolds(db, property.id, now);
    const avail = getEffectiveRoomTypeAvailability(db, property.id, input.roomTypeId, stayDates);
    if (avail <= 0) {
      throw new Error('NO_AVAILABILITY: plus aucune chambre disponible sur ce canal pour les dates choisies.');
    }

    const rt = db
      .prepare(`SELECT id, base_rate_minor FROM room_types WHERE id = ?`)
      .get(input.roomTypeId) as { id: number; base_rate_minor: number } | undefined;
    if (!rt) throw new Error(`ROOM_TYPE_NOT_FOUND: categorie #${input.roomTypeId} introuvable.`);

    const rpId =
      input.ratePlanId ??
      ((db.prepare(`SELECT id FROM rate_plans ORDER BY id ASC LIMIT 1`).get() as { id: number } | undefined)?.id ?? 1);

    const fiscal = getPropertyFiscalContext(db, property.id);
    const roomTx = db
      .prepare(`SELECT default_tax_bps FROM transaction_codes WHERE UPPER(code) = 'ROOM' LIMIT 1`)
      .get() as { default_tax_bps: number } | undefined;
    const vatBps = resolveEffectiveVatBps(fiscal.taxRegime, roomTx?.default_tax_bps ?? 900);
    const totalHtMinor = rt.base_rate_minor * stayDates.length;
    const vatMinor = vatBps > 0 ? computeTaxMinor(totalHtMinor, vatBps) : 0;
    const touristTaxMinor = fiscal.touristTaxMinor * adults * stayDates.length;
    const totalTtcMinor = totalHtMinor + vatMinor + touristTaxMinor;
    const ratio = Math.min(100, Math.max(10, Number(input.depositRatioPct ?? 100)));
    const depositRequiredMinor = Math.round((totalTtcMinor * ratio) / 100);

    const holdToken = `HLY-HLD-${randomBytes(6).toString('hex').toUpperCase()}`;
    const orderNumber = generateSatimOrderNumber('HLY');
    const externalRef = `HLY-DIR-${randomBytes(4).toString('hex').toUpperCase()}`;

    const holdIns = db
      .prepare(
        `INSERT INTO direct_booking_holds (
           property_id, hold_token, room_type_id, rate_plan_id,
           arrival_date, departure_date, adults, children, meal_plan_code,
           guest_payload_json, total_ttc_minor, deposit_required_minor,
           status, expires_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'HOLD', ?, ?)`
      )
      .run(
        property.id,
        holdToken,
        rt.id,
        rpId,
        input.arrivalDate,
        input.departureDate,
        adults,
        children,
        mealPlanCode,
        JSON.stringify(input.guest),
        totalTtcMinor,
        depositRequiredMinor,
        expiresAt,
        createdAt
      );
    const holdId = Number(holdIns.lastInsertRowid);

    const qrSecret = input.qrSecret ?? process.env.HELYS_SESSION_SECRET ?? 'helys-local-qr-secret';
    const qr =
      provider === 'BARIDPAY_QR'
        ? buildBaridPayQrPayload({ externalRef, amountMinor: depositRequiredMinor, expiresAtIso: expiresAt }, qrSecret)
        : null;

    const plIns = db
      .prepare(
        `INSERT INTO payment_links (
           property_id, reservation_id, hold_id, provider, external_ref, order_number,
           amount_minor, status, checkout_url, expires_at, created_by, created_at,
           bank_settlement_status, currency_code
         ) VALUES (?, 0, ?, ?, ?, ?, ?, 'PENDING', ?, ?, 0, ?, 'PENDING_BANK_CREDIT', ?)`
      )
      .run(
        property.id,
        holdId,
        provider,
        externalRef,
        orderNumber,
        depositRequiredMinor,
        provider === 'BARIDPAY_QR' ? null : `https://pay.helys.local/${provider.toLowerCase()}/${orderNumber}`,
        expiresAt,
        createdAt,
        property.currencyCode
      );
    const paymentLinkId = Number(plIns.lastInsertRowid);

    db.prepare(`UPDATE direct_booking_holds SET payment_link_id = ? WHERE id = ?`).run(paymentLinkId, holdId);

    const auditUserId =
      (db.prepare(`SELECT id FROM users ORDER BY id ASC LIMIT 1`).get() as { id: number } | undefined)?.id ?? 1;
    insertAuditLog(db, {
      propertyId: property.id,
      entityType: 'direct_booking_holds',
      entityId: holdId,
      action: 'DIRECT_HOLD_CREATED',
      userId: auditUserId,
      payload: { holdToken, orderNumber, provider, totalTtcMinor, depositRequiredMinor, expiresAt },
    });

    return {
      holdId,
      holdToken,
      paymentLinkId,
      orderNumber,
      externalRef,
      provider,
      status: 'HOLD' as const,
      totalTtcMinor,
      depositRequiredMinor,
      stampDutyOnlineMinor: 0,
      expiresAt,
      qrPayload: qr?.qrString ?? `HELYS-${provider}|ORD:${orderNumber}|AMT:${depositRequiredMinor}`,
    };
  });
}
