import type { DatabaseSync } from 'node:sqlite';
import {
  assertCanCancelCheckIn,
  assertCanRoomMove,
  nowAlgiersIso,
  syncRoomStateForEvent,
} from '../../core/operations/fsm.ts';
import type {
  CancelCheckInInput,
  CancelCheckInResult,
  FoStatus,
  HkStatus,
  ReservationStatus,
  RoomMoveInput,
  RoomMoveResult,
  RoomOperationalState,
} from '../../core/operations/types.ts';
import {
  getCurrentBusinessDate,
  hasColumn,
  insertAuditLog,
  resolveReservationPropertyId,
  resolveRoomPropertyId,
  withTransaction,
} from '../inventory/db-tx.ts';

/**
 * Annulation de Check-in (Cancel C/I) :
 * - Autorisée uniquement si arrival_date = current_business_date
 * - Strictement bloquée s'il existe la moindre ligne dans ledger_entries sur le folio
 * - Repasse réservation -> CONFIRMED, chambre -> VACANT + statut ménage retour obligatoire
 */
export function cancelCheckIn(
  db: DatabaseSync,
  input: CancelCheckInInput
): CancelCheckInResult {
  const reason = input.reason.trim();
  if (!reason) throw new Error('INVALID_REASON: motif obligatoire pour Cancel C/I.');

  return withTransaction(db, () => {
    const propertyId = resolveReservationPropertyId(db, input.reservationId);
    const businessDate = getCurrentBusinessDate(db, propertyId);
    const res = db
      .prepare(
        `SELECT r.id, r.confirmation_no, r.status, r.arrival_date, r.room_id, f.id AS folio_id
         FROM reservations r
         LEFT JOIN folios f ON f.reservation_id = r.id
         WHERE r.id = ?`
      )
      .get(input.reservationId) as
      | {
          id: number;
          confirmation_no: string;
          status: ReservationStatus;
          arrival_date: string;
          room_id: number | null;
          folio_id: number | null;
        }
      | undefined;

    if (!res) throw new Error(`RESERVATION_NOT_FOUND: reservation ${input.reservationId} introuvable.`);
    if (res.room_id === null) {
      throw new Error('CANCEL_CI_NO_ROOM: aucune chambre assignee sur cette reservation.');
    }

    const ledgerRow =
      res.folio_id !== null
        ? (db
            .prepare(
              `SELECT COUNT(*) AS cnt
               FROM ledger_entries le
               JOIN folio_windows fw ON fw.id = le.folio_window_id
               WHERE fw.folio_id = ?`
            )
            .get(res.folio_id) as { cnt: number })
        : { cnt: 0 };

    assertCanCancelCheckIn({
      status: res.status,
      arrivalDate: res.arrival_date,
      businessDate,
      ledgerEntryCount: ledgerRow.cnt,
      returnHkStatus: input.returnHkStatus,
    });

    const syncedRoom = syncRoomStateForEvent('CANCEL_CHECK_IN', input.returnHkStatus);

    db.prepare(
      `UPDATE reservations SET status = 'CONFIRMED', checked_in_at = NULL WHERE id = ?`
    ).run(res.id);

    db.prepare(
      `UPDATE reservation_nights SET status = 'RESERVED'
       WHERE reservation_id = ? AND status = 'IN_HOUSE'`
    ).run(res.id);

    if (hasColumn(db, 'rooms', 'dirty_since')) {
      const dirtySince = syncedRoom.hkStatus === 'DIRTY' ? nowAlgiersIso() : null;
      db.prepare(`UPDATE rooms SET fo_status = ?, hk_status = ?, dirty_since = ? WHERE id = ?`).run(
        syncedRoom.foStatus,
        syncedRoom.hkStatus!,
        dirtySince,
        res.room_id
      );
    } else {
      db.prepare(`UPDATE rooms SET fo_status = ?, hk_status = ? WHERE id = ?`).run(
        syncedRoom.foStatus,
        syncedRoom.hkStatus!,
        res.room_id
      );
    }

    insertAuditLog(db, {
      propertyId,
      entityType: 'reservations',
      entityId: res.id,
      action: 'CANCEL_CHECK_IN',
      userId: input.actorUserId,
      payload: {
        confirmationNo: res.confirmation_no,
        roomId: res.room_id,
        returnHkStatus: input.returnHkStatus,
        reason,
      },
    });

    return {
      reservationId: res.id,
      confirmationNo: res.confirmation_no,
      status: 'CONFIRMED',
      roomId: res.room_id,
      roomFoStatus: 'VACANT',
      roomHkStatus: input.returnHkStatus,
    };
  });
}

/**
 * Changement de chambre (Room Move) :
 * - Uniquement sur réservation CHECKED_IN
 * - Vérifie disponibilité de la chambre cible sur toutes les nuits restantes (stay_date >= current_business_date)
 *   et absence de blocage OOO
 * - Bascule reservation_nights + reservations.room_id atomiquement
 * - Nouvelle chambre -> OCCUPIED, ancienne chambre -> VACANT + statut ménage retour (CLEAN/PICKUP/DIRTY)
 */
export function roomMove(db: DatabaseSync, input: RoomMoveInput): RoomMoveResult {
  const reason = input.reason.trim();
  if (!reason) throw new Error('INVALID_REASON: motif obligatoire pour Room Move.');

  return withTransaction(db, () => {
    const propertyId = resolveReservationPropertyId(db, input.reservationId);
    const businessDate = getCurrentBusinessDate(db, propertyId);
    const hasDnm = hasColumn(db, 'reservations', 'do_not_move');
    const hasLock = hasColumn(db, 'reservations', 'is_room_locked');
    const res = db
      .prepare(
        `SELECT id, confirmation_no, status, room_id, room_type_id, rtc_room_type_id
                ${hasDnm ? ', do_not_move' : ''}
                ${hasLock ? ', is_room_locked' : ''}
         FROM reservations WHERE id = ?`
      )
      .get(input.reservationId) as
      | {
          id: number;
          confirmation_no: string;
          status: ReservationStatus;
          room_id: number | null;
          room_type_id: number;
          rtc_room_type_id: number;
          do_not_move?: number;
          is_room_locked?: number;
        }
      | undefined;

    if (!res) throw new Error(`RESERVATION_NOT_FOUND: reservation ${input.reservationId} introuvable.`);

    const targetPropId = resolveRoomPropertyId(db, input.toRoomId);
    if (targetPropId !== propertyId) {
      throw new Error(`CROSS_PROPERTY_ROOM: chambre cible #${input.toRoomId} hors etablissement #${propertyId}.`);
    }

    const remainingRows = db
      .prepare(
        `SELECT stay_date FROM reservation_nights
         WHERE reservation_id = ?
           AND stay_date >= ?
           AND status IN ('IN_HOUSE', 'RESERVED')
         ORDER BY stay_date ASC`
      )
      .all(res.id, businessDate) as Array<{ stay_date: string }>;
    const remainingDates = remainingRows.map((r) => r.stay_date);

    const first = remainingDates[0] ?? businessDate;
    const last = remainingDates[remainingDates.length - 1] ?? businessDate;

    const rawTarget = db
      .prepare(
        `SELECT r.id, r.room_number, r.room_type_id, r.fo_status, r.hk_status, r.is_active,
                EXISTS (
                  SELECT 1 FROM room_blocks_ooo b
                  WHERE b.room_id = r.id AND b.block_type = 'OOO'
                    AND b.end_date >= ? AND b.start_date <= ?
                ) AS is_ooo
         FROM rooms r WHERE r.id = ?`
      )
      .get(first, last, input.toRoomId) as
      | {
          id: number;
          room_number: string;
          room_type_id: number;
          fo_status: FoStatus;
          hk_status: HkStatus;
          is_active: number;
          is_ooo: number;
        }
      | undefined;

    const targetRoom: RoomOperationalState | null = rawTarget
      ? {
          id: rawTarget.id,
          roomNumber: rawTarget.room_number,
          roomTypeId: rawTarget.room_type_id,
          foStatus: rawTarget.fo_status,
          hkStatus: rawTarget.hk_status,
          isActive: rawTarget.is_active === 1,
          isOoo: rawTarget.is_ooo === 1,
        }
      : null;

    const nightConflict =
      remainingDates.length > 0
        ? (db
            .prepare(
              `SELECT id FROM reservation_nights
               WHERE room_id = ?
                 AND reservation_id != ?
                 AND status IN ('RESERVED', 'IN_HOUSE')
                 AND stay_date >= ? AND stay_date <= ?
               LIMIT 1`
            )
            .get(input.toRoomId, res.id, first, last) as { id: number } | undefined)
        : undefined;

    assertCanRoomMove({
      status: res.status,
      currentRoomId: res.room_id,
      targetRoom,
      returnHkStatus: input.returnHkStatus,
      hasNightConflict: Boolean(nightConflict),
      remainingNightsCount: remainingDates.length,
      doNotMove: res.do_not_move === 1 || res.is_room_locked === 1,
    });

    const fromRoomId = res.room_id!;
    const oldRoomSync = syncRoomStateForEvent('ROOM_MOVE_OLD', input.returnHkStatus);
    const newRoomSync = syncRoomStateForEvent('ROOM_MOVE_NEW');

    // Preserve rtc_room_type_id while updating physical room_id and room_type_id
    db.prepare(`UPDATE reservations SET room_id = ?, room_type_id = ? WHERE id = ?`).run(
      targetRoom!.id,
      targetRoom!.roomTypeId,
      res.id
    );

    db.prepare(
      `UPDATE reservation_nights
       SET room_id = ?, room_type_id = ?
       WHERE reservation_id = ?
         AND stay_date >= ?
         AND status IN ('IN_HOUSE', 'RESERVED')`
    ).run(targetRoom!.id, targetRoom!.roomTypeId, res.id, businessDate);

    if (hasColumn(db, 'rooms', 'dirty_since')) {
      const dirtySince = oldRoomSync.hkStatus === 'DIRTY' ? nowAlgiersIso() : null;
      db.prepare(`UPDATE rooms SET fo_status = ?, hk_status = ?, dirty_since = ? WHERE id = ?`).run(
        oldRoomSync.foStatus,
        oldRoomSync.hkStatus!,
        dirtySince,
        fromRoomId
      );
    } else {
      db.prepare(`UPDATE rooms SET fo_status = ?, hk_status = ? WHERE id = ?`).run(
        oldRoomSync.foStatus,
        oldRoomSync.hkStatus!,
        fromRoomId
      );
    }
    db.prepare(`UPDATE rooms SET fo_status = ? WHERE id = ?`).run(
      newRoomSync.foStatus,
      targetRoom!.id
    );

    insertAuditLog(db, {
      propertyId,
      entityType: 'reservations',
      entityId: res.id,
      action: 'ROOM_MOVE',
      userId: input.actorUserId,
      payload: {
        confirmationNo: res.confirmation_no,
        fromRoomId,
        fromRoomHkStatus: input.returnHkStatus,
        toRoomId: targetRoom!.id,
        toRoomNumber: targetRoom!.roomNumber,
        movedStayDates: remainingDates,
        reason,
      },
    });

    return {
      reservationId: res.id,
      confirmationNo: res.confirmation_no,
      fromRoomId,
      fromRoomHkStatus: input.returnHkStatus,
      toRoomId: targetRoom!.id,
      toRoomNumber: targetRoom!.roomNumber,
      movedStayDates: remainingDates,
    };
  });
}
