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
 * Migration idempotente Sprint v2.0-E :
 * - Double grand livre natif SCF <-> USALI 12e édition révisée (Schedules 1..16)
 * - Yield Management anti-dumping (`brand_floor_minor`, BAR 12 paliers,
 *   calendrier événements, audit commissions OTA).
 */
export function applyV20UsaliYieldMigration(db: DatabaseSync): void {
  db.exec(`
    -- ===================== USALI 12e EDITION =====================
    CREATE TABLE IF NOT EXISTS usali12_account_mappings (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id      INTEGER NOT NULL,
      scf_account      TEXT NOT NULL,
      transaction_code TEXT,
      cost_center_code TEXT,
      usali12_schedule TEXT NOT NULL CHECK (
        usali12_schedule IN (
          'SCH1_ROOMS','SCH1_1_EXEC_LOUNGE','SCH2_FB','SCH3_OTHER_OPERATED',
          'SCH4_MISC','SCH5_ADMIN','SCH6_IT','SCH7_SALES_MKT','SCH8_POM',
          'SCH9_EWW','SCH11_NON_OP','SCH15_PAYROLL_FTE','SCH16_BRAND_OP'
        )
      ),
      usali12_line_code TEXT NOT NULL,
      sub_segment       TEXT,
      UNIQUE(property_id, scf_account, transaction_code, cost_center_code)
    );

    CREATE TABLE IF NOT EXISTS eww_utility_readings (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id          INTEGER NOT NULL,
      period_month         TEXT NOT NULL,
      utility_type         TEXT NOT NULL CHECK (
        utility_type IN (
          'ELECTRICITY_KWH','GAS_M3','FUEL_L','WATER_MUNICIPAL_M3','WATER_WELL_M3',
          'WASTE_ORGANIC_KG','WASTE_RECYCLABLE_KG','WASTE_GENERAL_KG','SOLAR_KWH'
        )
      ),
      quantity             REAL NOT NULL CHECK (quantity >= 0),
      cost_minor           INTEGER NOT NULL CHECK (cost_minor >= 0),
      scope_emission       TEXT NOT NULL DEFAULT 'NONE' CHECK (scope_emission IN ('SCOPE_1','SCOPE_2','NONE')),
      co2_factor_kg_per_unit REAL NOT NULL DEFAULT 0,
      recorded_by          INTEGER NOT NULL,
      created_at           TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_eww_readings_prop_month
      ON eww_utility_readings(property_id, period_month);

    CREATE TABLE IF NOT EXISTS payroll_fte_monthly (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id         INTEGER NOT NULL,
      period_month        TEXT NOT NULL,
      department_schedule TEXT NOT NULL,
      staff_tier          TEXT NOT NULL CHECK (staff_tier IN ('MANAGEMENT','NON_MANAGEMENT')),
      paid_hours          REAL NOT NULL CHECK (paid_hours >= 0),
      fte_count           REAL NOT NULL CHECK (fte_count >= 0),
      gross_cost_minor    INTEGER NOT NULL CHECK (gross_cost_minor >= 0),
      UNIQUE(property_id, period_month, department_schedule, staff_tier)
    );

    CREATE TABLE IF NOT EXISTS brand_operator_fees (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id   INTEGER NOT NULL,
      period_month  TEXT NOT NULL,
      fee_type      TEXT NOT NULL CHECK (
        fee_type IN ('BASE_MANAGEMENT','INCENTIVE_FEE','MARKETING_GLOBAL','SYSTEM_RESERVATION','LOYALTY_COST')
      ),
      amount_minor  INTEGER NOT NULL CHECK (amount_minor >= 0),
      currency_code TEXT NOT NULL DEFAULT 'DZD',
      reference     TEXT
    );

    CREATE TABLE IF NOT EXISTS digital_marketing_spend (
      id                         INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id                INTEGER NOT NULL,
      period_month               TEXT NOT NULL,
      line_type                  TEXT NOT NULL CHECK (line_type IN ('PAID_SEARCH','DISPLAY','SOCIAL')),
      amount_minor               INTEGER NOT NULL CHECK (amount_minor >= 0),
      direct_bookings_attributed INTEGER NOT NULL DEFAULT 0
    );

    -- ===================== YIELD MANAGEMENT =====================
    CREATE TABLE IF NOT EXISTS yield_bar_tiers (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id       INTEGER NOT NULL,
      room_type_id      INTEGER NOT NULL,
      tier_no           INTEGER NOT NULL CHECK (tier_no BETWEEN 1 AND 12),
      occupancy_min_pct INTEGER NOT NULL CHECK (occupancy_min_pct BETWEEN 0 AND 100),
      rate_minor        INTEGER NOT NULL CHECK (rate_minor >= 0),
      min_los           INTEGER NOT NULL DEFAULT 1 CHECK (min_los >= 1),
      cta               INTEGER NOT NULL DEFAULT 0 CHECK (cta IN (0, 1)),
      ctd               INTEGER NOT NULL DEFAULT 0 CHECK (ctd IN (0, 1)),
      UNIQUE(property_id, room_type_id, tier_no)
    );

    CREATE TABLE IF NOT EXISTS yield_events_calendar (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id  INTEGER NOT NULL,
      start_date   TEXT NOT NULL,
      end_date     TEXT NOT NULL,
      label        TEXT NOT NULL,
      demand_level TEXT NOT NULL CHECK (demand_level IN ('LOW','MEDIUM','HIGH','PEAK')),
      min_tier_no  INTEGER NOT NULL DEFAULT 1 CHECK (min_tier_no BETWEEN 1 AND 12)
    );

    CREATE TABLE IF NOT EXISTS ota_commission_audits (
      id                        INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id               INTEGER NOT NULL,
      period_month              TEXT NOT NULL,
      channel_code              TEXT NOT NULL,
      reservation_id            INTEGER NOT NULL,
      gross_amount_minor        INTEGER NOT NULL,
      commission_rate_bps       INTEGER NOT NULL,
      expected_commission_minor INTEGER NOT NULL,
      billed_commission_minor   INTEGER NOT NULL,
      status                    TEXT NOT NULL CHECK (
        status IN ('MATCHED','DISPUTE_NO_SHOW','DISPUTE_CANCELLED','DISPUTE_AMOUNT')
      ),
      currency_code             TEXT NOT NULL DEFAULT 'EUR',
      fx_official_rate          REAL NOT NULL DEFAULT 1
    );
  `);

  addColumnIfMissing(
    db,
    'room_types',
    'brand_floor_minor',
    'INTEGER NOT NULL DEFAULT 0 CHECK (brand_floor_minor >= 0)'
  );
}
