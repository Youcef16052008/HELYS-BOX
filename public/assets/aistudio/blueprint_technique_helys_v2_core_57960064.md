# Helys PMS — Blueprint Technique & Plan de Refonte (Core V2)

> **Objectif :** Transformer la maquette Helys en un PMS hôtelier industriel, fiable et maintenable, en combinant les **20 % vitaux d'Opera PMS**, la **rigueur backend/sécurité de PâtisGest** et un **moteur assistant déterministe** (adaptation hôtelière de Qodra Flow, 100 % hors-ligne, zéro LLM).

---

## 1. Décisions d'Architecture & Tri Chirurgical

### 1.1 Ce qu'on corrige par rapport à la maquette actuelle (`diyafa/`)
* **Fin de la double source de vérité :** Toute la logique métier (disponibilités, tarifs, folios, caisse, Night Audit) passe **100 % côté backend SQL/API**. Le frontend React ne fait plus aucun calcul comptable (abandon progressif du `storeReducer.js` de 129 Ko).
* **Mise en quarantaine du bruit :** Geler les écrans non essentiels (`Phase2/3 2027`, `executiveCopilot`, `mcp`, `HospitalityOsPanels`, `RoadmapPanels`) pour livrer un **Helys Core** irréprochable.
* **Découpage par domaine :** Interdiction de dépasser ~400–500 lignes par fichier. On range par métier (`inventory`, `ledger`, `operations`, `assistant`), jamais par "Phase" ou "Vague".

### 1.2 Périmètre V1 : Les 20 % vitaux d'Opera PMS
| Noyau V1 (À coder maintenant) | V2 / V3 (À reporter) | Obsolète (À ignorer) |
| :--- | :--- | :--- |
| **Profils :** Individuel, Entreprise, Agence | Source, Contact, Fusion de profils | Fax, chèques de voyage |
| **Inventaire & Tarifs :** Types, chambres, dispos nuit par nuit, tarifs par date, OOO/OOS, surclassement (`RTC`) | Yield avancé (*Hurdle rates*), BAR 25 codes | *Video Check Out* TV |
| **Front Desk :** Réservation, Walk-in, Check-in, Check-out, *Room Move*, *Queue*, *Room Plan* | *Business Blocks* élastiques, *Shares* multi-payeurs, *Waitlist* | Facturation appels PBX |
| **Folio & Caisse (REA) :** 2 fenêtres (Client / Entreprise), acomptes, postings, routage simple, clôture aveugle | 8 fenêtres folio, 19 styles, A/R complet, Commissions IATA | Multi-devises à 6 taux |
| **Housekeeping & Night Audit :** `DIRTY/PICKUP/CLEAN/INSPECTED`, bascule `business_date`, journal d'audit | *Attendant Points*, Multi-propriétés | Interfaces matérielles 2000 |

### 1.3 Briques transplantées de PâtisGest
* **Sécurité & Anti-vol :** Plafonds de remise/sorties caisse pour la réception, déblocage par PIN manager haché, clôture aveugle, vue réception limitée aux 3 derniers encaissements, masquage strict des marges/coûts par rôle.
* **Conformité & Intégrité :** Fuseau `Africa/Algiers`, montants en centimes (`INTEGER`), scellement SHA-256 chaîné sur le grand livre et les clôtures (`Night Audit`), journal d'audit immuable.
* **Intelligence Déterministe :** Adaptation de **Qodra Flow** en `hotel-adapter.ts` (lecture seule + boucle ROI vérifiée au Night Audit) et, en phase finale, NLU déterministe FR/AR/Darja inspiré de PâtiAssistant.

---

## 2. Architecture Cible (4 Moteurs Isolés)

```text
helys/
├── core/                         # Logique pure TypeScript (0 dépendance React/UI)
│   ├── inventory/                # Moteur 1 : dispos nuit par nuit, tarifs, OOO/OOS, RTC
│   ├── ledger/                   # Moteur 2 : Grand livre REA immuable, folios 2 fenêtres, caisse, SHA-256
│   ├── operations/               # Moteur 3 : FSM réservations, Front Desk, Housekeeping, Night Audit
│   └── assistant/                # Moteur 4 : Assistant déterministe (LECTURE SEULE)
│       └── flow-engine/
│           ├── hotel-adapter.ts
│           └── hotel-adapter.test.ts
├── modules/                      # Modules périphériques (plug-and-play)
│   ├── compliance-police/        # Fiches de police, OCR local
│   ├── payments-satim/           # Passerelle paiement
│   └── channels-ical/            # Synchro OTA / iCal
├── infra/                        # BDD SQLite/PG, migrations, Snapshot Builder, API REST
│   ├── db/
│   │   ├── 01_core_schema.sql
│   │   └── 02_security_hardening.sql
│   └── assistant/
│       └── hotel-snapshot-builder.ts
└── web/                          # Client React léger (UI + appels API + 3 cartes Assistant max)
```

**Règle d'or :** Le Moteur 4 (`assistant`) n'a **jamais** d'accès en écriture à la base. Il émet des cartes de décision contenant une commande typée (`HotelActionProposal`) validée par l'humain et exécutée par les moteurs 1, 2 ou 3.

---

## 3. Base de Données SQL Complète (SQLite 3)

### 3.1 Migration 01 — `infra/db/01_core_schema.sql`

```sql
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
```

### 3.2 Migration 02 — `infra/db/02_security_hardening.sql`

```sql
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
```

---

## 4. Spécification du Moteur Assistant (`hotel-adapter.ts` & `hotel-snapshot-builder.ts`)

1. **Garde-fou Cold Start (`evaluateHotelDataReadiness`) :** Vérifie `closedBusinessDaysCount >= 14` avant d'afficher des prévisions tarifaires à haute confiance.
2. **Distressed Room Rescue (`buildDistressedRoomRescueCards` — adaptation F3) :** Actif entre 15h et 22h (heure d'Alger). Estime les chambres invendues à minuit en excluant les `OOO` et propose un tarif soirée qui ne descend **jamais** sous `marginalCostMinor * 1.15`, arrondi à 100 DA.
3. **Économat Runway F2 (`buildEconomatRunwayInputs`) :** Calcule le besoin exact sur J..J+3 à partir des `Pax` petit-déjeuner, nuitées occupées, check-outs et couverts restaurant (hors bar). Génère un `BLOCKER` si `usableStock + onOrder < confirmedDemand`.
4. **Défragmentation Room Plan (`computeRoomPlanDefragCards`) :** Déplace uniquement des réservations `CONFIRMED` non verrouillées (`isRoomLocked = false`) pour supprimer les trous orphelins d'une nuit. Budget strict `MAX_DEFRAG_EVALUATIONS = 500`. Ne touche jamais à un `CHECKED_IN`.
5. **Housekeeping Wave Scheduler (`buildHousekeepingWaves`) :** Classe les chambres `DIRTY`/`PICKUP` en 3 vagues (`Vague 1` : Queue réception > VIP / ETA < 2h ; `Vague 2` : Arrivées du jour ; `Vague 3` : Recouches & vacantes regroupées par étage).
6. **Cloisonnement RBAC (`getHotelFlowForRole`) :**
   * `ADMIN` / `MANAGER` : accès complet + ROI.
   * `RECEPTION` : uniquement `HOUSEKEEPING_WAVES` + `ROOM_PLAN_DEFRAG` (max 3 cartes, `estimatedGainMinor = 0`).
   * `HOUSEKEEPING` : uniquement `housekeepingWaves` (0 donnée financière).

---

## 5. Plan d'Exécution par Jalons (Vertical Slices)

* **Jalon 1 — Socle BDD & Tests Moteur Assistant :** Appliquer `01_core_schema.sql` + `02_security_hardening.sql` sur une base SQLite propre, créer `hotel-adapter.ts`, `hotel-adapter.test.ts` et `hotel-snapshot-builder.ts`. Valider 100 % des tests unitaires.
* **Jalon 2 — Moteur Inventaire & Réservations :** Services backend de disponibilité nuit par nuit, création/modification de réservation, pré-assignation (`MOVE_PREBLOCK`), gestion `OOO/OOS` et `RTC`.
* **Jalon 3 — Moteur Opérationnel (Front Desk & Housekeeping) :** Check-in, Walk-in, `Cancel C/I` (bloqué si écriture folio), *Room Move* (statut ménage retour obligatoire), file d'attente (*Queue*), mise à jour Housekeeping.
* **Jalon 4 — Moteur Financier REA & Sécurité Caisse :** Folios 2 fenêtres, routage, postings, acomptes, ajustements/voids tracés avec `reason_code`, scellement SHA-256 chaîné, clôture aveugle + PIN manager.
* **Jalon 5 — Night Audit Atomique & Branchement UI :** Transaction SQL unique de clôture (auto-fermeture caisses, posting nuitées/taxes/charges fixes, gestion No-Shows, réconciliation ROI Qodra Flow, scellement `night_audit_runs`, bascule `business_date`) + route `GET /api/assistant/flow` branchée sur le frontend léger.