import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { applyPhase1P0Migrations } from './p0-phase1-migration.ts';

const PROPERTY_SCOPED_SIMPLE_TABLES = [
  'room_blocks_ooo',
  'rate_daily_prices',
  'reservations',
  'reservation_nights',
  'folios',
  'ledger_entries',
  'cashier_sessions',
  'traces_alerts',
  'audit_logs',
] as const;

function getColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function todayAlgiersIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '06';
  const d = parts.find((p) => p.type === 'day')?.value ?? '15';
  return `${y}-${m}-${d}`;
}

function rebuildMultiPropertyTables(db: DatabaseSync): void {
  const needsRoomTypes = !getColumns(db, 'room_types').has('property_id');
  const needsRooms = !getColumns(db, 'rooms').has('property_id');
  const needsRatePlans = !getColumns(db, 'rate_plans').has('property_id');
  const needsNightAudit = !getColumns(db, 'night_audit_runs').has('property_id');

  if (!needsRoomTypes && !needsRooms && !needsRatePlans && !needsNightAudit) {
    return;
  }

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    if (needsRoomTypes) {
      db.exec(`
        CREATE TABLE room_types_new (
          id                      INTEGER PRIMARY KEY AUTOINCREMENT,
          property_id             INTEGER NOT NULL DEFAULT 1 REFERENCES properties(id),
          code                    TEXT NOT NULL,
          name                    TEXT NOT NULL,
          max_adults              INTEGER NOT NULL DEFAULT 2,
          max_children            INTEGER NOT NULL DEFAULT 1,
          base_rate_minor         INTEGER NOT NULL CHECK (base_rate_minor >= 0),
          marginal_cost_minor     INTEGER NOT NULL DEFAULT 0 CHECK (marginal_cost_minor >= 0),
          max_rescue_discount_pct INTEGER NOT NULL DEFAULT 25 CHECK (max_rescue_discount_pct BETWEEN 0 AND 60),
          UNIQUE (property_id, code)
        );
        INSERT INTO room_types_new (id, property_id, code, name, max_adults, max_children, base_rate_minor, marginal_cost_minor, max_rescue_discount_pct)
        SELECT id, 1, code, name, max_adults, max_children, base_rate_minor,
               COALESCE(marginal_cost_minor, 0), COALESCE(max_rescue_discount_pct, 25)
        FROM room_types;
        DROP VIEW IF EXISTS v_housekeeping_board;
        DROP TABLE room_types;
        ALTER TABLE room_types_new RENAME TO room_types;
        CREATE INDEX IF NOT EXISTS idx_room_types_property ON room_types(property_id);
      `);
    }

    if (needsRooms) {
      db.exec(`
        DROP VIEW IF EXISTS v_housekeeping_board;
        CREATE TABLE rooms_new (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          property_id  INTEGER NOT NULL DEFAULT 1 REFERENCES properties(id),
          room_number  TEXT NOT NULL,
          room_type_id INTEGER NOT NULL REFERENCES room_types(id),
          floor        TEXT,
          is_smoking   INTEGER NOT NULL DEFAULT 0,
          features     TEXT DEFAULT '[]',
          hk_status    TEXT NOT NULL DEFAULT 'CLEAN' CHECK (hk_status IN ('DIRTY', 'PICKUP', 'CLEAN', 'INSPECTED')),
          fo_status    TEXT NOT NULL DEFAULT 'VACANT' CHECK (fo_status IN ('VACANT', 'OCCUPIED')),
          is_active    INTEGER NOT NULL DEFAULT 1,
          UNIQUE (property_id, room_number)
        );
        INSERT INTO rooms_new (id, property_id, room_number, room_type_id, floor, is_smoking, features, hk_status, fo_status, is_active)
        SELECT id, 1, room_number, room_type_id, floor, is_smoking, features, hk_status, fo_status, is_active
        FROM rooms;
        DROP TABLE rooms;
        ALTER TABLE rooms_new RENAME TO rooms;
        CREATE INDEX IF NOT EXISTS idx_rooms_property ON rooms(property_id, is_active);
      `);
    }

    if (needsRoomTypes || needsRooms) {
      db.exec(`
        CREATE VIEW IF NOT EXISTS v_housekeeping_board AS
        SELECT r.id AS room_id, r.property_id, r.room_number, r.floor, rt.code AS room_type_code,
               r.hk_status, r.fo_status, res.eta AS next_arrival_eta,
               res.queue_entered_at, p.vip_level
        FROM rooms r
        JOIN room_types rt ON rt.id = r.room_type_id
        LEFT JOIN reservations res
               ON res.room_id = r.id
              AND res.status = 'CONFIRMED'
              AND res.arrival_date = (SELECT current_business_date FROM hotel_state WHERE id = 1)
        LEFT JOIN profiles p ON p.id = res.guest_profile_id
        WHERE r.is_active = 1;
      `);
    }

    if (needsRatePlans) {
      db.exec(`
        CREATE TABLE rate_plans_new (
          id                 INTEGER PRIMARY KEY AUTOINCREMENT,
          property_id        INTEGER NOT NULL DEFAULT 1 REFERENCES properties(id),
          code               TEXT NOT NULL,
          name               TEXT NOT NULL,
          includes_breakfast INTEGER NOT NULL DEFAULT 0,
          allow_discount     INTEGER NOT NULL DEFAULT 1,
          is_active          INTEGER NOT NULL DEFAULT 1,
          UNIQUE (property_id, code)
        );
        INSERT INTO rate_plans_new (id, property_id, code, name, includes_breakfast, allow_discount, is_active)
        SELECT id, 1, code, name, includes_breakfast, allow_discount, is_active
        FROM rate_plans;
        DROP TABLE rate_plans;
        ALTER TABLE rate_plans_new RENAME TO rate_plans;
        CREATE INDEX IF NOT EXISTS idx_rate_plans_property ON rate_plans(property_id);
      `);
    }

    if (needsNightAudit) {
      db.exec(`
        DROP TRIGGER IF EXISTS trg_night_audit_immutable_completed;
        DROP TRIGGER IF EXISTS trg_night_audit_no_delete;
        CREATE TABLE night_audit_runs_new (
          id             INTEGER PRIMARY KEY AUTOINCREMENT,
          property_id    INTEGER NOT NULL DEFAULT 1 REFERENCES properties(id),
          business_date  TEXT NOT NULL,
          status         TEXT NOT NULL CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
          ran_by_user_id INTEGER NOT NULL REFERENCES users(id),
          summary_json   TEXT NOT NULL DEFAULT '{}',
          started_at     TEXT NOT NULL DEFAULT (datetime('now')),
          completed_at   TEXT,
          prev_hash      TEXT,
          audit_hash     TEXT,
          UNIQUE (property_id, business_date)
        );
        INSERT INTO night_audit_runs_new (id, property_id, business_date, status, ran_by_user_id, summary_json, started_at, completed_at, prev_hash, audit_hash)
        SELECT id, 1, business_date, status, ran_by_user_id, summary_json, started_at, completed_at, prev_hash, audit_hash
        FROM night_audit_runs;
        DROP TABLE night_audit_runs;
        ALTER TABLE night_audit_runs_new RENAME TO night_audit_runs;
        CREATE INDEX IF NOT EXISTS idx_night_audit_property ON night_audit_runs(property_id, business_date);

        CREATE TRIGGER trg_night_audit_immutable_completed
        BEFORE UPDATE ON night_audit_runs
        WHEN OLD.status = 'COMPLETED'
        BEGIN
          SELECT RAISE(ABORT, 'NIGHT_AUDIT_SEALED: cloture deja scellee, modification interdite.');
        END;

        CREATE TRIGGER trg_night_audit_no_delete
        BEFORE DELETE ON night_audit_runs
        BEGIN
          SELECT RAISE(ABORT, 'NIGHT_AUDIT_SEALED: suppression interdite.');
        END;
      `);
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

export function syncDefaultOrganizationAndProperties(
  db: DatabaseSync,
  options?: { readonly forceSyncPrimary?: boolean }
): void {
  const hotelRow = db
    .prepare(
      `SELECT hotel_name, currency_code, current_business_date
       FROM hotel_state WHERE id = 1`
    )
    .get() as { hotel_name: string; currency_code: string; current_business_date: string } | undefined;

  const hotelName = hotelRow?.hotel_name ?? 'Hôtel El Aurassi Core';
  const currency = hotelRow?.currency_code ?? 'DZD';
  const businessDate = hotelRow?.current_business_date ?? todayAlgiersIso();

  const hotelCols = getColumns(db, 'hotel_state');
  let mode: 'SINGLE' | 'MULTI' = 'SINGLE';
  if (hotelCols.has('structure_mode')) {
    const modeRow = db.prepare(`SELECT structure_mode FROM hotel_state WHERE id = 1`).get() as
      | { structure_mode?: string }
      | undefined;
    if (modeRow?.structure_mode === 'MULTI') mode = 'MULTI';
  }

  const orgCount = db.prepare(`SELECT COUNT(*) AS cnt FROM organizations`).get() as { cnt: number };
  if (orgCount.cnt === 0) {
    db.prepare(`INSERT INTO organizations (id, name, mode) VALUES (1, ?, ?)`).run(hotelName, mode);
  } else if (options?.forceSyncPrimary) {
    db.prepare(`UPDATE organizations SET name = ?, mode = ? WHERE id = 1`).run(hotelName, mode);
  }

  const propCount = db.prepare(`SELECT COUNT(*) AS cnt FROM properties`).get() as { cnt: number };
  if (propCount.cnt === 0) {
    db.prepare(
      `INSERT INTO properties (
         id, organization_id, code, name, property_type, star_rating, wilaya, city,
         currency_code, vat_accommodation_bps, vat_fb_bps, tourist_tax_minor,
         current_business_date, is_active
       ) VALUES (1, 1, 'HTL-01', ?, 'URBAN_BUSINESS', 5, '16 - Alger', 'Alger', ?, 900, 1900, 60000, ?, 1)`
    ).run(hotelName, currency, businessDate);
  } else if (options?.forceSyncPrimary) {
    db.prepare(
      `UPDATE properties SET name = ?, currency_code = ?, current_business_date = ? WHERE id = 1`
    ).run(hotelName, currency, businessDate);
  }

  // Link all existing users to all active properties if they have no links yet
  const users = db.prepare(`SELECT id, role FROM users`).all() as Array<{ id: number; role: string }>;
  const insertLink = db.prepare(
    `INSERT OR IGNORE INTO user_properties (user_id, property_id, role) VALUES (?, 1, ?)`
  );
  for (const u of users) {
    insertLink.run(u.id, u.role);
  }
}

export function applyMultiPropertyMigration(db: DatabaseSync): void {
  const m3 = readFileSync(resolve(process.cwd(), 'infra/db/03_multi_property_and_dashboard.sql'), 'utf8');
  db.exec(m3);

  const hotelCols = getColumns(db, 'hotel_state');
  if (!hotelCols.has('active_property_id')) {
    db.exec(`ALTER TABLE hotel_state ADD COLUMN active_property_id INTEGER NOT NULL DEFAULT 1`);
  }

  // Seed default org & property BEFORE adding FK columns with DEFAULT 1
  syncDefaultOrganizationAndProperties(db);

  rebuildMultiPropertyTables(db);

  for (const table of PROPERTY_SCOPED_SIMPLE_TABLES) {
    const cols = getColumns(db, table);
    if (!cols.has('property_id')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN property_id INTEGER NOT NULL DEFAULT 1`);
    }
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_property ON ${table}(property_id)`);
  }

  // Re-sync after seed if needed
  syncDefaultOrganizationAndProperties(db);

  applyPhase1P0Migrations(db);
}
