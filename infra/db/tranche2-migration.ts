import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function getColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function getTableSql(db: DatabaseSync, table: string): string {
  const row = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table) as { sql?: string } | undefined;
  return row?.sql ?? '';
}

function upgradeStampDutyBracketsToLf2025(db: DatabaseSync): void {
  const oldRow = db
    .prepare(
      `SELECT id FROM stamp_duty_brackets
       WHERE min_amount_minor = 0 AND max_amount_minor = 3000000 AND rate_bps = 100`
    )
    .get() as { id: number } | undefined;
  if (!oldRow) return;

  db.exec(`
    BEGIN IMMEDIATE;
    DELETE FROM stamp_duty_brackets WHERE effective_from = '2025-01-01';
    INSERT INTO stamp_duty_brackets
      (effective_from, min_amount_minor, max_amount_minor, rate_bps, min_duty_minor, max_duty_minor, is_active)
    VALUES
      ('2025-01-01', 0,        30000,    0,   0,   0,    1),
      ('2025-01-01', 30001,    3000000,  100, 500, NULL, 1),
      ('2025-01-01', 3000001,  10000000, 150, 500, NULL, 1),
      ('2025-01-01', 10000001, NULL,     200, 500, NULL, 1);
    COMMIT;
  `);
}

function ensureProfileSecurityAndCreditColumns(db: DatabaseSync): void {
  const cols = getColumns(db, 'profiles');
  if (!cols.has('is_restricted')) {
    db.exec(`ALTER TABLE profiles ADD COLUMN is_restricted INTEGER NOT NULL DEFAULT 0 CHECK (is_restricted IN (0, 1))`);
  }
  if (!cols.has('credit_limit_minor')) {
    db.exec(`ALTER TABLE profiles ADD COLUMN credit_limit_minor INTEGER CHECK (credit_limit_minor IS NULL OR credit_limit_minor >= 0)`);
  }
}

function ensureRoomsMaintenanceColumns(db: DatabaseSync): void {
  const cols = getColumns(db, 'rooms');
  if (!cols.has('dirty_since')) {
    db.exec(`ALTER TABLE rooms ADD COLUMN dirty_since TEXT`);
  }
  if (!cols.has('ooo_since')) {
    db.exec(`ALTER TABLE rooms ADD COLUMN ooo_since TEXT`);
  }
  if (!cols.has('ooo_reason')) {
    db.exec(`ALTER TABLE rooms ADD COLUMN ooo_reason TEXT`);
  }
}

function ensureCashierTranche2Columns(db: DatabaseSync): void {
  const cols = getColumns(db, 'cashier_sessions');
  if (!cols.has('declared_cash_minor')) {
    db.exec(`ALTER TABLE cashier_sessions ADD COLUMN declared_cash_minor INTEGER`);
  }
  if (!cols.has('closed_with_pin')) {
    db.exec(`ALTER TABLE cashier_sessions ADD COLUMN closed_with_pin INTEGER NOT NULL DEFAULT 0 CHECK (closed_with_pin IN (0, 1))`);
  }
}

function ensureReservationsTranche2Schema(db: DatabaseSync): void {
  const sql = getTableSql(db, 'reservations');
  const cols = getColumns(db, 'reservations');
  if (
    sql.includes("'OPTION_HOLD'") &&
    cols.has('hold_expires_at') &&
    cols.has('do_not_move') &&
    cols.has('is_open_folio')
  ) {
    return;
  }

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      DROP VIEW IF EXISTS v_housekeeping_board;
      CREATE TABLE reservations_t2 (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        property_id        INTEGER NOT NULL DEFAULT 1 REFERENCES properties(id),
        confirmation_no    TEXT NOT NULL UNIQUE,
        guest_profile_id   INTEGER NOT NULL REFERENCES profiles(id),
        company_profile_id INTEGER REFERENCES profiles(id),
        agent_profile_id   INTEGER REFERENCES profiles(id),
        status             TEXT NOT NULL DEFAULT 'CONFIRMED'
                           CHECK (status IN ('OPTION_HOLD', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'NO_SHOW')),
        hold_expires_at    TEXT,
        arrival_date       TEXT NOT NULL,
        departure_date     TEXT NOT NULL,
        is_day_use         INTEGER NOT NULL DEFAULT 0,
        adults             INTEGER NOT NULL DEFAULT 1 CHECK (adults >= 1),
        children           INTEGER NOT NULL DEFAULT 0 CHECK (children >= 0),
        room_type_id       INTEGER NOT NULL REFERENCES room_types(id),
        rtc_room_type_id   INTEGER NOT NULL REFERENCES room_types(id),
        room_id            INTEGER REFERENCES rooms(id),
        rate_plan_id       INTEGER NOT NULL REFERENCES rate_plans(id),
        fixed_rate_minor   INTEGER,
        payment_method     TEXT NOT NULL DEFAULT 'CASH'
                           CHECK (payment_method IN ('CASH', 'CARD', 'BANK_TRANSFER', 'DIRECT_BILL', 'CHEQUE')),
        no_post_flag       INTEGER NOT NULL DEFAULT 0,
        do_not_move        INTEGER NOT NULL DEFAULT 0 CHECK (do_not_move IN (0, 1)),
        is_open_folio      INTEGER NOT NULL DEFAULT 0 CHECK (is_open_folio IN (0, 1)),
        eta                TEXT,
        queue_entered_at   TEXT,
        source_channel     TEXT NOT NULL DEFAULT 'DIRECT',
        cancel_reason      TEXT,
        checked_in_at      TEXT,
        checked_out_at     TEXT,
        created_by         INTEGER NOT NULL REFERENCES users(id),
        created_at         TEXT NOT NULL DEFAULT (datetime('now')),
        is_room_locked     INTEGER NOT NULL DEFAULT 0 CHECK (is_room_locked IN (0, 1)),
        CHECK (departure_date > arrival_date OR (is_day_use = 1 AND departure_date = arrival_date))
      );
      INSERT INTO reservations_t2 (
        id, property_id, confirmation_no, guest_profile_id, company_profile_id, agent_profile_id,
        status, hold_expires_at, arrival_date, departure_date, is_day_use, adults, children,
        room_type_id, rtc_room_type_id, room_id, rate_plan_id, fixed_rate_minor,
        payment_method, no_post_flag, do_not_move, is_open_folio, eta, queue_entered_at,
        source_channel, cancel_reason, checked_in_at, checked_out_at, created_by, created_at, is_room_locked
      )
      SELECT
        id,
        ${cols.has('property_id') ? 'COALESCE(property_id, 1)' : '1'},
        confirmation_no, guest_profile_id, company_profile_id, agent_profile_id,
        status,
        ${cols.has('hold_expires_at') ? 'hold_expires_at' : 'NULL'},
        arrival_date, departure_date, is_day_use, adults, children,
        room_type_id, rtc_room_type_id, room_id, rate_plan_id, fixed_rate_minor,
        payment_method, no_post_flag,
        ${cols.has('do_not_move') ? 'COALESCE(do_not_move, 0)' : cols.has('is_room_locked') ? 'COALESCE(is_room_locked, 0)' : '0'},
        ${cols.has('is_open_folio') ? 'COALESCE(is_open_folio, 0)' : '0'},
        eta, queue_entered_at, source_channel, cancel_reason, checked_in_at, checked_out_at,
        created_by, created_at,
        ${cols.has('is_room_locked') ? 'COALESCE(is_room_locked, 0)' : '0'}
      FROM reservations;
      DROP TABLE reservations;
      ALTER TABLE reservations_t2 RENAME TO reservations;
      CREATE INDEX IF NOT EXISTS idx_reservations_property ON reservations(property_id, status, arrival_date);
      CREATE INDEX IF NOT EXISTS idx_reservations_option_hold ON reservations(status, hold_expires_at);
    `);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

function ensureManagerNotificationsArEvent(db: DatabaseSync): void {
  const sql = getTableSql(db, 'manager_notifications');
  if (sql.includes('AR_CREDIT_OVERRIDE') && sql.includes('RESTRICTED_GUEST_OVERRIDE')) return;

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      CREATE TABLE manager_notifications_t2 (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        property_id     INTEGER NOT NULL DEFAULT 1 REFERENCES properties(id) ON DELETE CASCADE,
        event_type      TEXT NOT NULL CHECK (event_type IN (
                          'RECEPTION_DISCOUNT_OVERRIDE',
                          'CASH_VARIANCE',
                          'VOID_ENTRY',
                          'ECONOMAT_BLOCKER',
                          'NIGHT_AUDIT_WARNING',
                          'ROOM_DISCREPANCY',
                          'AR_CREDIT_OVERRIDE',
                          'RESTRICTED_GUEST_OVERRIDE',
                          'OPEN_FOLIO_CHECKOUT'
                        )),
        severity        TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
        actor_user_id   INTEGER NOT NULL REFERENCES users(id),
        entity_type     TEXT NOT NULL,
        entity_id       INTEGER NOT NULL,
        message         TEXT NOT NULL,
        acknowledged_at TEXT,
        acknowledged_by INTEGER REFERENCES users(id),
        created_at      TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO manager_notifications_t2 (
        id, property_id, event_type, severity, actor_user_id, entity_type, entity_id,
        message, acknowledged_at, acknowledged_by, created_at
      )
      SELECT id, property_id, event_type, severity, actor_user_id, entity_type, entity_id,
             message, acknowledged_at, acknowledged_by, created_at
      FROM manager_notifications;
      DROP TABLE manager_notifications;
      ALTER TABLE manager_notifications_t2 RENAME TO manager_notifications;
      CREATE INDEX IF NOT EXISTS idx_manager_notifications_property ON manager_notifications(property_id, acknowledged_at);
    `);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

function rebuildHousekeepingBoardView(db: DatabaseSync): void {
  db.exec(`
    DROP VIEW IF EXISTS v_housekeeping_board;
    CREATE VIEW v_housekeeping_board AS
    SELECT r.id AS room_id, r.property_id, r.room_number, r.floor, rt.code AS room_type_code,
           r.hk_status, r.fo_status, r.dirty_since, r.ooo_since, r.ooo_reason,
           EXISTS (
             SELECT 1 FROM room_blocks_ooo b
             WHERE b.room_id = r.id
               AND b.block_type = 'OOO'
               AND b.start_date <= prop.current_business_date
               AND b.end_date >= prop.current_business_date
           ) AS is_ooo,
           r.hk_reported_occupancy, r.hk_reported_persons, r.hk_reported_at,
           res.eta AS next_arrival_eta,
           res.queue_entered_at, p.vip_level
    FROM rooms r
    JOIN properties prop ON prop.id = r.property_id
    JOIN room_types rt ON rt.id = r.room_type_id
    LEFT JOIN reservations res
           ON res.room_id = r.id
          AND res.property_id = r.property_id
          AND res.status = 'CONFIRMED'
          AND res.arrival_date = prop.current_business_date
    LEFT JOIN profiles p ON p.id = res.guest_profile_id
    WHERE r.is_active = 1;
  `);
}

export function applyTranche2Migration(db: DatabaseSync): void {
  const m5 = readFileSync(resolve(PROJECT_ROOT, 'infra/db/05_tranche2_operations_and_cashier.sql'), 'utf8');
  db.exec(m5);

  upgradeStampDutyBracketsToLf2025(db);
  ensureProfileSecurityAndCreditColumns(db);
  ensureRoomsMaintenanceColumns(db);
  ensureCashierTranche2Columns(db);
  ensureReservationsTranche2Schema(db);
  ensureManagerNotificationsArEvent(db);
  rebuildHousekeepingBoardView(db);
}
