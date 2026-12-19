import type { DatabaseSync } from 'node:sqlite';

/**
 * Migration idempotente v2.0-B — Hardware FIAS & Channel Manager OTA + PolicyMaster
 * (ID-003, ID-004, ID-011, ID-028, ID-418..428).
 */
export function applyV20ChannelManagerMigration(db: DatabaseSync): void {
  db.exec(`
    -- Bus Hardware hôtelier
    CREATE TABLE IF NOT EXISTS hardware_endpoints (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id   INTEGER NOT NULL,
      kind          TEXT NOT NULL CHECK (kind IN ('ONITY_FIAS','VINGCARD_VISIONLINE','RADIUS_WIFI','ESC_POS_PRINTER')),
      name          TEXT NOT NULL,
      host          TEXT NOT NULL,
      port          INTEGER NOT NULL,
      is_enabled    INTEGER NOT NULL DEFAULT 1,
      last_seen_at  TEXT,
      last_error    TEXT,
      updated_at    TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hardware_dispatch_log (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id     INTEGER NOT NULL,
      endpoint_id     INTEGER,
      kind            TEXT NOT NULL,
      command_type    TEXT NOT NULL,
      reservation_id  INTEGER,
      payload_raw     TEXT NOT NULL,
      response_raw    TEXT,
      status          TEXT NOT NULL CHECK (status IN ('PENDING','SENT','ACK','FAILED')),
      attempts        INTEGER NOT NULL DEFAULT 0,
      last_error      TEXT,
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_hw_dispatch_pending
      ON hardware_dispatch_log(property_id, status);

    CREATE TABLE IF NOT EXISTS wifi_guest_vouchers (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id    INTEGER NOT NULL,
      reservation_id INTEGER NOT NULL,
      room_number    TEXT NOT NULL,
      username       TEXT NOT NULL UNIQUE,
      password       TEXT NOT NULL,
      status         TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
      issued_at      TEXT NOT NULL,
      revoked_at     TEXT
    );

    -- PolicyMaster (source unique de vérité diffusée en JSON-LD)
    CREATE TABLE IF NOT EXISTS property_policy_master (
      property_id          INTEGER PRIMARY KEY,
      checkin_time         TEXT NOT NULL DEFAULT '14:00',
      checkout_time        TEXT NOT NULL DEFAULT '12:00',
      star_rating          INTEGER NOT NULL DEFAULT 4 CHECK (star_rating BETWEEN 0 AND 5),
      total_rooms_declared INTEGER NOT NULL DEFAULT 0 CHECK (total_rooms_declared >= 0),
      alcohol_policy       TEXT NOT NULL DEFAULT 'NO_ALCOHOL',
      pets_allowed         INTEGER NOT NULL DEFAULT 0 CHECK (pets_allowed IN (0, 1)),
      min_checkin_age      INTEGER NOT NULL DEFAULT 18 CHECK (min_checkin_age >= 18),
      shuttle_policy_json  TEXT NOT NULL DEFAULT '{}',
      updated_at           TEXT NOT NULL
    );

    -- Channel Manager OTA bidirectionnel
    CREATE TABLE IF NOT EXISTS channel_mappings (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id      INTEGER NOT NULL,
      channel_code     TEXT NOT NULL,
      external_room_id TEXT NOT NULL,
      room_type_id     INTEGER NOT NULL,
      external_rate_id TEXT NOT NULL,
      rate_plan_id     INTEGER NOT NULL,
      meal_plan_code   TEXT NOT NULL DEFAULT 'RO' CHECK (meal_plan_code IN ('RO','BB','HB','FB','AI')),
      is_active        INTEGER NOT NULL DEFAULT 1,
      UNIQUE(property_id, channel_code, external_room_id, external_rate_id)
    );

    CREATE TABLE IF NOT EXISTS channel_sync_queue (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id     INTEGER NOT NULL,
      channel_code    TEXT NOT NULL,
      direction       TEXT NOT NULL CHECK (direction IN ('OUTBOUND_ARI','INBOUND_RES')),
      external_ref    TEXT,
      idempotency_key TEXT NOT NULL UNIQUE,
      payload_json    TEXT NOT NULL,
      status          TEXT NOT NULL CHECK (status IN ('PENDING','SENT','ACK','FAILED','UNMAPPED')),
      attempts        INTEGER NOT NULL DEFAULT 0,
      last_error      TEXT,
      created_at      TEXT NOT NULL,
      acked_at        TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_channel_sync_status
      ON channel_sync_queue(property_id, status, direction);

    CREATE TABLE IF NOT EXISTS ota_cancellation_acks (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id    INTEGER NOT NULL,
      reservation_id INTEGER NOT NULL,
      channel_code   TEXT NOT NULL,
      external_ref   TEXT,
      status         TEXT NOT NULL DEFAULT 'OTA_CANCELLATION_ACK_REQUIRED'
                     CHECK (status IN ('OTA_CANCELLATION_ACK_REQUIRED','ACKED')),
      created_at     TEXT NOT NULL,
      acked_at       TEXT,
      acked_by       INTEGER
    );

    CREATE TABLE IF NOT EXISTS ota_unmapped_reservations (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id      INTEGER NOT NULL,
      channel_code     TEXT NOT NULL,
      external_ref     TEXT NOT NULL UNIQUE,
      external_room_id TEXT,
      external_rate_id TEXT,
      guest_name       TEXT NOT NULL,
      arrival_date     TEXT NOT NULL,
      departure_date   TEXT NOT NULL,
      meal_plan_code   TEXT NOT NULL DEFAULT 'RO',
      unmapped_rate_flag INTEGER NOT NULL DEFAULT 1,
      mapped_room_type_id INTEGER,
      mapped_rate_plan_id INTEGER,
      created_at       TEXT NOT NULL
    );
  `);
}
