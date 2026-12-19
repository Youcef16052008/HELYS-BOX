import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { createRoomBlock } from '../inventory/availability-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';
import { createRoutingRule, getFolioSummary, postPaymentOrDeposit } from '../ledger/folio-service.ts';
import {
  issueInvoice,
  listManagerNotifications,
  openCashierSession,
  closeCashierSession,
} from '../ledger/cashier-invoice-service.ts';
import { postAdjustmentOrVoid } from '../ledger/folio-adjustment-service.ts';
import {
  createFixedCharge,
  getNightAuditPrecheck,
  listNightAuditRuns,
  verifyNightAuditChain,
} from './precheck-and-chain.ts';
import { runAtomicNightAudit } from './night-audit-service.ts';
import {
  getAlgerianStatutoryReports,
  getManagerFlashReport,
  getTrialBalanceReport,
} from './reports-service.ts';

const MIGRATION_01 = readFileSync(resolve(process.cwd(), 'infra/db/01_core_schema.sql'), 'utf8');
const MIGRATION_02 = readFileSync(resolve(process.cwd(), 'infra/db/02_security_hardening.sql'), 'utf8');

function setupNightAuditDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_01);
  db.exec(MIGRATION_02);

  db.prepare(`INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date) VALUES (1, 'Hotel El Aurassi Core', 'DZD', '2026-06-15')`).run();
  db.prepare(`INSERT INTO users (id, username, password_hash, full_name, role) VALUES (1, 'mgr', 'x', 'Directeur', 'MANAGER'), (2, 'rec', 'x', 'Samira', 'RECEPTION')`).run();

  db.prepare(`INSERT INTO room_types (id, code, name, base_rate_minor) VALUES (1, 'STD', 'Standard', 1000000), (2, 'STE', 'Suite', 2000000)`).run();
  db.prepare(`INSERT INTO rooms (id, room_number, room_type_id, floor, hk_status, fo_status) VALUES (101, '101', 1, '1', 'INSPECTED', 'VACANT'), (102, '102', 1, '1', 'CLEAN', 'VACANT'), (103, '103', 1, '1', 'CLEAN', 'VACANT'), (201, '201', 2, '2', 'INSPECTED', 'VACANT')`).run();
  db.prepare(`INSERT INTO rate_plans (id, code, name) VALUES (1, 'BAR', 'Best Available')`).run();

  db.prepare(`INSERT INTO profiles (id, profile_type, last_name, first_name) VALUES (1, 'INDIVIDUAL', 'Boudiaf', 'Karim'), (2, 'INDIVIDUAL', 'Mansouri', 'Lina'), (3, 'INDIVIDUAL', 'Haddad', 'Rami')`).run();
  db.prepare(`INSERT INTO profiles (id, profile_type, last_name, direct_bill_enabled, ar_account_no, tax_id) VALUES (10, 'COMPANY', 'Sonatrach SPA', 1, 'AR-SON-01', 'NIF-0016-999')`).run();

  db.prepare(
    `INSERT INTO transaction_codes (id, code, label, category, default_tax_bps, is_system_only) VALUES
      (1, 'ROOM', 'Hebergement Nuitee', 'CHARGE', 900, 1),
      (2, 'TVA9', 'TVA Hebergement 9%', 'TAX', 0, 1),
      (3, 'BKF', 'Petit Dejeuner', 'CHARGE', 0, 0),
      (4, 'CASH', 'Especes DZD', 'PAYMENT', 0, 0)`
  ).run();

  return db;
}

test('Atomic Night Audit auto-closes cashiers, posts routed room+tax & fixed charges, marks No-Shows & stayovers DIRTY, seals SHA-256, and advances business_date', () => {
  const db = setupNightAuditDb();
  try {
    // Block room 103 as OOO (4 active rooms -> 3 sellable rooms)
    createRoomBlock(db, {
      roomId: 103,
      blockType: 'OOO',
      startDate: '2026-06-15',
      endDate: '2026-06-16',
      reason: 'Climatisation',
      createdByUserId: 1,
    });

    // Open a cashier session and leave it OPEN to verify AUTO_CLOSED + manager warning
    const openSession = openCashierSession(db, {
      userId: 2,
      openingFloatMinor: 500_000,
      actorRole: 'RECEPTION',
    });

    // Guest 1: 2-night stayover (15 -> 17) with Sonatrach Direct Bill Window 2 + ROOM routed to Window 2 + Breakfast fixed charge on Window 1
    const stayover = createReservation(db, {
      guestProfileId: 1,
      companyProfileId: 10,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-17',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      paymentMethod: 'DIRECT_BILL',
      createdByUserId: 2,
    });
    checkInReservation(db, { reservationId: stayover.id, roomId: 101, actorUserId: 2 });
    createRoutingRule(db, {
      reservationId: stayover.id,
      transactionCodeId: 1, // ROOM -> Window 2 (Sonatrach)
      targetWindowNo: 2,
      startDate: '2026-06-15',
      endDate: '2026-06-17',
      actorUserId: 2,
    });
    createFixedCharge(db, {
      reservationId: stayover.id,
      transactionCodeId: 3, // BKF -> stays Window 1
      amountMinor: 150_000,
      quantity: 2,
      startDate: '2026-06-15',
      endDate: '2026-06-16',
      actorUserId: 2,
    });
    // Collect a cash deposit from Guest 1 into Window 1 and issue an F12 paid invoice for it
    postPaymentOrDeposit(db, {
      reservationId: stayover.id,
      transactionCodeId: 4,
      entryType: 'DEPOSIT',
      amountMinor: 300_000,
      windowNo: 1,
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });

    // Guest 2: Pending arrival for 2026-06-15 (never checked in -> will become NO_SHOW)
    const pendingNoShow = createReservation(db, {
      guestProfileId: 2,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 2,
      ratePlanId: 1,
      roomId: 201,
      createdByUserId: 2,
    });

    // Precheck before audit
    const pre = getNightAuditPrecheck(db);
    assert.equal(pre.canRun, true);
    assert.equal(pre.openCashierSessions.length, 1);
    assert.equal(pre.pendingArrivals.length, 1);
    assert.equal(pre.overdueDepartures.length, 0);
    assert.equal(pre.inHouseToPostCount, 1);
    assert.equal(pre.fixedChargesDueCount, 1);

    // Execute Day 1 Atomic Night Audit
    const run1 = runAtomicNightAudit(db, {
      actorUserId: 1,
      chargeNoShowFirstNight: true,
    });

    assert.equal(run1.status, 'COMPLETED');
    assert.equal(run1.businessDate, '2026-06-15');
    assert.equal(run1.prevHash, null);
    assert.equal(run1.auditHash?.length, 64);
    assert.equal(run1.summary.autoClosedCashiersCount, 1);
    assert.deepEqual([...run1.summary.autoClosedCashierIds], [openSession.id]);
    assert.equal(run1.summary.roomNightsPostedCount, 1);
    assert.equal(run1.summary.roomRevenueMinor, 1_000_000);
    assert.equal(run1.summary.roomTaxMinor, 90_000); // 9% TVA
    assert.equal(run1.summary.fixedChargesPostedCount, 1);
    assert.equal(run1.summary.fixedChargesMinor, 300_000); // 2 * 150,000
    assert.equal(run1.summary.noShowsMarkedCount, 1);
    // FIN-020: the no-show penalty now carries its VAT (2,000,000 + 9% = 2,180,000).
    assert.equal(run1.summary.noShowPenaltyMinor, 2_180_000); // Suite 1st night + VAT
    assert.equal(run1.summary.stayoversMarkedDirtyCount, 1);

    // FIN-020: a VAT child entry exists, parented to the no-show penalty posting.
    const penaltyEntry = db
      .prepare(
        `SELECT le.id, le.amount_minor, tc.code, tc.category
         FROM ledger_entries le
         JOIN transaction_codes tc ON tc.id = le.transaction_code_id
         WHERE le.reference LIKE 'NA:NOSHOW:%' AND le.entry_type = 'POSTING'
         ORDER BY le.id ASC
         LIMIT 1`
      )
      .get() as { id: number; amount_minor: number; code: string; category: string } | undefined;
    assert.ok(penaltyEntry, 'no-show penalty posting should exist');
    assert.equal(penaltyEntry.code, 'ROOM');
    const penaltyVatChild = db
      .prepare(
        `SELECT le.amount_minor, tc.code, tc.category
         FROM ledger_entries le
         JOIN transaction_codes tc ON tc.id = le.transaction_code_id
         WHERE le.parent_entry_id = ? AND le.entry_type = 'POSTING'`
      )
      .get(penaltyEntry.id) as { amount_minor: number; code: string; category: string } | undefined;
    assert.ok(penaltyVatChild, 'no-show penalty should have a VAT child entry');
    assert.equal(penaltyVatChild.code, 'TVA9');
    assert.equal(penaltyVatChild.category, 'TAX');
    assert.equal(penaltyVatChild.amount_minor, 180_000);

    // Business date rolled over irreversibly to 2026-06-16
    const bdate = (db.prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`).get() as { current_business_date: string }).current_business_date;
    assert.equal(bdate, '2026-06-16');

    // Cashier session auto-closed + NIGHT_AUDIT_WARNING logged
    const csRow = db.prepare(`SELECT status FROM cashier_sessions WHERE id = ?`).get(openSession.id) as { status: string };
    assert.equal(csRow.status, 'AUTO_CLOSED');
    const notifs = listManagerNotifications(db);
    assert.ok(notifs.some((n) => n.eventType === 'NIGHT_AUDIT_WARNING'));

    // Stayover room 101 is now DIRTY for next day housekeeping, Window 2 has ROOM+TVA (1,090,000), Window 1 has BKF (300,000) - DEPOSIT (300,000) = 0
    const room101 = db.prepare(`SELECT fo_status, hk_status FROM rooms WHERE id = 101`).get() as { fo_status: string; hk_status: string };
    assert.equal(room101.fo_status, 'OCCUPIED');
    assert.equal(room101.hk_status, 'DIRTY');

    const folio = getFolioSummary(db, stayover.id);
    assert.equal(folio.windows[0].balanceMinor, 0);
    assert.equal(folio.windows[1].balanceMinor, 1_090_000);

    // No-Show reservation marked NO_SHOW and nights cancelled (room 201 freed)
    const nsRes = db.prepare(`SELECT status FROM reservations WHERE id = ?`).get(pendingNoShow.id) as { status: string };
    assert.equal(nsRes.status, 'NO_SHOW');
    const nsNight = db.prepare(`SELECT status FROM reservation_nights WHERE reservation_id = ?`).get(pendingNoShow.id) as { status: string };
    assert.equal(nsNight.status, 'CANCELLED');

    // Issue invoice for Window 1 on 2026-06-16 & verify Management + Statutory Reports for 2026-06-15
    issueInvoice(db, { folioWindowId: folio.windows[0].id, actorUserId: 1 });

    const flash = getManagerFlashReport(db, '2026-06-15');
    assert.equal(flash.kpis.sellableRooms, 3); // 4 active - 1 OOO
    assert.equal(flash.kpis.occupiedRooms, 1);
    assert.equal(flash.kpis.occupancyPct, 33.33);
    // FIN-033: ALOS = nuits écoulées (1) et non la durée réservée (2) du séjour encore en maison.
    assert.equal(flash.kpis.alosNights, 1);
    assert.equal(flash.directBillOutstandingMinor, 1_090_000);

    const tb = getTrialBalanceReport(db, '2026-06-15');
    assert.ok(tb.rows.length >= 4);
    assert.equal(tb.totalDebitMinor, 1_000_000 + 90_000 + 300_000 + 2_180_000); // incl. no-show VAT (FIN-020)
    assert.equal(tb.totalCreditMinor, 300_000);

    const statutory = getAlgerianStatutoryReports(db, '2026-06-15');
    assert.equal(statutory.f7DebtorReceivables.rows.length, 1);
    assert.equal(statutory.f7DebtorReceivables.totalOutstandingMinor, 1_090_000);
    assert.equal(statutory.f31CashierReceipts.totalCollectedMinor, 300_000);
    assert.equal(statutory.f36RoomOccupancyRevenue.rows.length, 2);

    const statutoryDay2 = getAlgerianStatutoryReports(db, '2026-06-16');
    assert.equal(statutoryDay2.f12PaidInvoices.rows.length, 1);

    // Immutability trigger prevents modifying sealed Night Audit run
    assert.throws(
      () => db.prepare(`UPDATE night_audit_runs SET summary_json = '{}' WHERE id = ?`).run(run1.id),
      /NIGHT_AUDIT_SEALED/
    );

    // Run Day 2 Night Audit (2026-06-16 -> 2026-06-17) to verify chaining across consecutive days
    const run2 = runAtomicNightAudit(db, { actorUserId: 1 });
    assert.equal(run2.businessDate, '2026-06-16');
    assert.equal(run2.prevHash, run1.auditHash);
    assert.equal(listNightAuditRuns(db).length, 2);

    const chain = verifyNightAuditChain(db);
    assert.equal(chain.valid, true);
    assert.equal(chain.checkedRunsCount, 2);
    assert.equal(chain.ledgerChainValid, true);
    assert.equal(chain.lastAuditHash, run2.auditHash);
  } finally {
    db.close();
  }
});

test('Night Audit strictly blocks unresolved overdue departures unless explicitly overridden with warning', () => {
  const db = setupNightAuditDb();
  try {
    // Day-Use checked in on 2026-06-15 (departure_date === 2026-06-15) still not checked out -> overdue departure
    const dayUse = createReservation(db, {
      guestProfileId: 3,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-15',
      isDayUse: true,
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      createdByUserId: 2,
    });
    checkInReservation(db, { reservationId: dayUse.id, roomId: 102, actorUserId: 2 });

    const preBlocked = getNightAuditPrecheck(db);
    assert.equal(preBlocked.canRun, false);
    assert.equal(preBlocked.overdueDepartures.length, 1);

    assert.throws(
      () => runAtomicNightAudit(db, { actorUserId: 1 }),
      /OVERDUE_DEPARTURES_BLOCKER/
    );

    // Rollback check: business_date MUST still be 2026-06-15 and 0 runs saved
    const bdateBefore = (db.prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`).get() as { current_business_date: string }).current_business_date;
    assert.equal(bdateBefore, '2026-06-15');
    assert.equal(listNightAuditRuns(db).length, 0);

    // Override succeeds and records NIGHT_AUDIT_WARNING
    const run = runAtomicNightAudit(db, { actorUserId: 1, allowOverdueDepartures: true });
    assert.equal(run.status, 'COMPLETED');
    assert.ok(listManagerNotifications(db).some((n) => n.eventType === 'NIGHT_AUDIT_WARNING'));
  } finally {
    db.close();
  }
});

test('Night Audit advances both properties.current_business_date and hotel_state.current_business_date for an onboarded active property (propertyId = 2)', () => {
  const db = bootstrapCoreV2Database({
    dbPath: ':memory:',
    seedDemoData: false,
    seedMode: 'demo',
    businessDate: '2026-12-15',
  });
  try {
    const orgRow = db.prepare(`SELECT organization_id FROM properties WHERE id = 1`).get() as {
      organization_id: number;
    };
    db.prepare(
      `INSERT INTO properties (id, organization_id, code, name, currency_code, current_business_date, is_active)
       VALUES (2, ?, 'PILOTE', 'Hôtel Pilote', 'DZD', '2026-12-15', 1)`
    ).run(orgRow.organization_id);
    db.prepare(
      `INSERT OR IGNORE INTO hotel_state (id, hotel_name, currency_code, current_business_date, active_property_id)
       VALUES (1, 'Hôtel Pilote', 'DZD', '2026-12-15', 2)`
    ).run();
    db.prepare(
      `UPDATE hotel_state
       SET hotel_name = 'Hôtel Pilote', current_business_date = '2026-12-15', active_property_id = 2
       WHERE id = 1`
    ).run();
    db.prepare(`UPDATE properties SET is_active = 0 WHERE id = 1`).run();
    db.prepare(
      `INSERT INTO users (id, username, password_hash, full_name, role)
       VALUES (1, 'dir@pilote.dz', 'x', 'Directeur Pilote', 'ADMIN')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO transaction_codes (code, label, category, default_tax_bps, is_system_only)
       VALUES ('ROOM', 'Hébergement Nuitée', 'CHARGE', 900, 1),
              ('TVA9', 'TVA Hébergement 9%', 'TAX', 0, 1)`
    ).run();

    const run = runAtomicNightAudit(db, { actorUserId: 1, propertyId: 2 });
    assert.equal(run.status, 'COMPLETED');
    assert.equal(run.businessDate, '2026-12-15');

    const propRow = db
      .prepare(`SELECT current_business_date FROM properties WHERE id = 2`)
      .get() as { current_business_date: string };
    const hsRow = db
      .prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`)
      .get() as { current_business_date: string };

    assert.equal(propRow.current_business_date, '2026-12-16');
    assert.equal(hsRow.current_business_date, '2026-12-16');
  } finally {
    db.close();
  }
});


test('FIN-012: imbalanceCentimes detecte un ecart de tiroir-caisse au lieu d afficher toujours zero', () => {
  const db = setupNightAuditDb();
  try {
    // Le jeu de test ne charge que les migrations 01/02 : on ajoute la colonne
    // multi-établissements pour exercer le contrôle de caisse par propriété.
    db.exec(`ALTER TABLE cashier_sessions ADD COLUMN property_id INTEGER NOT NULL DEFAULT 1`);
    const session = openCashierSession(db, {
      userId: 2,
      openingFloatMinor: 500_000,
      actorRole: 'RECEPTION',
    });

    // Une movement de caisse non pasée dans le grand livre (ou un drop ajusté
    // à la main) doit remonter dans le contrôle de réconciliation.
    db.prepare(`UPDATE cashier_sessions SET expected_drop_minor = expected_drop_minor + 100000 WHERE id = ?`).run(
      session.id
    );

    const run = runAtomicNightAudit(db, { actorUserId: 1 });
    assert.equal(run.status, 'COMPLETED');
    assert.equal(
      run.summary.imbalanceCentimes,
      100_000,
      'l ecart de tiroir-caisse doit être exposé, pas masqué à zero'
    );
  } finally {
    db.close();
  }
});

test('FIN-019: annulation sur caisse fermée réconcilie le drop attendu au grand livre', () => {
  const db = setupNightAuditDb();
  try {
    const session = openCashierSession(db, {
      userId: 2,
      openingFloatMinor: 500_000,
      actorRole: 'RECEPTION',
    });
    const res = createReservation(db, {
      guestProfileId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      roomId: 101,
      createdByUserId: 2,
    });
    checkInReservation(db, { reservationId: res.id, roomId: 101, actorUserId: 2 });
    const pay = postPaymentOrDeposit(db, {
      reservationId: res.id,
      transactionCodeId: 4, // CASH
      entryType: 'DEPOSIT',
      amountMinor: 200_000,
      windowNo: 1,
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });

    closeCashierSession(db, {
      sessionId: session.id,
      actualDropMinor: 700_000,
      actorUserId: 2,
      actorRole: 'RECEPTION',
    });

    // Annulation après clôture (v1.1.1 Fix #5) : refuse sans session OPEN, puis impute sur la nouvelle session OPEN
    // sans jamais muter la session CLOSED d'origine.
    assert.throws(
      () =>
        postAdjustmentOrVoid(db, {
          parentEntryId: pay.id,
          entryType: 'VOID',
          transactionCodeId: 4,
          reasonCode: 'TEST-REFUND-AFTER-CLOSE',
          actorUserId: 1,
          actorRole: 'MANAGER',
        }),
      /CASHIER_SESSION_REQUIRED/
    );

    const mgrSession = openCashierSession(db, {
      propertyId: 1,
      userId: 1,
      openingFloatMinor: 500_000,
      actorRole: 'MANAGER',
    });

    postAdjustmentOrVoid(db, {
      parentEntryId: pay.id,
      entryType: 'VOID',
      transactionCodeId: 4,
      reasonCode: 'TEST-REFUND-AFTER-CLOSE',
      actorUserId: 1,
      actorRole: 'MANAGER',
    });

    const oldRow = db
      .prepare(`SELECT expected_drop_minor, status FROM cashier_sessions WHERE id = ?`)
      .get(session.id) as { expected_drop_minor: number; status: string };
    assert.equal(oldRow.status, 'CLOSED');
    assert.equal(oldRow.expected_drop_minor, 700_000, 'la session CLOSED ne doit jamais etre mutee');

    const newRow = db
      .prepare(`SELECT expected_drop_minor, status FROM cashier_sessions WHERE id = ?`)
      .get(mgrSession.id) as { expected_drop_minor: number; status: string };
    assert.equal(newRow.status, 'OPEN');
    assert.equal(newRow.expected_drop_minor, 300_000, 'la nouvelle session OPEN doit absorber le void (-200 000)');
  } finally {
    db.close();
  }
});

test('FIN-030: échec de backup après Night Audit commité reste signalé, sans faire échouer la clôture', () => {
  const dir = mkdtempSync(join(resolve('.tmp-tests'), 'fin-030-'));
  const dbPath = join(dir, 'hotel.sqlite');
  const db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
  const previousBackupDir = process.env.HELYS_BACKUP_DIR;
  // Répertoire système non inscriptible : la création du backup doit échouer.
  process.env.HELYS_BACKUP_DIR = 'C:/Windows/System32/helys-backup-test';
  try {
    const run = runAtomicNightAudit(db, { actorUserId: 1 });
    assert.equal(run.status, 'COMPLETED', 'la clôture doit rester valide même si le backup échoue');
    assert.ok(run.backupError, 'l échec de backup doit être exposé dans le résultat');
    assert.equal(run.autoBackup, null);

    const log = db
      .prepare(`SELECT action FROM audit_logs WHERE action = 'NIGHT_AUDIT_BACKUP_FAILED'`)
      .get() as { action: string } | undefined;
    assert.ok(log, 'l échec de backup doit être journalisé');
  } finally {
    if (previousBackupDir === undefined) delete process.env.HELYS_BACKUP_DIR;
    else process.env.HELYS_BACKUP_DIR = previousBackupDir;
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FIN-033: ALOS compte les nuits écoulées, pas la durée réservée, pour un client en maison', () => {
  const db = setupNightAuditDb();
  try {
    const res = createReservation(db, {
      guestProfileId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-18',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      roomId: 101,
      createdByUserId: 2,
    });
    checkInReservation(db, { reservationId: res.id, roomId: 101, actorUserId: 2 });

    const flash = getManagerFlashReport(db, '2026-06-15');
    assert.equal(flash.kpis.alosNights, 1, '1 nuit écoulée le jour de l arrivée, pas 3 réservées');
  } finally {
    db.close();
  }
});
