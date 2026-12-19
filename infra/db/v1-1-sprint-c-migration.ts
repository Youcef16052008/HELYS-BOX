import type { DatabaseSync } from 'node:sqlite';

/**
 * Migration idempotente Sprint 1.1-C (v1.1) :
 * - ID-057 : `guest_complaints` (registre numérique Décret 92-101 / Loi 99-01 art. 67)
 *            + trigger `trg_guest_complaints_no_delete` interdisant toute suppression physique.
 */
export function applyV11SprintCMigration(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS guest_complaints (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id         INTEGER NOT NULL,
      complaint_no        TEXT NOT NULL UNIQUE,
      business_date       TEXT NOT NULL,
      reservation_id      INTEGER,
      room_id             INTEGER,
      guest_name          TEXT NOT NULL,
      category            TEXT NOT NULL CHECK (category IN ('CLEANLINESS','MAINTENANCE','NOISE','BILLING','SERVICE','OTHER')),
      severity            TEXT NOT NULL CHECK (severity IN ('LOW','MEDIUM','CRITICAL')),
      description         TEXT NOT NULL,
      assigned_to_role    TEXT,
      status              TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','RESOLVED')),
      resolution_note     TEXT,
      linked_ooo_block_id INTEGER,
      created_by          INTEGER NOT NULL,
      created_at          TEXT NOT NULL,
      resolved_at         TEXT,
      resolved_by         INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_guest_complaints_prop_date
      ON guest_complaints(property_id, business_date, status);

    CREATE TRIGGER IF NOT EXISTS trg_guest_complaints_no_delete
    BEFORE DELETE ON guest_complaints
    BEGIN
      SELECT RAISE(ABORT, 'COMPLAINT_IMMUTABLE');
    END;
  `);
}
