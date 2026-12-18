import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import type { CreateReservationInput, ReservationSummaryResult } from '../../core/inventory/types.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { hasColumn, insertAuditLog, resolveReservationPropertyId, withTransaction } from '../inventory/db-tx.ts';

export interface OptionHoldInput extends CreateReservationInput {
  /** ISO-8601 expiration timestamp (e.g. 2026-06-15T18:00:00+01:00). */
  readonly holdExpiresAt: string;
}

export interface OptionHoldResult extends Omit<ReservationSummaryResult, 'status'> {
  readonly status: 'OPTION_HOLD';
  readonly holdExpiresAt: string;
}

/**
 * Crée une réservation en statut `OPTION_HOLD` avec date/heure d'expiration (`hold_expires_at`).
 * Bloque l'inventaire jusqu'à confirmation ou libération automatique à expiration.
 */
export function createOptionHoldReservation(
  db: DatabaseSync,
  input: OptionHoldInput
): OptionHoldResult {
  const expiresAt = input.holdExpiresAt?.trim();
  if (!expiresAt || Number.isNaN(Date.parse(expiresAt))) {
    throw new Error('INVALID_HOLD_EXPIRES_AT: date/heure d expiration ISO obligatoire pour OPTION_HOLD.');
  }

  return withTransaction(db, () => {
    const base = createReservation(db, input);
    if (!hasColumn(db, 'reservations', 'hold_expires_at')) {
      throw new Error('SCHEMA_MISSING_OPTION_HOLD: migration Tranche 2 requise pour OPTION_HOLD.');
    }

    db.prepare(
      `UPDATE reservations SET status = 'OPTION_HOLD', hold_expires_at = ? WHERE id = ?`
    ).run(expiresAt, base.id);

    const propertyId = resolveReservationPropertyId(db, base.id);
    insertAuditLog(db, {
      propertyId,
      entityType: 'reservations',
      entityId: base.id,
      action: 'OPTION_HOLD_CREATE',
      userId: input.createdByUserId,
      payload: {
        confirmationNo: base.confirmationNo,
        holdExpiresAt: expiresAt,
      },
    });

    return {
      ...base,
      status: 'OPTION_HOLD',
      holdExpiresAt: expiresAt,
    };
  });
}

/**
 * Libère atomiquement toutes les options expirées (`status = 'OPTION_HOLD' AND hold_expires_at <= now`)
 * d'un établissement et rend immédiatement l'inventaire vendable.
 */
export function releaseExpiredOptionHolds(
  db: DatabaseSync,
  params: { readonly propertyId?: number; readonly actorUserId: number; readonly now?: Date }
): { readonly releasedCount: number; readonly reservationIds: readonly number[] } {
  if (!hasColumn(db, 'reservations', 'hold_expires_at')) {
    return { releasedCount: 0, reservationIds: [] };
  }

  const nowIso = nowAlgiersIso(params.now);
  const nowMs = Date.parse(nowIso);

  return withTransaction(db, () => {
    const useProp = params.propertyId !== undefined && hasColumn(db, 'reservations', 'property_id');
    const candidates = (
      useProp
        ? db
            .prepare(
              `SELECT id, property_id, confirmation_no, hold_expires_at
               FROM reservations
               WHERE property_id = ? AND status = 'OPTION_HOLD' AND hold_expires_at IS NOT NULL`
            )
            .all(params.propertyId!)
        : db
            .prepare(
              `SELECT id, 1 AS property_id, confirmation_no, hold_expires_at
               FROM reservations
               WHERE status = 'OPTION_HOLD' AND hold_expires_at IS NOT NULL`
            )
            .all()
    ) as Array<{ id: number; property_id: number; confirmation_no: string; hold_expires_at: string }>;

    const expired = candidates.filter((c) => {
      const ts = Date.parse(c.hold_expires_at);
      return !Number.isNaN(ts) && ts <= nowMs;
    });

    const releasedIds: number[] = [];
    for (const row of expired) {
      db.prepare(
        `UPDATE reservations SET status = 'CANCELLED', cancel_reason = 'OPTION_HOLD_EXPIRED' WHERE id = ?`
      ).run(row.id);
      db.prepare(
        `UPDATE reservation_nights SET status = 'CANCELLED' WHERE reservation_id = ? AND status = 'RESERVED'`
      ).run(row.id);
      insertAuditLog(db, {
        propertyId: row.property_id,
        entityType: 'reservations',
        entityId: row.id,
        action: 'OPTION_HOLD_EXPIRED',
        userId: params.actorUserId,
        payload: {
          confirmationNo: row.confirmation_no,
          holdExpiresAt: row.hold_expires_at,
          releasedAt: nowIso,
        },
      });
      releasedIds.push(row.id);
    }

    return { releasedCount: releasedIds.length, reservationIds: releasedIds };
  });
}

export function setReservationDoNotMove(
  db: DatabaseSync,
  params: { readonly reservationId: number; readonly doNotMove: boolean; readonly actorUserId: number }
): { readonly reservationId: number; readonly doNotMove: boolean } {
  return withTransaction(db, () => {
    const existing = db
      .prepare(`SELECT id, confirmation_no FROM reservations WHERE id = ?`)
      .get(params.reservationId) as { id: number; confirmation_no: string } | undefined;
    if (!existing) throw new Error(`RESERVATION_NOT_FOUND: reservation ${params.reservationId} introuvable.`);

    const flag = params.doNotMove ? 1 : 0;
    const hasDnm = hasColumn(db, 'reservations', 'do_not_move');
    const hasLock = hasColumn(db, 'reservations', 'is_room_locked');
    if (hasDnm && hasLock) {
      db.prepare(`UPDATE reservations SET do_not_move = ?, is_room_locked = ? WHERE id = ?`).run(
        flag,
        flag,
        existing.id
      );
    } else if (hasLock) {
      db.prepare(`UPDATE reservations SET is_room_locked = ? WHERE id = ?`).run(flag, existing.id);
    }

    const propertyId = resolveReservationPropertyId(db, existing.id);
    insertAuditLog(db, {
      propertyId,
      entityType: 'reservations',
      entityId: existing.id,
      action: 'DO_NOT_MOVE_UPDATE',
      userId: params.actorUserId,
      payload: { confirmationNo: existing.confirmation_no, doNotMove: params.doNotMove },
    });

    return { reservationId: existing.id, doNotMove: params.doNotMove };
  });
}
