PRAGMA foreign_keys = ON;

ALTER TABLE room_types ADD COLUMN marginal_cost_minor     INTEGER NOT NULL DEFAULT 0 CHECK (marginal_cost_minor >= 0);
ALTER TABLE room_types ADD COLUMN max_rescue_discount_pct INTEGER NOT NULL DEFAULT 25 CHECK (max_rescue_discount_pct BETWEEN 0 AND 60);
ALTER TABLE reservations ADD COLUMN is_room_locked        INTEGER NOT NULL DEFAULT 0 CHECK (is_room_locked IN (0, 1));

-- Chaîne SHA-256 sur le grand livre et les clôtures
ALTER TABLE ledger_entries ADD COLUMN chain_seq  INTEGER;
ALTER TABLE ledger_entries ADD COLUMN prev_hash  TEXT;
ALTER TABLE ledger_entries ADD COLUMN entry_hash TEXT;
CREATE UNIQUE INDEX uq_ledger_chain_seq ON ledger_entries(chain_seq) WHERE chain_seq IS NOT NULL;

ALTER TABLE night_audit_runs ADD COLUMN prev_hash  TEXT;
ALTER TABLE night_audit_runs ADD COLUMN audit_hash TEXT;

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

-- Politique anti-vol & notifications direction
CREATE TABLE hotel_security_policy (
    id                                  INTEGER PRIMARY KEY CHECK (id = 1),
    manager_pin_hash                    TEXT,
    reception_max_discount_pct          INTEGER NOT NULL DEFAULT 0 CHECK (reception_max_discount_pct BETWEEN 0 AND 100),
    reception_max_cashout_minor         INTEGER NOT NULL DEFAULT 200000 CHECK (reception_max_cashout_minor >= 0),
    reception_daily_cashout_limit_minor INTEGER NOT NULL DEFAULT 500000 CHECK (reception_daily_cashout_limit_minor >= 0),
    blind_cashier_closing               INTEGER NOT NULL DEFAULT 1 CHECK (blind_cashier_closing IN (0, 1)),
    updated_at                          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE manager_notifications (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type      TEXT NOT NULL CHECK (event_type IN ('RECEPTION_DISCOUNT_OVERRIDE', 'CASH_VARIANCE', 'VOID_ENTRY', 'ECONOMAT_BLOCKER', 'NIGHT_AUDIT_WARNING')),
    severity        TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
    actor_user_id   INTEGER NOT NULL REFERENCES users(id),
    entity_type     TEXT NOT NULL,
    entity_id       INTEGER NOT NULL,
    message         TEXT NOT NULL,
    acknowledged_at TEXT,
    acknowledged_by INTEGER REFERENCES users(id),
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Économat FEFO hôtelier (strictement hors bar) & Audit ROI Qodra Flow
CREATE TABLE economat_articles (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    code                 TEXT NOT NULL UNIQUE,
    name                 TEXT NOT NULL,
    category             TEXT NOT NULL CHECK (category IN ('KITCHEN_FOOD', 'BREAKFAST', 'ROOM_AMENITIES', 'LINEN_LAUNDRY', 'HOUSEKEEPING_SUPPLIES')),
    unit                 TEXT NOT NULL CHECK (unit IN ('kg', 'g', 'L', 'ml', 'pce')),
    consumption_basis    TEXT NOT NULL CHECK (consumption_basis IN ('PER_BREAKFAST_PAX', 'PER_OCCUPIED_ROOM_NIGHT', 'PER_CHECKOUT_TURNOVER', 'PER_COVERT_RESTAURANT')),
    qty_per_unit         REAL NOT NULL CHECK (qty_per_unit >= 0),
    min_safety_days      INTEGER NOT NULL DEFAULT 2 CHECK (min_safety_days >= 0),
    last_unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (last_unit_cost_minor >= 0),
    on_order_qty         REAL NOT NULL DEFAULT 0 CHECK (on_order_qty >= 0),
    is_active            INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE economat_lots (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    article_id      INTEGER NOT NULL REFERENCES economat_articles(id),
    lot_number      TEXT NOT NULL,
    qty_init        REAL NOT NULL CHECK (qty_init > 0),
    qty_remaining   REAL NOT NULL CHECK (qty_remaining >= 0),
    unit_cost_minor INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
    expiry_date     TEXT,
    is_blocked      INTEGER NOT NULL DEFAULT 0,
    received_at     TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (article_id, lot_number)
);
CREATE INDEX idx_economat_lots_fefo ON economat_lots(article_id, is_blocked, expiry_date);

CREATE TABLE flow_decision_audit (
    id                  TEXT PRIMARY KEY,
    business_date       TEXT NOT NULL,
    source              TEXT NOT NULL CHECK (source IN ('DISTRESSED_ROOM_RESCUE', 'ECONOMAT_RUNWAY_F2', 'ROOM_PLAN_DEFRAG', 'HOUSEKEEPING_WAVES')),
    status              TEXT NOT NULL CHECK (status IN ('PROPOSED', 'ACCEPTED', 'DISMISSED', 'RECONCILED')),
    planned_gain_minor  INTEGER NOT NULL DEFAULT 0,
    realized_gain_minor INTEGER,
    proposal_json       TEXT NOT NULL,
    decided_by_user_id  INTEGER REFERENCES users(id),
    decided_at          TEXT,
    reconciled_at       TEXT,
    created_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Vues cloisonnées par rôle
CREATE VIEW v_reception_recent_payments AS
SELECT le.id, le.business_date, le.cashier_session_id, le.entry_type,
       le.amount_minor, le.reference, le.created_at, tc.label AS payment_label
FROM ledger_entries le
JOIN transaction_codes tc ON tc.id = le.transaction_code_id
WHERE le.entry_type IN ('PAYMENT', 'DEPOSIT')
  AND le.business_date = (SELECT current_business_date FROM hotel_state WHERE id = 1)
ORDER BY le.id DESC
LIMIT 3;

CREATE VIEW v_housekeeping_board AS
SELECT r.id AS room_id, r.room_number, r.floor, rt.code AS room_type_code,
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
