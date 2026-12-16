import type { DatabaseSync } from 'node:sqlite';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import type {
  ManagerNotificationRecord,
  NotificationEventType,
  NotificationSeverity,
  SecurityPolicyRecord,
} from '../../core/ledger/types.ts';
import { hasColumn, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { loadSecurityPolicyWithHash } from './ledger-helpers.ts';

export function upsertSecurityPolicy(
  db: DatabaseSync,
  input: {
    readonly propertyId?: number;
    readonly managerPin?: string;
    readonly receptionMaxDiscountPct?: number;
    readonly receptionMaxCashoutMinor?: number;
    readonly receptionDailyCashoutLimitMinor?: number;
    readonly blindCashierClosing?: boolean;
    readonly actorUserId: number;
  }
): SecurityPolicyRecord {
  const propertyId = input.propertyId ?? 1;
  return withTransaction(db, () => {
    const current = loadSecurityPolicyWithHash(db, propertyId);
    const nextPinHash =
      input.managerPin !== undefined ? hashManagerPin(input.managerPin) : current.managerPinHash;
    const maxDiscount = input.receptionMaxDiscountPct ?? current.policy.receptionMaxDiscountPct;
    const maxCashout = input.receptionMaxCashoutMinor ?? current.policy.receptionMaxCashoutMinor;
    const dailyCashout =
      input.receptionDailyCashoutLimitMinor ?? current.policy.receptionDailyCashoutLimitMinor;
    const blindClosing = input.blindCashierClosing ?? current.policy.blindCashierClosing;

    const hasProp = hasColumn(db, 'hotel_security_policy', 'property_id');
    if (hasProp) {
      db.prepare(
        `INSERT INTO hotel_security_policy (
           property_id, manager_pin_hash, reception_max_discount_pct,
           reception_max_cashout_minor, reception_daily_cashout_limit_minor,
           blind_cashier_closing, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(property_id) DO UPDATE SET
           manager_pin_hash = excluded.manager_pin_hash,
           reception_max_discount_pct = excluded.reception_max_discount_pct,
           reception_max_cashout_minor = excluded.reception_max_cashout_minor,
           reception_daily_cashout_limit_minor = excluded.reception_daily_cashout_limit_minor,
           blind_cashier_closing = excluded.blind_cashier_closing,
           updated_at = datetime('now')`
      ).run(propertyId, nextPinHash, maxDiscount, maxCashout, dailyCashout, blindClosing ? 1 : 0);
    } else {
      db.prepare(
        `INSERT INTO hotel_security_policy (
           id, manager_pin_hash, reception_max_discount_pct,
           reception_max_cashout_minor, reception_daily_cashout_limit_minor,
           blind_cashier_closing, updated_at
         ) VALUES (1, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           manager_pin_hash = excluded.manager_pin_hash,
           reception_max_discount_pct = excluded.reception_max_discount_pct,
           reception_max_cashout_minor = excluded.reception_max_cashout_minor,
           reception_daily_cashout_limit_minor = excluded.reception_daily_cashout_limit_minor,
           blind_cashier_closing = excluded.blind_cashier_closing,
           updated_at = datetime('now')`
      ).run(nextPinHash, maxDiscount, maxCashout, dailyCashout, blindClosing ? 1 : 0);
    }

    insertAuditLog(db, {
      propertyId,
      entityType: 'hotel_security_policy',
      entityId: propertyId,
      action: 'SECURITY_POLICY_UPDATE',
      userId: input.actorUserId,
      payload: {
        propertyId,
        pinUpdated: input.managerPin !== undefined,
        receptionMaxDiscountPct: maxDiscount,
        receptionMaxCashoutMinor: maxCashout,
        receptionDailyCashoutLimitMinor: dailyCashout,
        blindCashierClosing: blindClosing,
      },
    });

    return loadSecurityPolicyWithHash(db, propertyId).policy;
  });
}

export function listManagerNotifications(
  db: DatabaseSync,
  options?: { readonly propertyId?: number; readonly unacknowledgedOnly?: boolean }
): ManagerNotificationRecord[] {
  const conditions: string[] = [];
  const params: Array<number> = [];
  if (options?.propertyId !== undefined && hasColumn(db, 'manager_notifications', 'property_id')) {
    conditions.push('property_id = ?');
    params.push(options.propertyId);
  }
  if (options?.unacknowledgedOnly) {
    conditions.push('acknowledged_at IS NULL');
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT id, event_type, severity, actor_user_id, entity_type, entity_id,
              message, acknowledged_at, acknowledged_by, created_at
       FROM manager_notifications
       ${where}
       ORDER BY id DESC`
    )
    .all(...params) as Array<{
    id: number;
    event_type: NotificationEventType;
    severity: NotificationSeverity;
    actor_user_id: number;
    entity_type: string;
    entity_id: number;
    message: string;
    acknowledged_at: string | null;
    acknowledged_by: number | null;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    eventType: r.event_type,
    severity: r.severity,
    actorUserId: r.actor_user_id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    message: r.message,
    acknowledgedAt: r.acknowledged_at,
    acknowledgedBy: r.acknowledged_by,
    createdAt: r.created_at,
  }));
}
