import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
} from '../ledger/cashier-invoice-service.ts';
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
    assert.equal(run1.summary.noShowPenaltyMinor, 2_000_000); // Suite 1st night
    assert.equal(run1.summary.stayoversMarkedDirtyCount, 1);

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
    assert.equal(flash.kpis.alosNights, 2);
    assert.equal(flash.directBillOutstandingMinor, 1_090_000);

    const tb = getTrialBalanceReport(db, '2026-06-15');
    assert.ok(tb.rows.length >= 4);
    assert.equal(tb.totalDebitMinor, 1_000_000 + 90_000 + 300_000 + 2_000_000);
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

