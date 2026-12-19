import type { DatabaseSync } from 'node:sqlite';

/**
 * Migration idempotente Sprint 1.1-A (v1.1) :
 * - ID-119 : `fiscal_z_seals` + triggers d'inaltérabilité SHA-256
 * - ID-490 : `property_feature_flags`
 * - ID-041 : `reservation_occupants` + backfill `PRIMARY` depuis `reservations`
 * - ID-055 : `shift_logbook_entries` & `shift_handover_acks`
 */
export function applyV11SprintAMigration(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS fiscal_z_seals (
      id                           INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id                  INTEGER NOT NULL,
      business_date                TEXT NOT NULL,
      night_audit_run_id           INTEGER NOT NULL,
      seq_no                       INTEGER NOT NULL,
      total_cash_minor             INTEGER NOT NULL,
      total_non_cash_minor         INTEGER NOT NULL,
      total_vat9_minor             INTEGER NOT NULL,
      total_vat19_minor            INTEGER NOT NULL,
      total_stamp_minor            INTEGER NOT NULL,
      grand_total_cumulative_minor INTEGER NOT NULL,
      prev_seal_hash               TEXT NOT NULL,
      seal_hash                    TEXT NOT NULL,
      created_at                   TEXT NOT NULL,
      UNIQUE(property_id, business_date),
      UNIQUE(property_id, seq_no)
    );

    CREATE INDEX IF NOT EXISTS idx_fiscal_z_seals_property_seq
      ON fiscal_z_seals(property_id, seq_no);

    CREATE TRIGGER IF NOT EXISTS trg_fiscal_z_seals_no_update
    BEFORE UPDATE ON fiscal_z_seals
    BEGIN
      SELECT RAISE(ABORT, 'FISCAL_Z_IMMUTABLE');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_fiscal_z_seals_no_delete
    BEFORE DELETE ON fiscal_z_seals
    BEGIN
      SELECT RAISE(ABORT, 'FISCAL_Z_IMMUTABLE');
    END;

    CREATE TABLE IF NOT EXISTS property_feature_flags (
      property_id    INTEGER NOT NULL,
      flag_key       TEXT NOT NULL,
      enabled        INTEGER NOT NULL DEFAULT 0,
      effective_from TEXT,
      config_json    TEXT NOT NULL DEFAULT '{}',
      updated_by     INTEGER,
      updated_at     TEXT NOT NULL,
      PRIMARY KEY(property_id, flag_key)
    );

    CREATE TABLE IF NOT EXISTS reservation_occupants (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id    INTEGER NOT NULL,
      reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
      profile_id     INTEGER NOT NULL REFERENCES profiles(id),
      occupant_role  TEXT NOT NULL CHECK (occupant_role IN ('PRIMARY','SPOUSE','COMPANION','CHILD')),
      declared_at    TEXT,
      declared_by    INTEGER,
      created_at     TEXT NOT NULL,
      UNIQUE(reservation_id, profile_id)
    );

    CREATE INDEX IF NOT EXISTS idx_reservation_occupants_res
      ON reservation_occupants(property_id, reservation_id);

    CREATE TABLE IF NOT EXISTS shift_logbook_entries (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id    INTEGER NOT NULL,
      business_date  TEXT NOT NULL,
      shift_slot     TEXT NOT NULL CHECK (shift_slot IN ('MORNING','AFTERNOON','NIGHT')),
      category       TEXT NOT NULL CHECK (category IN ('GUEST_REQUEST','PAYMENT','MAINTENANCE','VIP','HANDOVER')),
      room_id        INTEGER,
      reservation_id INTEGER,
      priority       TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('NORMAL','URGENT')),
      message        TEXT NOT NULL,
      created_by     INTEGER NOT NULL,
      created_at     TEXT NOT NULL,
      resolved_at    TEXT,
      resolved_by    INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_shift_logbook_prop_date
      ON shift_logbook_entries(property_id, business_date, resolved_at);

    CREATE TABLE IF NOT EXISTS shift_handover_acks (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id   INTEGER NOT NULL,
      business_date TEXT NOT NULL,
      shift_slot    TEXT NOT NULL,
      user_id       INTEGER NOT NULL,
      acked_at      TEXT NOT NULL,
      UNIQUE(property_id, business_date, shift_slot, user_id)
    );
  `);

  backfillPrimaryOccupants(db);
}

function backfillPrimaryOccupants(db: DatabaseSync): void {
  const resCols = (db.prepare(`PRAGMA table_info(reservations)`).all() as Array<{ name: string }>).map(
    (c) => c.name
  );
  const propExpr = resCols.includes('property_id') ? 'COALESCE(r.property_id, 1)' : '1';
  const declaredAtExpr = resCols.includes('police_declared_at') ? 'r.police_declared_at' : 'NULL';
  const declaredByExpr = resCols.includes('police_declared_by') ? 'r.police_declared_by' : 'NULL';

  db.exec(`
    INSERT OR IGNORE INTO reservation_occupants (
      property_id, reservation_id, profile_id, occupant_role, declared_at, declared_by, created_at
    )
    SELECT
      ${propExpr},
      r.id,
      r.guest_profile_id,
      'PRIMARY',
      ${declaredAtExpr},
      ${declaredByExpr},
      COALESCE(r.created_at, datetime('now'))
    FROM reservations r
    WHERE r.guest_profile_id IS NOT NULL;
  `);
}
