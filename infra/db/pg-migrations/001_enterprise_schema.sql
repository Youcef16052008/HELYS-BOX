-- HELYS Enterprise PostgreSQL 16+ Schema (v2.0-A)
-- Montants strictement en BIGINT (centimes / minor units). Dates ISO YYYY-MM-DD.
-- Zéro module bar/alcool. Zéro PAN/CVV.

CREATE TABLE IF NOT EXISTS organizations (
  id         BIGSERIAL PRIMARY KEY,
  code       TEXT UNIQUE,
  name       TEXT NOT NULL,
  mode       TEXT NOT NULL DEFAULT 'MULTI' CHECK (mode IN ('SINGLE', 'MULTI')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS legal_entities (
  id              BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  legal_name      TEXT NOT NULL,
  rc              TEXT NOT NULL DEFAULT '',
  nif             TEXT NOT NULL DEFAULT '',
  nis             TEXT NOT NULL DEFAULT '',
  ai              TEXT NOT NULL DEFAULT '',
  tax_regime      TEXT NOT NULL DEFAULT 'REEL' CHECK (tax_regime IN ('REEL', 'IFU')),
  currency_code   TEXT NOT NULL DEFAULT 'DZD',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS properties (
  id                    BIGSERIAL PRIMARY KEY,
  organization_id       BIGINT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  legal_entity_id       BIGINT REFERENCES legal_entities(id),
  code                  TEXT NOT NULL UNIQUE,
  site_code             TEXT UNIQUE,
  name                  TEXT NOT NULL,
  deploy_role           TEXT NOT NULL DEFAULT 'CLOUD_HUB'
                        CHECK (deploy_role IN ('STANDALONE', 'EDGE_NODE', 'CLOUD_HUB')),
  currency_code         TEXT NOT NULL DEFAULT 'DZD',
  current_business_date DATE NOT NULL,
  tourist_tax_minor     BIGINT NOT NULL DEFAULT 50000 CHECK (tourist_tax_minor >= 0),
  is_active             BOOLEAN NOT NULL DEFAULT TRUE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
  id            BIGSERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('ADMIN','MANAGER','RECEPTION','HOUSEKEEPING','AUDITOR')),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_org_roles (
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id BIGINT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('ADMIN','MANAGER','RECEPTION','HOUSEKEEPING','AUDITOR')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, organization_id)
);

CREATE TABLE IF NOT EXISTS user_properties (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  property_id BIGINT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('ADMIN','MANAGER','RECEPTION','HOUSEKEEPING','AUDITOR')),
  PRIMARY KEY (user_id, property_id)
);

CREATE TABLE IF NOT EXISTS room_types (
  id              BIGSERIAL PRIMARY KEY,
  property_id     BIGINT NOT NULL REFERENCES properties(id),
  code            TEXT NOT NULL,
  name            TEXT NOT NULL,
  max_adults      INTEGER NOT NULL DEFAULT 2,
  max_children    INTEGER NOT NULL DEFAULT 1,
  base_rate_minor BIGINT NOT NULL CHECK (base_rate_minor >= 0),
  UNIQUE (property_id, code)
);

CREATE TABLE IF NOT EXISTS rooms (
  id           BIGSERIAL PRIMARY KEY,
  property_id  BIGINT NOT NULL REFERENCES properties(id),
  room_number  TEXT NOT NULL,
  room_type_id BIGINT NOT NULL REFERENCES room_types(id),
  hk_status    TEXT NOT NULL DEFAULT 'CLEAN' CHECK (hk_status IN ('DIRTY','PICKUP','CLEAN','INSPECTED')),
  fo_status    TEXT NOT NULL DEFAULT 'VACANT' CHECK (fo_status IN ('VACANT','OCCUPIED')),
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (property_id, room_number)
);

CREATE TABLE IF NOT EXISTS channel_quotas (
  id           BIGSERIAL PRIMARY KEY,
  property_id  BIGINT NOT NULL REFERENCES properties(id),
  room_type_id BIGINT NOT NULL REFERENCES room_types(id),
  stay_date    DATE NOT NULL,
  channel_code TEXT NOT NULL CHECK (channel_code IN ('DIRECT','BOOKING','EXPEDIA','NRESERVI','AGENCY')),
  max_rooms    INTEGER NOT NULL CHECK (max_rooms >= 0),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (property_id, room_type_id, stay_date, channel_code)
);

CREATE TABLE IF NOT EXISTS direct_booking_holds (
  id                     BIGSERIAL PRIMARY KEY,
  property_id            BIGINT NOT NULL REFERENCES properties(id),
  hold_token             TEXT NOT NULL UNIQUE,
  room_type_id           BIGINT NOT NULL REFERENCES room_types(id),
  rate_plan_id           BIGINT NOT NULL,
  arrival_date           DATE NOT NULL,
  departure_date         DATE NOT NULL,
  adults                 INTEGER NOT NULL CHECK (adults >= 1),
  children               INTEGER NOT NULL DEFAULT 0 CHECK (children >= 0),
  meal_plan_code         TEXT NOT NULL CHECK (meal_plan_code IN ('RO','BB','HB','FB')),
  guest_payload_json     JSONB NOT NULL,
  total_ttc_minor        BIGINT NOT NULL CHECK (total_ttc_minor >= 0),
  deposit_required_minor BIGINT NOT NULL CHECK (deposit_required_minor >= 0),
  payment_link_id        BIGINT,
  status                 TEXT NOT NULL CHECK (status IN ('HOLD','CONFIRMED','EXPIRED','CANCELLED')),
  expires_at             TIMESTAMPTZ NOT NULL,
  reservation_id         BIGINT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id                   BIGSERIAL PRIMARY KEY,
  property_id          BIGINT NOT NULL REFERENCES properties(id),
  business_date        DATE NOT NULL,
  folio_window_id      BIGINT NOT NULL,
  transaction_code_id  BIGINT NOT NULL,
  agent_user_id        BIGINT NOT NULL,
  entry_type           TEXT NOT NULL,
  amount_minor         BIGINT NOT NULL,
  reference            TEXT,
  chain_seq            BIGINT,
  prev_hash            TEXT,
  entry_hash           TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS night_audit_runs (
  id              BIGSERIAL PRIMARY KEY,
  property_id     BIGINT NOT NULL REFERENCES properties(id),
  business_date   DATE NOT NULL,
  status          TEXT NOT NULL,
  ran_by_user_id  BIGINT NOT NULL,
  summary_json    JSONB NOT NULL,
  prev_hash       TEXT,
  audit_hash      TEXT,
  completed_at    TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS fiscal_z_seals (
  id                  BIGSERIAL PRIMARY KEY,
  property_id         BIGINT NOT NULL REFERENCES properties(id),
  z_number            BIGINT NOT NULL,
  business_date       DATE NOT NULL,
  grand_total_minor   BIGINT NOT NULL,
  prev_z_hash         TEXT,
  z_hash              TEXT NOT NULL,
  sealed_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (property_id, z_number)
);

CREATE TABLE IF NOT EXISTS ar_settlements (
  id                 BIGSERIAL PRIMARY KEY,
  property_id        BIGINT NOT NULL REFERENCES properties(id),
  company_profile_id BIGINT NOT NULL,
  invoice_id         BIGINT NOT NULL,
  amount_minor       BIGINT NOT NULL CHECK (amount_minor > 0),
  payment_method     TEXT NOT NULL CHECK (payment_method IN ('BANK_TRANSFER','CHEQUE','CARD','CASH')),
  payment_reference  TEXT,
  received_at        DATE NOT NULL,
  recorded_by        BIGINT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS guest_complaints (
  id            BIGSERIAL PRIMARY KEY,
  property_id   BIGINT NOT NULL REFERENCES properties(id),
  complaint_no  TEXT NOT NULL UNIQUE,
  business_date DATE NOT NULL,
  guest_name    TEXT NOT NULL,
  category      TEXT NOT NULL CHECK (category IN ('CLEANLINESS','MAINTENANCE','NOISE','BILLING','SERVICE','OTHER')),
  severity      TEXT NOT NULL CHECK (severity IN ('LOW','MEDIUM','CRITICAL')),
  description   TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','RESOLVED')),
  created_by    BIGINT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS intercompany_transfers (
  id                        BIGSERIAL PRIMARY KEY,
  organization_id           BIGINT NOT NULL REFERENCES organizations(id),
  source_property_id        BIGINT NOT NULL REFERENCES properties(id),
  target_property_id        BIGINT NOT NULL REFERENCES properties(id),
  source_reservation_id     BIGINT NOT NULL,
  target_reservation_id     BIGINT NOT NULL,
  transferred_deposit_minor BIGINT NOT NULL DEFAULT 0 CHECK (transferred_deposit_minor >= 0),
  reason                    TEXT NOT NULL,
  actor_user_id             BIGINT NOT NULL,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sync_outbox_events (
  seq_id          BIGSERIAL PRIMARY KEY,
  event_id        TEXT NOT NULL UNIQUE,
  property_id     BIGINT NOT NULL REFERENCES properties(id),
  aggregate_type  TEXT NOT NULL,
  aggregate_id    TEXT NOT NULL,
  event_type      TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  payload_json    JSONB NOT NULL,
  payload_sha256  TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  synced_at       TIMESTAMPTZ,
  retry_count     INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT
);

CREATE TABLE IF NOT EXISTS sync_inbox_applied (
  event_id       TEXT PRIMARY KEY,
  source_node_id TEXT NOT NULL,
  applied_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sync_conflicts (
  id                   BIGSERIAL PRIMARY KEY,
  property_id          BIGINT NOT NULL REFERENCES properties(id),
  event_id             TEXT NOT NULL,
  aggregate_type       TEXT NOT NULL,
  aggregate_id         TEXT NOT NULL,
  local_snapshot_json  JSONB NOT NULL,
  remote_snapshot_json JSONB NOT NULL,
  resolution_strategy  TEXT NOT NULL CHECK (resolution_strategy IN ('CRDT_LWW','QUOTA_GUARD','MANUAL_REVIEW')),
  status               TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED')),
  resolved_by          BIGINT,
  resolved_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
