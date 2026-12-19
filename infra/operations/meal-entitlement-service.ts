import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import {
  getCurrentBusinessDate,
  hasColumn,
  hasTable,
  insertAuditLog,
  withTransaction,
} from '../inventory/db-tx.ts';

export type MealPlanCode = 'RO' | 'BB' | 'HB' | 'FB' | 'AI';

const MEAL_PLANS_WITH_BREAKFAST = new Set<string>(['BB', 'HB', 'FB', 'AI']);

export interface BreakfastBoardRow {
  readonly reservationId: number;
  readonly roomNumber: string;
  readonly guestName: string;
  readonly mealPlanCode: MealPlanCode;
  readonly breakfastIncluded: boolean;
  readonly paxAllowed: number;
  readonly paxServed: number;
  readonly servedAt: string | null;
}

/**
 * ID-006 : Bloque le check-in tant que le tarif/plan repas importé n'est pas confirmé.
 */
export function assertRateMappedForCheckIn(db: DatabaseSync, reservationId: number): void {
  if (!hasColumn(db, 'reservations', 'unmapped_rate_flag')) return;
  const row = db
    .prepare(`SELECT unmapped_rate_flag, confirmation_no FROM reservations WHERE id = ?`)
    .get(reservationId) as { unmapped_rate_flag: number; confirmation_no: string } | undefined;
  if (row && Number(row.unmapped_rate_flag) === 1) {
    throw new Error(
      `UNMAPPED_RATE_REQUIRES_REVIEW: le tarif ou plan repas de ${row.confirmation_no} n'est pas mappe. Confirmation requise avant check-in.`
    );
  }
}

/**
 * ID-005 : Empêche la double facturation involontaire d'un petit-déjeuner (BKF)
 * lorsqu'il est déjà inclus dans le plan repas (BB / HB / FB / AI).
 */
export function assertMealChargeNotDuplicated(
  db: DatabaseSync,
  params: {
    readonly reservationId: number;
    readonly txCode: string;
    readonly confirmDuplicateMeal?: boolean;
  }
): void {
  if (params.confirmDuplicateMeal === true) return;
  if (params.txCode.trim().toUpperCase() !== 'BKF') return;
  if (!hasColumn(db, 'reservations', 'meal_plan_code')) return;

  const row = db
    .prepare(`SELECT meal_plan_code, confirmation_no FROM reservations WHERE id = ?`)
    .get(params.reservationId) as { meal_plan_code: string; confirmation_no: string } | undefined;
  if (row && MEAL_PLANS_WITH_BREAKFAST.has(row.meal_plan_code.toUpperCase())) {
    throw new Error(
      `MEAL_ALREADY_INCLUDED: le petit-dejeuner est deja inclus dans la formule ${row.meal_plan_code} (${row.confirmation_no}). Confirmer explicitement (confirmDuplicateMeal: true) pour facturer en extra.`
    );
  }
}

/**
 * ID-120 : Tableau de pointage petit-déjeuner (strictement zéro donnée financière).
 */
export function getBreakfastBoard(
  db: DatabaseSync,
  propertyId: number,
  businessDate?: string
): { readonly businessDate: string; readonly rows: BreakfastBoardRow[] } {
  const bdate = businessDate?.trim() || getCurrentBusinessDate(db, propertyId);
  const hasMealCol = hasColumn(db, 'reservations', 'meal_plan_code');
  const hasCheckinTable = hasTable(db, 'meal_entitlement_checkins');

  const rawRows = db
    .prepare(
      `SELECT r.id AS reservation_id,
              COALESCE(rm.room_number, '—') AS room_number,
              TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS guest_name,
              ${hasMealCol ? "COALESCE(r.meal_plan_code, 'RO')" : "'RO'"} AS meal_plan_code,
              (r.adults + r.children) AS pax_allowed,
              ${hasCheckinTable ? 'COALESCE(mc.pax_served, 0)' : '0'} AS pax_served,
              ${hasCheckinTable ? 'mc.served_at' : 'NULL'} AS served_at
       FROM reservations r
       JOIN profiles p ON p.id = r.guest_profile_id
       LEFT JOIN rooms rm ON rm.id = r.room_id
       ${
         hasCheckinTable
           ? `LEFT JOIN meal_entitlement_checkins mc
                ON mc.property_id = r.property_id
               AND mc.reservation_id = r.id
               AND mc.business_date = ?
               AND mc.meal_type = 'BREAKFAST'`
           : ''
       }
       WHERE r.property_id = ? AND r.status = 'CHECKED_IN'
       ORDER BY COALESCE(rm.room_number, 'ZZZ') ASC, r.id ASC`
    )
    .all(...(hasCheckinTable ? [bdate, propertyId] : [propertyId])) as Array<{
    reservation_id: number;
    room_number: string;
    guest_name: string;
    meal_plan_code: string;
    pax_allowed: number;
    pax_served: number;
    served_at: string | null;
  }>;

  return {
    businessDate: bdate,
    rows: rawRows.map((r) => {
      const code = (r.meal_plan_code?.toUpperCase() || 'RO') as MealPlanCode;
      const included = MEAL_PLANS_WITH_BREAKFAST.has(code);
      return {
        reservationId: r.reservation_id,
        roomNumber: r.room_number,
        guestName: r.guest_name,
        mealPlanCode: code,
        breakfastIncluded: included,
        paxAllowed: included ? Math.max(0, Number(r.pax_allowed)) : 0,
        paxServed: Number(r.pax_served ?? 0),
        servedAt: r.served_at,
      };
    }),
  };
}

export function checkInBreakfast(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly reservationId: number;
    readonly paxServed?: number;
    readonly actorUserId: number;
    readonly businessDate?: string;
    readonly now?: Date;
  }
): BreakfastBoardRow {
  if (!hasTable(db, 'meal_entitlement_checkins')) {
    throw new Error('MIGRATION_REQUIRED: table meal_entitlement_checkins absente.');
  }
  const bdate = input.businessDate?.trim() || getCurrentBusinessDate(db, input.propertyId);

  return withTransaction(db, () => {
    const res = db
      .prepare(
        `SELECT r.id, r.property_id, r.status, r.adults, r.children,
                COALESCE(r.meal_plan_code, 'RO') AS meal_plan_code,
                COALESCE(rm.room_number, '—') AS room_number,
                TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS guest_name
         FROM reservations r
         JOIN profiles p ON p.id = r.guest_profile_id
         LEFT JOIN rooms rm ON rm.id = r.room_id
         WHERE r.id = ? AND r.property_id = ?`
      )
      .get(input.reservationId, input.propertyId) as
      | {
          id: number;
          property_id: number;
          status: string;
          adults: number;
          children: number;
          meal_plan_code: string;
          room_number: string;
          guest_name: string;
        }
      | undefined;

    if (!res) {
      throw new Error(`RESERVATION_NOT_FOUND: reservation #${input.reservationId} introuvable.`);
    }
    if (res.status !== 'CHECKED_IN') {
      throw new Error('RESERVATION_NOT_IN_HOUSE: le client doit etre en maison pour le pointage petit-dejeuner.');
    }

    const code = (res.meal_plan_code?.toUpperCase() || 'RO') as MealPlanCode;
    const included = MEAL_PLANS_WITH_BREAKFAST.has(code);
    const paxAllowed = included ? Math.max(0, res.adults + res.children) : 0;
    const paxServed = input.paxServed !== undefined ? Math.max(1, Math.floor(Number(input.paxServed))) : Math.max(1, paxAllowed || 1);
    const servedAt = nowAlgiersIso(input.now);

    db.prepare(
      `INSERT INTO meal_entitlement_checkins (
         property_id, reservation_id, business_date, meal_type, pax_allowed, pax_served, served_by, served_at
       )
       VALUES (?, ?, ?, 'BREAKFAST', ?, ?, ?, ?)
       ON CONFLICT(property_id, reservation_id, business_date, meal_type) DO UPDATE SET
         pax_served = excluded.pax_served,
         served_by = excluded.served_by,
         served_at = excluded.served_at`
    ).run(input.propertyId, input.reservationId, bdate, paxAllowed, paxServed, input.actorUserId, servedAt);

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'meal_entitlement_checkins',
      entityId: input.reservationId,
      action: 'BREAKFAST_CHECKED_IN',
      userId: input.actorUserId,
      payload: { businessDate: bdate, mealPlanCode: code, paxAllowed, paxServed, isExtra: !included || paxServed > paxAllowed },
    });

    return {
      reservationId: res.id,
      roomNumber: res.room_number,
      guestName: res.guest_name,
      mealPlanCode: code,
      breakfastIncluded: included,
      paxAllowed,
      paxServed,
      servedAt,
    };
  });
}
