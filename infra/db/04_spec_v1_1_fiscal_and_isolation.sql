-- Migration 04 : Conformité Spec HELYS v1.1 (Fiscalité DZ, Séquences continues, Isolation Multi-Hôtels)
-- Strictement hors Qodra Flow et hors bar.

-- 1. Séquences documentaires continues par établissement, type et exercice fiscal (INV / CN / REC)
CREATE TABLE IF NOT EXISTS doc_sequences (
    property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    doc_type    TEXT NOT NULL CHECK (doc_type IN ('INV', 'CN', 'REC')),
    fiscal_year INTEGER NOT NULL CHECK (fiscal_year BETWEEN 2000 AND 2100),
    last_seq    INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (property_id, doc_type, fiscal_year)
);

-- 2. Barème paramétrable du droit de timbre algérien (paiements en espèces)
-- Montants en centimes DZD (1 DA = 100 minor). Taux en basis points (100 bps = 1 %).
CREATE TABLE IF NOT EXISTS stamp_duty_brackets (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    effective_from   TEXT NOT NULL DEFAULT '2025-01-01',
    min_amount_minor INTEGER NOT NULL CHECK (min_amount_minor >= 0),
    max_amount_minor INTEGER CHECK (max_amount_minor IS NULL OR max_amount_minor >= min_amount_minor),
    rate_bps         INTEGER NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
    min_duty_minor   INTEGER NOT NULL DEFAULT 500 CHECK (min_duty_minor >= 0),
    max_duty_minor   INTEGER CHECK (max_duty_minor IS NULL OR max_duty_minor >= min_duty_minor),
    is_active        INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_stamp_duty_active
ON stamp_duty_brackets(is_active, effective_from, min_amount_minor);
