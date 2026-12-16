import type { DatabaseSync } from 'node:sqlite';
import {
  assertValidYmd,
  computeNightlyAvailability,
  enumerateInclusiveDates,
  enumerateStayDates,
} from '../../core/inventory/availability-and-pricing.ts';
import type {
  ActiveNightRecord,
  BlockType,
  CreateRoomBlockInput,
  InventoryRoomRecord,
  InventoryRoomTypeRecord,
  NightlyAvailabilityRow,
  RoomBlockRecord,
} from '../../core/inventory/types.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { hasColumn, insertAuditLog, resolveRoomPropertyId, withTransaction } from './db-tx.ts';

export interface NightlyAvailabilityQuery {
  readonly propertyId?: number;
  readonly startDate: string;
  readonly endDate: string;
  readonly roomTypeId?: number;
  readonly excludeReservationId?: number;
}

export interface AvailablePhysicalRoomsQuery {
  readonly propertyId?: number;
  readonly roomTypeId: number;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly isDayUse?: boolean;
  readonly excludeReservationId?: number;
}

export interface AvailableRoomItem {
  readonly id: number;
  readonly roomNumber: string;
  readonly floor: string;
  readonly hkStatus: string;
  readonly foStatus: string;
  readonly hasOosBlock: boolean;
}

export function getNightlyAvailability(
  db: DatabaseSync,
  query: NightlyAvailabilityQuery
): NightlyAvailabilityRow[] {
  const dates = enumerateInclusiveDates(query.startDate, query.endDate);
  const useProp = query.propertyId !== undefined && hasColumn(db, 'room_types', 'property_id');

  const rtWhere: string[] = [];
  const rtParams: Array<number> = [];
  if (query.roomTypeId !== undefined) {
    rtWhere.push(`id = ?`);
    rtParams.push(query.roomTypeId);
  }
  if (useProp) {
    rtWhere.push(`property_id = ?`);
    rtParams.push(query.propertyId!);
  }
  const roomTypes = db
    .prepare(
      `SELECT id, code, name, base_rate_minor FROM room_types ${
        rtWhere.length > 0 ? `WHERE ${rtWhere.join(' AND ')}` : ''
      } ORDER BY id ASC`
    )
    .all(...rtParams) as Array<{ id: number; code: string; name: string; base_rate_minor: number }>;

  const mappedRoomTypes: InventoryRoomTypeRecord[] = roomTypes.map((rt) => ({
    id: rt.id,
    code: rt.code,
    name: rt.name,
    baseRateMinor: rt.base_rate_minor,
  }));

  const rmWhere: string[] = ['is_active = 1'];
  const rmParams: Array<number> = [];
  if (query.roomTypeId !== undefined) {
    rmWhere.push(`room_type_id = ?`);
    rmParams.push(query.roomTypeId);
  }
  if (useProp && hasColumn(db, 'rooms', 'property_id')) {
    rmWhere.push(`property_id = ?`);
    rmParams.push(query.propertyId!);
  }
  const rooms = db
    .prepare(`SELECT id, room_number, room_type_id, is_active FROM rooms WHERE ${rmWhere.join(' AND ')}`)
    .all(...rmParams) as Array<{ id: number; room_number: string; room_type_id: number; is_active: number }>;

  const mappedRooms: InventoryRoomRecord[] = rooms.map((r) => ({
    id: r.id,
    roomNumber: r.room_number,
    roomTypeId: r.room_type_id,
    isActive: r.is_active === 1,
  }));

  const blockPropFilter = useProp && hasColumn(db, 'room_blocks_ooo', 'property_id');
  const blocks = (
    (blockPropFilter
      ? db
          .prepare(
            `SELECT id, room_id, block_type, start_date, end_date, reason
             FROM room_blocks_ooo
             WHERE property_id = ? AND end_date >= ? AND start_date <= ?`
          )
          .all(query.propertyId!, query.startDate, query.endDate)
      : db
          .prepare(
            `SELECT id, room_id, block_type, start_date, end_date, reason
             FROM room_blocks_ooo
             WHERE end_date >= ? AND start_date <= ?`
          )
          .all(query.startDate, query.endDate)) as Array<{
      id: number;
      room_id: number;
      block_type: BlockType;
      start_date: string;
      end_date: string;
      reason: string;
    }>
  ).map<RoomBlockRecord>((b) => ({
    id: b.id,
    roomId: b.room_id,
    blockType: b.block_type,
    startDate: b.start_date,
    endDate: b.end_date,
    reason: b.reason,
  }));

  const nightPropFilter = useProp && hasColumn(db, 'reservation_nights', 'property_id');
  const activeNights = (
    (nightPropFilter
      ? db
          .prepare(
            `SELECT reservation_id, stay_date, room_type_id, room_id, status
             FROM reservation_nights
             WHERE property_id = ? AND status IN ('RESERVED', 'IN_HOUSE')
               AND stay_date >= ? AND stay_date <= ?`
          )
          .all(query.propertyId!, query.startDate, query.endDate)
      : db
          .prepare(
            `SELECT reservation_id, stay_date, room_type_id, room_id, status
             FROM reservation_nights
             WHERE status IN ('RESERVED', 'IN_HOUSE')
               AND stay_date >= ? AND stay_date <= ?`
          )
          .all(query.startDate, query.endDate)) as Array<{
      reservation_id: number;
      stay_date: string;
      room_type_id: number;
      room_id: number | null;
      status: 'RESERVED' | 'IN_HOUSE';
    }>
  ).map<ActiveNightRecord>((n) => ({
    reservationId: n.reservation_id,
    stayDate: n.stay_date,
    roomTypeId: n.room_type_id,
    roomId: n.room_id,
    status: n.status,
  }));

  return computeNightlyAvailability({
    dates,
    roomTypes: mappedRoomTypes,
    rooms: mappedRooms,
    blocks,
    activeNights,
    excludeReservationId: query.excludeReservationId,
  });
}

export function listAvailablePhysicalRooms(
  db: DatabaseSync,
  query: AvailablePhysicalRoomsQuery
): AvailableRoomItem[] {
  const stayDates = enumerateStayDates(query.arrivalDate, query.departureDate, query.isDayUse ?? false);
  const firstNight = stayDates[0];
  const lastNight = stayDates[stayDates.length - 1];
  const excludeId = query.excludeReservationId ?? -1;

  const rows = db
    .prepare(
      `SELECT r.id, r.room_number, COALESCE(r.floor, '') AS floor, r.hk_status, r.fo_status,
              EXISTS (
                SELECT 1 FROM room_blocks_ooo oos
                WHERE oos.room_id = r.id
                  AND oos.block_type = 'OOS'
                  AND oos.end_date >= ? AND oos.start_date <= ?
              ) AS has_oos_block
       FROM rooms r
       WHERE r.room_type_id = ?
         AND r.is_active = 1
         AND NOT EXISTS (
           SELECT 1 FROM room_blocks_ooo ooo
           WHERE ooo.room_id = r.id
             AND ooo.block_type = 'OOO'
             AND ooo.end_date >= ? AND ooo.start_date <= ?
         )
         AND NOT EXISTS (
           SELECT 1 FROM reservation_nights rn
           WHERE rn.room_id = r.id
             AND rn.status IN ('RESERVED', 'IN_HOUSE')
             AND rn.reservation_id != ?
             AND rn.stay_date >= ? AND rn.stay_date <= ?
         )
       ORDER BY r.room_number ASC`
    )
    .all(
      firstNight,
      lastNight,
      query.roomTypeId,
      firstNight,
      lastNight,
      excludeId,
      firstNight,
      lastNight
    ) as Array<{
    id: number;
    room_number: string;
    floor: string;
    hk_status: string;
    fo_status: string;
    has_oos_block: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    roomNumber: r.room_number,
    floor: r.floor,
    hkStatus: r.hk_status,
    foStatus: r.fo_status,
    hasOosBlock: r.has_oos_block === 1,
  }));
}

export function createRoomBlock(db: DatabaseSync, input: CreateRoomBlockInput): RoomBlockRecord {
  if (input.blockType !== 'OOO' && input.blockType !== 'OOS') {
    throw new Error(`INVALID_BLOCK_TYPE: blockType doit etre OOO ou OOS.`);
  }
  assertValidYmd(input.startDate, 'startDate');
  assertValidYmd(input.endDate, 'endDate');
  if (input.endDate < input.startDate) {
    throw new Error('INVALID_DATE_RANGE: endDate doit etre >= startDate.');
  }
  const reason = input.reason.trim();
  if (!reason) {
    throw new Error('INVALID_REASON: motif obligatoire pour un blocage OOO/OOS.');
  }

  return withTransaction(db, () => {
    const room = db
      .prepare(`SELECT id, room_number, is_active FROM rooms WHERE id = ?`)
      .get(input.roomId) as { id: number; room_number: string; is_active: number } | undefined;

    if (!room) throw new Error(`ROOM_NOT_FOUND: chambre ${input.roomId} introuvable.`);
    if (room.is_active !== 1) throw new Error(`ROOM_INACTIVE: chambre ${room.room_number} inactive.`);

    if (input.blockType === 'OOO') {
      const conflict = db
        .prepare(
          `SELECT rn.reservation_id, rn.stay_date, r.confirmation_no
           FROM reservation_nights rn
           JOIN reservations r ON r.id = rn.reservation_id
           WHERE rn.room_id = ?
             AND rn.status IN ('RESERVED', 'IN_HOUSE')
             AND rn.stay_date >= ? AND rn.stay_date <= ?
           LIMIT 1`
        )
        .get(input.roomId, input.startDate, input.endDate) as
        | { reservation_id: number; stay_date: string; confirmation_no: string }
        | undefined;

      if (conflict) {
        throw new Error(
          `OOO_CONFLICT_WITH_RESERVATION: chambre ${room.room_number} occupee/pre-assignee (${conflict.confirmation_no}) le ${conflict.stay_date}.`
        );
      }
    }

    const propertyId = input.propertyId ?? resolveRoomPropertyId(db, input.roomId);
    const hasPropCol = hasColumn(db, 'room_blocks_ooo', 'property_id');
    const res = hasPropCol
      ? db
          .prepare(
            `INSERT INTO room_blocks_ooo (property_id, room_id, block_type, start_date, end_date, reason, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(propertyId, input.roomId, input.blockType, input.startDate, input.endDate, reason, input.createdByUserId)
      : db
          .prepare(
            `INSERT INTO room_blocks_ooo (room_id, block_type, start_date, end_date, reason, created_by)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(input.roomId, input.blockType, input.startDate, input.endDate, reason, input.createdByUserId);

    const blockId = Number(res.lastInsertRowid);
    if (input.blockType === 'OOO' && hasColumn(db, 'rooms', 'ooo_since')) {
      db.prepare(`UPDATE rooms SET ooo_since = ?, ooo_reason = ? WHERE id = ?`).run(
        nowAlgiersIso(),
        reason,
        input.roomId
      );
    }

    insertAuditLog(db, {
      propertyId,
      entityType: 'room_blocks_ooo',
      entityId: blockId,
      action: 'ROOM_BLOCK_CREATE',
      userId: input.createdByUserId,
      payload: {
        roomId: input.roomId,
        roomNumber: room.room_number,
        blockType: input.blockType,
        startDate: input.startDate,
        endDate: input.endDate,
        reason,
      },
    });

    return {
      id: blockId,
      roomId: input.roomId,
      blockType: input.blockType,
      startDate: input.startDate,
      endDate: input.endDate,
      reason,
    };
  });
}

export function removeRoomBlock(
  db: DatabaseSync,
  params: { readonly blockId: number; readonly actorUserId: number }
): {
  readonly removed: boolean;
  readonly blockId: number;
  readonly roomId: number;
  readonly roomHkStatus: 'PICKUP' | null;
} {
  return withTransaction(db, () => {
    const existing = db
      .prepare(`SELECT id, room_id, block_type, start_date, end_date, reason FROM room_blocks_ooo WHERE id = ?`)
      .get(params.blockId) as
      | { id: number; room_id: number; block_type: BlockType; start_date: string; end_date: string; reason: string }
      | undefined;

    if (!existing) {
      throw new Error(`ROOM_BLOCK_NOT_FOUND: blocage ${params.blockId} introuvable.`);
    }

    const propertyId = resolveRoomPropertyId(db, existing.room_id);
    db.prepare(`DELETE FROM room_blocks_ooo WHERE id = ?`).run(params.blockId);

    let transitionedHkStatus: 'PICKUP' | null = null;
    if (existing.block_type === 'OOO') {
      const remainingOoo = db
        .prepare(`SELECT COUNT(*) AS cnt FROM room_blocks_ooo WHERE room_id = ? AND block_type = 'OOO'`)
        .get(existing.room_id) as { cnt: number };

      if (remainingOoo.cnt === 0) {
        if (hasColumn(db, 'rooms', 'ooo_since')) {
          db.prepare(`UPDATE rooms SET hk_status = 'PICKUP', ooo_since = NULL, ooo_reason = NULL WHERE id = ?`).run(
            existing.room_id
          );
        } else {
          db.prepare(`UPDATE rooms SET hk_status = 'PICKUP' WHERE id = ?`).run(existing.room_id);
        }
        transitionedHkStatus = 'PICKUP';
      }
    }

    insertAuditLog(db, {
      propertyId,
      entityType: 'room_blocks_ooo',
      entityId: params.blockId,
      action: transitionedHkStatus ? 'ROOM_OOO_REPAIRED_TO_PICKUP' : 'ROOM_BLOCK_DELETE',
      userId: params.actorUserId,
      payload: {
        roomId: existing.room_id,
        blockType: existing.block_type,
        startDate: existing.start_date,
        endDate: existing.end_date,
        reason: existing.reason,
        roomHkStatus: transitionedHkStatus,
      },
    });

    return {
      removed: true,
      blockId: params.blockId,
      roomId: existing.room_id,
      roomHkStatus: transitionedHkStatus,
    };
  });
}
