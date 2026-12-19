import type { DatabaseSync } from 'node:sqlite';

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function addColumnIfMissing(db: DatabaseSync, table: string, col: string, ddl: string): void {
  if (!tableColumns(db, table).has(col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl};`);
  }
}

/**
 * Migration idempotente Sprint 1.1-B (v1.1) :
 * - ID-005/006/120 : plans repas sur `reservations` + `meal_entitlement_checkins`
 * - ID-015/034     : `reservation_groups` + `reservations.group_id`
 * - ID-014/373     : B2B `profiles` / `invoices` + `ar_settlements` (append-only)
 * - ID-399/401/411 : `payment_links` + bouclier anti-rejeu références bancaires
 */
export function applyV11SprintBMigration(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reservation_groups (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id      INTEGER NOT NULL,
      group_code       TEXT NOT NULL UNIQUE,
      group_name       TEXT NOT NULL,
      group_type       TEXT NOT NULL CHECK (group_type IN ('FAMILY','CORPORATE','AGENCY','EVENT')),
      payer_profile_id INTEGER NOT NULL REFERENCES profiles(id),
      status           TEXT NOT NULL DEFAULT 'CONFIRMED'
                       CHECK (status IN ('OPTION','CONFIRMED','IN_HOUSE','CHECKED_OUT','CANCELLED')),
      notes            TEXT,
      created_by       INTEGER NOT NULL,
      created_at       TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reservation_groups_prop
      ON reservation_groups(property_id, status);

    CREATE TABLE IF NOT EXISTS meal_entitlement_checkins (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id    INTEGER NOT NULL,
      reservation_id INTEGER NOT NULL,
      business_date  TEXT NOT NULL,
      meal_type      TEXT NOT NULL CHECK (meal_type IN ('BREAKFAST','LUNCH','DINNER')),
      pax_allowed    INTEGER NOT NULL,
      pax_served     INTEGER NOT NULL,
      served_by      INTEGER NOT NULL,
      served_at      TEXT NOT NULL,
      UNIQUE(property_id, reservation_id, business_date, meal_type)
    );

    CREATE TABLE IF NOT EXISTS ar_settlements (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id        INTEGER NOT NULL,
      company_profile_id INTEGER NOT NULL REFERENCES profiles(id),
      invoice_id         INTEGER NOT NULL REFERENCES invoices(id),
      amount_minor       INTEGER NOT NULL CHECK (amount_minor > 0),
      payment_method     TEXT NOT NULL CHECK (payment_method IN ('BANK_TRANSFER','CHEQUE','CARD','CASH')),
      payment_reference  TEXT,
      received_at        TEXT NOT NULL,
      recorded_by        INTEGER NOT NULL,
      created_at         TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ar_settlements_invoice
      ON ar_settlements(property_id, invoice_id);

    CREATE TRIGGER IF NOT EXISTS trg_ar_settlements_no_update
    BEFORE UPDATE ON ar_settlements
    BEGIN
      SELECT RAISE(ABORT, 'AR_SETTLEMENT_IMMUTABLE');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_ar_settlements_no_delete
    BEFORE DELETE ON ar_settlements
    BEGIN
      SELECT RAISE(ABORT, 'AR_SETTLEMENT_IMMUTABLE');
    END;

    CREATE TABLE IF NOT EXISTS payment_links (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id    INTEGER NOT NULL,
      reservation_id INTEGER NOT NULL,
      provider       TEXT NOT NULL CHECK (provider IN ('MANUAL_BARIDIMOB','BARIDPAY_QR','CHARGILY','SATIM')),
      external_ref   TEXT NOT NULL UNIQUE,
      amount_minor   INTEGER NOT NULL CHECK (amount_minor > 0),
      status         TEXT NOT NULL DEFAULT 'PENDING'
                     CHECK (status IN ('PENDING','PAID','EXPIRED','FAILED')),
      checkout_url   TEXT,
      expires_at     TEXT NOT NULL,
      paid_at        TEXT,
      created_by     INTEGER NOT NULL,
      created_at     TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_payment_links_res
      ON payment_links(property_id, reservation_id);
  `);

  addColumnIfMissing(
    db,
    'reservations',
    'meal_plan_code',
    "TEXT NOT NULL DEFAULT 'RO' CHECK (meal_plan_code IN ('RO','BB','HB','FB','AI'))"
  );
  addColumnIfMissing(db, 'reservations', 'meal_plan_prepaid', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'reservations', 'unmapped_rate_flag', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'reservations', 'group_id', 'INTEGER REFERENCES reservation_groups(id)');

  addColumnIfMissing(db, 'profiles', 'payment_terms_days', 'INTEGER NOT NULL DEFAULT 30');
  addColumnIfMissing(db, 'profiles', 'purchase_order_required', 'INTEGER NOT NULL DEFAULT 0');

  addColumnIfMissing(db, 'invoices', 'due_date', 'TEXT');
  addColumnIfMissing(
    db,
    'invoices',
    'ar_status',
    "TEXT DEFAULT 'PAID' CHECK (ar_status IN ('UNPAID','PARTIAL','PAID'))"
  );
  addColumnIfMissing(db, 'invoices', 'purchase_order_ref', 'TEXT');

  addColumnIfMissing(db, 'ar_settlements', 'stamp_duty_minor', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(
    db,
    'ar_settlements',
    'cashier_session_id',
    'INTEGER REFERENCES cashier_sessions(id)'
  );
  addColumnIfMissing(db, 'fixed_charges', 'confirm_duplicate_meal', 'INTEGER NOT NULL DEFAULT 0');
}
