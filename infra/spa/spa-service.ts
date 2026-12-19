import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import type { UserRole } from '../../core/ledger/types.ts';
import { withTransaction } from '../inventory/db-tx.ts';
import { postCharge } from '../ledger/folio-service.ts';

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Réservation Spa / Piscine avec garde-fous stricts :
 * - `GENDER_SLOT_VIOLATION` (409) si le genre du client contredit la plage horaire
 * - `THERAPIST_GENDER_MISMATCH` (409) si le praticien est du sexe opposé
 * - `CAPACITY_EXCEEDED` (409) si la jauge instantanée du bassin/cabine est dépassée
 * - Imputation optionnelle vers un folio chambre `IN_HOUSE` (via `postCharge`).
 */
export function createSpaBooking(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly facilityId: number;
    readonly treatmentId?: number | null;
    readonly therapistId?: number | null;
    readonly reservationId?: number | null;
    readonly guestProfileId?: number | null;
    readonly guestGender: 'F' | 'M';
    readonly bookingDate: string;
    readonly startTime: string;
    readonly endTime: string;
    readonly paxCount?: number;
    readonly allergyNote?: string | null;
    readonly strictTherapistGender?: boolean;
    readonly chargeToFolio?: boolean;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
  }
) {
  const paxCount = Math.max(1, Number(input.paxCount ?? 1));
  const startMin = toMinutes(input.startTime);
  const endMin = toMinutes(input.endTime);
  if (endMin <= startMin) {
    throw new Error('INVALID_TIME_RANGE: endTime doit etre > startTime.');
  }

  return withTransaction(db, () => {
    const facility = db
      .prepare(`SELECT id, kind, max_capacity FROM spa_facilities WHERE id = ? AND property_id = ? AND is_active = 1`)
      .get(input.facilityId, input.propertyId) as
      | { id: number; kind: string; max_capacity: number }
      | undefined;
    if (!facility) throw new Error(`FACILITY_NOT_FOUND: espace spa #${input.facilityId} introuvable.`);

    // 1. Verrouillage plage horaire genrée (ID-171 / ID-175)
    const dayOfWeek = new Date(`${input.bookingDate}T12:00:00Z`).getUTCDay();
    const slot = db
      .prepare(
        `SELECT allowed_audience, start_time, end_time
         FROM spa_gender_slots
         WHERE property_id = ? AND facility_id = ? AND day_of_week = ?
           AND start_time <= ? AND end_time >= ?
         LIMIT 1`
      )
      .get(input.propertyId, input.facilityId, dayOfWeek, input.startTime, input.endTime) as
      | { allowed_audience: 'WOMEN_ONLY' | 'MEN_ONLY' | 'FAMILIES' | 'PRIVATE' }
      | undefined;

    if (slot) {
      if (slot.allowed_audience === 'WOMEN_ONLY' && input.guestGender !== 'F') {
        throw new Error('GENDER_SLOT_VIOLATION: ce creneau est strictement reserve aux femmes (WOMEN_ONLY).');
      }
      if (slot.allowed_audience === 'MEN_ONLY' && input.guestGender !== 'M') {
        throw new Error('GENDER_SLOT_VIOLATION: ce creneau est strictement reserve aux hommes (MEN_ONLY).');
      }
    }

    // 2. Appariement strict genre praticien / client
    if (input.therapistId) {
      const th = db
        .prepare(`SELECT id, gender FROM spa_therapists WHERE id = ? AND property_id = ? AND is_active = 1`)
        .get(input.therapistId, input.propertyId) as { id: number; gender: 'F' | 'M' } | undefined;
      if (!th) throw new Error(`THERAPIST_NOT_FOUND: praticien #${input.therapistId} introuvable.`);
      if (input.strictTherapistGender !== false && th.gender !== input.guestGender) {
        throw new Error(
          'THERAPIST_GENDER_MISMATCH: le genre du praticien doit correspondre au genre du client.'
        );
      }
    }

    // 3. Contrôle de jauge instantanée bassin/cabine
    const overlapping = db
      .prepare(
        `SELECT COALESCE(SUM(pax_count), 0) AS used
         FROM spa_bookings
         WHERE property_id = ? AND facility_id = ? AND booking_date = ?
           AND status IN ('CONFIRMED', 'CHECKED_IN')
           AND start_time < ? AND end_time > ?`
      )
      .get(input.propertyId, input.facilityId, input.bookingDate, input.endTime, input.startTime) as {
      used: number;
    };
    if (overlapping.used + paxCount > facility.max_capacity) {
      throw new Error(
        `CAPACITY_EXCEEDED: jauge depassee (${overlapping.used + paxCount}/${facility.max_capacity}).`
      );
    }

    // 4. Imputation optionnelle vers folio chambre (ID-187)
    let folioEntryId: number | null = null;
    if (input.chargeToFolio && input.reservationId && input.treatmentId) {
      const treatment = db
        .prepare(`SELECT code, price_ttc_minor, name FROM spa_treatments WHERE id = ? AND property_id = ?`)
        .get(input.treatmentId, input.propertyId) as
        | { code: string; price_ttc_minor: number; name: string }
        | undefined;
      const spaTx = db
        .prepare(
          `SELECT id FROM transaction_codes
           WHERE category = 'CHARGE' AND (UPPER(code) IN ('SPA', 'REST', 'LND'))
           ORDER BY CASE WHEN UPPER(code) = 'SPA' THEN 0 ELSE 1 END
           LIMIT 1`
        )
        .get() as { id: number } | undefined;
      if (treatment && spaTx && treatment.price_ttc_minor > 0) {
        const posted = postCharge(db, {
          reservationId: input.reservationId,
          transactionCodeId: spaTx.id,
          amountMinor: treatment.price_ttc_minor * paxCount,
          priceMode: 'TTC',
          reference: `SPA:${treatment.code}:${input.bookingDate}`,
          supplement: `Spa - ${treatment.name}`,
          actorUserId: input.actorUserId,
          actorRole: input.actorRole,
        });
        folioEntryId = posted.id;
      }
    }

    const ins = db
      .prepare(
        `INSERT INTO spa_bookings (
           property_id, facility_id, treatment_id, therapist_id,
           reservation_id, guest_profile_id, guest_gender, booking_date,
           start_time, end_time, pax_count, allergy_note, status, folio_entry_id,
           created_by, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?)`
      )
      .run(
        input.propertyId,
        input.facilityId,
        input.treatmentId ?? null,
        input.therapistId ?? null,
        input.reservationId ?? null,
        input.guestProfileId ?? null,
        input.guestGender,
        input.bookingDate,
        input.startTime,
        input.endTime,
        paxCount,
        input.allergyNote ?? null,
        folioEntryId,
        input.actorUserId,
        nowAlgiersIso()
      );

    return {
      id: Number(ins.lastInsertRowid),
      status: 'CONFIRMED' as const,
      folioEntryId,
    };
  });
}

/**
 * Calcule le RevPASH (revenu par heure-cabine disponible) et l'occupation par genre (ID-194).
 */
export function computeSpaKpis(
  db: DatabaseSync,
  propertyId: number,
  bookingDate: string,
  operatingHoursPerFacility = 10
) {
  const facilities = db
    .prepare(`SELECT COUNT(*) AS cnt FROM spa_facilities WHERE property_id = ? AND is_active = 1`)
    .get(propertyId) as { cnt: number };
  const availableFacilityHours = Math.max(1, facilities.cnt * operatingHoursPerFacility);

  const stats = db
    .prepare(
      `SELECT COUNT(*) AS bookings_count,
              COALESCE(SUM(CASE WHEN b.guest_gender = 'F' THEN b.pax_count ELSE 0 END), 0) AS women_pax,
              COALESCE(SUM(CASE WHEN b.guest_gender = 'M' THEN b.pax_count ELSE 0 END), 0) AS men_pax,
              COALESCE(SUM(COALESCE(t.price_ttc_minor, 0) * b.pax_count), 0) AS revenue_ttc_minor
       FROM spa_bookings b
       LEFT JOIN spa_treatments t ON t.id = b.treatment_id
       WHERE b.property_id = ? AND b.booking_date = ? AND b.status IN ('CONFIRMED','CHECKED_IN','COMPLETED')`
    )
    .get(propertyId, bookingDate) as {
    bookings_count: number;
    women_pax: number;
    men_pax: number;
    revenue_ttc_minor: number;
  };

  const revPashMinor = Math.round(stats.revenue_ttc_minor / availableFacilityHours);

  return {
    bookingDate,
    availableFacilityHours,
    bookingsCount: stats.bookings_count,
    womenPax: stats.women_pax,
    menPax: stats.men_pax,
    revenueTtcMinor: stats.revenue_ttc_minor,
    revPashMinor,
  };
}

export function getLiveSpaGenderSlots(db: DatabaseSync, propertyId: number, dayOfWeek?: number) {
  const dow = dayOfWeek ?? new Date().getUTCDay();
  return db
    .prepare(
      `SELECT s.id, f.name AS facility_name, f.kind, s.start_time, s.end_time,
              s.allowed_audience, s.min_age
       FROM spa_gender_slots s
       JOIN spa_facilities f ON f.id = s.facility_id
       WHERE s.property_id = ? AND s.day_of_week = ?
       ORDER BY f.name ASC, s.start_time ASC`
    )
    .all(propertyId, dow);
}
