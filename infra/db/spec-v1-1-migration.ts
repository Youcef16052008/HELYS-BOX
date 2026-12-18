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

function seedDefaultStampDutyBrackets(db: DatabaseSync): void {
  const count = db.prepare(`SELECT COUNT(*) AS cnt FROM stamp_duty_brackets`).get() as { cnt: number };
  if (count.cnt > 0) return;

  // Barème légal DZ (LF 2025/2026) sur encaissements espèces :
  // - <= 300 DA (30 000 minor) : 0 DA (exonéré)
  // - 300,01 DA .. 30 000 DA (3 000 000 minor) : 1 % (100 bps), tranche 100 DA entamée, min 5 DA (500 minor)
  // - 30 000,01 DA .. 100 000 DA (10 000 000 minor) : 1,5 % (150 bps)
  // - > 100 000 DA : 2 % (200 bps)
  db.exec(`
    INSERT INTO stamp_duty_brackets
      (effective_from, min_amount_minor, max_amount_minor, rate_bps, min_duty_minor, max_duty_minor, is_active)
    VALUES
      ('2025-01-01', 0,          30000,    0,   0,   0,    1),
      ('2025-01-01', 30001,      3000000,  100, 500, NULL, 1),
      ('2025-01-01', 3000001,    10000000, 150, 500, NULL, 1),
      ('2025-01-01', 10000001,   NULL,     200, 500, NULL, 1);
  `);
}

function ensureSecurityPolicyPerProperty(db: DatabaseSync): void {
  const cols = getColumns(db, 'hotel_security_policy');
  if (cols.has('property_id')) return;

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      CREATE TABLE hotel_security_policy_new (
        id                                  INTEGER PRIMARY KEY AUTOINCREMENT,
        property_id                         INTEGER NOT NULL UNIQUE REFERENCES properties(id) ON DELETE CASCADE,
        manager_pin_hash                    TEXT,
        reception_max_discount_pct          INTEGER NOT NULL DEFAULT 0 CHECK (reception_max_discount_pct BETWEEN 0 AND 100),
        reception_max_cashout_minor         INTEGER NOT NULL DEFAULT 200000 CHECK (reception_max_cashout_minor >= 0),
        reception_daily_cashout_limit_minor INTEGER NOT NULL DEFAULT 500000 CHECK (reception_daily_cashout_limit_minor >= 0),
        blind_cashier_closing               INTEGER NOT NULL DEFAULT 1 CHECK (blind_cashier_closing IN (0, 1)),
        updated_at                          TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO hotel_security_policy_new (
        id, property_id, manager_pin_hash, reception_max_discount_pct,
        reception_max_cashout_minor, reception_daily_cashout_limit_minor,
        blind_cashier_closing, updated_at
      )
      SELECT id, 1, manager_pin_hash, reception_max_discount_pct,
             reception_max_cashout_minor, reception_daily_cashout_limit_minor,
             blind_cashier_closing, updated_at
      FROM hotel_security_policy;
      DROP TABLE hotel_security_policy;
      ALTER TABLE hotel_security_policy_new RENAME TO hotel_security_policy;
      CREATE INDEX IF NOT EXISTS idx_security_policy_property ON hotel_security_policy(property_id);
    `);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

function ensureManagerNotificationsUpgraded(db: DatabaseSync): void {
  const cols = getColumns(db, 'manager_notifications');
  const sql = getTableSql(db, 'manager_notifications');
  if (cols.has('property_id') && sql.includes('ROOM_DISCREPANCY')) return;

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    const propSelect = cols.has('property_id') ? 'COALESCE(property_id, 1)' : '1';
    db.exec(`
      CREATE TABLE manager_notifications_new (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        property_id     INTEGER NOT NULL DEFAULT 1 REFERENCES properties(id) ON DELETE CASCADE,
        event_type      TEXT NOT NULL CHECK (event_type IN (
                          'RECEPTION_DISCOUNT_OVERRIDE',
                          'CASH_VARIANCE',
                          'VOID_ENTRY',
                          'ECONOMAT_BLOCKER',
                          'NIGHT_AUDIT_WARNING',
                          'ROOM_DISCREPANCY'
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
      INSERT INTO manager_notifications_new (
        id, property_id, event_type, severity, actor_user_id, entity_type, entity_id,
        message, acknowledged_at, acknowledged_by, created_at
      )
      SELECT id, ${propSelect}, event_type, severity, actor_user_id, entity_type, entity_id,
             message, acknowledged_at, acknowledged_by, created_at
      FROM manager_notifications;
      DROP TABLE manager_notifications;
      ALTER TABLE manager_notifications_new RENAME TO manager_notifications;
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

function ensureReservationsSupportsCheque(db: DatabaseSync): void {
  const sql = getTableSql(db, 'reservations');
  if (sql.includes("'CHEQUE'")) return;

  const cols = getColumns(db, 'reservations');
  const hasRoomLocked = cols.has('is_room_locked');
  const hasPropertyId = cols.has('property_id');

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      DROP VIEW IF EXISTS v_housekeeping_board;
      CREATE TABLE reservations_new (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        property_id        INTEGER NOT NULL DEFAULT 1 REFERENCES properties(id),
        confirmation_no    TEXT NOT NULL UNIQUE,
        guest_profile_id   INTEGER NOT NULL REFERENCES profiles(id),
        company_profile_id INTEGER REFERENCES profiles(id),
        agent_profile_id   INTEGER REFERENCES profiles(id),
        status             TEXT NOT NULL DEFAULT 'CONFIRMED'
                           CHECK (status IN ('CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'NO_SHOW')),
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
      INSERT INTO reservations_new (
        id, property_id, confirmation_no, guest_profile_id, company_profile_id, agent_profile_id,
        status, arrival_date, departure_date, is_day_use, adults, children,
        room_type_id, rtc_room_type_id, room_id, rate_plan_id, fixed_rate_minor,
        payment_method, no_post_flag, eta, queue_entered_at, source_channel,
        cancel_reason, checked_in_at, checked_out_at, created_by, created_at, is_room_locked
      )
      SELECT
        id, ${hasPropertyId ? 'COALESCE(property_id, 1)' : '1'},
        confirmation_no, guest_profile_id, company_profile_id, agent_profile_id,
        status, arrival_date, departure_date, is_day_use, adults, children,
        room_type_id, rtc_room_type_id, room_id, rate_plan_id, fixed_rate_minor,
        payment_method, no_post_flag, eta, queue_entered_at, source_channel,
        cancel_reason, checked_in_at, checked_out_at, created_by, created_at,
        ${hasRoomLocked ? 'COALESCE(is_room_locked, 0)' : '0'}
      FROM reservations;
      DROP TABLE reservations;
      ALTER TABLE reservations_new RENAME TO reservations;
      CREATE INDEX IF NOT EXISTS idx_reservations_property ON reservations(property_id, status, arrival_date);
    `);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

function ensureInvoicesHardened(db: DatabaseSync): void {
  const cols = getColumns(db, 'invoices');
  if (!cols.has('property_id')) {
    db.exec(`ALTER TABLE invoices ADD COLUMN property_id INTEGER NOT NULL DEFAULT 1`);
  }
  if (!cols.has('doc_type')) {
    db.exec(`ALTER TABLE invoices ADD COLUMN doc_type TEXT NOT NULL DEFAULT 'INV'`);
  }
  if (!cols.has('prev_hash')) {
    db.exec(`ALTER TABLE invoices ADD COLUMN prev_hash TEXT`);
  }
  if (!cols.has('doc_hash')) {
    db.exec(`ALTER TABLE invoices ADD COLUMN doc_hash TEXT`);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_invoices_property ON invoices(property_id, business_date)`);

  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_invoices_immutable_update
    BEFORE UPDATE ON invoices
    BEGIN
      SELECT RAISE(ABORT, 'INVOICE_IMMUTABLE: facture scellee, modification interdite (emettre un avoir CN).');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_invoices_immutable_delete
    BEFORE DELETE ON invoices
    BEGIN
      SELECT RAISE(ABORT, 'INVOICE_IMMUTABLE: suppression physique de facture interdite.');
    END;
  `);
}

function ensureAuditLogsImmutable(db: DatabaseSync): void {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_audit_logs_immutable_update
    BEFORE UPDATE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'AUDIT_LOG_IMMUTABLE: journal d audit immuable, modification interdite.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_audit_logs_immutable_delete
    BEFORE DELETE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'AUDIT_LOG_IMMUTABLE: journal d audit immuable, suppression interdite.');
    END;
  `);
}

function ensureRoomsPhysicalCheckColumns(db: DatabaseSync): void {
  const cols = getColumns(db, 'rooms');
  if (!cols.has('hk_reported_occupancy')) {
    db.exec(`ALTER TABLE rooms ADD COLUMN hk_reported_occupancy TEXT CHECK (hk_reported_occupancy IN ('VACANT', 'OCCUPIED'))`);
  }
  if (!cols.has('hk_reported_persons')) {
    db.exec(`ALTER TABLE rooms ADD COLUMN hk_reported_persons INTEGER CHECK (hk_reported_persons IS NULL OR hk_reported_persons >= 0)`);
  }
  if (!cols.has('hk_reported_at')) {
    db.exec(`ALTER TABLE rooms ADD COLUMN hk_reported_at TEXT`);
  }
  if (!cols.has('hk_reported_by')) {
    db.exec(`ALTER TABLE rooms ADD COLUMN hk_reported_by INTEGER`);
  }
}

function recreatePropertyScopedIndexesAndViews(db: DatabaseSync): void {
  db.exec(`
    DROP INDEX IF EXISTS uq_ledger_chain_seq;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_chain_seq
    ON ledger_entries(property_id, chain_seq)
    WHERE chain_seq IS NOT NULL;

    DROP INDEX IF EXISTS uq_open_cashier_session;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_open_cashier_session
    ON cashier_sessions(property_id, user_id)
    WHERE status = 'OPEN';

    DROP VIEW IF EXISTS v_housekeeping_board;
    CREATE VIEW v_housekeeping_board AS
    SELECT r.id AS room_id, r.property_id, r.room_number, r.floor, rt.code AS room_type_code,
           r.hk_status, r.fo_status,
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

    DROP VIEW IF EXISTS v_reception_recent_payments;
    CREATE VIEW v_reception_recent_payments AS
    SELECT le.id, le.property_id, le.business_date, le.cashier_session_id, le.entry_type,
           le.amount_minor, le.reference, le.created_at, tc.label AS payment_label
    FROM ledger_entries le
    JOIN properties prop ON prop.id = le.property_id
    JOIN transaction_codes tc ON tc.id = le.transaction_code_id
    WHERE le.entry_type IN ('PAYMENT', 'DEPOSIT')
      AND le.business_date = prop.current_business_date
    ORDER BY le.id DESC
    LIMIT 3;
  `);
}

export function ensureAlgerianFiscalTransactionCodes(db: DatabaseSync): void {
  const count = db.prepare(`SELECT COUNT(*) AS cnt FROM transaction_codes`).get() as { cnt: number };
  if (count.cnt === 0) return;

  const extraCodes = [
    ['TVA19', 'TVA Prestations & Restauration 19%', 'TAX', 0, 1],
    ['TAXE_SEJOUR', 'Taxe de Sejour Communale', 'TAX', 0, 1],
    ['TIMBRE', 'Droit de Timbre Especes', 'TAX', 0, 1],
    ['CHEQUE', 'Cheque Bancaire / Postal', 'PAYMENT', 0, 0],
    ['BANK_TRANSFER', 'Virement Bancaire / CCP', 'PAYMENT', 0, 0],
  ] as const;

  const stmt = db.prepare(
    `INSERT OR IGNORE INTO transaction_codes (code, label, category, default_tax_bps, is_system_only)
     VALUES (?, ?, ?, ?, ?)`
  );
  for (const [code, label, category, bps, sysOnly] of extraCodes) {
    stmt.run(code, label, category, bps, sysOnly);
  }
}

export function applySpecV11Migration(db: DatabaseSync): void {
  const m4 = readFileSync(resolve(PROJECT_ROOT, 'infra/db/04_spec_v1_1_fiscal_and_isolation.sql'), 'utf8');
  db.exec(m4);

  const propCols = getColumns(db, 'properties');
  if (!propCols.has('tax_regime')) {
    db.exec(`ALTER TABLE properties ADD COLUMN tax_regime TEXT NOT NULL DEFAULT 'REEL' CHECK (tax_regime IN ('REEL', 'IFU'))`);
  }

  seedDefaultStampDutyBrackets(db);
  ensureSecurityPolicyPerProperty(db);
  ensureManagerNotificationsUpgraded(db);
  ensureReservationsSupportsCheque(db);
  ensureInvoicesHardened(db);
  ensureAuditLogsImmutable(db);
  ensureRoomsPhysicalCheckColumns(db);
  recreatePropertyScopedIndexesAndViews(db);
  ensureAlgerianFiscalTransactionCodes(db);
}
