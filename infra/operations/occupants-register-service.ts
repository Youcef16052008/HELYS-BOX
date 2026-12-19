import type { DatabaseSync } from 'node:sqlite';
import { evaluatePoliceCompleteness } from '../../core/operations/police-form.ts';
import type {
  PoliceGuestFields,
  PoliceIdDocType,
  PoliceRecord,
} from '../../core/operations/police-form.ts';
import { ensurePoliceProfileColumns } from './police-service.ts';
import { ensurePrimaryOccupant } from './occupants-service.ts';

const VALID_ID_TYPES = new Set<PoliceIdDocType>(['CNI', 'PASSPORT', 'PERMIS']);

interface RawOccupantRegisterRow {
  profile_id: number;
  occupant_role: string;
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

function toGuestFields(row: RawOccupantRegisterRow): PoliceGuestFields {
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

export function listOccupantPoliceRecordsForReservation(
  db: DatabaseSync,
  reservationId: number,
  propertyId: number
): PoliceRecord[] {
  ensurePoliceProfileColumns(db);
  ensurePrimaryOccupant(db, reservationId, propertyId);

  const meta = db
    .prepare(
      `SELECT r.property_id, COALESCE(prop.name, hs.hotel_name) AS hotel_name,
              prop.wilaya AS hotel_wilaya, prop.city AS hotel_city,
              prop.address AS hotel_address, prop.rc AS hotel_rc,
              r.id AS reservation_id, r.confirmation_no, r.status,
              r.arrival_date, r.departure_date, rm.room_number, rt.code AS room_type_code,
              r.adults, r.children
       FROM reservations r
       JOIN room_types rt ON rt.id = r.room_type_id
       LEFT JOIN rooms rm ON rm.id = r.room_id
       LEFT JOIN properties prop ON prop.id = r.property_id
       LEFT JOIN hotel_state hs ON hs.id = 1
       WHERE r.id = ? AND r.property_id = ?`
    )
    .get(reservationId, propertyId) as
    | {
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
      }
    | undefined;

  if (!meta) {
    throw new Error(`RESERVATION_NOT_FOUND: reservation #${reservationId} introuvable.`);
  }

  const rows = db
    .prepare(
      `SELECT ro.profile_id, ro.occupant_role,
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
    .all(reservationId, propertyId) as unknown as RawOccupantRegisterRow[];

  return rows.map((row) => {
    const guest = toGuestFields(row);
    const comp = evaluatePoliceCompleteness(guest);
    return {
      propertyId: meta.property_id,
      hotelName: meta.hotel_name,
      hotelWilaya: meta.hotel_wilaya ?? '',
      hotelCity: meta.hotel_city ?? '',
      hotelAddress: meta.hotel_address ?? '',
      hotelRc: meta.hotel_rc ?? '',
      reservationId: meta.reservation_id,
      confirmationNo: meta.confirmation_no,
      status: meta.status,
      arrivalDate: meta.arrival_date,
      departureDate: meta.departure_date,
      roomNumber: meta.room_number,
      roomTypeCode: meta.room_type_code,
      adults: meta.adults,
      children: meta.children,
      profileId: row.profile_id,
      occupantRole: row.occupant_role,
      guest,
      ...comp,
    };
  });
}

export function listPropertyOccupantPoliceRegister(
  db: DatabaseSync,
  propertyId: number,
  options?: { readonly date?: string }
): PoliceRecord[] {
  const date = options?.date?.trim();
  const resIds = (
    date
      ? db
          .prepare(
            `SELECT r.id FROM reservations r
             WHERE r.property_id = ?
               AND r.status NOT IN ('CANCELLED', 'NO_SHOW')
               AND (r.arrival_date = ? OR (r.arrival_date <= ? AND r.departure_date > ?))
             ORDER BY r.arrival_date DESC, r.id ASC`
          )
          .all(propertyId, date, date, date)
      : db
          .prepare(
            `SELECT r.id FROM reservations r
             WHERE r.property_id = ?
               AND r.status IN ('CONFIRMED', 'OPTION_HOLD', 'CHECKED_IN')
             ORDER BY CASE r.status WHEN 'CHECKED_IN' THEN 0 ELSE 1 END, r.arrival_date ASC, r.id ASC`
          )
          .all(propertyId)
  ) as Array<{ id: number }>;

  const out: PoliceRecord[] = [];
  for (const r of resIds) {
    out.push(...listOccupantPoliceRecordsForReservation(db, r.id, propertyId));
  }
  return out;
}
