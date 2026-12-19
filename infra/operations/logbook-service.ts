import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import type { UserRole } from '../../core/operations/types.ts';
import { getCurrentBusinessDate, hasTable, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';

export type ShiftSlot = 'MORNING' | 'AFTERNOON' | 'NIGHT';
export type LogbookCategory = 'GUEST_REQUEST' | 'PAYMENT' | 'MAINTENANCE' | 'VIP' | 'HANDOVER';
export type LogbookPriority = 'NORMAL' | 'URGENT';

const VALID_SHIFTS = new Set<ShiftSlot>(['MORNING', 'AFTERNOON', 'NIGHT']);
const VALID_CATEGORIES = new Set<LogbookCategory>([
  'GUEST_REQUEST',
  'PAYMENT',
  'MAINTENANCE',
  'VIP',
  'HANDOVER',
]);
const VALID_PRIORITIES = new Set<LogbookPriority>(['NORMAL', 'URGENT']);

export interface ShiftLogbookEntry {
  readonly id: number;
  readonly propertyId: number;
  readonly businessDate: string;
  readonly shiftSlot: ShiftSlot;
  readonly category: LogbookCategory;
  readonly roomId: number | null;
  readonly roomNumber: string | null;
  readonly reservationId: number | null;
  readonly priority: LogbookPriority;
  readonly message: string;
  readonly createdBy: number;
  readonly createdByName: string;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: number | null;
}

export interface ShiftHandoverAck {
  readonly id: number;
  readonly propertyId: number;
  readonly businessDate: string;
  readonly shiftSlot: ShiftSlot;
  readonly userId: number;
  readonly userName: string;
  readonly ackedAt: string;
}

/**
 * Détermine le quart courant en fuseau `Africa/Algiers` :
 * - 07h00..14h59 -> MORNING
 * - 15h00..22h59 -> AFTERNOON
 * - 23h00..06h59 -> NIGHT
 */
export function resolveCurrentShiftSlot(now?: Date): ShiftSlot {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Algiers',
    hour: '2-digit',
    hour12: false,
  }).format(now ?? new Date());
  const hour = Number(hourStr);
  if (hour >= 7 && hour < 15) return 'MORNING';
  if (hour >= 15 && hour < 23) return 'AFTERNOON';
  return 'NIGHT';
}

interface RawEntryRow {
  id: number;
  property_id: number;
  business_date: string;
  shift_slot: string;
  category: string;
  room_id: number | null;
  room_number: string | null;
  reservation_id: number | null;
  priority: string;
  message: string;
  created_by: number;
  created_by_name: string | null;
  created_at: string;
  resolved_at: string | null;
  resolved_by: number | null;
}

export function listLogbookEntries(
  db: DatabaseSync,
  params: {
    readonly propertyId: number;
    readonly businessDate?: string;
    readonly shiftSlot?: ShiftSlot;
    readonly unresolvedOnly?: boolean;
    readonly actorRole?: UserRole;
  }
): {
  readonly entries: ShiftLogbookEntry[];
  readonly unresolvedCount: number;
  readonly urgentCount: number;
  readonly acks: ShiftHandoverAck[];
  readonly currentShift: ShiftSlot;
} {
  const currentShift = resolveCurrentShiftSlot();
  if (!hasTable(db, 'shift_logbook_entries')) {
    return { entries: [], unresolvedCount: 0, urgentCount: 0, acks: [], currentShift };
  }

  const businessDate = params.businessDate?.trim() || getCurrentBusinessDate(db, params.propertyId);
  const args: Array<string | number> = [params.propertyId];
  let where = 'e.property_id = ?';

  if (params.businessDate) {
    where += ' AND e.business_date = ?';
    args.push(businessDate);
  }
  if (params.shiftSlot && VALID_SHIFTS.has(params.shiftSlot)) {
    where += ' AND e.shift_slot = ?';
    args.push(params.shiftSlot);
  }
  if (params.unresolvedOnly) {
    where += ' AND e.resolved_at IS NULL';
  }
  if (params.actorRole === 'HOUSEKEEPING') {
    where += " AND e.category != 'PAYMENT'";
  }

  const rows = db
    .prepare(
      `SELECT e.id, e.property_id, e.business_date, e.shift_slot, e.category,
              e.room_id, rm.room_number, e.reservation_id, e.priority, e.message,
              e.created_by, u.full_name AS created_by_name, e.created_at,
              e.resolved_at, e.resolved_by
       FROM shift_logbook_entries e
       LEFT JOIN rooms rm ON rm.id = e.room_id
       LEFT JOIN users u ON u.id = e.created_by
       WHERE ${where}
       ORDER BY (e.resolved_at IS NOT NULL) ASC,
                CASE e.priority WHEN 'URGENT' THEN 0 ELSE 1 END,
                e.id DESC
       LIMIT 200`
    )
    .all(...args) as unknown as RawEntryRow[];

  const entries: ShiftLogbookEntry[] = rows.map((r) => ({
    id: r.id,
    propertyId: r.property_id,
    businessDate: r.business_date,
    shiftSlot: r.shift_slot as ShiftSlot,
    category: r.category as LogbookCategory,
    roomId: r.room_id,
    roomNumber: r.room_number,
    reservationId: r.reservation_id,
    priority: r.priority as LogbookPriority,
    message: r.message,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? `#${r.created_by}`,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
    resolvedBy: r.resolved_by,
  }));

  const countFilter = params.actorRole === 'HOUSEKEEPING' ? "AND category != 'PAYMENT'" : '';
  const counts = db
    .prepare(
      `SELECT
         COUNT(*) AS unresolved_cnt,
         SUM(CASE WHEN priority = 'URGENT' THEN 1 ELSE 0 END) AS urgent_cnt
       FROM shift_logbook_entries
       WHERE property_id = ? AND resolved_at IS NULL ${countFilter}`
    )
    .get(params.propertyId) as { unresolved_cnt: number; urgent_cnt: number | null };

  const ackRows = hasTable(db, 'shift_handover_acks')
    ? (db
        .prepare(
          `SELECT a.id, a.property_id, a.business_date, a.shift_slot, a.user_id,
                  u.full_name AS user_name, a.acked_at
           FROM shift_handover_acks a
           LEFT JOIN users u ON u.id = a.user_id
           WHERE a.property_id = ? AND a.business_date = ?
           ORDER BY a.acked_at DESC`
        )
        .all(params.propertyId, businessDate) as Array<{
        id: number;
        property_id: number;
        business_date: string;
        shift_slot: string;
        user_id: number;
        user_name: string | null;
        acked_at: string;
      }>)
    : [];

  return {
    entries,
    unresolvedCount: Number(counts.unresolved_cnt ?? 0),
    urgentCount: Number(counts.urgent_cnt ?? 0),
    acks: ackRows.map((a) => ({
      id: a.id,
      propertyId: a.property_id,
      businessDate: a.business_date,
      shiftSlot: a.shift_slot as ShiftSlot,
      userId: a.user_id,
      userName: a.user_name ?? `#${a.user_id}`,
      ackedAt: a.acked_at,
    })),
    currentShift,
  };
}

export function createLogbookEntry(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
    readonly businessDate?: string;
    readonly shiftSlot?: ShiftSlot;
    readonly category: LogbookCategory;
    readonly roomId?: number | null;
    readonly reservationId?: number | null;
    readonly priority?: LogbookPriority;
    readonly message: string;
    readonly now?: Date;
  }
): ShiftLogbookEntry {
  const category = String(input.category ?? '').toUpperCase() as LogbookCategory;
  if (!VALID_CATEGORIES.has(category)) {
    throw new Error(`INVALID_CATEGORY: categorie logbook invalide (${input.category}).`);
  }
  if (input.actorRole === 'HOUSEKEEPING' && category === 'PAYMENT') {
    throw new Error('FORBIDDEN: HOUSEKEEPING ne peut pas acceder aux consignes PAYMENT.');
  }

  const priority = String(input.priority ?? 'NORMAL').toUpperCase() as LogbookPriority;
  if (!VALID_PRIORITIES.has(priority)) {
    throw new Error(`INVALID_PRIORITY: priorite invalide (${input.priority}).`);
  }

  const shiftSlot = (input.shiftSlot ? String(input.shiftSlot).toUpperCase() : resolveCurrentShiftSlot(input.now)) as ShiftSlot;
  if (!VALID_SHIFTS.has(shiftSlot)) {
    throw new Error(`INVALID_SHIFT_SLOT: quart invalide (${shiftSlot}).`);
  }

  const message = String(input.message ?? '').trim();
  if (!message) {
    throw new Error('INVALID_MESSAGE: le texte de la consigne est obligatoire.');
  }

  const businessDate = input.businessDate?.trim() || getCurrentBusinessDate(db, input.propertyId);
  const createdAt = nowAlgiersIso(input.now);

  return withTransaction(db, () => {
    const ins = db
      .prepare(
        `INSERT INTO shift_logbook_entries (
           property_id, business_date, shift_slot, category, room_id, reservation_id,
           priority, message, created_by, created_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.propertyId,
        businessDate,
        shiftSlot,
        category,
        input.roomId ?? null,
        input.reservationId ?? null,
        priority,
        message,
        input.actorUserId,
        createdAt
      );
    const id = Number(ins.lastInsertRowid);

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'shift_logbook_entries',
      entityId: id,
      action: 'LOGBOOK_ENTRY_CREATED',
      userId: input.actorUserId,
      payload: { shiftSlot, category, priority, roomId: input.roomId ?? null },
    });

    const row = db
      .prepare(
        `SELECT e.id, e.property_id, e.business_date, e.shift_slot, e.category,
                e.room_id, rm.room_number, e.reservation_id, e.priority, e.message,
                e.created_by, u.full_name AS created_by_name, e.created_at,
                e.resolved_at, e.resolved_by
         FROM shift_logbook_entries e
         LEFT JOIN rooms rm ON rm.id = e.room_id
         LEFT JOIN users u ON u.id = e.created_by
         WHERE e.id = ?`
      )
      .get(id) as unknown as RawEntryRow;

    return {
      id: row.id,
      propertyId: row.property_id,
      businessDate: row.business_date,
      shiftSlot: row.shift_slot as ShiftSlot,
      category: row.category as LogbookCategory,
      roomId: row.room_id,
      roomNumber: row.room_number,
      reservationId: row.reservation_id,
      priority: row.priority as LogbookPriority,
      message: row.message,
      createdBy: row.created_by,
      createdByName: row.created_by_name ?? `#${row.created_by}`,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
      resolvedBy: row.resolved_by,
    };
  });
}

export function resolveLogbookEntry(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly entryId: number;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
    readonly now?: Date;
  }
): { readonly id: number; readonly resolvedAt: string } {
  return withTransaction(db, () => {
    const row = db
      .prepare(`SELECT id, property_id, category, resolved_at FROM shift_logbook_entries WHERE id = ?`)
      .get(input.entryId) as
      | { id: number; property_id: number; category: string; resolved_at: string | null }
      | undefined;

    if (!row || row.property_id !== input.propertyId) {
      throw new Error(`LOGBOOK_ENTRY_NOT_FOUND: consigne #${input.entryId} introuvable.`);
    }
    if (input.actorRole === 'HOUSEKEEPING' && row.category === 'PAYMENT') {
      throw new Error('FORBIDDEN: HOUSEKEEPING ne peut pas resoudre une consigne PAYMENT.');
    }

    const resolvedAt = row.resolved_at ?? nowAlgiersIso(input.now);
    if (!row.resolved_at) {
      db.prepare(`UPDATE shift_logbook_entries SET resolved_at = ?, resolved_by = ? WHERE id = ?`).run(
        resolvedAt,
        input.actorUserId,
        row.id
      );
      insertAuditLog(db, {
        propertyId: input.propertyId,
        entityType: 'shift_logbook_entries',
        entityId: row.id,
        action: 'LOGBOOK_ENTRY_RESOLVED',
        userId: input.actorUserId,
        payload: { resolvedAt },
      });
    }
    return { id: row.id, resolvedAt };
  });
}

export function acknowledgeShiftHandover(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly userId: number;
    readonly businessDate?: string;
    readonly shiftSlot?: ShiftSlot;
    readonly now?: Date;
  }
): { readonly propertyId: number; readonly businessDate: string; readonly shiftSlot: ShiftSlot; readonly ackedAt: string } {
  const businessDate = input.businessDate?.trim() || getCurrentBusinessDate(db, input.propertyId);
  const shiftSlot = (input.shiftSlot ? String(input.shiftSlot).toUpperCase() : resolveCurrentShiftSlot(input.now)) as ShiftSlot;
  if (!VALID_SHIFTS.has(shiftSlot)) {
    throw new Error(`INVALID_SHIFT_SLOT: quart invalide (${shiftSlot}).`);
  }
  const ackedAt = nowAlgiersIso(input.now);

  return withTransaction(db, () => {
    db.prepare(
      `INSERT INTO shift_handover_acks (property_id, business_date, shift_slot, user_id, acked_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(property_id, business_date, shift_slot, user_id) DO UPDATE SET
         acked_at = excluded.acked_at`
    ).run(input.propertyId, businessDate, shiftSlot, input.userId, ackedAt);

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'shift_handover_acks',
      entityId: input.userId,
      action: 'SHIFT_HANDOVER_ACKED',
      userId: input.userId,
      payload: { businessDate, shiftSlot, ackedAt },
    });

    return { propertyId: input.propertyId, businessDate, shiftSlot, ackedAt };
  });
}
