import type { DatabaseSync } from 'node:sqlite';
import { assertValidYmd } from '../../core/inventory/availability-and-pricing.ts';
import { assertValidTraceInput, nowAlgiersIso } from '../../core/operations/fsm.ts';
import type { TraceAlertRecord, TraceKind, TriggerArea } from '../../core/operations/types.ts';
import { insertAuditLog, withTransaction } from '../inventory/db-tx.ts';

export function createTraceAlert(
  db: DatabaseSync,
  input: {
    readonly reservationId: number;
    readonly kind: TraceKind;
    readonly triggerArea: TriggerArea;
    readonly targetDate?: string | null;
    readonly message: string;
    readonly createdByUserId: number;
  }
): TraceAlertRecord {
  assertValidTraceInput(input.kind, input.triggerArea);
  const message = input.message.trim();
  if (!message) throw new Error('INVALID_MESSAGE: message obligatoire pour trace/alerte.');
  if (input.targetDate) assertValidYmd(input.targetDate, 'targetDate');

  return withTransaction(db, () => {
    const res = db
      .prepare(`SELECT id FROM reservations WHERE id = ?`)
      .get(input.reservationId) as { id: number } | undefined;
    if (!res) throw new Error(`RESERVATION_NOT_FOUND: reservation ${input.reservationId} introuvable.`);

    const inserted = db
      .prepare(
        `INSERT INTO traces_alerts (reservation_id, kind, trigger_area, target_date, message, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.reservationId,
        input.kind,
        input.triggerArea,
        input.targetDate ?? null,
        message,
        input.createdByUserId
      );

    const id = Number(inserted.lastInsertRowid);
    const created = db
      .prepare(
        `SELECT id, reservation_id, kind, trigger_area, target_date, message,
                resolved_at, resolved_by, created_by, created_at
         FROM traces_alerts WHERE id = ?`
      )
      .get(id) as {
      id: number;
      reservation_id: number;
      kind: TraceKind;
      trigger_area: TriggerArea;
      target_date: string | null;
      message: string;
      resolved_at: string | null;
      resolved_by: number | null;
      created_by: number;
      created_at: string;
    };

    insertAuditLog(db, {
      entityType: 'traces_alerts',
      entityId: id,
      action: 'TRACE_ALERT_CREATE',
      userId: input.createdByUserId,
      payload: {
        reservationId: input.reservationId,
        kind: input.kind,
        triggerArea: input.triggerArea,
        message,
      },
    });

    return {
      id: created.id,
      reservationId: created.reservation_id,
      kind: created.kind,
      triggerArea: created.trigger_area,
      targetDate: created.target_date,
      message: created.message,
      resolvedAt: created.resolved_at,
      resolvedBy: created.resolved_by,
      createdBy: created.created_by,
      createdAt: created.created_at,
    };
  });
}

export function listTraceAlerts(
  db: DatabaseSync,
  filters?: {
    readonly reservationId?: number;
    readonly triggerArea?: TriggerArea;
    readonly unresolvedOnly?: boolean;
  }
): TraceAlertRecord[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters?.reservationId !== undefined) {
    conditions.push(`reservation_id = ?`);
    params.push(filters.reservationId);
  }
  if (filters?.triggerArea !== undefined) {
    assertValidTraceInput('TRACE', filters.triggerArea);
    conditions.push(`trigger_area = ?`);
    params.push(filters.triggerArea);
  }
  if (filters?.unresolvedOnly) {
    conditions.push(`resolved_at IS NULL`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT id, reservation_id, kind, trigger_area, target_date, message,
              resolved_at, resolved_by, created_by, created_at
       FROM traces_alerts
       ${whereClause}
       ORDER BY id ASC`
    )
    .all(...params) as Array<{
    id: number;
    reservation_id: number;
    kind: TraceKind;
    trigger_area: TriggerArea;
    target_date: string | null;
    message: string;
    resolved_at: string | null;
    resolved_by: number | null;
    created_by: number;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    reservationId: r.reservation_id,
    kind: r.kind,
    triggerArea: r.trigger_area,
    targetDate: r.target_date,
    message: r.message,
    resolvedAt: r.resolved_at,
    resolvedBy: r.resolved_by,
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));
}

export function resolveTraceAlert(
  db: DatabaseSync,
  params: { readonly traceAlertId: number; readonly resolvedByUserId: number; readonly now?: Date }
): TraceAlertRecord {
  return withTransaction(db, () => {
    const existing = db
      .prepare(
        `SELECT id, reservation_id, kind, trigger_area, target_date, message,
                resolved_at, resolved_by, created_by, created_at
         FROM traces_alerts WHERE id = ?`
      )
      .get(params.traceAlertId) as
      | {
          id: number;
          reservation_id: number;
          kind: TraceKind;
          trigger_area: TriggerArea;
          target_date: string | null;
          message: string;
          resolved_at: string | null;
          resolved_by: number | null;
          created_by: number;
          created_at: string;
        }
      | undefined;

    if (!existing) throw new Error(`TRACE_ALERT_NOT_FOUND: trace/alerte ${params.traceAlertId} introuvable.`);
    if (existing.resolved_at !== null) {
      throw new Error(`TRACE_ALERT_ALREADY_RESOLVED: trace/alerte ${params.traceAlertId} deja resolue.`);
    }

    const resolvedAt = nowAlgiersIso(params.now);
    db.prepare(`UPDATE traces_alerts SET resolved_at = ?, resolved_by = ? WHERE id = ?`).run(
      resolvedAt,
      params.resolvedByUserId,
      existing.id
    );

    insertAuditLog(db, {
      entityType: 'traces_alerts',
      entityId: existing.id,
      action: 'TRACE_ALERT_RESOLVE',
      userId: params.resolvedByUserId,
      payload: {
        reservationId: existing.reservation_id,
        triggerArea: existing.trigger_area,
        resolvedAt,
      },
    });

    return {
      id: existing.id,
      reservationId: existing.reservation_id,
      kind: existing.kind,
      triggerArea: existing.trigger_area,
      targetDate: existing.target_date,
      message: existing.message,
      resolvedAt,
      resolvedBy: params.resolvedByUserId,
      createdBy: existing.created_by,
      createdAt: existing.created_at,
    };
  });
}
