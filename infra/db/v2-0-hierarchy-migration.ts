import type { DatabaseSync } from 'node:sqlite';

function tableExists(db: DatabaseSync, table: string): boolean {
  return (
    db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table) !==
    undefined
  );
}

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function addColumnIfMissing(db: DatabaseSync, table: string, col: string, ddl: string): void {
  if (!tableExists(db, table)) return;
  if (!tableColumns(db, table).has(col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl};`);
  }
}

/**
 * Migration idempotente v2.0-A — Hiérarchie multi-entités (ID-001 / ID-026) :
 * Holding (`organizations`) -> Société juridique (`legal_entities`) -> Site (`properties`)
 * + `user_org_roles` pour l'accès consolidé Groupe (DG/DAF).
 */
export function applyV20HierarchyMigration(db: DatabaseSync): void {
  // 1. organizations.code (holding unique code)
  addColumnIfMissing(db, 'organizations', 'code', 'TEXT');
  if (tableExists(db, 'organizations')) {
    db.exec(`
      UPDATE organizations SET code = 'ORG-' || id WHERE code IS NULL OR TRIM(code) = '';
      CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_code
        ON organizations(code)
        WHERE code IS NOT NULL;
    `);
  }

  // 2. legal_entities (Société juridique rattachée au Holding)
  db.exec(`
    CREATE TABLE IF NOT EXISTS legal_entities (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      legal_name      TEXT NOT NULL,
      rc              TEXT NOT NULL DEFAULT '',
      nif             TEXT NOT NULL DEFAULT '',
      nis             TEXT NOT NULL DEFAULT '',
      ai              TEXT NOT NULL DEFAULT '',
      tax_regime      TEXT NOT NULL DEFAULT 'REEL' CHECK (tax_regime IN ('REEL', 'IFU')),
      currency_code   TEXT NOT NULL DEFAULT 'DZD',
      created_at      TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_legal_entities_org
      ON legal_entities(organization_id);

    CREATE TABLE IF NOT EXISTS user_org_roles (
      user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      role            TEXT NOT NULL CHECK (role IN ('ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING', 'AUDITOR')),
      created_at      TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, organization_id)
    );

    CREATE TABLE IF NOT EXISTS intercompany_transfers (
      id                       INTEGER PRIMARY KEY AUTOINCREMENT,
      organization_id          INTEGER NOT NULL REFERENCES organizations(id),
      source_property_id       INTEGER NOT NULL REFERENCES properties(id),
      target_property_id       INTEGER NOT NULL REFERENCES properties(id),
      source_reservation_id    INTEGER NOT NULL,
      target_reservation_id    INTEGER NOT NULL,
      transferred_deposit_minor INTEGER NOT NULL DEFAULT 0 CHECK (transferred_deposit_minor >= 0),
      reason                   TEXT NOT NULL,
      actor_user_id            INTEGER NOT NULL,
      created_at               TEXT NOT NULL
    );
  `);

  // 3. Extensions sur properties (lien société juridique, site_code, deploy_role)
  addColumnIfMissing(db, 'properties', 'legal_entity_id', 'INTEGER REFERENCES legal_entities(id)');
  addColumnIfMissing(db, 'properties', 'site_code', 'TEXT');
  addColumnIfMissing(
    db,
    'properties',
    'deploy_role',
    "TEXT NOT NULL DEFAULT 'STANDALONE' CHECK (deploy_role IN ('STANDALONE', 'EDGE_NODE', 'CLOUD_HUB'))"
  );

  if (tableExists(db, 'properties')) {
    db.exec(`
      UPDATE properties SET site_code = code WHERE site_code IS NULL OR TRIM(site_code) = '';
      CREATE UNIQUE INDEX IF NOT EXISTS idx_properties_site_code
        ON properties(site_code)
        WHERE site_code IS NOT NULL;
    `);
  }
}
