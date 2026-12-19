import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../core/operations/types.ts';
import { insertAuditLog } from '../inventory/db-tx.ts';
import { insertManagerNotification } from '../ledger/ledger-helpers.ts';

/**
 * Contrôle anti-dumping `brand_floor_minor` (ID-091) :
 * - RECEPTION et MANAGER ne peuvent JAMAIS vendre sous le plancher de marque (`400 BELOW_BRAND_FLOOR`).
 * - Seul ADMIN peut forcer avec `overrideFloor = true`, journalisé dans `audit_logs` + notification direction.
 */
export function applyRateWithBrandFloorGuard(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly roomTypeId: number;
    readonly stayDate: string;
    readonly newRateMinor: number;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
    readonly overrideFloor?: boolean;
  }
) {
  const rt = db
    .prepare(`SELECT id, code, brand_floor_minor FROM room_types WHERE id = ? AND property_id = ?`)
    .get(input.roomTypeId, input.propertyId) as
    | { id: number; code: string; brand_floor_minor: number }
    | undefined;
  if (!rt) throw new Error(`ROOM_TYPE_NOT_FOUND: #${input.roomTypeId}`);

  if (rt.brand_floor_minor > 0 && input.newRateMinor < rt.brand_floor_minor) {
    if (input.actorRole !== 'ADMIN' || !input.overrideFloor) {
      throw new Error(
        `BELOW_BRAND_FLOOR: tarif ${input.newRateMinor} inferieur au plancher de marque ${rt.brand_floor_minor} pour ${rt.code}.`
      );
    }
    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'rate_daily_prices',
      entityId: rt.id,
      action: 'BRAND_FLOOR_ADMIN_OVERRIDE',
      userId: input.actorUserId,
      payload: {
        stayDate: input.stayDate,
        brandFloorMinor: rt.brand_floor_minor,
        overrideRateMinor: input.newRateMinor,
      },
    });
    insertManagerNotification(db, {
      propertyId: input.propertyId,
      eventType: 'RECEPTION_DISCOUNT_OVERRIDE',
      severity: 'WARNING',
      actorUserId: input.actorUserId,
      entityType: 'room_types',
      entityId: rt.id,
      message: `Override Brand Floor ADMIN sur ${rt.code} (${input.stayDate}) : ${input.newRateMinor} < ${rt.brand_floor_minor}.`,
    });
  }

  const defaultRp = db
    .prepare(`SELECT id FROM rate_plans WHERE property_id = ? ORDER BY id ASC LIMIT 1`)
    .get(input.propertyId) as { id: number } | undefined;
  const ratePlanId = defaultRp?.id ?? 1;

  db.prepare(
    `INSERT INTO rate_daily_prices (rate_plan_id, room_type_id, stay_date, amount_minor, property_id)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(rate_plan_id, room_type_id, stay_date)
     DO UPDATE SET amount_minor = excluded.amount_minor`
  ).run(ratePlanId, input.roomTypeId, input.stayDate, input.newRateMinor, input.propertyId);

  return { ok: true, roomTypeId: rt.id, stayDate: input.stayDate, rateMinor: input.newRateMinor };
}

/**
 * Audit automatique des commissions OTA (ID-098 / ID-099) :
 * détecte toute commission facturée à tort sur une réservation `NO_SHOW` ou `CANCELLED`.
 */
export function runOtaCommissionAudit(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly periodMonth: string;
    readonly channelCode: string;
    readonly reservationId: number;
    readonly grossAmountMinor: number;
    readonly commissionRateBps: number;
    readonly billedCommissionMinor: number;
    readonly currencyCode?: string;
    readonly fxOfficialRate?: number;
  }
) {
  const resv = db
    .prepare(`SELECT status FROM reservations WHERE id = ? AND property_id = ?`)
    .get(input.reservationId, input.propertyId) as { status: string } | undefined;
  if (!resv) throw new Error(`RESERVATION_NOT_FOUND: #${input.reservationId}`);

  const expectedCommissionMinor = Math.round(
    (input.grossAmountMinor * input.commissionRateBps) / 10_000
  );

  let status: 'MATCHED' | 'DISPUTE_NO_SHOW' | 'DISPUTE_CANCELLED' | 'DISPUTE_AMOUNT' = 'MATCHED';
  if (resv.status === 'NO_SHOW' && input.billedCommissionMinor > 0) {
    status = 'DISPUTE_NO_SHOW';
  } else if (resv.status === 'CANCELLED' && input.billedCommissionMinor > 0) {
    status = 'DISPUTE_CANCELLED';
  } else if (Math.abs(expectedCommissionMinor - input.billedCommissionMinor) > 100) {
    status = 'DISPUTE_AMOUNT';
  }

  const ins = db
    .prepare(
      `INSERT INTO ota_commission_audits (
         property_id, period_month, channel_code, reservation_id,
         gross_amount_minor, commission_rate_bps, expected_commission_minor,
         billed_commission_minor, status, currency_code, fx_official_rate
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.propertyId,
      input.periodMonth,
      input.channelCode.toUpperCase(),
      input.reservationId,
      input.grossAmountMinor,
      input.commissionRateBps,
      expectedCommissionMinor,
      input.billedCommissionMinor,
      status,
      input.currencyCode ?? 'EUR',
      input.fxOfficialRate ?? 1
    );

  return {
    id: Number(ins.lastInsertRowid),
    expectedCommissionMinor,
    status,
  };
}
