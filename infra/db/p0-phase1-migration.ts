import type { DatabaseSync } from 'node:sqlite';
import { applyPhase2P1Migrations } from './p0-phase2-migration.ts';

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
 * Migrations idempotentes Phase 1 (P0) :
 * 1. Table user_active_property (hotel actif par utilisateur, fin de l'etat global).
 * 2. Colonne users.token_version (revocation immediate au logout / reset mdp).
 * 3. Trigger trg_properties_business_date_guard (verrou current_business_date sur properties).
 */
export function applyPhase1P0Migrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_active_property (
      user_id INTEGER PRIMARY KEY,
      property_id INTEGER NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  if (tableExists(db, 'users')) {
    const userCols = tableColumns(db, 'users');
    if (!userCols.has('token_version')) {
      db.exec(`ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;`);
    }
  }

  applyPhase2P1Migrations(db);
}
