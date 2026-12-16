import type { DatabaseSync } from 'node:sqlite';
import {
  DEFRAG_HORIZON_DAYS,
  addDaysYmd,
  getHotelFlowForRole,
} from '../../core/assistant/flow-engine/hotel-adapter.ts';
import type {
  EconomatArticleSnapshot,
  EconomatCategory,
  EconomatConsumptionBasis,
  EconomatLotSnapshot,
  EconomatUnit,
  FoStatus,
  HkStatus,
  HotelFlowResult,
  HotelSnapshot,
  NightStatus,
  ReservationNightSnapshot,
  ReservationSnapshot,
  ReservationStatus,
  RoomSnapshot,
  RoomTypeSnapshot,
  UserRole,
  VipLevel,
} from '../../core/assistant/flow-engine/types.ts';
import {
  computeChainedLedgerHash,
  verifyLedgerHashChain,
} from './ledger-hash.ts';
import type {
  ChainedLedgerHashInput,
  LedgerChainVerificationResult,
} from './ledger-hash.ts';

export { computeChainedLedgerHash, verifyLedgerHashChain };
export type { ChainedLedgerHashInput, LedgerChainVerificationResult };

const VALID_ROLES: ReadonlySet<string> = new Set<UserRole>([
  'ADMIN',
  'MANAGER',
  'RECEPTION',
  'HOUSEKEEPING',
  'AUDITOR',
]);

const FINANCIAL_ROLES: ReadonlySet<UserRole> = new Set<UserRole>(['ADMIN', 'MANAGER', 'AUDITOR']);

export interface SnapshotBuildOptions {
  readonly restaurantCoversByDate?: Readonly<Record<string, number>>;
}

function assertValidRole(role: string): asserts role is UserRole {
  if (!VALID_ROLES.has(role)) {
    throw new Error(`INVALID_ROLE: role inconnu "${role}".`);
  }
}

function loadEconomatArticles(db: DatabaseSync): EconomatArticleSnapshot[] {
  const rawArticles = db
    .prepare(
      `SELECT id, code, name, category, unit, consumption_basis, qty_per_unit,
              min_safety_days, last_unit_cost_minor, on_order_qty, is_active
       FROM economat_articles
       WHERE is_active = 1
       ORDER BY id ASC`
    )
    .all() as Array<{
    id: number;
    code: string;
    name: string;
    category: EconomatCategory;
    unit: EconomatUnit;
    consumption_basis: EconomatConsumptionBasis;
    qty_per_unit: number;
    min_safety_days: number;
    last_unit_cost_minor: number;
    on_order_qty: number;
    is_active: number;
  }>;

  const rawLots = db
    .prepare(
      `SELECT id, article_id, lot_number, qty_remaining, expiry_date, is_blocked
       FROM economat_lots
       WHERE qty_remaining > 0
       ORDER BY article_id ASC, is_blocked ASC, expiry_date ASC`
    )
    .all() as Array<{
    id: number;
    article_id: number;
    lot_number: string;
    qty_remaining: number;
    expiry_date: string | null;
    is_blocked: number;
  }>;

  const lotsByArticle = new Map<number, EconomatLotSnapshot[]>();
  for (const lot of rawLots) {
    const list = lotsByArticle.get(lot.article_id) ?? [];
    list.push({
      id: lot.id,
      lotNumber: lot.lot_number,
      qtyRemaining: lot.qty_remaining,
      expiryDate: lot.expiry_date,
      isBlocked: lot.is_blocked === 1,
    });
    lotsByArticle.set(lot.article_id, list);
  }

  return rawArticles.map((a) => ({
    id: a.id,
    code: a.code,
    name: a.name,
    category: a.category,
    unit: a.unit,
    consumptionBasis: a.consumption_basis,
    qtyPerUnit: a.qty_per_unit,
    minSafetyDays: a.min_safety_days,
    lastUnitCostMinor: a.last_unit_cost_minor,
    onOrderQty: a.on_order_qty,
    isActive: a.is_active === 1,
    lots: lotsByArticle.get(a.id) ?? [],
  }));
}

/**
 * Pont lecture seule SQLite -> HotelSnapshot avec filtrage RBAC strict dès la requête SQL.
 * - HOUSEKEEPING : uniquement chambres, OOO du jour et arrivées du jour (0 donnée financière/économat).
 * - RECEPTION : chambres, réservations et nuits pour défragmentation/vagues (0 coût marginal, 0 tarif, 0 économat).
 * - ADMIN / MANAGER / AUDITOR : snapshot complet incluant coûts marginaux et économat FEFO.
 */
export function buildHotelSnapshotForRole(
  db: DatabaseSync,
  role: UserRole,
  options?: SnapshotBuildOptions
): HotelSnapshot {
  assertValidRole(role);
  const canSeeFinancials = FINANCIAL_ROLES.has(role);

  const stateRow = db
    .prepare(`SELECT current_business_date, currency_code FROM hotel_state WHERE id = 1`)
    .get() as { current_business_date: string; currency_code: string } | undefined;

  if (!stateRow) {
    throw new Error('HOTEL_STATE_MISSING: ligne hotel_state(id=1) introuvable.');
  }

  const businessDate = stateRow.current_business_date;
  const horizonEnd = addDaysYmd(businessDate, DEFRAG_HORIZON_DAYS);

  const closedRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM night_audit_runs WHERE status = 'COMPLETED'`)
    .get() as { cnt: number };

  const roomTypes: RoomTypeSnapshot[] = canSeeFinancials
    ? (
        db
          .prepare(
            `SELECT id, code, name, base_rate_minor, marginal_cost_minor, max_rescue_discount_pct
             FROM room_types ORDER BY id ASC`
          )
          .all() as Array<{
          id: number;
          code: string;
          name: string;
          base_rate_minor: number;
          marginal_cost_minor: number;
          max_rescue_discount_pct: number;
        }>
      ).map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        baseRateMinor: r.base_rate_minor,
        marginalCostMinor: r.marginal_cost_minor,
        maxRescueDiscountPct: r.max_rescue_discount_pct,
      }))
    : (
        db
          .prepare(`SELECT id, code, name FROM room_types ORDER BY id ASC`)
          .all() as Array<{ id: number; code: string; name: string }>
      ).map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        baseRateMinor: null,
        marginalCostMinor: null,
        maxRescueDiscountPct: 0,
      }));

  const rooms = (
    db
      .prepare(
        `SELECT r.id, r.room_number, r.room_type_id, rt.code AS room_type_code,
                COALESCE(r.floor, '') AS floor, r.hk_status, r.fo_status, r.is_active,
                EXISTS (
                  SELECT 1 FROM room_blocks_ooo b
                  WHERE b.room_id = r.id
                    AND b.block_type = 'OOO'
                    AND ? BETWEEN b.start_date AND b.end_date
                ) AS is_ooo_today
         FROM rooms r
         JOIN room_types rt ON rt.id = r.room_type_id
         WHERE r.is_active = 1
         ORDER BY r.id ASC`
      )
      .all(businessDate) as Array<{
      id: number;
      room_number: string;
      room_type_id: number;
      room_type_code: string;
      floor: string;
      hk_status: HkStatus;
      fo_status: FoStatus;
      is_active: number;
      is_ooo_today: number;
    }>
  ).map<RoomSnapshot>((r) => ({
    id: r.id,
    roomNumber: r.room_number,
    roomTypeId: r.room_type_id,
    roomTypeCode: r.room_type_code,
    floor: r.floor,
    hkStatus: r.hk_status,
    foStatus: r.fo_status,
    isActive: r.is_active === 1,
    isOooToday: r.is_ooo_today === 1,
  }));

  const rawReservations = (
    role === 'HOUSEKEEPING'
      ? db
          .prepare(
            `SELECT res.id, res.confirmation_no, res.status, res.arrival_date, res.departure_date,
                    res.is_day_use, res.adults, res.children, 0 AS includes_breakfast,
                    res.room_type_id, res.room_id, res.is_room_locked, res.eta,
                    res.queue_entered_at, COALESCE(p.vip_level, 'NONE') AS vip_level
             FROM reservations res
             JOIN profiles p ON p.id = res.guest_profile_id
             WHERE res.status = 'CONFIRMED' AND res.arrival_date = ?
             ORDER BY res.id ASC`
          )
          .all(businessDate)
      : db
          .prepare(
            `SELECT res.id, res.confirmation_no, res.status, res.arrival_date, res.departure_date,
                    res.is_day_use, res.adults, res.children, rp.includes_breakfast,
                    res.room_type_id, res.room_id, res.is_room_locked, res.eta,
                    res.queue_entered_at, COALESCE(p.vip_level, 'NONE') AS vip_level
             FROM reservations res
             JOIN profiles p ON p.id = res.guest_profile_id
             JOIN rate_plans rp ON rp.id = res.rate_plan_id
             WHERE res.status IN ('CONFIRMED', 'CHECKED_IN')
               AND res.departure_date >= ?
               AND res.arrival_date <= ?
             ORDER BY res.id ASC`
          )
          .all(businessDate, horizonEnd)
  ) as Array<{
    id: number;
    confirmation_no: string;
    status: ReservationStatus;
    arrival_date: string;
    departure_date: string;
    is_day_use: number;
    adults: number;
    children: number;
    includes_breakfast: number;
    room_type_id: number;
    room_id: number | null;
    is_room_locked: number;
    eta: string | null;
    queue_entered_at: string | null;
    vip_level: VipLevel;
  }>;

  const reservations: ReservationSnapshot[] = rawReservations.map((r) => ({
    id: r.id,
    confirmationNo: r.confirmation_no,
    status: r.status,
    arrivalDate: r.arrival_date,
    departureDate: r.departure_date,
    isDayUse: r.is_day_use === 1,
    adults: r.adults,
    children: r.children,
    includesBreakfast: r.includes_breakfast === 1,
    roomTypeId: r.room_type_id,
    roomId: r.room_id,
    isRoomLocked: r.is_room_locked === 1,
    eta: r.eta,
    queueEnteredAt: r.queue_entered_at,
    vipLevel: r.vip_level,
  }));

  const reservationNights: ReservationNightSnapshot[] =
    role === 'HOUSEKEEPING'
      ? []
      : (
          db
            .prepare(
              `SELECT reservation_id, stay_date, room_type_id, room_id, status
               FROM reservation_nights
               WHERE status IN ('RESERVED', 'IN_HOUSE')
                 AND stay_date >= ?
                 AND stay_date <= ?
               ORDER BY stay_date ASC, id ASC`
            )
            .all(businessDate, horizonEnd) as Array<{
            reservation_id: number;
            stay_date: string;
            room_type_id: number;
            room_id: number | null;
            status: NightStatus;
          }>
        ).map((n) => ({
          reservationId: n.reservation_id,
          stayDate: n.stay_date,
          roomTypeId: n.room_type_id,
          roomId: n.room_id,
          status: n.status,
        }));

  return {
    businessDate,
    currencyCode: stateRow.currency_code,
    closedBusinessDaysCount: closedRow.cnt,
    roomTypes,
    rooms,
    reservations,
    reservationNights,
    economatArticles: canSeeFinancials ? loadEconomatArticles(db) : [],
    restaurantCoversByDate: canSeeFinancials ? (options?.restaurantCoversByDate ?? {}) : {},
  };
}

export function getAssistantFlowForUser(
  db: DatabaseSync,
  role: UserRole,
  now: Date,
  options?: SnapshotBuildOptions
): HotelFlowResult {
  const snapshot = buildHotelSnapshotForRole(db, role, options);
  return getHotelFlowForRole(snapshot, role, now);
}
