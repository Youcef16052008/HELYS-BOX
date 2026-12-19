import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import { addDaysYmd } from '../../core/inventory/availability-and-pricing.ts';
import { createRoomBlock } from '../inventory/availability-service.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';
import { createTraceAlert } from '../operations/housekeeping-service.ts';
import { createRoutingRule, postCharge, postPaymentOrDeposit } from '../ledger/folio-service.ts';
import { openCashierSession, upsertSecurityPolicy } from '../ledger/cashier-invoice-service.ts';
import {
  applyMultiPropertyMigration,
  syncDefaultOrganizationAndProperties,
} from './multi-property-migration.ts';
import {
  applySpecV11Migration,
  ensureAlgerianFiscalTransactionCodes,
} from './spec-v1-1-migration.ts';
import { registerDatabasePath } from './backup-service.ts';
import { applyTranche2Migration } from './tranche2-migration.ts';
import { applyV11SprintAMigration } from './v1-1-sprint-a-migration.ts';
import { applyV11SprintBMigration } from './v1-1-sprint-b-migration.ts';
import { applyV11SprintCMigration } from './v1-1-sprint-c-migration.ts';
import { applyV12DirectBookingMigration } from './v1-2-direct-booking-migration.ts';
import { applyV20HierarchyMigration } from './v2-0-hierarchy-migration.ts';
import { applyV20SyncMigration } from './v2-0-sync-migration.ts';
import { applyV20ChannelManagerMigration } from './v2-0-channel-manager-migration.ts';
import { applyV20MiceSpaMigration } from './v2-0-mice-spa-migration.ts';
import { applyV20PosEconomatMigration } from './v2-0-pos-economat-migration.ts';
import { applyV20UsaliYieldMigration } from './v2-0-usali-yield-migration.ts';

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

export type HelysSeedMode = 'production' | 'demo';

export interface BootstrapDbOptions {
  readonly dbPath?: string;
  readonly seedDemoData?: boolean;
  readonly seedMode?: HelysSeedMode;
  readonly businessDate?: string;
}

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_DB_PATH = resolve(PROJECT_ROOT, 'data', 'helys-core-v2.sqlite');

function resolveDbPath(options?: BootstrapDbOptions): string {
  if (options?.dbPath) return options.dbPath;

  const fromEnv = process.env.HELYS_DB_PATH?.trim();
  if (fromEnv) {
    return fromEnv === ':memory:' ? fromEnv : resolve(fromEnv);
  }

  return DEFAULT_DB_PATH;
}

interface SeedCredentials {
  readonly password: string;
  readonly managerPin: string;
}

/**
 * Hors NODE_ENV=test, les identifiants de demonstration (helys2026 / 4829) sont refuses.
 * Le premier demarrage doit fournir HELYS_SEED_PASSWORD et HELYS_SEED_MANAGER_PIN,
 * ou passer par l'onboarding pour creer un compte reel.
 */
export function resolveSeedMode(options?: BootstrapDbOptions): HelysSeedMode {
  if (options?.seedMode === 'demo' || options?.seedMode === 'production') return options.seedMode;
  const env = process.env.HELYS_SEED_MODE?.trim().toLowerCase();
  if (env === 'demo') return 'demo';
  if (env === 'production') return 'production';
  // Hors test: production par defaut. En test: demo pour ne casser aucun test existant.
  return process.env.NODE_ENV === 'test' ? 'demo' : 'production';
}

function resolveSeedCredentials(mode: HelysSeedMode): SeedCredentials {
  const isTest = process.env.NODE_ENV === 'test';
  if (isTest) {
    return {
      password: process.env.HELYS_SEED_PASSWORD ?? 'helys2026',
      managerPin: process.env.HELYS_SEED_MANAGER_PIN ?? '4829',
    };
  }

  const password = process.env.HELYS_SEED_PASSWORD?.trim();
  const managerPin = process.env.HELYS_SEED_MANAGER_PIN?.trim();

  if (!password || !managerPin) {
    throw new Error(
      'HELYS_SECURITY: aucun identifiant de seed fourni. Definir HELYS_SEED_PASSWORD et HELYS_SEED_MANAGER_PIN, ou creer le compte via onboarding.'
    );
  }
  if (password === 'helys2026' || managerPin === '4829') {
    throw new Error(
      'HELYS_SECURITY: identifiants par defaut refuses hors NODE_ENV=test (helys2026 / 4829). Choisir des valeurs uniques.'
    );
  }
  if (mode === 'production' && password.length < 10) {
    throw new Error('HELYS_SECURITY: HELYS_SEED_PASSWORD trop court pour le mode production (10 caracteres minimum).');
  }

  return { password, managerPin };
}

function purgeLegacyVerifyAccounts(db: DatabaseSync): void {
  const rows = db
    .prepare(
      `SELECT id FROM users
       WHERE LOWER(username) LIKE 'verify%@helys.dz'`
    )
    .all() as Array<{ id: number }>;

  const del = db.prepare(`DELETE FROM users WHERE id = ?`);
  for (const row of rows) {
    try {
      del.run(row.id);
    } catch {
      // Compte reference par un journal immuable : on le desactive au lieu de casser le demarrage.
      db.prepare(`UPDATE users SET is_active = 0 WHERE id = ?`).run(row.id);
    }
  }
}

export function bootstrapCoreV2Database(options?: BootstrapDbOptions): DatabaseSync {
  const dbPath = resolveDbPath(options);
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA synchronous = FULL;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  const hasSchema = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'hotel_state'`)
    .get();

  if (!hasSchema) {
    const m1 = readFileSync(resolve(PROJECT_ROOT, 'infra/db/01_core_schema.sql'), 'utf8');
    const m2 = readFileSync(resolve(PROJECT_ROOT, 'infra/db/02_security_hardening.sql'), 'utf8');
    db.exec(m1);
    db.exec(m2);
  }

  applyMultiPropertyMigration(db);
  applySpecV11Migration(db);
  applyTranche2Migration(db);
  applyV11SprintAMigration(db);
  applyV11SprintBMigration(db);
  applyV11SprintCMigration(db);
  applyV12DirectBookingMigration(db);
  applyV20HierarchyMigration(db);
  applyV20SyncMigration(db);
  applyV20ChannelManagerMigration(db);
  applyV20MiceSpaMigration(db);
  applyV20PosEconomatMigration(db);
  applyV20UsaliYieldMigration(db);

  const hotelRow = db.prepare(`SELECT id FROM hotel_state WHERE id = 1`).get();
  if (!hotelRow && options?.seedDemoData !== false) {
    const mode = resolveSeedMode(options);
    const credentials = resolveSeedCredentials(mode);
    if (mode === 'production') {
      seedProductionBase(db, options?.businessDate ?? todayAlgiersYmd(), credentials);
    } else {
      seedInitialHotelData(db, options?.businessDate ?? todayAlgiersYmd(), credentials);
    }
    syncDefaultOrganizationAndProperties(db, { forceSyncPrimary: true });
    ensureAlgerianFiscalTransactionCodes(db);
  } else {
    syncDefaultOrganizationAndProperties(db);
  }

  purgeLegacyVerifyAccounts(db);

  const p0Hardening = readFileSync(resolve(PROJECT_ROOT, 'infra/db/06_p0_hardening.sql'), 'utf8');
  db.exec(p0Hardening);

  registerDatabasePath(db, dbPath);
  return db;
}

function seedProductionBase(db: DatabaseSync, today: string, credentials: SeedCredentials): void {
  db.prepare(
    `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date)
     VALUES (1, 'Hôtel El Aurassi Core', 'DZD', ?)`
  ).run(today);
  syncDefaultOrganizationAndProperties(db, { forceSyncPrimary: true });

  // Compte initial unique (ADMIN/MANAGER). Les comptes RECEPTION/HOUSEKEEPING/AUDITOR
  // doivent etre crees ensuite avec leurs propres identifiants.
  const passHash = hashManagerPin(credentials.password);
  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no) VALUES
      (1, 'manager', ?, 'Direction', 'MANAGER', 101)`
  ).run(passHash);

  upsertSecurityPolicy(db, {
    managerPin: credentials.managerPin,
    receptionMaxDiscountPct: 0,
    receptionMaxCashoutMinor: 200_000,
    receptionDailyCashoutLimitMinor: 500_000,
    blindCashierClosing: true,
    actorUserId: 1,
  });

  // Codes transaction (configuration comptable/fiscale) — aucune ecriture de grand-livre.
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

function seedInitialHotelData(db: DatabaseSync, today: string, credentials: SeedCredentials): void {
  const tomorrow = addDaysYmd(today, 1);
  const plus2 = addDaysYmd(today, 2);
  const plus3 = addDaysYmd(today, 3);

  db.prepare(
    `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date)
     VALUES (1, 'Hôtel El Aurassi Core', 'DZD', ?)`
  ).run(today);
  syncDefaultOrganizationAndProperties(db, { forceSyncPrimary: true });

  const demoPassHash = hashManagerPin(credentials.password);
  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no) VALUES
      (1, 'manager', ?, 'Karim Benali', 'MANAGER', 101),
      (2, 'reception', ?, 'Samira Touati', 'RECEPTION', 102),
      (3, 'housekeeping', ?, 'Nadia Khelifi', 'HOUSEKEEPING', NULL),
      (4, 'auditor', ?, 'Rachid Mansouri', 'AUDITOR', NULL)`
  ).run(demoPassHash, demoPassHash, demoPassHash, demoPassHash);

  upsertSecurityPolicy(db, {
    managerPin: credentials.managerPin,
    receptionMaxDiscountPct: 0,
    receptionMaxCashoutMinor: 200_000,
    receptionDailyCashoutLimitMinor: 500_000,
    blindCashierClosing: true,
    actorUserId: 1,
  });

  db.prepare(
    `INSERT INTO room_types (id, code, name, max_adults, max_children, base_rate_minor) VALUES
      (1, 'STD', 'Chambre Standard', 2, 1, 1200000),
      (2, 'DLX', 'Chambre Deluxe Vue Mer', 2, 2, 1800000),
      (3, 'STE', 'Suite Executive', 4, 2, 2800000)`
  ).run();

  db.prepare(
    `INSERT INTO rooms (id, room_number, room_type_id, floor, hk_status, fo_status) VALUES
      (101, '101', 1, '1', 'INSPECTED', 'VACANT'),
      (102, '102', 1, '1', 'CLEAN', 'VACANT'),
      (103, '103', 1, '1', 'DIRTY', 'VACANT'),
      (104, '104', 1, '1', 'CLEAN', 'VACANT'),
      (201, '201', 2, '2', 'INSPECTED', 'VACANT'),
      (202, '202', 2, '2', 'CLEAN', 'VACANT'),
      (203, '203', 2, '2', 'PICKUP', 'VACANT'),
      (301, '301', 3, '3', 'INSPECTED', 'VACANT'),
      (302, '302', 3, '3', 'CLEAN', 'VACANT'),
      (303, '303', 3, '3', 'DIRTY', 'VACANT')`
  ).run();

  db.prepare(
    `INSERT INTO rate_plans (id, code, name, includes_breakfast, allow_discount) VALUES
      (1, 'BAR', 'Tarif Flexible (BAR)', 0, 1),
      (2, 'BB', 'Chambre + Petit-Dejeuner', 1, 1)`
  ).run();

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

  db.prepare(
    `INSERT INTO profiles (id, profile_type, last_name, first_name, phone, email, nationality, vip_level, direct_bill_enabled, ar_account_no, tax_id) VALUES
      (1, 'INDIVIDUAL', 'Boudiaf', 'Yacine', '+213 550 11 22 33', 'y.boudiaf@dzmail.dz', 'DZ', 'VIP2', 0, NULL, NULL),
      (2, 'INDIVIDUAL', 'Cherifi', 'Meriem', '+213 661 44 55 66', 'm.cherifi@dzmail.dz', 'DZ', 'VIP1', 0, NULL, NULL),
      (3, 'INDIVIDUAL', 'Kaci', 'Sofiane', '+213 770 88 99 00', 's.kaci@dzmail.dz', 'DZ', 'NONE', 0, NULL, NULL),
      (4, 'INDIVIDUAL', 'Haddad', 'Amira', '+213 551 22 33 44', 'a.haddad@dzmail.dz', 'DZ', 'NONE', 0, NULL, NULL),
      (5, 'INDIVIDUAL', 'Ziani', 'Mehdi', '+213 662 10 20 30', 'm.ziani@dzmail.dz', 'DZ', 'NONE', 0, NULL, NULL),
      (10, 'COMPANY', 'Sonatrach SPA', NULL, '+213 21 54 70 00', 'voyages@sonatrach.dz', 'DZ', 'NONE', 1, 'AR-SON-001', 'NIF-00161609001'),
      (11, 'COMPANY', 'Air Algerie Corporate', NULL, '+213 21 98 63 63', 'crew@airalgerie.dz', 'DZ', 'NONE', 1, 'AR-AH-002', 'NIF-00161609002')`
  ).run();

  // Room 104 OOO for HVAC maintenance
  createRoomBlock(db, {
    roomId: 104,
    blockType: 'OOO',
    startDate: today,
    endDate: tomorrow,
    reason: 'Maintenance climatisation',
    createdByUserId: 1,
  });

  // Open Reception cashier session with 50,000 DA float (5,000,000 minor)
  openCashierSession(db, {
    userId: 2,
    openingFloatMinor: 5_000_000,
    actorRole: 'RECEPTION',
  });

  // 1. Checked-in stayover with Sonatrach Direct Bill Window 2 + ROOM routed to Window 2 (BB inclut déjà le petit-déjeuner)
  const resInHouse1 = createReservation(db, {
    guestProfileId: 1,
    companyProfileId: 10,
    arrivalDate: today,
    departureDate: plus2,
    adults: 1,
    roomTypeId: 2,
    ratePlanId: 2,
    paymentMethod: 'DIRECT_BILL',
    eta: '13:00',
    createdByUserId: 2,
  });
  checkInReservation(db, { reservationId: resInHouse1.id, roomId: 201, actorUserId: 2 });
  createRoutingRule(db, {
    reservationId: resInHouse1.id,
    transactionCodeId: 1,
    targetWindowNo: 2,
    startDate: today,
    endDate: plus2,
    actorUserId: 2,
  });
  postCharge(db, {
    reservationId: resInHouse1.id,
    transactionCodeId: 4,
    amountMinor: 420_000,
    reference: 'RS-101',
    supplement: 'Diner Room Service',
    actorUserId: 2,
    actorRole: 'RECEPTION',
  });
  postPaymentOrDeposit(db, {
    reservationId: resInHouse1.id,
    transactionCodeId: 6,
    entryType: 'DEPOSIT',
    amountMinor: 500_000,
    windowNo: 1,
    reference: 'ACOMPTE-ESP',
    actorUserId: 2,
    actorRole: 'RECEPTION',
  });

  // 2. Checked-in guest in Suite 301 (individual, paid deposit)
  const resInHouse2 = createReservation(db, {
    guestProfileId: 2,
    arrivalDate: today,
    departureDate: tomorrow,
    adults: 2,
    roomTypeId: 3,
    ratePlanId: 1,
    paymentMethod: 'CARD',
    eta: '14:30',
    createdByUserId: 2,
  });
  checkInReservation(db, { reservationId: resInHouse2.id, roomId: 301, actorUserId: 2 });
  const lndPost = postCharge(db, {
    reservationId: resInHouse2.id,
    transactionCodeId: 5,
    amountMinor: 180_000,
    reference: 'LND-301',
    supplement: 'Costume pressing',
    actorUserId: 2,
    actorRole: 'RECEPTION',
  });
  postPaymentOrDeposit(db, {
    reservationId: resInHouse2.id,
    transactionCodeId: 7,
    entryType: 'PAYMENT',
    amountMinor: lndPost.amountMinor + (lndPost.taxAmountMinor ?? 0),
    windowNo: 1,
    isCashMovement: false,
    reference: 'TPE-CIB-8841',
    actorUserId: 2,
    actorRole: 'RECEPTION',
  });

  // 3. Pending Arrival today (CONFIRMED, with CHECK_IN alert, ready for Check-in)
  const arrival1 = createReservation(db, {
    guestProfileId: 3,
    companyProfileId: 11,
    arrivalDate: today,
    departureDate: plus2,
    adults: 1,
    roomTypeId: 1,
    ratePlanId: 1,
    paymentMethod: 'DIRECT_BILL',
    eta: '16:00',
    createdByUserId: 2,
  });
  createTraceAlert(db, {
    reservationId: arrival1.id,
    kind: 'ALERT',
    triggerArea: 'CHECK_IN',
    message: 'Demander bon de prise en charge Air Algerie a l arrivee.',
    createdByUserId: 1,
  });

  // 4. Second pending arrival today (CASH without deposit -> triggers no_post_flag on check-in)
  createReservation(db, {
    guestProfileId: 4,
    arrivalDate: today,
    departureDate: tomorrow,
    adults: 2,
    roomTypeId: 2,
    ratePlanId: 2,
    paymentMethod: 'CASH',
    eta: '18:30',
    createdByUserId: 2,
  });

  // 5. Future arrival tomorrow -> J+3
  createReservation(db, {
    guestProfileId: 5,
    arrivalDate: tomorrow,
    departureDate: plus3,
    adults: 2,
    roomTypeId: 1,
    ratePlanId: 1,
    paymentMethod: 'CARD',
    createdByUserId: 2,
  });
}
