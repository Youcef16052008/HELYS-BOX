import type { DatabaseSync } from 'node:sqlite';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import type { UserRole } from '../../core/operations/types.ts';

export type PropertyStructureMode = 'SINGLE' | 'MULTI';

export interface HotelStateSummary {
  readonly hotelName: string;
  readonly currencyCode: string;
  readonly currentBusinessDate: string;
  readonly structureMode: PropertyStructureMode;
  readonly onboardingPending: boolean;
}

export interface DeskOperatorInfo {
  readonly id: number;
  readonly username: string;
  readonly fullName: string;
  readonly role: UserRole;
  readonly slot: 'morning' | 'night' | 'manager' | 'desk';
}

const DEFAULT_OPERATOR_SEEDS: ReadonlyArray<{
  readonly username: string;
  readonly email: string;
  readonly slot: 'morning' | 'night' | 'manager';
  readonly defaultPin: string;
}> = [
  { username: 'reception', email: 'reception@helys-hotel.dz', slot: 'morning', defaultPin: '1234' },
  { username: 'auditor', email: 'nuit@helys-hotel.dz', slot: 'night', defaultPin: '2580' },
  { username: 'manager', email: 'direction@helys-hotel.dz', slot: 'manager', defaultPin: '4829' },
];

function getTableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

/**
 * Applique de manière idempotente les extensions d'authentification (email, PIN poste scrypt,
 * mode Mono/Multi-hôtels et drapeau d'onboarding) sans casser les bases SQLite existantes.
 */
export function ensureAuthExtensions(db: DatabaseSync): void {
  const userCols = getTableColumns(db, 'users');
  if (!userCols.has('email')) {
    db.exec(`ALTER TABLE users ADD COLUMN email TEXT`);
  }
  if (!userCols.has('desk_pin_hash')) {
    db.exec(`ALTER TABLE users ADD COLUMN desk_pin_hash TEXT`);
  }
  if (!userCols.has('operator_slot')) {
    db.exec(`ALTER TABLE users ADD COLUMN operator_slot TEXT`);
  }

  const hotelCols = getTableColumns(db, 'hotel_state');
  if (!hotelCols.has('structure_mode')) {
    db.exec(`ALTER TABLE hotel_state ADD COLUMN structure_mode TEXT NOT NULL DEFAULT 'SINGLE'`);
  }
  if (!hotelCols.has('onboarding_pending')) {
    db.exec(`ALTER TABLE hotel_state ADD COLUMN onboarding_pending INTEGER NOT NULL DEFAULT 0`);
  }

  for (const seed of DEFAULT_OPERATOR_SEEDS) {
    const row = db
      .prepare(`SELECT id, email, desk_pin_hash, operator_slot FROM users WHERE LOWER(username) = ?`)
      .get(seed.username) as
      | { id: number; email: string | null; desk_pin_hash: string | null; operator_slot: string | null }
      | undefined;
    if (!row) continue;

    if (!row.desk_pin_hash) {
      // Hors test, un PIN par defaut n'est jamais pousse en base : il faut un PIN explicite par variable d'environnement.
      const envPin = process.env[`HELYS_DESK_PIN_${seed.username.toUpperCase()}`]?.trim();
      const pinToSet =
        envPin && envPin.length > 0
          ? envPin
          : process.env.NODE_ENV === 'test'
            ? seed.defaultPin
            : null;
      if (pinToSet) {
        db.prepare(`UPDATE users SET desk_pin_hash = ? WHERE id = ?`).run(
          hashManagerPin(pinToSet),
          row.id
        );
      }
    }
    if (!row.email) {
      db.prepare(`UPDATE users SET email = ? WHERE id = ?`).run(seed.email, row.id);
    }
    if (!row.operator_slot) {
      db.prepare(`UPDATE users SET operator_slot = ? WHERE id = ?`).run(seed.slot, row.id);
    }
  }
}

export function readHotelStateSummary(db: DatabaseSync): HotelStateSummary {
  const cols = (
    db.prepare(`PRAGMA table_info(hotel_state)`).all() as Array<{ name: string }>
  ).map((c) => c.name);
  const hasActiveProp = cols.includes('active_property_id');

  const row = db
    .prepare(
      `SELECT hotel_name, currency_code, current_business_date,
              COALESCE(structure_mode, 'SINGLE') AS structure_mode,
              COALESCE(onboarding_pending, 0) AS onboarding_pending${
                hasActiveProp ? ', active_property_id' : ''
              }
       FROM hotel_state WHERE id = 1`
    )
    .get() as {
    hotel_name: string;
    currency_code: string;
    current_business_date: string;
    structure_mode: string;
    onboarding_pending: number;
    active_property_id?: number | null;
  };

  let effectiveBusinessDate = row.current_business_date;
  if (hasActiveProp && row.active_property_id) {
    const propTable = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'properties'`)
      .get();
    if (propTable) {
      const propRow = db
        .prepare(`SELECT current_business_date FROM properties WHERE id = ?`)
        .get(row.active_property_id) as { current_business_date?: string } | undefined;
      if (propRow?.current_business_date) {
        effectiveBusinessDate = propRow.current_business_date;
      }
    }
  }

  return {
    hotelName: row.hotel_name,
    currencyCode: row.currency_code,
    currentBusinessDate: effectiveBusinessDate,
    structureMode: row.structure_mode === 'MULTI' ? 'MULTI' : 'SINGLE',
    onboardingPending: row.onboarding_pending === 1,
  };
}

export function listDeskOperators(db: DatabaseSync): DeskOperatorInfo[] {
  const rows = db
    .prepare(
      `SELECT id, username, full_name, role, operator_slot
       FROM users
       WHERE is_active = 1 AND desk_pin_hash IS NOT NULL
       ORDER BY CASE operator_slot
         WHEN 'morning' THEN 1
         WHEN 'night' THEN 2
         WHEN 'manager' THEN 3
         ELSE 4
       END, id ASC`
    )
    .all() as Array<{
    id: number;
    username: string;
    full_name: string;
    role: UserRole;
    operator_slot: string | null;
  }>;

  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    fullName: r.full_name,
    role: r.role,
    slot:
      r.operator_slot === 'morning' || r.operator_slot === 'night' || r.operator_slot === 'manager'
        ? r.operator_slot
        : 'desk',
  }));
}
