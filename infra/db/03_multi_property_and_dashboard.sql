-- Migration 03 : Socle Multi-Hôtels (organizations, properties, user_properties)
-- Strictement hors Qodra Flow et hors bar.

CREATE TABLE IF NOT EXISTS organizations (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    mode       TEXT NOT NULL DEFAULT 'SINGLE' CHECK (mode IN ('SINGLE', 'MULTI')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS properties (
    id                           INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id              INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    code                         TEXT NOT NULL UNIQUE,
    name                         TEXT NOT NULL,
    property_type                TEXT NOT NULL DEFAULT 'URBAN_BUSINESS'
                                 CHECK (property_type IN ('URBAN_BUSINESS', 'RESORT', 'BOUTIQUE', 'APARTHOTEL', 'RESIDENCE')),
    star_rating                  INTEGER NOT NULL DEFAULT 4 CHECK (star_rating BETWEEN 0 AND 5),
    wilaya                       TEXT NOT NULL DEFAULT '16 - Alger',
    city                         TEXT NOT NULL DEFAULT 'Alger',
    address                      TEXT NOT NULL DEFAULT '',
    phone                        TEXT NOT NULL DEFAULT '',
    email                        TEXT NOT NULL DEFAULT '',
    nif                          TEXT NOT NULL DEFAULT '',
    nis                          TEXT NOT NULL DEFAULT '',
    rc                           TEXT NOT NULL DEFAULT '',
    ai                           TEXT NOT NULL DEFAULT '',
    currency_code                TEXT NOT NULL DEFAULT 'DZD',
    vat_accommodation_bps        INTEGER NOT NULL DEFAULT 900 CHECK (vat_accommodation_bps BETWEEN 0 AND 5000),
    vat_fb_bps                   INTEGER NOT NULL DEFAULT 1900 CHECK (vat_fb_bps BETWEEN 0 AND 5000),
    tourist_tax_minor            INTEGER NOT NULL DEFAULT 50000 CHECK (tourist_tax_minor >= 0),
    checkin_time                 TEXT NOT NULL DEFAULT '14:00',
    checkout_time                TEXT NOT NULL DEFAULT '12:00',
    night_audit_hour             TEXT NOT NULL DEFAULT '02:00',
    no_post_cash_without_deposit INTEGER NOT NULL DEFAULT 1 CHECK (no_post_cash_without_deposit IN (0, 1)),
    enabled_services_json        TEXT NOT NULL DEFAULT '["breakfast","restaurant"]',
    current_business_date        TEXT NOT NULL,
    is_active                    INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at                   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_properties_org_active ON properties(organization_id, is_active);

CREATE TABLE IF NOT EXISTS user_properties (
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    role        TEXT NOT NULL CHECK (role IN ('ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING', 'AUDITOR')),
    PRIMARY KEY (user_id, property_id)
);

CREATE INDEX IF NOT EXISTS idx_user_properties_prop ON user_properties(property_id, user_id);
