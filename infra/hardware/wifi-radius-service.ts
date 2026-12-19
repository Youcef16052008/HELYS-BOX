import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';

export interface WifiGuestVoucher {
  readonly id: number;
  readonly reservationId: number;
  readonly roomNumber: string;
  readonly username: string;
  readonly password: string;
  readonly status: 'ACTIVE' | 'REVOKED';
  readonly issuedAt: string;
  readonly revokedAt: string | null;
}

/**
 * Génère un identifiant/code Wi-Fi unique par chambre/séjour au Check-in
 * (imprimable sur reçu ESC/POS 80 mm) et stocke dans `wifi_guest_vouchers`.
 */
export function issueWifiVoucherForCheckIn(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly reservationId: number;
    readonly roomNumber: string;
    readonly now?: Date;
  }
): WifiGuestVoucher {
  const existing = db
    .prepare(
      `SELECT id, reservation_id, room_number, username, password, status, issued_at, revoked_at
       FROM wifi_guest_vouchers
       WHERE property_id = ? AND reservation_id = ? AND status = 'ACTIVE'
       LIMIT 1`
    )
    .get(input.propertyId, input.reservationId) as
    | {
        id: number;
        reservation_id: number;
        room_number: string;
        username: string;
        password: string;
        status: 'ACTIVE' | 'REVOKED';
        issued_at: string;
        revoked_at: string | null;
      }
    | undefined;

  if (existing) {
    return {
      id: existing.id,
      reservationId: existing.reservation_id,
      roomNumber: existing.room_number,
      username: existing.username,
      password: existing.password,
      status: existing.status,
      issuedAt: existing.issued_at,
      revokedAt: existing.revoked_at,
    };
  }

  const suffix = randomBytes(2).toString('hex').toUpperCase();
  const username = `CH${input.roomNumber}-${suffix}`;
  const password = randomBytes(4).toString('hex').toUpperCase();
  const issuedAt = nowAlgiersIso(input.now);

  const ins = db
    .prepare(
      `INSERT INTO wifi_guest_vouchers (property_id, reservation_id, room_number, username, password, status, issued_at)
       VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)`
    )
    .run(input.propertyId, input.reservationId, input.roomNumber, username, password, issuedAt);

  return {
    id: Number(ins.lastInsertRowid),
    reservationId: input.reservationId,
    roomNumber: input.roomNumber,
    username,
    password,
    status: 'ACTIVE',
    issuedAt,
    revokedAt: null,
  };
}

/** Révoque immédiatement le compte Wi-Fi d'un séjour au Check-out (`GO`). */
export function revokeWifiVoucherForCheckOut(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly reservationId: number;
    readonly now?: Date;
  }
): number {
  const res = db
    .prepare(
      `UPDATE wifi_guest_vouchers
       SET status = 'REVOKED', revoked_at = ?
       WHERE property_id = ? AND reservation_id = ? AND status = 'ACTIVE'`
    )
    .run(nowAlgiersIso(input.now), input.propertyId, input.reservationId);
  return Number(res.changes);
}
