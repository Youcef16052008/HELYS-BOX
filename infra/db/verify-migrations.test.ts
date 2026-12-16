import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_01 = readFileSync(join(__dirname, '01_core_schema.sql'), 'utf8');
const MIGRATION_02 = readFileSync(join(__dirname, '02_security_hardening.sql'), 'utf8');

function openFreshMigratedDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_01);
  db.exec(MIGRATION_02);
  return db;
}

function seedBaseline(db: DatabaseSync) {
  db.prepare(
    `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date)
     VALUES (1, ?, 'DZD', ?)`
  ).run('Helys Grand Hotel Alger', '2026-06-15');

  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no)
     VALUES (1, 'admin', 'scrypt$demo', 'Karim Benali', 'ADMIN', 1)`
  ).run();

  db.prepare(
    `INSERT INTO room_types (id, code, name, max_adults, max_children, base_rate_minor, marginal_cost_minor, max_rescue_discount_pct)
     VALUES (1, 'STD', 'Standard Double', 2, 1, 1200000, 350000, 30)`
  ).run();

  db.prepare(
    `INSERT INTO rooms (id, room_number, room_type_id, floor, hk_status, fo_status)
     VALUES (101, '101', 1, '1', 'DIRTY', 'VACANT')`
  ).run();

  db.prepare(
    `INSERT INTO rate_plans (id, code, name, includes_breakfast)
     VALUES (1, 'BAR_BB', 'Best Available + Breakfast', 1)`
  ).run();

  db.prepare(
    `INSERT INTO profiles (id, profile_type, last_name, first_name, vip_level)
     VALUES (1, 'INDIVIDUAL', 'Mansouri', 'Amine', 'VIP2')`
  ).run();

  db.prepare(
    `INSERT INTO reservations (
       id, confirmation_no, guest_profile_id, status, arrival_date, departure_date,
       is_day_use, adults, children, room_type_id, rtc_room_type_id, room_id,
       rate_plan_id, eta, queue_entered_at, created_by
     ) VALUES (1, 'HLY-0001', 1, 'CONFIRMED', '2026-06-15', '2026-06-17', 0, 2, 0, 1, 1, 101, 1, '13:30', '2026-06-15T12:15:00+01:00', 1)`
  ).run();

  db.prepare(
    `INSERT INTO transaction_codes (id, code, label, category)
     VALUES (1, 'ROOM', 'Hebergement Nuit', 'CHARGE'),
            (2, 'CASH', 'Reglement Especes', 'PAYMENT'),
            (3, 'ADJ', 'Ajustement Tarif', 'ADJUSTMENT')`
  ).run();

  db.prepare(`INSERT INTO folios (id, reservation_id, status) VALUES (1, 1, 'OPEN')`).run();
  db.prepare(`INSERT INTO folio_windows (id, folio_id, window_no, payer_profile_id) VALUES (1, 1, 1, 1)`).run();
}

test('migrations 01 and 02 apply cleanly on a fresh SQLite DB with all schema objects', () => {
  const db = openFreshMigratedDb();
  try {
    const fk = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    assert.equal(fk.foreign_keys, 1);

    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
      .all() as Array<{ name: string }>;
    const tableSet = new Set(tables.map((r) => r.name));

    for (const required of [
      'hotel_state',
      'users',
      'room_types',
      'rooms',
      'room_blocks_ooo',
      'rate_plans',
      'rate_daily_prices',
      'profiles',
      'reservations',
      'reservation_nights',
      'traces_alerts',
      'transaction_codes',
      'cashier_sessions',
      'folios',
      'folio_windows',
      'routing_rules',
      'fixed_charges',
      'ledger_entries',
      'invoices',
      'night_audit_runs',
      'audit_logs',
      'hotel_security_policy',
      'manager_notifications',
      'economat_articles',
      'economat_lots',
      'flow_decision_audit',
    ]) {
      assert.ok(tableSet.has(required), `missing table ${required}`);
    }

    const views = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name`)
      .all() as Array<{ name: string }>;
    assert.deepEqual(
      views.map((v) => v.name),
      ['v_housekeeping_board', 'v_reception_recent_payments']
    );

    const triggers = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name`)
      .all() as Array<{ name: string }>;
    assert.deepEqual(
      triggers.map((t) => t.name),
      [
        'trg_ledger_immutable_delete',
        'trg_ledger_immutable_update',
        'trg_night_audit_immutable_completed',
        'trg_night_audit_no_delete',
      ]
    );
  } finally {
    db.close();
  }
});

test('ledger_entries triggers block UPDATE and DELETE with LEDGER_IMMUTABLE', () => {
  const db = openFreshMigratedDb();
  try {
    seedBaseline(db);

    db.prepare(
      `INSERT INTO ledger_entries (
         business_date, folio_window_id, transaction_code_id, agent_user_id,
         counterparty_profile_id, entry_type, amount_minor, chain_seq, prev_hash, entry_hash
       ) VALUES ('2026-06-15', 1, 1, 1, 1, 'POSTING', 1200000, 1, NULL, 'hash-1')`
    ).run();

    assert.throws(
      () => {
        db.prepare(`UPDATE ledger_entries SET amount_minor = 1000000 WHERE id = 1`).run();
      },
      /LEDGER_IMMUTABLE/
    );

    assert.throws(
      () => {
        db.prepare(`DELETE FROM ledger_entries WHERE id = 1`).run();
      },
      /LEDGER_IMMUTABLE/
    );

    // ADJUSTMENT requires parent_entry_id AND reason_code
    assert.throws(() => {
      db.prepare(
        `INSERT INTO ledger_entries (
           business_date, folio_window_id, transaction_code_id, agent_user_id,
           counterparty_profile_id, entry_type, amount_minor
         ) VALUES ('2026-06-15', 1, 3, 1, 1, 'ADJUSTMENT', -100000)`
      ).run();
    });

    db.prepare(
      `INSERT INTO ledger_entries (
         business_date, folio_window_id, transaction_code_id, agent_user_id,
         counterparty_profile_id, entry_type, amount_minor, parent_entry_id, reason_code, chain_seq, prev_hash, entry_hash
       ) VALUES ('2026-06-15', 1, 3, 1, 1, 'ADJUSTMENT', -100000, 1, 'GUEST_RECOVERY', 2, 'hash-1', 'hash-2')`
    ).run();

    const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM ledger_entries`).get() as { cnt: number };
    assert.equal(countRow.cnt, 2);
  } finally {
    db.close();
  }
});

test('night_audit_runs triggers allow RUNNING->COMPLETED transition then seal against UPDATE and DELETE', () => {
  const db = openFreshMigratedDb();
  try {
    seedBaseline(db);

    db.prepare(
      `INSERT INTO night_audit_runs (id, business_date, status, ran_by_user_id, summary_json)
       VALUES (1, '2026-06-14', 'RUNNING', 1, '{}')`
    ).run();

    // Allowed while status = RUNNING
    db.prepare(
      `UPDATE night_audit_runs
       SET status = 'COMPLETED', audit_hash = 'sealed-hash-01', completed_at = datetime('now')
       WHERE id = 1`
    ).run();

    // Forbidden once COMPLETED
    assert.throws(
      () => {
        db.prepare(`UPDATE night_audit_runs SET summary_json = '{"tampered":true}' WHERE id = 1`).run();
      },
      /NIGHT_AUDIT_SEALED/
    );

    // Physical deletion always forbidden
    assert.throws(
      () => {
        db.prepare(`DELETE FROM night_audit_runs WHERE id = 1`).run();
      },
      /NIGHT_AUDIT_SEALED/
    );
  } finally {
    db.close();
  }
});

test('uq_room_night_no_double_booking blocks duplicate active room-nights but allows CANCELLED and unassigned', () => {
  const db = openFreshMigratedDb();
  try {
    seedBaseline(db);

    // Second reservation for double-booking attempt
    db.prepare(
      `INSERT INTO reservations (
         id, confirmation_no, guest_profile_id, status, arrival_date, departure_date,
         is_day_use, adults, children, room_type_id, rtc_room_type_id, room_id, rate_plan_id, created_by
       ) VALUES (2, 'HLY-0002', 1, 'CONFIRMED', '2026-06-15', '2026-06-16', 0, 1, 0, 1, 1, 101, 1, 1)`
    ).run();

    db.prepare(
      `INSERT INTO reservation_nights (reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
       VALUES (1, '2026-06-15', 1, 101, 1200000, 'RESERVED')`
    ).run();

    // Duplicate RESERVED on same (room_id=101, stay_date='2026-06-15') MUST fail
    assert.throws(
      () => {
        db.prepare(
          `INSERT INTO reservation_nights (reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
           VALUES (2, '2026-06-15', 1, 101, 1200000, 'RESERVED')`
        ).run();
      },
      /UNIQUE constraint failed/
    );

    // Duplicate IN_HOUSE on same (room_id=101, stay_date='2026-06-15') MUST also fail
    assert.throws(
      () => {
        db.prepare(
          `INSERT INTO reservation_nights (reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
           VALUES (2, '2026-06-15', 1, 101, 1200000, 'IN_HOUSE')`
        ).run();
      },
      /UNIQUE constraint failed/
    );

    // CANCELLED row on same room/date is allowed
    db.prepare(
      `INSERT INTO reservation_nights (reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
       VALUES (2, '2026-06-15', 1, 101, 1200000, 'CANCELLED')`
    ).run();

    // Multiple unassigned (room_id IS NULL) nights on the same stay_date are allowed
    db.prepare(
      `INSERT INTO reservations (
         id, confirmation_no, guest_profile_id, status, arrival_date, departure_date,
         is_day_use, adults, children, room_type_id, rtc_room_type_id, room_id, rate_plan_id, created_by
       ) VALUES (3, 'HLY-0003', 1, 'CONFIRMED', '2026-06-15', '2026-06-16', 0, 1, 0, 1, 1, NULL, 1, 1),
                (4, 'HLY-0004', 1, 'CONFIRMED', '2026-06-15', '2026-06-16', 0, 1, 0, 1, 1, NULL, 1, 1)`
    ).run();

    db.prepare(
      `INSERT INTO reservation_nights (reservation_id, stay_date, room_type_id, room_id, rate_minor, status)
       VALUES (3, '2026-06-15', 1, NULL, 1200000, 'RESERVED'),
              (4, '2026-06-15', 1, NULL, 1200000, 'RESERVED')`
    ).run();
  } finally {
    db.close();
  }
});

test('role views v_reception_recent_payments (limit 3) and v_housekeeping_board work as specified', () => {
  const db = openFreshMigratedDb();
  try {
    seedBaseline(db);

    // Insert 1 posting + 4 payments on current business date
    db.prepare(
      `INSERT INTO ledger_entries (
         business_date, folio_window_id, transaction_code_id, agent_user_id,
         counterparty_profile_id, entry_type, amount_minor, reference
       ) VALUES
       ('2026-06-15', 1, 1, 1, 1, 'POSTING', 1200000, 'NIGHT-1'),
       ('2026-06-15', 1, 2, 1, 1, 'PAYMENT', -200000, 'PAY-1'),
       ('2026-06-15', 1, 2, 1, 1, 'PAYMENT', -300000, 'PAY-2'),
       ('2026-06-15', 1, 2, 1, 1, 'DEPOSIT', -400000, 'PAY-3'),
       ('2026-06-15', 1, 2, 1, 1, 'PAYMENT', -500000, 'PAY-4')`
    ).run();

    const recentPayments = db.prepare(`SELECT reference, amount_minor FROM v_reception_recent_payments`).all() as Array<{
      reference: string;
      amount_minor: number;
    }>;
    assert.equal(recentPayments.length, 3);
    assert.deepEqual(
      recentPayments.map((p) => p.reference),
      ['PAY-4', 'PAY-3', 'PAY-2']
    );

    const hkBoard = db.prepare(`SELECT room_number, hk_status, vip_level, next_arrival_eta FROM v_housekeeping_board`).all() as Array<{
      room_number: string;
      hk_status: string;
      vip_level: string;
      next_arrival_eta: string;
    }>;
    assert.equal(hkBoard.length, 1);
    assert.equal(hkBoard[0].room_number, '101');
    assert.equal(hkBoard[0].hk_status, 'DIRTY');
    assert.equal(hkBoard[0].vip_level, 'VIP2');
    assert.equal(hkBoard[0].next_arrival_eta, '13:30');
  } finally {
    db.close();
  }
});
