import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { ensureAuthExtensions } from '../api/auth-extensions.ts';
import { resolveSessionSecret } from '../api/session-auth.ts';
import { syncDefaultOrganizationAndProperties } from './multi-property-migration.ts';
import { ensureAlgerianFiscalTransactionCodes } from './spec-v1-1-migration.ts';
import { bootstrapCoreV2Database } from './sqlite-bootstrap.ts';
import type { BootstrapDbOptions } from './sqlite-bootstrap.ts';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_DEV_SECRET_PATH = resolve(PROJECT_ROOT, 'data', '.dev-session-secret');

function todayAlgiersYmd(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '06';
  const d = parts.find((p) => p.type === 'day')?.value ?? '15';
  return `${y}-${m}-${d}`;
}

export interface RuntimeSessionSecretOptions {
  readonly devSecretPath?: string;
}

/**
 * Résout le secret de session au démarrage du serveur :
 * - En production (`NODE_ENV=production`) : fail-fast strict via `resolveSessionSecret()`,
 *   aucune génération automatique ni fallback.
 * - Hors production (dev local) : si `HELYS_SESSION_SECRET` est défini, il est validé strictement ;
 *   s'il est absent, un secret aléatoire 256 bits est généré et persisté dans `data/.dev-session-secret`
 *   (gitignored, mode 0600) pour conserver les sessions entre redémarrages dev.
 */
export function resolveRuntimeSessionSecret(options?: RuntimeSessionSecretOptions): string {
  const isProd = process.env.NODE_ENV === 'production';
  const envSecret = process.env.HELYS_SESSION_SECRET?.trim();

  if (isProd || envSecret || process.env.NODE_ENV === 'test') {
    return resolveSessionSecret();
  }

  const secretPath = options?.devSecretPath ?? DEFAULT_DEV_SECRET_PATH;
  if (existsSync(secretPath)) {
    const stored = readFileSync(secretPath, 'utf8').trim();
    if (stored.length >= 32) {
      return resolveSessionSecret(stored);
    }
  }

  const generated = randomBytes(32).toString('hex');
  mkdirSync(dirname(secretPath), { recursive: true });
  writeFileSync(secretPath, `${generated}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(secretPath, 0o600);
  } catch {
    // Ignore chmod limitations on non-POSIX filesystems
  }
  return resolveSessionSecret(generated);
}

/**
 * Initialise une base vierge prête pour l'inscription initiale (`POST /api/v2/auth/register`)
 * et l'assistant Onboarding, sans aucun compte ni mot de passe codé en dur.
 */
export function ensureOnboardingReadyBase(db: DatabaseSync, businessDate?: string): void {
  ensureAuthExtensions(db);

  const hotelRow = db.prepare(`SELECT id FROM hotel_state WHERE id = 1`).get();
  if (!hotelRow) {
    const today = businessDate ?? todayAlgiersYmd();
    db.prepare(
      `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date, structure_mode, onboarding_pending)
       VALUES (1, 'Nouvel Établissement', 'DZD', ?, 'SINGLE', 1)`
    ).run(today);
  }

  syncDefaultOrganizationAndProperties(db, { forceSyncPrimary: !hotelRow });

  const tcCount = (db.prepare(`SELECT COUNT(*) AS n FROM transaction_codes`).get() as { n: number }).n;
  if (tcCount === 0) {
    db.prepare(
      `INSERT INTO transaction_codes (id, code, label, category, default_tax_bps, is_system_only) VALUES
        (1, 'ROOM', 'Hebergement Nuitee', 'CHARGE', 900, 1),
        (2, 'TVA9', 'TVA Hebergement 9%', 'TAX', 0, 1),
        (3, 'BKF', 'Petit-Dejeuner Buffet', 'CHARGE', 1900, 0),
        (4, 'REST', 'Restaurant & Room Service', 'CHARGE', 1900, 0),
        (5, 'LND', 'Blanchisserie Express', 'CHARGE', 1900, 0),
        (6, 'CASH', 'Especes DZD', 'PAYMENT', 0, 0),
        (7, 'CARD', 'Carte CIB / Edahabia', 'PAYMENT', 0, 0),
        (8, 'ADJ', 'Ajustement / Annulation', 'ADJUSTMENT', 0, 0),
        (9, 'TVA19', 'TVA Prestations & Restauration 19%', 'TAX', 0, 1),
        (10, 'TAXE_SEJOUR', 'Taxe de Sejour Communale', 'TAX', 0, 1),
        (11, 'TIMBRE', 'Droit de Timbre Especes', 'TAX', 0, 1),
        (12, 'CHEQUE', 'Cheque Bancaire / Postal', 'PAYMENT', 0, 0),
        (13, 'BANK_TRANSFER', 'Virement Bancaire / CCP', 'PAYMENT', 0, 0)`
    ).run();
  }
  ensureAlgerianFiscalTransactionCodes(db);

  const hasPropCol = db
    .prepare(`PRAGMA table_info(hotel_security_policy)`)
    .all()
    .some((col) => (col as { name: string }).name === 'property_id');

  const policyRow = hasPropCol
    ? db.prepare(`SELECT id FROM hotel_security_policy WHERE property_id = 1`).get()
    : db.prepare(`SELECT id FROM hotel_security_policy WHERE id = 1`).get();

  if (!policyRow) {
    if (hasPropCol) {
      db.prepare(
        `INSERT INTO hotel_security_policy (
           id, property_id, manager_pin_hash, reception_max_discount_pct,
           reception_max_cashout_minor, reception_daily_cashout_limit_minor, blind_cashier_closing
         ) VALUES (1, 1, NULL, 0, 200000, 500000, 1)`
      ).run();
    } else {
      db.prepare(
        `INSERT INTO hotel_security_policy (
           id, manager_pin_hash, reception_max_discount_pct,
           reception_max_cashout_minor, reception_daily_cashout_limit_minor, blind_cashier_closing
         ) VALUES (1, NULL, 0, 200000, 500000, 1)`
      ).run();
    }
  }
}

/**
 * Bootstrap de la base au démarrage serveur :
 * - Si `HELYS_SEED_PASSWORD` + `HELYS_SEED_MANAGER_PIN` sont fournis (ou en `NODE_ENV=test`),
 *   délègue directement à `bootstrapCoreV2Database`.
 * - En production sans seed env : ouvre la base existante, ou initialise une base vierge prête
 *   pour l'inscription unique (`/auth/register` + Onboarding) sans identifiants par défaut.
 * - En dev local sans seed env : initialise une base vierge prête pour `/auth/register` + Onboarding.
 */
export function bootstrapRuntimeDatabase(options?: BootstrapDbOptions): DatabaseSync {
  const hasExplicitSeedCreds =
    Boolean(process.env.HELYS_SEED_PASSWORD?.trim()) &&
    Boolean(process.env.HELYS_SEED_MANAGER_PIN?.trim());

  if (process.env.NODE_ENV === 'test' || hasExplicitSeedCreds) {
    return bootstrapCoreV2Database(options);
  }

  const db = bootstrapCoreV2Database({ ...options, seedDemoData: false });
  ensureOnboardingReadyBase(db, options?.businessDate);
  return db;
}
