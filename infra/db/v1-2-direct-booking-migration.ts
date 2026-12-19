import type { DatabaseSync } from 'node:sqlite';

function tableExists(db: DatabaseSync, table: string): boolean {
  const row = db
    .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table);
  return row !== undefined;
}

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function addColumnIfMissing(db: DatabaseSync, table: string, col: string, ddl: string): void {
  if (!tableExists(db, table)) return;
  if (!tableColumns(db, table).has(col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl};`);
  }
}

/**
 * Migration idempotente Sprint v1.2-B :
 * - ID-009 / ID-011 / ID-033 : `channel_quotas` & `direct_booking_holds`
 * - ID-396..410 : colonnes PCI-DSS sûres sur `payment_links` (0 PAN, 0 CVV : uniquement
 *   `order_number`, `auth_code`, `provider_ref`, `last4`, `bank_settlement_status`, `hold_id`).
 */
export function applyV12DirectBookingMigration(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS channel_quotas (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id  INTEGER NOT NULL,
      room_type_id INTEGER NOT NULL,
      stay_date    TEXT NOT NULL,
      channel_code TEXT NOT NULL CHECK (channel_code IN ('DIRECT','BOOKING','EXPEDIA','NRESERVI','AGENCY')),
      max_rooms    INTEGER NOT NULL CHECK (max_rooms >= 0),
      updated_at   TEXT NOT NULL,
      UNIQUE(property_id, room_type_id, stay_date, channel_code)
    );

    CREATE INDEX IF NOT EXISTS idx_channel_quotas_lookup
      ON channel_quotas(property_id, channel_code, stay_date);

    CREATE TABLE IF NOT EXISTS direct_booking_holds (
      id                     INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id            INTEGER NOT NULL,
      hold_token             TEXT NOT NULL UNIQUE,
      room_type_id           INTEGER NOT NULL,
      rate_plan_id           INTEGER NOT NULL,
      arrival_date           TEXT NOT NULL,
      departure_date         TEXT NOT NULL,
      adults                 INTEGER NOT NULL CHECK (adults >= 1),
      children               INTEGER NOT NULL DEFAULT 0 CHECK (children >= 0),
      meal_plan_code         TEXT NOT NULL CHECK (meal_plan_code IN ('RO','BB','HB','FB')),
      guest_payload_json     TEXT NOT NULL,
      total_ttc_minor        INTEGER NOT NULL CHECK (total_ttc_minor >= 0),
      deposit_required_minor INTEGER NOT NULL CHECK (deposit_required_minor >= 0),
      payment_link_id        INTEGER,
      status                 TEXT NOT NULL CHECK (status IN ('HOLD','CONFIRMED','EXPIRED','CANCELLED')),
      expires_at             TEXT NOT NULL,
      reservation_id         INTEGER,
      created_at             TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_direct_holds_active
      ON direct_booking_holds(property_id, status, room_type_id, arrival_date, departure_date);
  `);

  // Colonnes PCI-DSS sûres sur payment_links (aucun PAN, aucun CVV)
  addColumnIfMissing(db, 'payment_links', 'hold_id', 'INTEGER');
  addColumnIfMissing(db, 'payment_links', 'order_number', 'TEXT');
  addColumnIfMissing(db, 'payment_links', 'auth_code', 'TEXT');
  addColumnIfMissing(db, 'payment_links', 'provider_ref', 'TEXT');
  addColumnIfMissing(db, 'payment_links', 'last4', 'TEXT');
  addColumnIfMissing(
    db,
    'payment_links',
    'bank_settlement_status',
    "TEXT NOT NULL DEFAULT 'PENDING_BANK_CREDIT'"
  );
  addColumnIfMissing(db, 'payment_links', 'currency_code', "TEXT NOT NULL DEFAULT 'DZD'");
  addColumnIfMissing(db, 'payment_links', 'dispute_note', 'TEXT');

  if (tableExists(db, 'payment_links')) {
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_links_order_number
        ON payment_links(order_number)
        WHERE order_number IS NOT NULL;
    `);
  }
}
