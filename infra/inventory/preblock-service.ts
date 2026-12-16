import type { DatabaseSync } from 'node:sqlite';
import { validateMovePreblockEligibility } from '../../core/inventory/availability-and-pricing.ts';
import type {
  ActiveNightRecord,
  BlockType,
  InventoryRoomRecord,
  ReservationStatus,
  RoomBlockRecord,
} from '../../core/inventory/types.ts';
import { insertAuditLog, withTransaction } from './db-tx.ts';

export function cancelReservation(
  db: DatabaseSync,
  params: { readonly reservationId: number; readonly reason: string; readonly actorUserId: number }
): { readonly reservationId: number; readonly status: 'CANCELLED'; readonly releasedNights: number } {
  const reason = params.reason.trim();
  if (!reason) throw new Error('INVALID_REASON: motif obligatoire pour annuler une reservation.');

  return withTransaction(db, () => {
    const existing = db
      .prepare(`SELECT id, status, confirmation_no FROM reservations WHERE id = ?`)
      .get(params.reservationId) as
      | { id: number; status: ReservationStatus; confirmation_no: string }
      | undefined;

    if (!existing) throw new Error(`RESERVATION_NOT_FOUND: reservation ${params.reservationId} introuvable.`);
    if (existing.status !== 'CONFIRMED') {
      throw new Error(
        `CANNOT_CANCEL_STATUS: seule une reservation CONFIRMED peut etre annulee (${existing.status}).`
      );
    }

    db.prepare(`UPDATE reservations SET status = 'CANCELLED', cancel_reason = ? WHERE id = ?`).run(
      reason,
      existing.id
    );
    const nightsUpdate = db
      .prepare(
        `UPDATE reservation_nights SET status = 'CANCELLED'
         WHERE reservation_id = ? AND status IN ('RESERVED', 'IN_HOUSE')`
      )
      .run(existing.id);

    insertAuditLog(db, {
      entityType: 'reservations',
      entityId: existing.id,
      action: 'RESERVATION_CANCEL',
      userId: params.actorUserId,
      payload: { confirmationNo: existing.confirmation_no, reason },
    });

    return {
      reservationId: existing.id,
      status: 'CANCELLED',
      releasedNights: Number(nightsUpdate.changes),
    };
  });
}

/**
 * Exécute de façon atomique la pré-assignation ou le déplacement `MOVE_PREBLOCK`
 * (compatible directement avec la proposition émise par `hotel-adapter.ts`).
 */
export function movePreblock(
  db: DatabaseSync,
  params: {
    readonly reservationId: number;
    readonly toRoomId: number;
    readonly actorUserId: number;
    readonly reason?: string;
  }
): {
  readonly reservationId: number;
  readonly confirmationNo: string;
  readonly fromRoomId: number | null;
  readonly toRoomId: number;
  readonly stayDates: readonly string[];
} {
  return withTransaction(db, () => {
    const res = db
      .prepare(
        `SELECT id, confirmation_no, status, room_type_id, room_id, is_room_locked
         FROM reservations WHERE id = ?`
      )
      .get(params.reservationId) as
      | {
          id: number;
          confirmation_no: string;
          status: ReservationStatus;
          room_type_id: number;
          room_id: number | null;
          is_room_locked: number;
        }
      | undefined;

    if (!res) throw new Error(`RESERVATION_NOT_FOUND: reservation ${params.reservationId} introuvable.`);

    const stayRows = db
      .prepare(
        `SELECT stay_date FROM reservation_nights
         WHERE reservation_id = ? AND status = 'RESERVED'
         ORDER BY stay_date ASC`
      )
      .all(res.id) as Array<{ stay_date: string }>;
    const stayDates = stayRows.map((r) => r.stay_date);

    const rawTarget = db
      .prepare(`SELECT id, room_number, room_type_id, is_active FROM rooms WHERE id = ?`)
      .get(params.toRoomId) as
      | { id: number; room_number: string; room_type_id: number; is_active: number }
      | undefined;

    const targetRoom: InventoryRoomRecord | null = rawTarget
      ? {
          id: rawTarget.id,
          roomNumber: rawTarget.room_number,
          roomTypeId: rawTarget.room_type_id,
          isActive: rawTarget.is_active === 1,
        }
      : null;

    const first = stayDates[0] ?? '9999-12-31';
    const last = stayDates[stayDates.length - 1] ?? '0000-01-01';

    const targetOooBlocks = (
      db
        .prepare(
          `SELECT id, room_id, block_type, start_date, end_date, reason
           FROM room_blocks_ooo
           WHERE room_id = ? AND block_type = 'OOO' AND end_date >= ? AND start_date <= ?`
        )
        .all(params.toRoomId, first, last) as Array<{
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

    const targetNights = (
      db
        .prepare(
          `SELECT reservation_id, stay_date, room_type_id, room_id, status
           FROM reservation_nights
           WHERE room_id = ? AND status IN ('RESERVED', 'IN_HOUSE')
             AND stay_date >= ? AND stay_date <= ?`
        )
        .all(params.toRoomId, first, last) as Array<{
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

    const validation = validateMovePreblockEligibility({
      reservationId: res.id,
      reservationStatus: res.status,
      isRoomLocked: res.is_room_locked === 1,
      reservationRoomTypeId: res.room_type_id,
      currentRoomId: res.room_id,
      targetRoom,
      stayDates,
      targetRoomOooBlocks: targetOooBlocks,
      targetRoomActiveNights: targetNights,
    });

    if (!validation.ok) {
      throw new Error(`${validation.errorCode}: ${validation.message}`);
    }

    db.prepare(`UPDATE reservations SET room_id = ? WHERE id = ?`).run(params.toRoomId, res.id);
    db.prepare(
      `UPDATE reservation_nights SET room_id = ? WHERE reservation_id = ? AND status = 'RESERVED'`
    ).run(params.toRoomId, res.id);

    insertAuditLog(db, {
      entityType: 'reservations',
      entityId: res.id,
      action: 'MOVE_PREBLOCK',
      userId: params.actorUserId,
      payload: {
        confirmationNo: res.confirmation_no,
        fromRoomId: res.room_id,
        toRoomId: params.toRoomId,
        stayDates,
        reason: params.reason ?? 'PREBLOCK_OPTIMIZATION',
      },
    });

    return {
      reservationId: res.id,
      confirmationNo: res.confirmation_no,
      fromRoomId: res.room_id,
      toRoomId: params.toRoomId,
      stayDates,
    };
  });
}
