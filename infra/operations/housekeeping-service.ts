import type { DatabaseSync } from 'node:sqlite';
import { assertValidYmd } from '../../core/inventory/availability-and-pricing.ts';
import type { BlockType, RoomBlockRecord } from '../../core/inventory/types.ts';
import { assertValidHkStatus, nowAlgiersIso } from '../../core/operations/fsm.ts';
import type { FoStatus, HkStatus, HousekeepingBoardRow, VipLevel } from '../../core/operations/types.ts';
import { createRoomBlock, removeRoomBlock } from '../inventory/availability-service.ts';
import { hasColumn, insertAuditLog, resolveRoomPropertyId, withTransaction } from '../inventory/db-tx.ts';

export { createRoomBlock, removeRoomBlock };
export { createTraceAlert, listTraceAlerts, resolveTraceAlert } from './traces-service.ts';

/**
 * Vue cloisonnée strictement issue de `v_housekeeping_board` :
 * ZÉRO tarif, ZÉRO solde, ZÉRO information financière.
 */
export function getHousekeepingBoard(
  db: DatabaseSync,
  filters?: { readonly propertyId?: number; readonly floor?: string; readonly hkStatus?: HkStatus }
): HousekeepingBoardRow[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters?.propertyId !== undefined && hasColumn(db, 'rooms', 'property_id')) {
    conditions.push(`property_id = ?`);
    params.push(filters.propertyId);
  }
  if (filters?.floor) {
    conditions.push(`floor = ?`);
    params.push(filters.floor);
  }
  if (filters?.hkStatus) {
    assertValidHkStatus(filters.hkStatus);
    conditions.push(`hk_status = ?`);
    params.push(filters.hkStatus);
  }

  const hasExtended = hasColumn(db, 'v_housekeeping_board', 'is_ooo');
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = hasExtended
    ? `SELECT room_id, room_number, floor, room_type_code, hk_status, fo_status,
              next_arrival_eta, queue_entered_at, vip_level,
              is_ooo, dirty_since, ooo_since, ooo_reason,
              hk_reported_occupancy, hk_reported_persons, hk_reported_at
       FROM v_housekeeping_board
       ${whereClause}
       ORDER BY (queue_entered_at IS NULL) ASC, queue_entered_at ASC, floor ASC, room_number ASC`
    : `SELECT room_id, room_number, floor, room_type_code, hk_status, fo_status,
              next_arrival_eta, queue_entered_at, vip_level
       FROM v_housekeeping_board
       ${whereClause}
       ORDER BY (queue_entered_at IS NULL) ASC, queue_entered_at ASC, floor ASC, room_number ASC`;

  const rows = db.prepare(sql).all(...params) as Array<{
    room_id: number;
    room_number: string;
    floor: string | null;
    room_type_code: string;
    hk_status: HkStatus;
    fo_status: FoStatus;
    next_arrival_eta: string | null;
    queue_entered_at: string | null;
    vip_level: VipLevel | null;
    is_ooo?: number;
    dirty_since?: string | null;
    ooo_since?: string | null;
    ooo_reason?: string | null;
    hk_reported_occupancy?: FoStatus | null;
    hk_reported_persons?: number | null;
    hk_reported_at?: string | null;
  }>;

  return rows.map((r) => ({
    roomId: r.room_id,
    roomNumber: r.room_number,
    floor: r.floor,
    roomTypeCode: r.room_type_code,
    hkStatus: r.hk_status,
    foStatus: r.fo_status,
    nextArrivalEta: r.next_arrival_eta,
    queueEnteredAt: r.queue_entered_at,
    vipLevel: r.vip_level,
    ...(hasExtended
      ? {
          isOoo: r.is_ooo === 1,
          dirtySince: r.dirty_since ?? null,
          oooSince: r.ooo_since ?? null,
          oooReason: r.ooo_reason ?? null,
          hkReportedOccupancy: r.hk_reported_occupancy ?? null,
          hkReportedPersons: r.hk_reported_persons ?? null,
          hkReportedAt: r.hk_reported_at ?? null,
        }
      : {}),
  }));
}

export function updateRoomHkStatus(
  db: DatabaseSync,
  params: {
    readonly roomId: number;
    readonly hkStatus: string;
    readonly actorUserId: number;
    readonly reason?: string;
  }
): { readonly roomId: number; readonly roomNumber: string; readonly previousHkStatus: HkStatus; readonly hkStatus: HkStatus } {
  assertValidHkStatus(params.hkStatus);
  const nextStatus: HkStatus = params.hkStatus;

  return withTransaction(db, () => {
    const room = db
      .prepare(`SELECT id, room_number, hk_status, is_active FROM rooms WHERE id = ?`)
      .get(params.roomId) as
      | { id: number; room_number: string; hk_status: HkStatus; is_active: number }
      | undefined;

    if (!room) throw new Error(`ROOM_NOT_FOUND: chambre ${params.roomId} introuvable.`);
    if (room.is_active !== 1) throw new Error(`ROOM_INACTIVE: chambre ${room.room_number} inactive.`);

    const propertyId = resolveRoomPropertyId(db, room.id);
    if (hasColumn(db, 'rooms', 'dirty_since')) {
      const nextDirtySince =
        nextStatus === 'DIRTY' ? nowAlgiersIso() : nextStatus === 'CLEAN' || nextStatus === 'INSPECTED' ? null : undefined;
      if (nextDirtySince !== undefined) {
        db.prepare(`UPDATE rooms SET hk_status = ?, dirty_since = ? WHERE id = ?`).run(
          nextStatus,
          nextDirtySince,
          room.id
        );
      } else {
        db.prepare(`UPDATE rooms SET hk_status = ? WHERE id = ?`).run(nextStatus, room.id);
      }
    } else {
      db.prepare(`UPDATE rooms SET hk_status = ? WHERE id = ?`).run(nextStatus, room.id);
    }

    insertAuditLog(db, {
      propertyId,
      entityType: 'rooms',
      entityId: room.id,
      action: 'HK_STATUS_UPDATE',
      userId: params.actorUserId,
      payload: {
        roomNumber: room.room_number,
        previousHkStatus: room.hk_status,
        hkStatus: nextStatus,
        reason: params.reason ?? null,
      },
    });

    return {
      roomId: room.id,
      roomNumber: room.room_number,
      previousHkStatus: room.hk_status,
      hkStatus: nextStatus,
    };
  });
}

export function listRoomBlocks(
  db: DatabaseSync,
  filters?: { readonly propertyId?: number; readonly roomId?: number; readonly startDate?: string; readonly endDate?: string }
): RoomBlockRecord[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters?.propertyId !== undefined && hasColumn(db, 'room_blocks_ooo', 'property_id')) {
    conditions.push(`property_id = ?`);
    params.push(filters.propertyId);
  }
  if (filters?.roomId !== undefined) {
    conditions.push(`room_id = ?`);
    params.push(filters.roomId);
  }
  if (filters?.startDate) {
    assertValidYmd(filters.startDate, 'startDate');
    conditions.push(`end_date >= ?`);
    params.push(filters.startDate);
  }
  if (filters?.endDate) {
    assertValidYmd(filters.endDate, 'endDate');
    conditions.push(`start_date <= ?`);
    params.push(filters.endDate);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT id, room_id, block_type, start_date, end_date, reason
       FROM room_blocks_ooo
       ${whereClause}
       ORDER BY start_date ASC, id ASC`
    )
    .all(...params) as Array<{
    id: number;
    room_id: number;
    block_type: BlockType;
    start_date: string;
    end_date: string;
    reason: string;
  }>;

  return rows.map((b) => ({
    id: b.id,
    roomId: b.room_id,
    blockType: b.block_type,
    startDate: b.start_date,
    endDate: b.end_date,
    reason: b.reason,
  }));
}

export function updateRoomBlock(
  db: DatabaseSync,
  input: {
    readonly blockId: number;
    readonly blockType?: BlockType;
    readonly startDate?: string;
    readonly endDate?: string;
    readonly reason?: string;
    readonly actorUserId: number;
  }
): RoomBlockRecord {
  return withTransaction(db, () => {
    const existing = db
      .prepare(`SELECT id, room_id, block_type, start_date, end_date, reason FROM room_blocks_ooo WHERE id = ?`)
      .get(input.blockId) as
      | { id: number; room_id: number; block_type: BlockType; start_date: string; end_date: string; reason: string }
      | undefined;

    if (!existing) throw new Error(`ROOM_BLOCK_NOT_FOUND: blocage ${input.blockId} introuvable.`);

    const blockType = input.blockType ?? existing.block_type;
    const startDate = input.startDate ?? existing.start_date;
    const endDate = input.endDate ?? existing.end_date;
    const reason = (input.reason ?? existing.reason).trim();

    if (blockType !== 'OOO' && blockType !== 'OOS') {
      throw new Error('INVALID_BLOCK_TYPE: blockType doit etre OOO ou OOS.');
    }
    assertValidYmd(startDate, 'startDate');
    assertValidYmd(endDate, 'endDate');
    if (endDate < startDate) throw new Error('INVALID_DATE_RANGE: endDate doit etre >= startDate.');
    if (!reason) throw new Error('INVALID_REASON: motif obligatoire pour OOO/OOS.');

    if (blockType === 'OOO') {
      const conflict = db
        .prepare(
          `SELECT stay_date FROM reservation_nights
           WHERE room_id = ? AND status IN ('RESERVED', 'IN_HOUSE')
             AND stay_date >= ? AND stay_date <= ? LIMIT 1`
        )
        .get(existing.room_id, startDate, endDate) as { stay_date: string } | undefined;
      if (conflict) {
        throw new Error(
          `OOO_CONFLICT_WITH_RESERVATION: impossible de poser OOO (chambre reservee/occupee le ${conflict.stay_date}).`
        );
      }
    }

    db.prepare(
      `UPDATE room_blocks_ooo SET block_type = ?, start_date = ?, end_date = ?, reason = ? WHERE id = ?`
    ).run(blockType, startDate, endDate, reason, existing.id);

    insertAuditLog(db, {
      propertyId: resolveRoomPropertyId(db, existing.room_id),
      entityType: 'room_blocks_ooo',
      entityId: existing.id,
      action: 'ROOM_BLOCK_UPDATE',
      userId: input.actorUserId,
      payload: { roomId: existing.room_id, blockType, startDate, endDate, reason },
    });

    return { id: existing.id, roomId: existing.room_id, blockType, startDate, endDate, reason };
  });
}
