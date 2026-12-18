import type { DatabaseSync } from 'node:sqlite';

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function tableExists(db: DatabaseSync, table: string): boolean {
  const row = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table) as { name?: string } | undefined;
  return Boolean(row?.name);
}

/**
 * Migrations idempotentes Phase 2 (P1) :
 * 1. Colonnes profiles (property_id, nis, rc, ai, credit_limit_minor, is_restricted).
 * 2. Colonnes reservations (police_declared_at, police_declared_by) pour suivi 24h Loi 08-11.
 */
export function applyPhase2P1Migrations(db: DatabaseSync): void {
  if (tableExists(db, 'profiles')) {
    const cols = tableColumns(db, 'profiles');
    if (!cols.has('property_id')) {
      db.exec(`ALTER TABLE profiles ADD COLUMN property_id INTEGER NOT NULL DEFAULT 1;`);
    }
    if (!cols.has('nis')) {
      db.exec(`ALTER TABLE profiles ADD COLUMN nis TEXT;`);
    }
    if (!cols.has('rc')) {
      db.exec(`ALTER TABLE profiles ADD COLUMN rc TEXT;`);
    }
    if (!cols.has('ai')) {
      db.exec(`ALTER TABLE profiles ADD COLUMN ai TEXT;`);
    }
    if (!cols.has('credit_limit_minor')) {
      db.exec(`ALTER TABLE profiles ADD COLUMN credit_limit_minor INTEGER NOT NULL DEFAULT 0;`);
    }
    if (!cols.has('is_restricted')) {
      db.exec(`ALTER TABLE profiles ADD COLUMN is_restricted INTEGER NOT NULL DEFAULT 0;`);
    }
  }

  if (tableExists(db, 'reservations')) {
    const resCols = tableColumns(db, 'reservations');
    if (!resCols.has('police_declared_at')) {
      db.exec(`ALTER TABLE reservations ADD COLUMN police_declared_at TEXT;`);
    }
    if (!resCols.has('police_declared_by')) {
      db.exec(`ALTER TABLE reservations ADD COLUMN police_declared_by INTEGER;`);
    }
  }
}
