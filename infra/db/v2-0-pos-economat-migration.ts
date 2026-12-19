import type { DatabaseSync } from 'node:sqlite';

/**
 * Migration idempotente Sprint v2.0-D :
 * - POS Restauration Halal-first (ZÉRO BAR absolu : CHECK outlet_type/category)
 * - KDS Cuisine & Clôture aveugle caisse POS (distincte de la caisse Réception)
 * - Économat CUMP / FEFO / Three-Way Match / Stock Movements append-only.
 */
export function applyV20PosEconomatMigration(db: DatabaseSync): void {
  db.exec(`
    -- ===================== ÉCONOMAT =====================
    CREATE TABLE IF NOT EXISTS economat_warehouses (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id         INTEGER NOT NULL,
      code                TEXT NOT NULL,
      name                TEXT NOT NULL,
      parent_warehouse_id INTEGER REFERENCES economat_warehouses(id),
      UNIQUE(property_id, code)
    );

    CREATE TABLE IF NOT EXISTS economat_stock_items (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id         INTEGER NOT NULL,
      sku                 TEXT NOT NULL UNIQUE,
      name                TEXT NOT NULL,
      category            TEXT NOT NULL CHECK (category IN ('FOOD','BEVERAGE_SOFT','CLEANING','LINEN','AMENITIES','MAINTENANCE_PARTS')),
      unit                TEXT NOT NULL CHECK (unit IN ('kg','g','L','ml','pce')),
      current_qty         REAL NOT NULL DEFAULT 0,
      cump_minor          INTEGER NOT NULL DEFAULT 0 CHECK (cump_minor >= 0),
      min_stock_qty       REAL NOT NULL DEFAULT 0,
      halal_cert_required INTEGER NOT NULL DEFAULT 0 CHECK (halal_cert_required IN (0, 1)),
      is_active           INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS economat_stock_lots (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id     INTEGER NOT NULL,
      warehouse_id    INTEGER NOT NULL REFERENCES economat_warehouses(id),
      article_id      INTEGER NOT NULL REFERENCES economat_stock_items(id),
      lot_no          TEXT NOT NULL,
      qty_remaining   REAL NOT NULL CHECK (qty_remaining >= 0),
      unit_cost_minor INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
      expiry_date     TEXT,
      halal_cert_ref  TEXT,
      received_at     TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_economat_stock_lots_fefo
      ON economat_stock_lots(property_id, article_id, expiry_date, qty_remaining);

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id         INTEGER NOT NULL,
      po_no               TEXT NOT NULL UNIQUE,
      supplier_profile_id INTEGER NOT NULL,
      status              TEXT NOT NULL DEFAULT 'DRAFT'
                          CHECK (status IN ('DRAFT','APPROVED','RECEIVED','MATCHED','CANCELLED')),
      total_ht_minor      INTEGER NOT NULL DEFAULT 0,
      total_ttc_minor     INTEGER NOT NULL DEFAULT 0,
      approved_by         INTEGER,
      created_at          TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_order_lines (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      po_id           INTEGER NOT NULL REFERENCES purchase_orders(id),
      article_id      INTEGER NOT NULL REFERENCES economat_stock_items(id),
      qty_ordered     REAL NOT NULL CHECK (qty_ordered > 0),
      unit_cost_minor INTEGER NOT NULL CHECK (unit_cost_minor >= 0)
    );

    CREATE TABLE IF NOT EXISTS goods_receipts (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id       INTEGER NOT NULL,
      gr_no             TEXT NOT NULL UNIQUE,
      po_id             INTEGER REFERENCES purchase_orders(id),
      warehouse_id      INTEGER NOT NULL REFERENCES economat_warehouses(id),
      delivery_note_ref TEXT,
      received_by       INTEGER NOT NULL,
      received_at       TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS goods_receipt_lines (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      gr_id           INTEGER NOT NULL REFERENCES goods_receipts(id),
      article_id      INTEGER NOT NULL REFERENCES economat_stock_items(id),
      qty_received    REAL NOT NULL CHECK (qty_received > 0),
      unit_cost_minor INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
      expiry_date     TEXT,
      halal_cert_ref  TEXT
    );

    CREATE TABLE IF NOT EXISTS supplier_invoices (
      id                     INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id            INTEGER NOT NULL,
      po_id                  INTEGER REFERENCES purchase_orders(id),
      gr_id                  INTEGER REFERENCES goods_receipts(id),
      supplier_invoice_no    TEXT NOT NULL,
      supplier_nif           TEXT NOT NULL,
      total_ht_minor         INTEGER NOT NULL CHECK (total_ht_minor >= 0),
      total_vat_minor        INTEGER NOT NULL DEFAULT 0 CHECK (total_vat_minor >= 0),
      total_ttc_minor        INTEGER NOT NULL CHECK (total_ttc_minor >= 0),
      payment_method         TEXT NOT NULL CHECK (payment_method IN ('BANK_TRANSFER','CHEQUE','CASH')),
      payment_reference      TEXT,
      three_way_match_status TEXT NOT NULL CHECK (three_way_match_status IN ('MATCHED','VARIANCE_BLOCKED')),
      created_at             TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id          INTEGER NOT NULL,
      warehouse_id         INTEGER NOT NULL REFERENCES economat_warehouses(id),
      article_id           INTEGER NOT NULL REFERENCES economat_stock_items(id),
      lot_id               INTEGER REFERENCES economat_stock_lots(id),
      movement_type        TEXT NOT NULL CHECK (movement_type IN ('RECEIPT','REQUISITION','POS_DEDUCTION','TRANSFER_OUT','TRANSFER_IN','STOCKTAKE_ADJ')),
      qty_delta            REAL NOT NULL,
      unit_cost_cump_minor INTEGER NOT NULL,
      cost_center_code     TEXT,
      reference            TEXT,
      actor_user_id        INTEGER NOT NULL,
      created_at           TEXT NOT NULL
    );

    CREATE TRIGGER IF NOT EXISTS trg_stock_movements_no_update
    BEFORE UPDATE ON stock_movements
    BEGIN
      SELECT RAISE(ABORT, 'STOCK_MOVEMENT_IMMUTABLE');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_stock_movements_no_delete
    BEFORE DELETE ON stock_movements
    BEGIN
      SELECT RAISE(ABORT, 'STOCK_MOVEMENT_IMMUTABLE');
    END;

    -- ===================== POS RESTAURATION HALAL-FIRST =====================
    CREATE TABLE IF NOT EXISTS pos_outlets (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id     INTEGER NOT NULL,
      code            TEXT NOT NULL,
      name            TEXT NOT NULL,
      outlet_type     TEXT NOT NULL CHECK (outlet_type IN ('RESTAURANT','CAFE','ROOM_SERVICE','SNACK','STAFF_CANTEEN')),
      default_vat_bps INTEGER NOT NULL DEFAULT 900,
      is_active       INTEGER NOT NULL DEFAULT 1,
      UNIQUE(property_id, code)
    );

    CREATE TABLE IF NOT EXISTS pos_menu_items (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id     INTEGER NOT NULL,
      outlet_id       INTEGER NOT NULL REFERENCES pos_outlets(id),
      sku             TEXT NOT NULL UNIQUE,
      name            TEXT NOT NULL,
      category        TEXT NOT NULL CHECK (category IN ('STARTER','MAIN','DESSERT','HOT_DRINK','SOFT_DRINK','BREAKFAST','FTOUR_RAMADAN','OTHER')),
      price_ttc_minor INTEGER NOT NULL CHECK (price_ttc_minor >= 0),
      vat_bps         INTEGER NOT NULL DEFAULT 900,
      is_available    INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS pos_orders (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id     INTEGER NOT NULL,
      outlet_id       INTEGER NOT NULL REFERENCES pos_outlets(id),
      order_no        TEXT NOT NULL UNIQUE,
      business_date   TEXT NOT NULL,
      table_no        TEXT,
      reservation_id  INTEGER,
      covers_count    INTEGER NOT NULL DEFAULT 1 CHECK (covers_count >= 1),
      service_slot    TEXT NOT NULL DEFAULT 'LUNCH'
                      CHECK (service_slot IN ('BREAKFAST','LUNCH','DINNER','FTOUR','SHOUR','ROOM_SERVICE')),
      status          TEXT NOT NULL DEFAULT 'OPEN'
                      CHECK (status IN ('OPEN','SENT_KDS','READY','SERVED','SETTLED','VOIDED')),
      total_ttc_minor INTEGER NOT NULL DEFAULT 0,
      waiter_user_id  INTEGER NOT NULL,
      created_at      TEXT NOT NULL,
      closed_at       TEXT
    );

    CREATE TABLE IF NOT EXISTS pos_order_lines (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id            INTEGER NOT NULL REFERENCES pos_orders(id),
      menu_item_id        INTEGER NOT NULL REFERENCES pos_menu_items(id),
      qty                 INTEGER NOT NULL CHECK (qty >= 1),
      unit_price_ttc_minor INTEGER NOT NULL CHECK (unit_price_ttc_minor >= 0),
      vat_bps             INTEGER NOT NULL DEFAULT 900,
      kds_station         TEXT NOT NULL DEFAULT 'HOT' CHECK (kds_station IN ('HOT','COLD','PASTRY','COFFEE')),
      kds_status          TEXT NOT NULL DEFAULT 'NEW' CHECK (kds_status IN ('NEW','PREPARING','READY','SERVED','VOIDED')),
      void_reason         TEXT,
      voided_by_manager_id INTEGER
    );

    CREATE TABLE IF NOT EXISTS pos_cashier_shifts (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id         INTEGER NOT NULL,
      outlet_id           INTEGER NOT NULL REFERENCES pos_outlets(id),
      user_id             INTEGER NOT NULL,
      business_date       TEXT NOT NULL,
      status              TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
      opening_float_minor INTEGER NOT NULL DEFAULT 0,
      expected_cash_minor INTEGER NOT NULL DEFAULT 0,
      actual_cash_minor   INTEGER,
      variance_minor      INTEGER,
      opened_at           TEXT NOT NULL,
      closed_at           TEXT
    );

    CREATE TABLE IF NOT EXISTS pos_recipes (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id     INTEGER NOT NULL,
      menu_item_id    INTEGER NOT NULL REFERENCES pos_menu_items(id),
      article_id      INTEGER NOT NULL REFERENCES economat_stock_items(id),
      qty_per_portion REAL NOT NULL CHECK (qty_per_portion > 0),
      UNIQUE(menu_item_id, article_id)
    );
  `);
}
