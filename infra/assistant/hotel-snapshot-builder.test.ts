import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  buildHotelSnapshotForRole,
  computeChainedLedgerHash,
  getAssistantFlowForUser,
  verifyLedgerHashChain,
} from './hotel-snapshot-builder.ts';
import type { UserRole } from '../../core/assistant/flow-engine/types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_01 = readFileSync(join(__dirname, '..', 'db', '01_core_schema.sql'), 'utf8');
const MIGRATION_02 = readFileSync(join(__dirname, '..', 'db', '02_security_hardening.sql'), 'utf8');

function setupSeededDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_01);
  db.exec(MIGRATION_02);

  db.prepare(
    `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date)
     VALUES (1, 'Helys Oran Palace', 'DZD', '2026-06-15')`
  ).run();

  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no)
     VALUES (1, 'mgr', 'scrypt$demo', 'Nadia Khelifi', 'MANAGER', 1)`
  ).run();

  // Seed 15 completed Night Audits (>= 14 high-confidence threshold)
  const insertAudit = db.prepare(
    `INSERT INTO night_audit_runs (business_date, status, ran_by_user_id, summary_json, audit_hash)
     VALUES (?, 'COMPLETED', 1, '{}', ?)`
  );
  for (let d = 1; d <= 15; d++) {
    const day = String(d).padStart(2, '0');
    insertAudit.run(`2026-05-${day}`, `audit-hash-${day}`);
  }

  db.prepare(
    `INSERT INTO room_types (id, code, name, base_rate_minor, marginal_cost_minor, max_rescue_discount_pct)
     VALUES (1, 'STD', 'Standard Double', 1200000, 400000, 30)`
  ).run();

  db.prepare(
    `INSERT INTO rooms (id, room_number, room_type_id, floor, hk_status, fo_status)
     VALUES (101, '101', 1, '1', 'DIRTY', 'OCCUPIED'),
            (102, '102', 1, '1', 'DIRTY', 'VACANT'),
            (103, '103', 1, '2', 'CLEAN', 'VACANT'),
            (104, '104', 1, '2', 'CLEAN', 'VACANT')`
  ).run();

  // Room 104 is OOO today
  db.prepare(
    `INSERT INTO room_blocks_ooo (room_id, block_type, start_date, end_date, reason, created_by)
     VALUES (104, 'OOO', '2026-06-15', '2026-06-16', 'Clim en panne', 1)`
  ).run();

  db.prepare(
    `INSERT INTO rate_plans (id, code, name, includes_breakfast)
     VALUES (1, 'BAR_BB', 'BAR + Petit-Dejeuner', 1)`
  ).run();

  db.prepare(
    `INSERT INTO profiles (id, profile_type, last_name, first_name, vip_level)
     VALUES (1, 'INDIVIDUAL', 'Boudiaf', 'Samir', 'VIP1'),
            (2, 'INDIVIDUAL', 'Haddad', 'Lina', 'NONE')`
  ).run();

  // Res 1: CHECKED_IN room 101 on 06-15
  // Res 2: CONFIRMED unlocked room 101 on 06-17..18 -> creates 1-night orphan on 06-16!
  // Res 3: CONFIRMED arrival today on room 102 waiting in Queue
  db.prepare(
    `INSERT INTO reservations (
       id, confirmation_no, guest_profile_id, status, arrival_date, departure_date,
       is_day_use, adults, children, room_type_id, rtc_room_type_id, room_id,
       rate_plan_id, is_room_locked, eta, queue_entered_at, created_by
     ) VALUES
       (1, 'HLY-201', 1, 'CHECKED_IN', '2026-06-15', '2026-06-16', 0, 2, 0, 1, 1, 101, 1, 0, NULL, NULL, 1),
       (2, 'HLY-202', 2, 'CONFIRMED',  '2026-06-17', '2026-06-19', 0, 2, 0, 1, 1, 101, 1, 0, '15:00', NULL, 1),
       (3, 'HLY-203', 1, 'CONFIRMED',  '2026-06-15', '2026-06-16', 0, 1, 0, 1, 1, 102, 1, 0, '18:00', '2026-06-15T17:15:00+01:00', 1)`
  ).run();

  db.prepare(
    `INSERT INTO reservation_nights (reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
     VALUES (1, '2026-06-15', 1, 101, 1200000, 'IN_HOUSE'),
            (2, '2026-06-17', 1, 101, 1200000, 'RESERVED'),
            (2, '2026-06-18', 1, 101, 1200000, 'RESERVED'),
            (3, '2026-06-15', 1, 102, 1200000, 'RESERVED')`
  ).run();

  // Economat article with expired lot causing BLOCKER
  db.prepare(
    `INSERT INTO economat_articles (
       id, code, name, category, unit, consumption_basis, qty_per_unit,
       min_safety_days, last_unit_cost_minor, on_order_qty
     ) VALUES (1, 'LAIT-PDJ', 'Lait Frais Petit-Dej', 'BREAKFAST', 'L', 'PER_BREAKFAST_PAX', 1.0, 2, 12000, 0)`
  ).run();

  db.prepare(
    `INSERT INTO economat_lots (article_id, lot_number, qty_init, qty_remaining, unit_cost_minor, expiry_date, is_blocked)
     VALUES (1, 'LOT-OK', 1.0, 1.0, 12000, '2026-06-20', 0),
            (1, 'LOT-EXP', 20.0, 20.0, 12000, '2026-06-10', 0)`
  ).run();

  db.prepare(
    `INSERT INTO transaction_codes (id, code, label, category)
     VALUES (1, 'ROOM', 'Nuitee', 'CHARGE'),
            (2, 'CASH', 'Especes', 'PAYMENT')`
  ).run();

  db.prepare(`INSERT INTO folios (id, reservation_id) VALUES (1, 1)`).run();
  db.prepare(`INSERT INTO folio_windows (id, folio_id, window_no, payer_profile_id) VALUES (1, 1, 1, 1)`).run();

  return db;
}

test('computeChainedLedgerHash is deterministic, tamper-evident, and verifies full SQLite ledger chain', () => {
  const db = setupSeededDb();
  try {
    const entry1Input = {
      chainSeq: 1,
      prevHash: null,
      businessDate: '2026-06-15',
      folioWindowId: 1,
      transactionCodeId: 1,
      agentUserId: 1,
      counterpartyProfileId: 1,
      entryType: 'POSTING' as const,
      amountMinor: 1_200_000,
      quantity: 1,
      reference: 'ROOM-101',
    };
    const hash1 = computeChainedLedgerHash(entry1Input);
    assert.equal(hash1.length, 64);
    assert.equal(hash1, computeChainedLedgerHash(entry1Input));

    // Any 1-centime alteration completely changes SHA-256 hash
    const tamperedHash1 = computeChainedLedgerHash({ ...entry1Input, amountMinor: 1_200_001 });
    assert.notEqual(hash1, tamperedHash1);

    const entry2Input = {
      chainSeq: 2,
      prevHash: hash1,
      businessDate: '2026-06-15',
      folioWindowId: 1,
      transactionCodeId: 2,
      agentUserId: 1,
      counterpartyProfileId: 1,
      entryType: 'PAYMENT' as const,
      amountMinor: -500_000,
      quantity: 1,
      reference: 'CASH-01',
    };
    const hash2 = computeChainedLedgerHash(entry2Input);

    const insertEntry = db.prepare(
      `INSERT INTO ledger_entries (
         business_date, folio_window_id, transaction_code_id, agent_user_id,
         counterparty_profile_id, entry_type, amount_minor, quantity, reference,
         chain_seq, prev_hash, entry_hash
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    insertEntry.run(
      entry1Input.businessDate, entry1Input.folioWindowId, entry1Input.transactionCodeId,
      entry1Input.agentUserId, entry1Input.counterpartyProfileId, entry1Input.entryType,
      entry1Input.amountMinor, entry1Input.quantity, entry1Input.reference,
      entry1Input.chainSeq, entry1Input.prevHash, hash1
    );
    insertEntry.run(
      entry2Input.businessDate, entry2Input.folioWindowId, entry2Input.transactionCodeId,
      entry2Input.agentUserId, entry2Input.counterpartyProfileId, entry2Input.entryType,
      entry2Input.amountMinor, entry2Input.quantity, entry2Input.reference,
      entry2Input.chainSeq, entry2Input.prevHash, hash2
    );

    const okResult = verifyLedgerHashChain(db);
    assert.equal(okResult.valid, true);
    assert.equal(okResult.checkedCount, 2);
    assert.equal(okResult.lastSeq, 2);
    assert.equal(okResult.lastHash, hash2);

    // Insert a forged 3rd row with wrong entry_hash -> chain verifier MUST catch it
    insertEntry.run(
      '2026-06-15', 1, 2, 1, 1, 'PAYMENT', -100_000, 1, 'FORGED',
      3, hash2, '0'.repeat(64)
    );
    const badResult = verifyLedgerHashChain(db);
    assert.equal(badResult.valid, false);
    assert.equal(badResult.brokenAtSeq, 3);
  } finally {
    db.close();
  }
});

test('buildHotelSnapshotForRole + getAssistantFlowForUser enforce strict RBAC at both SQL and engine boundaries', () => {
  const db = setupSeededDb();
  try {
    const nowAlgiers18h = new Date('2026-06-15T18:00:00+01:00');

    // ADMIN / MANAGER: full access (rescue + economat blocker + defrag + housekeeping waves + ROI)
    const mgrSnapshot = buildHotelSnapshotForRole(db, 'MANAGER');
    assert.equal(mgrSnapshot.closedBusinessDaysCount, 15);
    assert.equal(mgrSnapshot.roomTypes[0].baseRateMinor, 1_200_000);
    assert.equal(mgrSnapshot.roomTypes[0].marginalCostMinor, 400_000);
    assert.equal(mgrSnapshot.economatArticles.length, 1);

    const mgrFlow = getAssistantFlowForUser(db, 'MANAGER', nowAlgiers18h);
    assert.equal(mgrFlow.readiness.isHighConfidenceReady, true);
    assert.ok(mgrFlow.cards.some((c) => c.source === 'DISTRESSED_ROOM_RESCUE'));
    assert.ok(mgrFlow.cards.some((c) => c.source === 'ECONOMAT_RUNWAY_F2' && c.severity === 'CRITICAL'));
    assert.ok(mgrFlow.cards.some((c) => c.source === 'ROOM_PLAN_DEFRAG'));
    assert.ok(mgrFlow.cards.some((c) => c.source === 'HOUSEKEEPING_WAVES'));

    // RECEPTION: zero rates/costs/economat in snapshot; max 3 cards, only HK/DEFRAG, estimatedGainMinor = 0
    const recSnapshot = buildHotelSnapshotForRole(db, 'RECEPTION');
    assert.equal(recSnapshot.roomTypes[0].baseRateMinor, null);
    assert.equal(recSnapshot.roomTypes[0].marginalCostMinor, null);
    assert.equal(recSnapshot.economatArticles.length, 0);

    const recFlow = getAssistantFlowForUser(db, 'RECEPTION', nowAlgiers18h);
    assert.ok(recFlow.cards.length > 0 && recFlow.cards.length <= 3);
    for (const card of recFlow.cards) {
      assert.ok(card.source === 'HOUSEKEEPING_WAVES' || card.source === 'ROOM_PLAN_DEFRAG');
      assert.equal(card.estimatedGainMinor, 0);
    }

    // HOUSEKEEPING: zero financial data, zero economat, zero cards, only housekeepingWaves
    const hkSnapshot = buildHotelSnapshotForRole(db, 'HOUSEKEEPING');
    assert.equal(hkSnapshot.roomTypes[0].baseRateMinor, null);
    assert.equal(hkSnapshot.roomTypes[0].marginalCostMinor, null);
    assert.equal(hkSnapshot.economatArticles.length, 0);
    assert.equal(hkSnapshot.reservationNights.length, 0);

    const hkFlow = getAssistantFlowForUser(db, 'HOUSEKEEPING', nowAlgiers18h);
    assert.equal(hkFlow.cards.length, 0);
    assert.deepEqual(hkFlow.housekeepingWaves.wave1.map((w) => w.roomNumber), ['102']);
    assert.deepEqual(hkFlow.housekeepingWaves.wave3.map((w) => w.roomNumber), ['101']);

    // Unknown role rejected
    assert.throws(() => buildHotelSnapshotForRole(db, 'UNKNOWN' as UserRole), /INVALID_ROLE/);
  } finally {
    db.close();
  }
});
