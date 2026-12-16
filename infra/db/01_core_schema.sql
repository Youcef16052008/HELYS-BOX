PRAGMA foreign_keys = ON;

-- 0. SOCLE HÔTEL & DATE COMPTABLE (BUSINESS DATE)
CREATE TABLE hotel_state (
    id                    INTEGER PRIMARY KEY CHECK (id = 1),
    hotel_name            TEXT NOT NULL,
    currency_code         TEXT NOT NULL DEFAULT 'DZD',
    current_business_date TEXT NOT NULL, -- Ne change QUE lors du Night Audit
    updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name     TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING', 'AUDITOR')),
    cashier_no    INTEGER UNIQUE,
    is_active     INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 1. MOTEUR INVENTAIRE & TARIFICATION
CREATE TABLE room_types (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    code            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    max_adults      INTEGER NOT NULL DEFAULT 2,
    max_children    INTEGER NOT NULL DEFAULT 1,
    base_rate_minor INTEGER NOT NULL CHECK (base_rate_minor >= 0)
);

CREATE TABLE rooms (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    room_number  TEXT NOT NULL UNIQUE,
    room_type_id INTEGER NOT NULL REFERENCES room_types(id),
    floor        TEXT,
    is_smoking   INTEGER NOT NULL DEFAULT 0,
    features     TEXT DEFAULT '[]',
    hk_status    TEXT NOT NULL DEFAULT 'CLEAN'
                 CHECK (hk_status IN ('DIRTY', 'PICKUP', 'CLEAN', 'INSPECTED')),
    fo_status    TEXT NOT NULL DEFAULT 'VACANT'
                 CHECK (fo_status IN ('VACANT', 'OCCUPIED')),
    is_active    INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE room_blocks_ooo (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id    INTEGER NOT NULL REFERENCES rooms(id),
    block_type TEXT NOT NULL CHECK (block_type IN ('OOO', 'OOS')),
    start_date TEXT NOT NULL,
    end_date   TEXT NOT NULL,
    reason     TEXT NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users(id),
    CHECK (end_date >= start_date)
);

CREATE TABLE rate_plans (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    code               TEXT NOT NULL UNIQUE,
    name               TEXT NOT NULL,
    includes_breakfast INTEGER NOT NULL DEFAULT 0,
    allow_discount     INTEGER NOT NULL DEFAULT 1,
    is_active          INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE rate_daily_prices (
    rate_plan_id INTEGER NOT NULL REFERENCES rate_plans(id),
    room_type_id INTEGER NOT NULL REFERENCES room_types(id),
    stay_date    TEXT NOT NULL,
    amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
    is_closed    INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (rate_plan_id, room_type_id, stay_date)
);

-- 2. MOTEUR OPÉRATIONNEL (PROFILS, RÉSERVATIONS, FRONT DESK)
CREATE TABLE profiles (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_type        TEXT NOT NULL CHECK (profile_type IN ('INDIVIDUAL', 'COMPANY', 'AGENT')),
    last_name           TEXT NOT NULL,
    first_name          TEXT,
    phone               TEXT,
    email               TEXT,
    nationality         TEXT,
    id_doc_type         TEXT CHECK (id_doc_type IN ('PASSPORT', 'CNI', 'PERMIS', NULL)),
    id_doc_number       TEXT,
    vip_level           TEXT DEFAULT 'NONE' CHECK (vip_level IN ('NONE', 'VIP1', 'VIP2', 'VIP3')),
    direct_bill_enabled INTEGER NOT NULL DEFAULT 0,
    ar_account_no       TEXT UNIQUE,
    tax_id              TEXT,
    preferences         TEXT DEFAULT '{}',
    notes               TEXT,
    created_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE reservations (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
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
                       CHECK (payment_method IN ('CASH', 'CARD', 'BANK_TRANSFER', 'DIRECT_BILL')),
    no_post_flag       INTEGER NOT NULL DEFAULT 0,
    eta                TEXT,
    queue_entered_at   TEXT,
    source_channel     TEXT NOT NULL DEFAULT 'DIRECT',
    cancel_reason      TEXT,
    checked_in_at      TEXT,
    checked_out_at     TEXT,
    created_by         INTEGER NOT NULL REFERENCES users(id),
    created_at         TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (departure_date > arrival_date OR (is_day_use = 1 AND departure_date = arrival_date))
);

CREATE TABLE reservation_nights (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    stay_date      TEXT NOT NULL,
    room_type_id   INTEGER NOT NULL REFERENCES room_types(id),
    room_id        INTEGER REFERENCES rooms(id),
    rate_minor     INTEGER NOT NULL CHECK (rate_minor >= 0),
    status         TEXT NOT NULL DEFAULT 'RESERVED'
                   CHECK (status IN ('RESERVED', 'IN_HOUSE', 'COMPLETED', 'CANCELLED')),
    UNIQUE (reservation_id, stay_date)
);

-- Garde-fou absolu anti double-booking
CREATE UNIQUE INDEX uq_room_night_no_double_booking
ON reservation_nights(room_id, stay_date)
WHERE room_id IS NOT NULL AND status IN ('RESERVED', 'IN_HOUSE');

CREATE INDEX idx_res_nights_date_type ON reservation_nights(stay_date, room_type_id, status);

CREATE TABLE traces_alerts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    kind           TEXT NOT NULL CHECK (kind IN ('ALERT', 'TRACE')),
    trigger_area   TEXT NOT NULL CHECK (trigger_area IN ('RESERVATION', 'CHECK_IN', 'IN_HOUSE', 'CHECK_OUT', 'HOUSEKEEPING')),
    target_date    TEXT,
    message        TEXT NOT NULL,
    resolved_at    TEXT,
    resolved_by    INTEGER REFERENCES users(id),
    created_by     INTEGER NOT NULL REFERENCES users(id),
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3. MOTEUR FINANCIER IMMUABLE (MODÈLE REA)
CREATE TABLE transaction_codes (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    code            TEXT NOT NULL UNIQUE,
    label           TEXT NOT NULL,
    category        TEXT NOT NULL CHECK (category IN ('CHARGE', 'TAX', 'PAYMENT', 'DEPOSIT', 'ADJUSTMENT', 'REFUND')),
    default_tax_bps INTEGER NOT NULL DEFAULT 0,
    is_system_only  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE cashier_sessions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id             INTEGER NOT NULL REFERENCES users(id),
    business_date       TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED', 'AUTO_CLOSED')),
    opening_float_minor INTEGER NOT NULL DEFAULT 0,
    expected_drop_minor INTEGER NOT NULL DEFAULT 0,
    actual_drop_minor   INTEGER,
    opened_at           TEXT NOT NULL DEFAULT (datetime('now')),
    closed_at           TEXT
);

CREATE UNIQUE INDEX uq_open_cashier_session
ON cashier_sessions(user_id)
WHERE status = 'OPEN';

CREATE TABLE folios (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id INTEGER NOT NULL UNIQUE REFERENCES reservations(id),
    status         TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SETTLED')),
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE folio_windows (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    folio_id         INTEGER NOT NULL REFERENCES folios(id) ON DELETE CASCADE,
    window_no        INTEGER NOT NULL CHECK (window_no IN (1, 2)),
    payer_profile_id INTEGER NOT NULL REFERENCES profiles(id),
    UNIQUE (folio_id, window_no)
);

CREATE TABLE routing_rules (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id      INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    transaction_code_id INTEGER NOT NULL REFERENCES transaction_codes(id),
    target_window_no    INTEGER NOT NULL CHECK (target_window_no IN (1, 2)),
    start_date          TEXT NOT NULL,
    end_date            TEXT NOT NULL
);

CREATE TABLE fixed_charges (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id      INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    transaction_code_id INTEGER NOT NULL REFERENCES transaction_codes(id),
    amount_minor        INTEGER NOT NULL CHECK (amount_minor > 0),
    quantity            INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
    start_date          TEXT NOT NULL,
    end_date            TEXT NOT NULL,
    is_active           INTEGER NOT NULL DEFAULT 1
);

-- Grand livre strictement append-only (>0 débit client, <0 crédit client)
CREATE TABLE ledger_entries (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    business_date           TEXT NOT NULL,
    folio_window_id         INTEGER NOT NULL REFERENCES folio_windows(id),
    transaction_code_id     INTEGER NOT NULL REFERENCES transaction_codes(id),
    cashier_session_id      INTEGER REFERENCES cashier_sessions(id),
    agent_user_id           INTEGER NOT NULL REFERENCES users(id),
    counterparty_profile_id INTEGER NOT NULL REFERENCES profiles(id),
    entry_type              TEXT NOT NULL CHECK (entry_type IN ('POSTING', 'PAYMENT', 'DEPOSIT', 'ADJUSTMENT', 'VOID')),
    amount_minor            INTEGER NOT NULL CHECK (amount_minor != 0),
    quantity                INTEGER NOT NULL DEFAULT 1,
    reference               TEXT,
    supplement              TEXT,
    reason_code             TEXT,
    parent_entry_id         INTEGER REFERENCES ledger_entries(id),
    is_night_audit_auto     INTEGER NOT NULL DEFAULT 0,
    created_at              TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (entry_type NOT IN ('ADJUSTMENT', 'VOID') OR (parent_entry_id IS NOT NULL AND reason_code IS NOT NULL))
);

CREATE INDEX idx_ledger_window ON ledger_entries(folio_window_id);
CREATE INDEX idx_ledger_bdate  ON ledger_entries(business_date, transaction_code_id);

CREATE TRIGGER trg_ledger_immutable_update
BEFORE UPDATE ON ledger_entries
BEGIN
    SELECT RAISE(ABORT, 'LEDGER_IMMUTABLE: modification interdite, passer une ecriture ADJUSTMENT ou VOID.');
END;

CREATE TRIGGER trg_ledger_immutable_delete
BEFORE DELETE ON ledger_entries
BEGIN
    SELECT RAISE(ABORT, 'LEDGER_IMMUTABLE: suppression physique interdite.');
END;

CREATE TABLE invoices (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_no      TEXT NOT NULL UNIQUE,
    folio_window_id INTEGER NOT NULL REFERENCES folio_windows(id),
    business_date   TEXT NOT NULL,
    total_minor     INTEGER NOT NULL,
    snapshot_json   TEXT NOT NULL,
    issued_by       INTEGER NOT NULL REFERENCES users(id),
    issued_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 4. NIGHT AUDIT & JOURNAL D'AUDIT
CREATE TABLE night_audit_runs (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    business_date  TEXT NOT NULL UNIQUE,
    status         TEXT NOT NULL CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
    ran_by_user_id INTEGER NOT NULL REFERENCES users(id),
    summary_json   TEXT NOT NULL DEFAULT '{}',
    started_at     TEXT NOT NULL DEFAULT (datetime('now')),
    completed_at   TEXT
);

CREATE TABLE audit_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id   INTEGER NOT NULL,
    action      TEXT NOT NULL,
    user_id     INTEGER NOT NULL REFERENCES users(id),
    payload     TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
