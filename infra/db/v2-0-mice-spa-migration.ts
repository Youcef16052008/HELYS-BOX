import type { DatabaseSync } from 'node:sqlite';

/**
 * Migration idempotente Sprint v2.0-C :
 * - MICE / Congrès / Mariages (`function_spaces`, `mice_events`,
 *   `mice_space_bookings`, `mice_installments`, `mice_post_event_inspections`).
 *   Tout événement hérite du verrou `no_alcohol_enforced = 1`.
 * - Spa & Piscine à plages horaires genrées (`spa_facilities`, `spa_gender_slots`,
 *   `spa_therapists`, `spa_treatments`, `spa_bookings`, `spa_memberships`).
 *   Zéro dossier médical sensible stocké (conformité Loi 18-07).
 */
export function applyV20MiceSpaMigration(db: DatabaseSync): void {
  db.exec(`
    -- ===================== MICE / CONGRES / MARIAGES =====================
    CREATE TABLE IF NOT EXISTS function_spaces (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id        INTEGER NOT NULL,
      code               TEXT NOT NULL UNIQUE,
      name               TEXT NOT NULL,
      parent_space_id    INTEGER REFERENCES function_spaces(id),
      capacity_theater   INTEGER NOT NULL DEFAULT 0,
      capacity_banquet   INTEGER NOT NULL DEFAULT 0,
      capacity_u         INTEGER NOT NULL DEFAULT 0,
      capacity_classroom INTEGER NOT NULL DEFAULT 0,
      setup_minutes      INTEGER NOT NULL DEFAULT 60 CHECK (setup_minutes >= 0),
      teardown_minutes   INTEGER NOT NULL DEFAULT 60 CHECK (teardown_minutes >= 0),
      base_rate_minor    INTEGER NOT NULL DEFAULT 0 CHECK (base_rate_minor >= 0),
      is_active          INTEGER NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_function_spaces_prop
      ON function_spaces(property_id, parent_space_id);

    CREATE TABLE IF NOT EXISTS mice_events (
      id                        INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id               INTEGER NOT NULL,
      event_code                TEXT NOT NULL UNIQUE,
      title                     TEXT NOT NULL,
      event_type                TEXT NOT NULL CHECK (event_type IN ('CONFERENCE','WEDDING','SEMINAR','BANQUET','HACKATHON')),
      pipeline_stage            TEXT NOT NULL DEFAULT 'PROSPECT'
                                CHECK (pipeline_stage IN ('PROSPECT','VISIT','OPTION','CONTRACT_SIGNED','EXECUTED','INVOICED','CANCELLED')),
      organizer_profile_id      INTEGER NOT NULL REFERENCES profiles(id),
      linked_group_id           INTEGER REFERENCES reservation_groups(id),
      start_datetime            TEXT NOT NULL,
      end_datetime              TEXT NOT NULL,
      guaranteed_pax            INTEGER NOT NULL DEFAULT 1 CHECK (guaranteed_pax >= 1),
      security_deposit_minor    INTEGER NOT NULL DEFAULT 0 CHECK (security_deposit_minor >= 0),
      no_alcohol_enforced       INTEGER NOT NULL DEFAULT 1 CHECK (no_alcohol_enforced IN (0, 1)),
      parking_vehicles_expected INTEGER NOT NULL DEFAULT 0 CHECK (parking_vehicles_expected >= 0),
      beo_json                  TEXT NOT NULL DEFAULT '{}',
      created_by                INTEGER NOT NULL,
      created_at                TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mice_events_prop_stage
      ON mice_events(property_id, pipeline_stage);

    CREATE TABLE IF NOT EXISTS mice_space_bookings (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id    INTEGER NOT NULL,
      event_id       INTEGER NOT NULL REFERENCES mice_events(id),
      space_id       INTEGER NOT NULL REFERENCES function_spaces(id),
      start_datetime TEXT NOT NULL,
      end_datetime   TEXT NOT NULL,
      setup_style    TEXT NOT NULL DEFAULT 'THEATER',
      status         TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('OPTION','CONFIRMED','CANCELLED'))
    );

    CREATE INDEX IF NOT EXISTS idx_mice_space_bookings_space
      ON mice_space_bookings(property_id, space_id, status);

    CREATE TABLE IF NOT EXISTS mice_installments (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id      INTEGER NOT NULL,
      event_id         INTEGER NOT NULL REFERENCES mice_events(id),
      label            TEXT NOT NULL,
      percentage_bps   INTEGER NOT NULL CHECK (percentage_bps >= 0 AND percentage_bps <= 10000),
      amount_minor     INTEGER NOT NULL CHECK (amount_minor >= 0),
      due_date         TEXT NOT NULL,
      payer_profile_id INTEGER NOT NULL REFERENCES profiles(id),
      invoice_id       INTEGER,
      status           TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PAID','OVERDUE'))
    );

    CREATE INDEX IF NOT EXISTS idx_mice_installments_event
      ON mice_installments(property_id, event_id);

    CREATE TABLE IF NOT EXISTS mice_post_event_inspections (
      id                       INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id              INTEGER NOT NULL,
      event_id                 INTEGER NOT NULL UNIQUE REFERENCES mice_events(id),
      checklist_json           TEXT NOT NULL DEFAULT '{}',
      damage_minor             INTEGER NOT NULL DEFAULT 0 CHECK (damage_minor >= 0),
      deposit_action           TEXT NOT NULL CHECK (deposit_action IN ('RELEASE','PARTIAL_RETAIN','FULL_RETAIN')),
      signed_by_organizer_name TEXT NOT NULL,
      inspected_by             INTEGER NOT NULL,
      inspected_at             TEXT NOT NULL
    );

    -- ===================== SPA & PISCINE GENREE =====================
    CREATE TABLE IF NOT EXISTS spa_facilities (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id  INTEGER NOT NULL,
      code         TEXT NOT NULL,
      name         TEXT NOT NULL,
      kind         TEXT NOT NULL CHECK (kind IN ('POOL','HAMMAM','CABIN','FITNESS')),
      max_capacity INTEGER NOT NULL DEFAULT 1 CHECK (max_capacity >= 1),
      is_active    INTEGER NOT NULL DEFAULT 1,
      UNIQUE(property_id, code)
    );

    CREATE TABLE IF NOT EXISTS spa_gender_slots (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id      INTEGER NOT NULL,
      facility_id      INTEGER NOT NULL REFERENCES spa_facilities(id),
      day_of_week      INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
      start_time       TEXT NOT NULL,
      end_time         TEXT NOT NULL,
      allowed_audience TEXT NOT NULL CHECK (allowed_audience IN ('WOMEN_ONLY','MEN_ONLY','FAMILIES','PRIVATE')),
      min_age          INTEGER NOT NULL DEFAULT 0 CHECK (min_age >= 0)
    );

    CREATE INDEX IF NOT EXISTS idx_spa_gender_slots_fac
      ON spa_gender_slots(property_id, facility_id, day_of_week);

    CREATE TABLE IF NOT EXISTS spa_therapists (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id      INTEGER NOT NULL,
      full_name        TEXT NOT NULL,
      gender           TEXT NOT NULL CHECK (gender IN ('F','M')),
      specialties_json TEXT NOT NULL DEFAULT '[]',
      is_active        INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS spa_treatments (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id       INTEGER NOT NULL,
      code              TEXT NOT NULL,
      name              TEXT NOT NULL,
      duration_minutes  INTEGER NOT NULL DEFAULT 60 CHECK (duration_minutes > 0),
      turnaround_minutes INTEGER NOT NULL DEFAULT 15 CHECK (turnaround_minutes >= 0),
      price_ttc_minor   INTEGER NOT NULL CHECK (price_ttc_minor >= 0),
      vat_bps           INTEGER NOT NULL DEFAULT 1900,
      is_active         INTEGER NOT NULL DEFAULT 1,
      UNIQUE(property_id, code)
    );

    CREATE TABLE IF NOT EXISTS spa_bookings (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id     INTEGER NOT NULL,
      facility_id     INTEGER NOT NULL REFERENCES spa_facilities(id),
      treatment_id    INTEGER REFERENCES spa_treatments(id),
      therapist_id    INTEGER REFERENCES spa_therapists(id),
      reservation_id  INTEGER,
      guest_profile_id INTEGER,
      guest_gender    TEXT NOT NULL CHECK (guest_gender IN ('F','M')),
      booking_date    TEXT NOT NULL,
      start_time      TEXT NOT NULL,
      end_time        TEXT NOT NULL,
      pax_count       INTEGER NOT NULL DEFAULT 1 CHECK (pax_count >= 1),
      allergy_note    TEXT,
      status          TEXT NOT NULL DEFAULT 'CONFIRMED'
                      CHECK (status IN ('CONFIRMED','CHECKED_IN','COMPLETED','CANCELLED','NO_SHOW')),
      folio_entry_id  INTEGER,
      created_by      INTEGER NOT NULL,
      created_at      TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_spa_bookings_lookup
      ON spa_bookings(property_id, facility_id, booking_date, status);

    CREATE TABLE IF NOT EXISTS spa_memberships (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id       INTEGER NOT NULL,
      member_profile_id INTEGER NOT NULL REFERENCES profiles(id),
      member_gender     TEXT NOT NULL CHECK (member_gender IN ('F','M')),
      plan_name         TEXT NOT NULL,
      entries_total     INTEGER NOT NULL CHECK (entries_total > 0),
      entries_used      INTEGER NOT NULL DEFAULT 0 CHECK (entries_used >= 0),
      valid_until       TEXT NOT NULL,
      status            TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','EXPIRED','EXHAUSTED'))
    );
  `);
}
