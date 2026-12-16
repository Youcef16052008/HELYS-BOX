import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createReservation } from '../inventory/reservation-service.ts';
import { getNightlyAvailability } from '../inventory/availability-service.ts';
import {
  checkInReservation,
  dequeueReservation,
  enqueueReservation,
  listTodayArrivals,
  walkInCheckIn,
} from './frontdesk-service.ts';
import { cancelCheckIn, roomMove } from './stay-changes-service.ts';
import {
  createRoomBlock,
  createTraceAlert,
  getHousekeepingBoard,
  resolveTraceAlert,
  updateRoomBlock,
  updateRoomHkStatus,
} from './housekeeping-service.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_01 = readFileSync(join(__dirname, '..', 'db', '01_core_schema.sql'), 'utf8');
const MIGRATION_02 = readFileSync(join(__dirname, '..', 'db', '02_security_hardening.sql'), 'utf8');

function setupOperationsDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_01);
  db.exec(MIGRATION_02);

  db.prepare(
    `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date)
     VALUES (1, 'Helys Setif Grand', 'DZD', '2026-06-15')`
  ).run();

  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no)
     VALUES (1, 'rec', 'scrypt$demo', 'Amine FrontDesk', 'RECEPTION', 1),
            (2, 'hk',  'scrypt$demo', 'Fatima Gouvernante', 'HOUSEKEEPING', NULL)`
  ).run();

  db.prepare(
    `INSERT INTO room_types (id, code, name, max_adults, max_children, base_rate_minor)
     VALUES (1, 'STD', 'Standard Double', 2, 1, 1200000),
            (2, 'DLX', 'Deluxe Suite',    3, 1, 2200000)`
  ).run();

  db.prepare(
    `INSERT INTO rooms (id, room_number, room_type_id, floor, hk_status, fo_status)
     VALUES (101, '101', 1, '1', 'INSPECTED', 'VACANT'),
            (102, '102', 1, '1', 'CLEAN',     'VACANT'),
            (103, '103', 1, '1', 'DIRTY',     'VACANT'),
            (201, '201', 2, '2', 'CLEAN',     'VACANT')`
  ).run();

  db.prepare(`INSERT INTO rate_plans (id, code, name, includes_breakfast) VALUES (1, 'BAR', 'Standard', 1)`).run();

  db.prepare(
    `INSERT INTO profiles (id, profile_type, last_name, first_name, vip_level, direct_bill_enabled)
     VALUES (1, 'INDIVIDUAL', 'Kaci',     'Mehdi', 'VIP2', 0),
            (2, 'COMPANY',    'Air Alg',  NULL,    'NONE', 1),
            (3, 'COMPANY',    'NoBillCo', NULL,    'NONE', 0)`
  ).run();

  db.prepare(
    `INSERT INTO transaction_codes (id, code, label, category)
     VALUES (1, 'ROOM', 'Nuitee', 'CHARGE'),
            (2, 'DEP',  'Acompte', 'DEPOSIT')`
  ).run();

  return db;
}

test('arrivals search + Check-in assigns clean room, preserves RTC, creates 2 windows only for direct_bill_enabled, auto-enables no_post_flag on CASH, and returns CHECK_IN alerts', () => {
  const db = setupOperationsDb();
  try {
    // Complimentary upgrade: physical DLX (2), billed RTC STD (1), company with direct_bill_enabled = 1
    const res = createReservation(db, {
      confirmationNo: 'HLY-ARR-01',
      guestProfileId: 1,
      companyProfileId: 2,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-17',
      adults: 2,
      roomTypeId: 2,
      rtcRoomTypeId: 1,
      ratePlanId: 1,
      paymentMethod: 'CASH',
      createdByUserId: 1,
    });

    const alert = createTraceAlert(db, {
      reservationId: res.id,
      kind: 'ALERT',
      triggerArea: 'CHECK_IN',
      message: 'Demander passeport + welcome VIP2',
      createdByUserId: 1,
    });

    // Search by last name, confirmation no
    assert.equal(listTodayArrivals(db, { search: 'Kaci' }).length, 1);
    assert.equal(listTodayArrivals(db, { search: 'ARR-01' }).length, 1);
    assert.equal(listTodayArrivals(db, { search: 'INCONNU' }).length, 0);

    const ci = checkInReservation(db, {
      reservationId: res.id,
      roomId: 201,
      actorUserId: 1,
      now: new Date('2026-06-15T13:00:00Z'),
    });

    assert.equal(ci.status, 'CHECKED_IN');
    assert.equal(ci.roomId, 201);
    assert.equal(ci.roomTypeId, 2);
    assert.equal(ci.rtcRoomTypeId, 1); // RTC upgrade preserved!
    assert.equal(ci.folioWindowCount, 2); // direct_bill_enabled = 1 -> 2 windows
    assert.equal(ci.noPostFlag, true); // CASH without deposit -> no_post_flag = 1
    assert.equal(ci.checkInAlerts.length, 1);
    assert.equal(ci.checkInAlerts[0].id, alert.id);

    const roomRow = db.prepare(`SELECT fo_status FROM rooms WHERE id = 201`).get() as { fo_status: string };
    assert.equal(roomRow.fo_status, 'OCCUPIED');

    // Search by assigned room number now finds it
    assert.equal(listTodayArrivals(db, { search: '201' }).length, 1);

    // Company WITHOUT direct_bill_enabled=1 gets only 1 folio window
    const resNoBill = createReservation(db, {
      confirmationNo: 'HLY-NOBILL',
      guestProfileId: 1,
      companyProfileId: 3,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      paymentMethod: 'CARD',
      createdByUserId: 1,
    });
    const ci2 = checkInReservation(db, { reservationId: resNoBill.id, roomId: 101, actorUserId: 1 });
    assert.equal(ci2.folioWindowCount, 1);
    assert.equal(ci2.noPostFlag, false); // CARD -> no_post_flag = 0
  } finally {
    db.close();
  }
});

test('Walk-in creates profile + reservation + nights + check-in atomically and blocks double-booking', () => {
  const db = setupOperationsDb();
  try {
    const walkIn = walkInCheckIn(db, {
      newGuest: { lastName: 'Brahimi', firstName: 'Nabil', idDocType: 'CNI', idDocNumber: '10928374' },
      departureDate: '2026-06-17',
      adults: 2,
      roomTypeId: 1,
      roomId: 101,
      ratePlanId: 1,
      paymentMethod: 'CASH',
      actorUserId: 1,
    });

    assert.equal(walkIn.status, 'CHECKED_IN');
    assert.equal(walkIn.roomNumber, '101');
    assert.equal(walkIn.nightsCount, 2);
    assert.equal(walkIn.totalMinor, 2_400_000);
    assert.equal(walkIn.noPostFlag, true);

    // Second walk-in on same occupied room 101 MUST fail (ROOM_NOT_VACANT)
    assert.throws(
      () =>
        walkInCheckIn(db, {
          newGuest: { lastName: 'Clone' },
          departureDate: '2026-06-16',
          adults: 1,
          roomTypeId: 1,
          roomId: 101,
          ratePlanId: 1,
          actorUserId: 1,
        }),
      /ROOM_NOT_VACANT/
    );

    // Pre-book room 102 for tomorrow (06-16) -> Walk-in on room 102 for 06-15..06-17 MUST hit uq_room_night_no_double_booking!
    createReservation(db, {
      guestProfileId: 1,
      arrivalDate: '2026-06-16',
      departureDate: '2026-06-17',
      adults: 1,
      roomTypeId: 1,
      roomId: 102,
      ratePlanId: 1,
      createdByUserId: 1,
    });

    assert.throws(
      () =>
        walkInCheckIn(db, {
          newGuest: { lastName: 'Overlap' },
          departureDate: '2026-06-17',
          adults: 1,
          roomTypeId: 1,
          roomId: 102,
          ratePlanId: 1,
          actorUserId: 1,
        }),
      /UNIQUE constraint failed/
    );

    // Verify rollback: no orphan profile named 'Overlap' was persisted!
    const orphan = db.prepare(`SELECT id FROM profiles WHERE last_name = 'Overlap'`).get();
    assert.equal(orphan, undefined);
  } finally {
    db.close();
  }
});

test('Queue Reservations allowed only when no clean room of category is ready, auto-clears on Check-in or manual dequeue', () => {
  const db = setupOperationsDb();
  try {
    // Make room 201 DIRTY (only DLX room)
    updateRoomHkStatus(db, { roomId: 201, hkStatus: 'DIRTY', actorUserId: 2 });

    const resDlx = createReservation(db, {
      guestProfileId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 2,
      ratePlanId: 1,
      createdByUserId: 1,
    });

    const resStd = createReservation(db, {
      guestProfileId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      createdByUserId: 1,
    });

    // STD has clean rooms 101 & 102 -> Queue MUST be rejected
    assert.throws(() => enqueueReservation(db, { reservationId: resStd.id, actorUserId: 1 }), /CLEAN_ROOM_AVAILABLE/);

    // DLX has NO clean room -> Queue succeeds
    const queued = enqueueReservation(db, {
      reservationId: resDlx.id,
      actorUserId: 1,
      now: new Date('2026-06-15T10:30:00Z'),
    });
    assert.equal(queued.queueEnteredAt, '2026-06-15T11:30:00+01:00');

    // Manual dequeue works
    const dequeued = dequeueReservation(db, { reservationId: resDlx.id, actorUserId: 1 });
    assert.equal(dequeued.queueEnteredAt, null);

    // Re-queue, then clean room 201 and check in -> queue_entered_at auto-clears!
    enqueueReservation(db, { reservationId: resDlx.id, actorUserId: 1 });
    updateRoomHkStatus(db, { roomId: 201, hkStatus: 'INSPECTED', actorUserId: 2 });
    checkInReservation(db, { reservationId: resDlx.id, roomId: 201, actorUserId: 1 });

    const row = db.prepare(`SELECT queue_entered_at FROM reservations WHERE id = ?`).get(resDlx.id) as {
      queue_entered_at: string | null;
    };
    assert.equal(row.queue_entered_at, null);
  } finally {
    db.close();
  }
});

test('Cancel Check-in succeeds on empty folio today and is STRICTLY blocked if any ledger_entries row exists', () => {
  const db = setupOperationsDb();
  try {
    const walkIn = walkInCheckIn(db, {
      guestProfileId: 1,
      departureDate: '2026-06-17',
      adults: 1,
      roomTypeId: 1,
      roomId: 101,
      ratePlanId: 1,
      paymentMethod: 'CARD',
      actorUserId: 1,
    });

    // Empty folio on arrival_date === business_date -> Cancel C/I succeeds with chosen return hk_status
    const cancelledCi = cancelCheckIn(db, {
      reservationId: walkIn.reservationId,
      returnHkStatus: 'PICKUP',
      reason: 'Erreur client, revient ce soir',
      actorUserId: 1,
    });
    assert.equal(cancelledCi.status, 'CONFIRMED');
    assert.equal(cancelledCi.roomFoStatus, 'VACANT');
    assert.equal(cancelledCi.roomHkStatus, 'PICKUP');

    // Clean room 101 again, check back in, post 1 ledger entry -> Cancel C/I MUST be BLOCKED!
    updateRoomHkStatus(db, { roomId: 101, hkStatus: 'CLEAN', actorUserId: 2 });
    const ci = checkInReservation(db, { reservationId: walkIn.reservationId, roomId: 101, actorUserId: 1 });
    const win = db
      .prepare(`SELECT id FROM folio_windows WHERE folio_id = ? AND window_no = 1`)
      .get(ci.folioId) as { id: number };

    db.prepare(
      `INSERT INTO ledger_entries (
         business_date, folio_window_id, transaction_code_id, agent_user_id,
         counterparty_profile_id, entry_type, amount_minor
       ) VALUES ('2026-06-15', ?, 1, 1, 1, 'POSTING', 1200000)`
    ).run(win.id);

    assert.throws(
      () =>
        cancelCheckIn(db, {
          reservationId: walkIn.reservationId,
          returnHkStatus: 'DIRTY',
          reason: 'Tentative apres posting',
          actorUserId: 1,
        }),
      /CANCEL_CI_BLOCKED_LEDGER_ENTRIES/
    );
  } finally {
    db.close();
  }
});

test('Room Move swaps remaining nights atomically, blocks OOO targets, and updates old/new room FO & HK statuses', () => {
  const db = setupOperationsDb();
  try {
    const walkIn = walkInCheckIn(db, {
      guestProfileId: 1,
      departureDate: '2026-06-18',
      adults: 2,
      roomTypeId: 1,
      roomId: 101,
      ratePlanId: 1,
      paymentMethod: 'CARD',
      actorUserId: 1,
    });

    // Block room 102 as OOO on 2026-06-16 -> Room Move to 102 MUST be rejected!
    const ooo = createRoomBlock(db, {
      roomId: 102,
      blockType: 'OOO',
      startDate: '2026-06-16',
      endDate: '2026-06-16',
      reason: 'Clim en panne',
      createdByUserId: 2,
    });

    assert.throws(
      () =>
        roomMove(db, {
          reservationId: walkIn.reservationId,
          toRoomId: 102,
          returnHkStatus: 'DIRTY',
          reason: 'Client demande autre vue',
          actorUserId: 1,
        }),
      /TARGET_ROOM_OOO/
    );

    // Switch block 102 to OOS (non-blocking sellable) -> verify OOO vs OOS availability + Room Move succeeds!
    updateRoomBlock(db, { blockId: ooo.id, blockType: 'OOS', reason: 'Retouche mineure', actorUserId: 2 });
    const avail = getNightlyAvailability(db, { startDate: '2026-06-16', endDate: '2026-06-16', roomTypeId: 1 });
    assert.equal(avail[0].oooRooms, 0);
    assert.equal(avail[0].oosRooms, 1);
    assert.equal(avail[0].sellableRooms, 3);

    const moved = roomMove(db, {
      reservationId: walkIn.reservationId,
      toRoomId: 102,
      returnHkStatus: 'DIRTY',
      reason: 'Bruit ascenseur',
      actorUserId: 1,
    });
    assert.equal(moved.fromRoomId, 101);
    assert.equal(moved.toRoomId, 102);
    assert.deepEqual(moved.movedStayDates, ['2026-06-15', '2026-06-16', '2026-06-17']);

    const oldRoom = db.prepare(`SELECT fo_status, hk_status FROM rooms WHERE id = 101`).get() as {
      fo_status: string;
      hk_status: string;
    };
    const newRoom = db.prepare(`SELECT fo_status FROM rooms WHERE id = 102`).get() as { fo_status: string };
    assert.equal(oldRoom.fo_status, 'VACANT');
    assert.equal(oldRoom.hk_status, 'DIRTY');
    assert.equal(newRoom.fo_status, 'OCCUPIED');
  } finally {
    db.close();
  }
});

test('Housekeeping board exposes zero financial columns and Traces/Alerts resolve with timestamp and actor', () => {
  const db = setupOperationsDb();
  try {
    const board = getHousekeepingBoard(db);
    assert.equal(board.length, 4);
    const serialized = JSON.stringify(board);
    assert.equal(/rate|minor|balance|price|amount|cost/i.test(serialized), false);

    const res = createReservation(db, {
      guestProfileId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      createdByUserId: 1,
    });

    const trace = createTraceAlert(db, {
      reservationId: res.id,
      kind: 'TRACE',
      triggerArea: 'HOUSEKEEPING',
      targetDate: '2026-06-15',
      message: 'Ajouter lit bebe',
      createdByUserId: 1,
    });
    assert.equal(trace.resolvedAt, null);

    const resolved = resolveTraceAlert(db, {
      traceAlertId: trace.id,
      resolvedByUserId: 2,
      now: new Date('2026-06-15T11:00:00Z'),
    });
    assert.equal(resolved.resolvedBy, 2);
    assert.equal(resolved.resolvedAt, '2026-06-15T12:00:00+01:00');
  } finally {
    db.close();
  }
});
