import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  createRoomBlock,
  getNightlyAvailability,
  listAvailablePhysicalRooms,
  removeRoomBlock,
} from './availability-service.ts';
import {
  cancelReservation,
  createReservation,
  modifyReservation,
  movePreblock,
} from './reservation-service.ts';
import { getAssistantFlowForUser } from '../assistant/hotel-snapshot-builder.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_01 = readFileSync(join(__dirname, '..', 'db', '01_core_schema.sql'), 'utf8');
const MIGRATION_02 = readFileSync(join(__dirname, '..', 'db', '02_security_hardening.sql'), 'utf8');

function setupHotelDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_01);
  db.exec(MIGRATION_02);

  db.prepare(
    `INSERT INTO hotel_state (id, hotel_name, currency_code, current_business_date)
     VALUES (1, 'Helys Constantine', 'DZD', '2026-06-15')`
  ).run();

  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no)
     VALUES (1, 'rec1', 'scrypt$demo', 'Sami Receveur', 'RECEPTION', 1)`
  ).run();

  db.prepare(
    `INSERT INTO room_types (id, code, name, max_adults, max_children, base_rate_minor, marginal_cost_minor, max_rescue_discount_pct)
     VALUES (1, 'STD', 'Standard Double', 2, 1, 1200000, 350000, 30),
            (2, 'DLX', 'Deluxe Suite',    3, 1, 2200000, 500000, 25)`
  ).run();

  db.prepare(
    `INSERT INTO rooms (id, room_number, room_type_id, floor, hk_status, fo_status)
     VALUES (101, '101', 1, '1', 'CLEAN', 'VACANT'),
            (102, '102', 1, '1', 'CLEAN', 'VACANT'),
            (201, '201', 2, '2', 'CLEAN', 'VACANT')`
  ).run();

  db.prepare(
    `INSERT INTO rate_plans (id, code, name, includes_breakfast)
     VALUES (1, 'BAR', 'Best Available Rate', 1)`
  ).run();

  // Special daily rate for STD on 2026-06-15
  db.prepare(
    `INSERT INTO rate_daily_prices (rate_plan_id, room_type_id, stay_date, amount_minor, is_closed)
     VALUES (1, 1, '2026-06-15', 1400000, 0),
            (1, 2, '2026-06-15', 2500000, 0)`
  ).run();

  db.prepare(
    `INSERT INTO profiles (id, profile_type, last_name, first_name, vip_level)
     VALUES (1, 'INDIVIDUAL', 'Ziani', 'Yacine', 'VIP1'),
            (2, 'COMPANY',    'Sonatrach Spa', NULL, 'NONE')`
  ).run();

  return db;
}

test('OOO deducts sellable inventory & blocks occupied rooms, while OOS preserves sellable inventory', () => {
  const db = setupHotelDb();
  try {
    const ooo = createRoomBlock(db, {
      roomId: 102,
      blockType: 'OOO',
      startDate: '2026-06-15',
      endDate: '2026-06-16',
      reason: 'Fuite salle de bain',
      createdByUserId: 1,
    });
    const oos = createRoomBlock(db, {
      roomId: 201,
      blockType: 'OOS',
      startDate: '2026-06-15',
      endDate: '2026-06-15',
      reason: 'Peinture plinthe',
      createdByUserId: 1,
    });

    const avail = getNightlyAvailability(db, { startDate: '2026-06-15', endDate: '2026-06-15' });
    const std = avail.find((r) => r.roomTypeCode === 'STD')!;
    const dlx = avail.find((r) => r.roomTypeCode === 'DLX')!;

    assert.equal(std.totalActiveRooms, 2);
    assert.equal(std.oooRooms, 1);
    assert.equal(std.sellableRooms, 1);
    assert.equal(std.availableRooms, 1);

    // OOS does NOT deduct from sellableRooms
    assert.equal(dlx.totalActiveRooms, 1);
    assert.equal(dlx.oosRooms, 1);
    assert.equal(dlx.sellableRooms, 1);
    assert.equal(dlx.availableRooms, 1);

    const freeStd = listAvailablePhysicalRooms(db, {
      roomTypeId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
    });
    assert.deepEqual(freeStd.map((r) => r.roomNumber), ['101']);

    // Removing OOO restores availability to 2
    removeRoomBlock(db, { blockId: ooo.id, actorUserId: 1 });
    removeRoomBlock(db, { blockId: oos.id, actorUserId: 1 });
    const afterRemove = getNightlyAvailability(db, { startDate: '2026-06-15', endDate: '2026-06-15', roomTypeId: 1 });
    assert.equal(afterRemove[0].availableRooms, 2);
  } finally {
    db.close();
  }
});

test('createReservation supports RTC complimentary upgrade, 2 folio windows, Day-Use, and blocks overbooking/OOO conflicts', () => {
  const db = setupHotelDb();
  try {
    // Complimentary upgrade: physical DLX (2), billed at RTC STD (1)
    // Night 1 (06-15): STD daily price = 1 400 000; Night 2 (06-16): STD base rate = 1 200 000 -> total 2 600 000
    const upgraded = createReservation(db, {
      guestProfileId: 1,
      companyProfileId: 2,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-17',
      adults: 2,
      roomTypeId: 2, // physical DLX
      rtcRoomTypeId: 1, // billed as STD!
      roomId: 201,
      ratePlanId: 1,
      createdByUserId: 1,
    });

    assert.equal(upgraded.roomTypeId, 2);
    assert.equal(upgraded.rtcRoomTypeId, 1);
    assert.equal(upgraded.totalMinor, 2_600_000);
    assert.equal(upgraded.nights.length, 2);

    // Folio has 2 windows (guest=1, company=2)
    const windows = db
      .prepare(`SELECT window_no, payer_profile_id FROM folio_windows WHERE folio_id = ? ORDER BY window_no`)
      .all(upgraded.folioId) as Array<{ window_no: number; payer_profile_id: number }>;
    assert.deepEqual(
      windows.map((w) => ({ window_no: w.window_no, payer_profile_id: w.payer_profile_id })),
      [
        { window_no: 1, payer_profile_id: 1 },
        { window_no: 2, payer_profile_id: 2 },
      ]
    );

    // DLX physical inventory on 06-15 is now 0 -> second DLX booking MUST fail NO_AVAILABILITY
    assert.throws(
      () =>
        createReservation(db, {
          guestProfileId: 1,
          arrivalDate: '2026-06-15',
          departureDate: '2026-06-16',
          adults: 1,
          roomTypeId: 2,
          ratePlanId: 1,
          createdByUserId: 1,
        }),
      /NO_AVAILABILITY/
    );

    // Attempting to place OOO on room 201 while reserved MUST fail
    assert.throws(
      () =>
        createRoomBlock(db, {
          roomId: 201,
          blockType: 'OOO',
          startDate: '2026-06-16',
          endDate: '2026-06-17',
          reason: 'Maintenance',
          createdByUserId: 1,
        }),
      /OOO_CONFLICT_WITH_RESERVATION/
    );

    // Day-Use reservation on STD (arrivalDate === departureDate)
    const dayUse = createReservation(db, {
      guestProfileId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-15',
      isDayUse: true,
      adults: 1,
      roomTypeId: 1,
      roomId: 101,
      ratePlanId: 1,
      fixedRateMinor: 600_000,
      createdByUserId: 1,
    });
    assert.equal(dayUse.isDayUse, true);
    assert.equal(dayUse.nights.length, 1);
    assert.equal(dayUse.totalMinor, 600_000);
  } finally {
    db.close();
  }
});

test('modifyReservation and cancelReservation update RTC pricing, enforce CHECKED_IN limits, and free inventory', () => {
  const db = setupHotelDb();
  try {
    const res = createReservation(db, {
      guestProfileId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 1,
      roomId: 101,
      ratePlanId: 1,
      createdByUserId: 1,
    });
    assert.equal(res.totalMinor, 1_400_000);

    // Modify: extend 1 night + lock room + switch to physical DLX (201) while keeping RTC = STD (1)
    const modified = modifyReservation(db, {
      reservationId: res.id,
      actorUserId: 1,
      departureDate: '2026-06-17',
      roomTypeId: 2,
      rtcRoomTypeId: 1,
      roomId: 201,
      isRoomLocked: true,
    });
    assert.equal(modified.roomTypeId, 2);
    assert.equal(modified.rtcRoomTypeId, 1);
    assert.equal(modified.roomId, 201);
    assert.equal(modified.isRoomLocked, true);
    assert.equal(modified.totalMinor, 2_600_000);

    // Cancel frees DLX inventory immediately
    const cancelled = cancelReservation(db, {
      reservationId: res.id,
      reason: 'Annulation client 48h',
      actorUserId: 1,
    });
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal(cancelled.releasedNights, 2);

    const dlxAvail = getNightlyAvailability(db, { startDate: '2026-06-15', endDate: '2026-06-16', roomTypeId: 2 });
    assert.equal(dlxAvail[0].availableRooms, 1);
    assert.equal(dlxAvail[1].availableRooms, 1);
  } finally {
    db.close();
  }
});

test('Jalon 1 -> Jalon 2 handoff: assistant proposes MOVE_PREBLOCK and movePreblock eliminates orphan gap atomically', () => {
  const db = setupHotelDb();
  try {
    // Room 101: CHECKED_IN on 06-15, FREE 06-16 (orphan!), CONFIRMED unlocked on 06-17..19
    // Room 102: completely FREE -> Assistant should propose moving res2 from 101 -> 102
    const res1 = createReservation(db, {
      confirmationNo: 'HLY-INHOUSE',
      guestProfileId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 1,
      roomId: 101,
      ratePlanId: 1,
      createdByUserId: 1,
    });
    // Mark res1 CHECKED_IN to verify CHECKED_IN protection
    db.prepare(`UPDATE reservations SET status = 'CHECKED_IN' WHERE id = ?`).run(res1.id);
    db.prepare(`UPDATE reservation_nights SET status = 'IN_HOUSE' WHERE reservation_id = ?`).run(res1.id);

    const res2 = createReservation(db, {
      confirmationNo: 'HLY-DEFRAG-TARGET',
      guestProfileId: 1,
      arrivalDate: '2026-06-17',
      departureDate: '2026-06-19',
      adults: 2,
      roomTypeId: 1,
      roomId: 101,
      isRoomLocked: false,
      ratePlanId: 1,
      createdByUserId: 1,
    });

    // Attempting to MOVE_PREBLOCK a CHECKED_IN reservation MUST fail
    assert.throws(
      () => movePreblock(db, { reservationId: res1.id, toRoomId: 102, actorUserId: 1 }),
      /CANNOT_MOVE_CHECKED_IN/
    );

    // Ask Jalon 1 Assistant for RECEPTION flow -> receives MOVE_PREBLOCK proposal
    const flowBefore = getAssistantFlowForUser(db, 'RECEPTION', new Date('2026-06-15T12:00:00+01:00'));
    const defragCard = flowBefore.cards.find((c) => c.proposal.kind === 'MOVE_PREBLOCK');
    assert.ok(defragCard && defragCard.proposal.kind === 'MOVE_PREBLOCK');
    assert.equal(defragCard.proposal.reservationId, res2.id);
    assert.equal(defragCard.proposal.fromRoomId, 101);
    assert.equal(defragCard.proposal.toRoomId, 102);

    // Execute proposal via Jalon 2 movePreblock service
    const moved = movePreblock(db, {
      reservationId: defragCard.proposal.reservationId,
      toRoomId: defragCard.proposal.toRoomId,
      actorUserId: 1,
      reason: 'ASSISTANT_DEFRAG',
    });
    assert.equal(moved.fromRoomId, 101);
    assert.equal(moved.toRoomId, 102);
    assert.deepEqual(moved.stayDates, ['2026-06-17', '2026-06-18']);

    // Re-run Assistant -> 0 defrag cards remaining!
    const flowAfter = getAssistantFlowForUser(db, 'RECEPTION', new Date('2026-06-15T12:00:00+01:00'));
    assert.equal(flowAfter.cards.filter((c) => c.source === 'ROOM_PLAN_DEFRAG').length, 0);

    // Lock res2 and verify MOVE_PREBLOCK is now refused with ROOM_LOCKED
    modifyReservation(db, { reservationId: res2.id, actorUserId: 1, isRoomLocked: true });
    assert.throws(
      () => movePreblock(db, { reservationId: res2.id, toRoomId: 101, actorUserId: 1 }),
      /ROOM_LOCKED/
    );

    // Verify audit_logs captured MOVE_PREBLOCK
    const auditRow = db
      .prepare(`SELECT action FROM audit_logs WHERE entity_type = 'reservations' AND entity_id = ? AND action = 'MOVE_PREBLOCK'`)
      .get(res2.id) as { action: string } | undefined;
    assert.equal(auditRow?.action, 'MOVE_PREBLOCK');
  } finally {
    db.close();
  }
});
