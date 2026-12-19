import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { evaluatePoliceCompleteness } from '../../core/operations/police-form.ts';
import type {
  PoliceGuestFields,
  PoliceIdDocType,
} from '../../core/operations/police-form.ts';
import type { UserRole } from '../../core/operations/types.ts';
import { isPropertyFlagActive } from '../fiscal/property-flags-service.ts';
import { hasColumn, hasTable, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { ensurePoliceProfileColumns } from './police-service.ts';

export type OccupantRole = 'PRIMARY' | 'SPOUSE' | 'COMPANION' | 'CHILD';

const VALID_OCCUPANT_ROLES = new Set<OccupantRole>(['PRIMARY', 'SPOUSE', 'COMPANION', 'CHILD']);
const VALID_ID_TYPES = new Set<PoliceIdDocType>(['CNI', 'PASSPORT', 'PERMIS']);

export interface ReservationOccupantView {
  readonly id: number;
  readonly propertyId: number;
  readonly reservationId: number;
  readonly profileId: number;
  readonly occupantRole: OccupantRole;
  readonly lastName: string;
  readonly firstName: string | null;
  readonly nationality: string | null;
  readonly birthDate: string | null;
  readonly birthPlace: string | null;
  readonly idDocType: PoliceIdDocType | null;
  readonly idDocNumber: string | null;
  readonly phone: string | null;
  readonly isForeign: boolean;
  readonly declaredAt: string | null;
  readonly isComplete: boolean;
  readonly missingLabels: readonly string[];
}

export function isForeignNationality(nationality: string | null | undefined): boolean {
  const nat = (nationality ?? '').trim().toUpperCase();
  if (!nat) return false;
  return nat !== 'DZ' && nat !== 'DZA' && nat !== 'ALGERIENNE' && nat !== 'ALGÉRIENNE';
}

export function ensurePrimaryOccupant(
  db: DatabaseSync,
  reservationId: number,
  propertyId: number
): void {
  if (!hasTable(db, 'reservation_occupants')) return;
  const res = db
    .prepare(`SELECT id, guest_profile_id, created_at FROM reservations WHERE id = ? AND property_id = ?`)
    .get(reservationId, propertyId) as
    | { id: number; guest_profile_id: number; created_at: string | null }
    | undefined;
  if (!res) return;
  db.prepare(
    `INSERT OR IGNORE INTO reservation_occupants (
       property_id, reservation_id, profile_id, occupant_role, created_at
     )
     VALUES (?, ?, ?, 'PRIMARY', ?)`
  ).run(propertyId, res.id, res.guest_profile_id, res.created_at ?? nowAlgiersIso());
}

interface RawOccupantRow {
  id: number;
  property_id: number;
  reservation_id: number;
  profile_id: number;
  occupant_role: string;
  declared_at: string | null;
  last_name: string;
  first_name: string | null;
  birth_date: string | null;
  birth_place: string | null;
  nationality: string | null;
  id_doc_type: string | null;
  id_doc_number: string | null;
  id_issue_date: string | null;
  id_issue_place: string | null;
  father_name: string | null;
  mother_name: string | null;
  profession: string | null;
  address: string | null;
  coming_from: string | null;
  going_to: string | null;
  phone: string | null;
}

function toGuestFields(row: RawOccupantRow): PoliceGuestFields {
  const idDocType: PoliceIdDocType | null =
    row.id_doc_type && VALID_ID_TYPES.has(row.id_doc_type as PoliceIdDocType)
      ? (row.id_doc_type as PoliceIdDocType)
      : null;
  return {
    lastName: row.last_name,
    firstName: row.first_name,
    birthDate: row.birth_date,
    birthPlace: row.birth_place,
    nationality: row.nationality,
    idDocType,
    idDocNumber: row.id_doc_number,
    idIssueDate: row.id_issue_date,
    idIssuePlace: row.id_issue_place,
    fatherName: row.father_name,
    motherName: row.mother_name,
    profession: row.profession,
    address: row.address,
    comingFrom: row.coming_from,
    goingTo: row.going_to,
    phone: row.phone,
  };
}

export function listReservationOccupants(
  db: DatabaseSync,
  reservationId: number,
  propertyId: number
): ReservationOccupantView[] {
  ensurePoliceProfileColumns(db);
  const exists = db
    .prepare(`SELECT id FROM reservations WHERE id = ? AND property_id = ?`)
    .get(reservationId, propertyId);
  if (!exists) {
    throw new Error(`RESERVATION_NOT_FOUND: reservation #${reservationId} introuvable.`);
  }
  ensurePrimaryOccupant(db, reservationId, propertyId);

  const rows = db
    .prepare(
      `SELECT ro.id, ro.property_id, ro.reservation_id, ro.profile_id, ro.occupant_role, ro.declared_at,
              p.last_name, p.first_name, p.birth_date, p.birth_place, p.nationality,
              p.id_doc_type, p.id_doc_number, p.id_issue_date, p.id_issue_place,
              p.father_name, p.mother_name, p.profession, p.address, p.coming_from, p.going_to, p.phone
       FROM reservation_occupants ro
       JOIN profiles p ON p.id = ro.profile_id
       WHERE ro.reservation_id = ? AND ro.property_id = ?
       ORDER BY CASE ro.occupant_role
                  WHEN 'PRIMARY' THEN 0
                  WHEN 'SPOUSE' THEN 1
                  WHEN 'COMPANION' THEN 2
                  ELSE 3
                END, ro.id ASC`
    )
    .all(reservationId, propertyId) as unknown as RawOccupantRow[];

  return rows.map((row) => {
    const guest = toGuestFields(row);
    const comp = evaluatePoliceCompleteness(guest);
    return {
      id: row.id,
      propertyId: row.property_id,
      reservationId: row.reservation_id,
      profileId: row.profile_id,
      occupantRole: (VALID_OCCUPANT_ROLES.has(row.occupant_role as OccupantRole)
        ? row.occupant_role
        : 'COMPANION') as OccupantRole,
      lastName: row.last_name,
      firstName: row.first_name,
      nationality: row.nationality,
      birthDate: row.birth_date,
      birthPlace: row.birth_place,
      idDocType: guest.idDocType,
      idDocNumber: row.id_doc_number,
      phone: row.phone,
      isForeign: isForeignNationality(row.nationality),
      declaredAt: row.declared_at,
      isComplete: comp.isComplete,
      missingLabels: comp.missingLabels,
    };
  });
}

export interface AddReservationOccupantInput {
  readonly propertyId: number;
  readonly reservationId: number;
  readonly actorUserId: number;
  readonly profileId?: number;
  readonly occupantRole: OccupantRole;
  readonly lastName?: string;
  readonly firstName?: string | null;
  readonly nationality?: string | null;
  readonly birthDate?: string | null;
  readonly birthPlace?: string | null;
  readonly idDocType?: string | null;
  readonly idDocNumber?: string | null;
  readonly phone?: string | null;
}

export function addReservationOccupant(
  db: DatabaseSync,
  input: AddReservationOccupantInput
): ReservationOccupantView[] {
  ensurePoliceProfileColumns(db);
  if (!VALID_OCCUPANT_ROLES.has(input.occupantRole) || input.occupantRole === 'PRIMARY') {
    throw new Error('INVALID_OCCUPANT_ROLE: role accompagnant attendu (SPOUSE, COMPANION ou CHILD).');
  }

  return withTransaction(db, () => {
    const res = db
      .prepare(`SELECT id FROM reservations WHERE id = ? AND property_id = ?`)
      .get(input.reservationId, input.propertyId);
    if (!res) {
      throw new Error(`RESERVATION_NOT_FOUND: reservation #${input.reservationId} introuvable.`);
    }
    ensurePrimaryOccupant(db, input.reservationId, input.propertyId);

    let profileId = input.profileId;
    if (profileId !== undefined) {
      const hasProfProp = hasColumn(db, 'profiles', 'property_id');
      const p = hasProfProp
        ? db
            .prepare(`SELECT id FROM profiles WHERE id = ? AND property_id = ?`)
            .get(profileId, input.propertyId)
        : db.prepare(`SELECT id FROM profiles WHERE id = ?`).get(profileId);
      if (!p) throw new Error(`PROFILE_NOT_FOUND: profil #${profileId} introuvable.`);
    } else {
      const lastName = (input.lastName ?? '').trim();
      if (!lastName) {
        throw new Error('INVALID_LAST_NAME: le nom de l accompagnant est obligatoire.');
      }
      const rawDocType = (input.idDocType ?? '').trim().toUpperCase();
      const idDocType = VALID_ID_TYPES.has(rawDocType as PoliceIdDocType) ? rawDocType : null;
      const hasProfProp = hasColumn(db, 'profiles', 'property_id');
      const ins = hasProfProp
        ? db
            .prepare(
              `INSERT INTO profiles (
                 property_id, profile_type, last_name, first_name, nationality,
                 birth_date, birth_place, id_doc_type, id_doc_number, phone
               )
               VALUES (?, 'INDIVIDUAL', ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              input.propertyId,
              lastName,
              input.firstName?.trim() || null,
              input.nationality?.trim() || null,
              input.birthDate?.trim() || null,
              input.birthPlace?.trim() || null,
              idDocType,
              input.idDocNumber?.trim() || null,
              input.phone?.trim() || null
            )
        : db
            .prepare(
              `INSERT INTO profiles (
                 profile_type, last_name, first_name, nationality,
                 birth_date, birth_place, id_doc_type, id_doc_number, phone
               )
               VALUES ('INDIVIDUAL', ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              lastName,
              input.firstName?.trim() || null,
              input.nationality?.trim() || null,
              input.birthDate?.trim() || null,
              input.birthPlace?.trim() || null,
              idDocType,
              input.idDocNumber?.trim() || null,
              input.phone?.trim() || null
            );
      profileId = Number(ins.lastInsertRowid);
    }

    db.prepare(
      `INSERT INTO reservation_occupants (
         property_id, reservation_id, profile_id, occupant_role, created_at
       )
       VALUES (?, ?, ?, ?, ?)`
    ).run(input.propertyId, input.reservationId, profileId, input.occupantRole, nowAlgiersIso());

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'reservation_occupants',
      entityId: input.reservationId,
      action: 'OCCUPANT_ADDED',
      userId: input.actorUserId,
      payload: { profileId, occupantRole: input.occupantRole },
    });

    return listReservationOccupants(db, input.reservationId, input.propertyId);
  });
}

export function deleteReservationOccupant(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly reservationId: number;
    readonly occupantId: number;
    readonly actorUserId: number;
  }
): ReservationOccupantView[] {
  return withTransaction(db, () => {
    const row = db
      .prepare(
        `SELECT id, occupant_role, profile_id
         FROM reservation_occupants
         WHERE id = ? AND reservation_id = ? AND property_id = ?`
      )
      .get(input.occupantId, input.reservationId, input.propertyId) as
      | { id: number; occupant_role: string; profile_id: number }
      | undefined;

    if (!row) {
      throw new Error(`OCCUPANT_NOT_FOUND: occupant #${input.occupantId} introuvable.`);
    }
    if (row.occupant_role === 'PRIMARY') {
      throw new Error('CANNOT_DELETE_PRIMARY_OCCUPANT: impossible de supprimer le titulaire principal.');
    }

    db.prepare(`DELETE FROM reservation_occupants WHERE id = ?`).run(row.id);

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'reservation_occupants',
      entityId: input.reservationId,
      action: 'OCCUPANT_REMOVED',
      userId: input.actorUserId,
      payload: { occupantId: row.id, profileId: row.profile_id, occupantRole: row.occupant_role },
    });

    return listReservationOccupants(db, input.reservationId, input.propertyId);
  });
}

export function detectForeignOccupantNationality(
  db: DatabaseSync,
  reservationId: number,
  primaryNationality: string | null | undefined
): string | null {
  if (isForeignNationality(primaryNationality)) return primaryNationality!.trim();
  if (!hasTable(db, 'reservation_occupants')) return null;

  const rows = db
    .prepare(
      `SELECT p.nationality
       FROM reservation_occupants ro
       JOIN profiles p ON p.id = ro.profile_id
       WHERE ro.reservation_id = ? AND p.nationality IS NOT NULL`
    )
    .all(reservationId) as Array<{ nationality: string | null }>;

  for (const r of rows) {
    if (isForeignNationality(r.nationality)) return r.nationality!.trim();
  }
  return null;
}

/**
 * Contrôle check-in si le flag `strict_companion_police` est actif :
 * bloque avec `COMPANIONS_INCOMPLETE` si occupants déclarés < adultes,
 * sauf débrayage explicite par `MANAGER` ou `ADMIN`.
 */
export function enforceStrictCompanionPoliceGate(
  db: DatabaseSync,
  params: {
    readonly propertyId: number;
    readonly reservationId: number;
    readonly adults: number;
    readonly actorRole?: UserRole;
    readonly bypassByManager?: boolean;
  }
): void {
  if (!hasTable(db, 'reservation_occupants')) return;
  if (!isPropertyFlagActive(db, params.propertyId, 'strict_companion_police')) return;

  ensurePrimaryOccupant(db, params.reservationId, params.propertyId);
  const cnt = db
    .prepare(`SELECT COUNT(*) AS cnt FROM reservation_occupants WHERE reservation_id = ?`)
    .get(params.reservationId) as { cnt: number };

  if (cnt.cnt < params.adults) {
    const canBypass =
      params.bypassByManager && (params.actorRole === 'MANAGER' || params.actorRole === 'ADMIN');
    if (!canBypass) {
      throw new Error(
        `COMPANIONS_INCOMPLETE: ${cnt.cnt} occupant(s) declare(s) pour ${params.adults} adulte(s). Ajouter les accompagnants dans la fiche de police 24h.`
      );
    }
  }
}

export {
  listOccupantPoliceRecordsForReservation,
  listPropertyOccupantPoliceRegister,
} from './occupants-register-service.ts';
