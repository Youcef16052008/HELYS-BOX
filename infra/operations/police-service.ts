import type { DatabaseSync } from 'node:sqlite';
import { evaluatePoliceCompleteness } from '../../core/operations/police-form.ts';
import type {
  PoliceGuestFields,
  PoliceIdDocType,
  PoliceRecord,
} from '../../core/operations/police-form.ts';
import { hasColumn, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';

const EXTRA_POLICE_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['birth_date', 'TEXT'],
  ['birth_place', 'TEXT'],
  ['id_issue_date', 'TEXT'],
  ['id_issue_place', 'TEXT'],
  ['father_name', 'TEXT'],
  ['mother_name', 'TEXT'],
  ['profession', 'TEXT'],
  ['address', 'TEXT'],
  ['coming_from', 'TEXT'],
  ['going_to', 'TEXT'],
];

const VALID_ID_TYPES = new Set<PoliceIdDocType>(['CNI', 'PASSPORT', 'PERMIS']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Ajoute de manière idempotente les colonnes réglementaires de fiche de police sur `profiles`.
 */
export function ensurePoliceProfileColumns(db: DatabaseSync): void {
  for (const [col, def] of EXTRA_POLICE_COLUMNS) {
    if (!hasColumn(db, 'profiles', col)) {
      db.exec(`ALTER TABLE profiles ADD COLUMN ${col} ${def}`);
    }
  }
}

interface RawPoliceRow {
  property_id: number;
  hotel_name: string;
  hotel_wilaya: string | null;
  hotel_city: string | null;
  hotel_address: string | null;
  hotel_rc: string | null;
  reservation_id: number;
  confirmation_no: string;
  status: string;
  arrival_date: string;
  departure_date: string;
  room_number: string | null;
  room_type_code: string;
  adults: number;
  children: number;
  profile_id: number;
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

function mapRawRowToPoliceRecord(row: RawPoliceRow): PoliceRecord {
  const idDocType: PoliceIdDocType | null =
    row.id_doc_type && VALID_ID_TYPES.has(row.id_doc_type as PoliceIdDocType)
      ? (row.id_doc_type as PoliceIdDocType)
      : null;

  const guest: PoliceGuestFields = {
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

  const completeness = evaluatePoliceCompleteness(guest);

  return {
    propertyId: row.property_id,
    hotelName: row.hotel_name,
    hotelWilaya: row.hotel_wilaya ?? '',
    hotelCity: row.hotel_city ?? '',
    hotelAddress: row.hotel_address ?? '',
    hotelRc: row.hotel_rc ?? '',
    reservationId: row.reservation_id,
    confirmationNo: row.confirmation_no,
    status: row.status,
    arrivalDate: row.arrival_date,
    departureDate: row.departure_date,
    roomNumber: row.room_number,
    roomTypeCode: row.room_type_code,
    adults: row.adults,
    children: row.children,
    profileId: row.profile_id,
    guest,
    ...completeness,
  };
}

const BASE_POLICE_SELECT = `
  SELECT r.property_id,
         COALESCE(prop.name, hs.hotel_name) AS hotel_name,
         prop.wilaya AS hotel_wilaya,
         prop.city AS hotel_city,
         prop.address AS hotel_address,
         prop.rc AS hotel_rc,
         r.id AS reservation_id,
         r.confirmation_no,
         r.status,
         r.arrival_date,
         r.departure_date,
         rm.room_number,
         rt.code AS room_type_code,
         r.adults,
         r.children,
         p.id AS profile_id,
         p.last_name,
         p.first_name,
         p.birth_date,
         p.birth_place,
         p.nationality,
         p.id_doc_type,
         p.id_doc_number,
         p.id_issue_date,
         p.id_issue_place,
         p.father_name,
         p.mother_name,
         p.profession,
         p.address,
         p.coming_from,
         p.going_to,
         p.phone
  FROM reservations r
  JOIN profiles p ON p.id = r.guest_profile_id
  JOIN room_types rt ON rt.id = r.room_type_id
  LEFT JOIN rooms rm ON rm.id = r.room_id
  LEFT JOIN properties prop ON prop.id = r.property_id
  LEFT JOIN hotel_state hs ON hs.id = 1
`;

export function getReservationPoliceRecord(
  db: DatabaseSync,
  reservationId: number,
  propertyId: number
): PoliceRecord {
  ensurePoliceProfileColumns(db);
  const row = db
    .prepare(`${BASE_POLICE_SELECT} WHERE r.id = ? AND r.property_id = ?`)
    .get(reservationId, propertyId) as RawPoliceRow | undefined;

  if (!row) {
    throw new Error(
      `RESERVATION_NOT_FOUND: reservation #${reservationId} introuvable sur l etablissement #${propertyId}.`
    );
  }
  return mapRawRowToPoliceRecord(row);
}

export function listPropertyPoliceRegister(
  db: DatabaseSync,
  propertyId: number,
  options?: { readonly date?: string }
): PoliceRecord[] {
  ensurePoliceProfileColumns(db);
  const date = options?.date?.trim();
  if (date && !ISO_DATE_RE.test(date)) {
    throw new Error('INVALID_DATE: format YYYY-MM-DD attendu pour le registre de police.');
  }

  const rows = (
    date
      ? db
          .prepare(
            `${BASE_POLICE_SELECT}
             WHERE r.property_id = ?
               AND r.status NOT IN ('CANCELLED', 'NO_SHOW')
               AND (r.arrival_date = ? OR (r.arrival_date <= ? AND r.departure_date > ?))
             ORDER BY r.arrival_date DESC, COALESCE(rm.room_number, 'ZZZ') ASC, r.id ASC`
          )
          .all(propertyId, date, date, date)
      : db
          .prepare(
            `${BASE_POLICE_SELECT}
             WHERE r.property_id = ?
               AND r.status IN ('CONFIRMED', 'OPTION_HOLD', 'CHECKED_IN')
             ORDER BY CASE r.status WHEN 'CHECKED_IN' THEN 0 ELSE 1 END,
                      r.arrival_date ASC,
                      COALESCE(rm.room_number, 'ZZZ') ASC`
          )
          .all(propertyId)
  ) as unknown as RawPoliceRow[];

  return rows.map(mapRawRowToPoliceRecord);
}

export interface UpdatePoliceGuestInput {
  readonly reservationId: number;
  readonly propertyId: number;
  readonly actorUserId: number;
  readonly lastName?: string;
  readonly firstName?: string | null;
  readonly birthDate?: string | null;
  readonly birthPlace?: string | null;
  readonly nationality?: string | null;
  readonly idDocType?: string | null;
  readonly idDocNumber?: string | null;
  readonly idIssueDate?: string | null;
  readonly idIssuePlace?: string | null;
  readonly fatherName?: string | null;
  readonly motherName?: string | null;
  readonly profession?: string | null;
  readonly address?: string | null;
  readonly comingFrom?: string | null;
  readonly goingTo?: string | null;
  readonly phone?: string | null;
}

function cleanOptionalText(val: unknown, maxLen = 120): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  const s = String(val).trim();
  if (s.length === 0) return null;
  if (s.length > maxLen) {
    throw new Error(`INVALID_FIELD_LENGTH: champ trop long (max ${maxLen} caracteres).`);
  }
  return s;
}

function assertRealIsoDate(s: string, fieldLabel: string): void {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`INVALID_DATE: ${fieldLabel} est une date calendrier impossible (${s}).`);
  }
}

function cleanOptionalIsoDate(val: unknown, fieldLabel: string): string | null | undefined {
  const s = cleanOptionalText(val, 20);
  if (s === undefined || s === null) return s;
  if (!ISO_DATE_RE.test(s)) {
    throw new Error(`INVALID_DATE: ${fieldLabel} doit respecter le format YYYY-MM-DD.`);
  }
  assertRealIsoDate(s, fieldLabel);
  return s;
}

export function updateReservationPoliceGuest(
  db: DatabaseSync,
  input: UpdatePoliceGuestInput
): PoliceRecord {
  const current = getReservationPoliceRecord(db, input.reservationId, input.propertyId);

  const nextLastName =
    input.lastName !== undefined ? String(input.lastName).trim() : current.guest.lastName;
  if (nextLastName.length < 1 || nextLastName.length > 120) {
    throw new Error('INVALID_LAST_NAME: le nom du client est obligatoire.');
  }

  let nextIdDocType: PoliceIdDocType | null = current.guest.idDocType;
  if (input.idDocType !== undefined) {
    if (input.idDocType === null || String(input.idDocType).trim() === '') {
      nextIdDocType = null;
    } else {
      const upper = String(input.idDocType).trim().toUpperCase();
      if (!VALID_ID_TYPES.has(upper as PoliceIdDocType)) {
        throw new Error('INVALID_ID_DOC_TYPE: type de piece autorise : CNI, PASSPORT ou PERMIS.');
      }
      nextIdDocType = upper as PoliceIdDocType;
    }
  }

  const nextValues = {
    lastName: nextLastName,
    firstName: cleanOptionalText(input.firstName, 120) ?? (input.firstName === undefined ? current.guest.firstName : null),
    birthDate: cleanOptionalIsoDate(input.birthDate, 'birthDate') ?? (input.birthDate === undefined ? current.guest.birthDate : null),
    birthPlace: cleanOptionalText(input.birthPlace, 120) ?? (input.birthPlace === undefined ? current.guest.birthPlace : null),
    nationality: cleanOptionalText(input.nationality, 80) ?? (input.nationality === undefined ? current.guest.nationality : null),
    idDocType: nextIdDocType,
    idDocNumber: cleanOptionalText(input.idDocNumber, 64) ?? (input.idDocNumber === undefined ? current.guest.idDocNumber : null),
    idIssueDate: cleanOptionalIsoDate(input.idIssueDate, 'idIssueDate') ?? (input.idIssueDate === undefined ? current.guest.idIssueDate : null),
    idIssuePlace: cleanOptionalText(input.idIssuePlace, 120) ?? (input.idIssuePlace === undefined ? current.guest.idIssuePlace : null),
    fatherName: cleanOptionalText(input.fatherName, 120) ?? (input.fatherName === undefined ? current.guest.fatherName : null),
    motherName: cleanOptionalText(input.motherName, 120) ?? (input.motherName === undefined ? current.guest.motherName : null),
    profession: cleanOptionalText(input.profession, 120) ?? (input.profession === undefined ? current.guest.profession : null),
    address: cleanOptionalText(input.address, 200) ?? (input.address === undefined ? current.guest.address : null),
    comingFrom: cleanOptionalText(input.comingFrom, 120) ?? (input.comingFrom === undefined ? current.guest.comingFrom : null),
    goingTo: cleanOptionalText(input.goingTo, 120) ?? (input.goingTo === undefined ? current.guest.goingTo : null),
    phone: cleanOptionalText(input.phone, 40) ?? (input.phone === undefined ? current.guest.phone : null),
  };

  // HB-042: naissance/délivrance dans le futur ou délivrance antérieure à la
  // naissance rendent la fiche juridique inexploitable.
  const today = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayIso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  if (nextValues.birthDate && nextValues.birthDate > todayIso) {
    throw new Error(`INVALID_DATE: date de naissance dans le futur (${nextValues.birthDate}).`);
  }
  if (nextValues.idIssueDate && nextValues.idIssueDate > todayIso) {
    throw new Error(`INVALID_DATE: date de délivrance dans le futur (${nextValues.idIssueDate}).`);
  }
  if (nextValues.birthDate && nextValues.idIssueDate && nextValues.idIssueDate < nextValues.birthDate) {
    throw new Error(
      `INVALID_DATE_ORDER: la date de délivrance (${nextValues.idIssueDate}) précède la naissance (${nextValues.birthDate}).`
    );
  }

  withTransaction(db, () => {
    db.prepare(
      `UPDATE profiles
       SET last_name = ?, first_name = ?, birth_date = ?, birth_place = ?,
           nationality = ?, id_doc_type = ?, id_doc_number = ?,
           id_issue_date = ?, id_issue_place = ?, father_name = ?, mother_name = ?,
           profession = ?, address = ?, coming_from = ?, going_to = ?, phone = ?
       WHERE id = ?`
    ).run(
      nextValues.lastName,
      nextValues.firstName,
      nextValues.birthDate,
      nextValues.birthPlace,
      nextValues.nationality,
      nextValues.idDocType,
      nextValues.idDocNumber,
      nextValues.idIssueDate,
      nextValues.idIssuePlace,
      nextValues.fatherName,
      nextValues.motherName,
      nextValues.profession,
      nextValues.address,
      nextValues.comingFrom,
      nextValues.goingTo,
      nextValues.phone,
      current.profileId
    );

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'police_form',
      entityId: input.reservationId,
      action: 'POLICE_PROFILE_UPDATED',
      userId: input.actorUserId,
      payload: {
        profileId: current.profileId,
        confirmationNo: current.confirmationNo,
        idDocType: nextValues.idDocType,
        hasIdDocNumber: Boolean(nextValues.idDocNumber),
        hasNationality: Boolean(nextValues.nationality),
        hasBirthDate: Boolean(nextValues.birthDate),
      },
    });
  });

  return getReservationPoliceRecord(db, input.reservationId, input.propertyId);
}
