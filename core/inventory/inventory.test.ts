import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNightlyAvailability,
  enumerateStayDates,
  resolveNightlyRates,
  validateMovePreblockEligibility,
} from './availability-and-pricing.ts';

test('enumerateStayDates handles standard multi-night stays and Day-Use rules strictly', () => {
  assert.deepEqual(enumerateStayDates('2026-06-15', '2026-06-18', false), [
    '2026-06-15',
    '2026-06-16',
    '2026-06-17',
  ]);
  assert.deepEqual(enumerateStayDates('2026-06-15', '2026-06-15', true), ['2026-06-15']);

  assert.throws(() => enumerateStayDates('2026-06-15', '2026-06-15', false), /INVALID_STAY_DATES/);
  assert.throws(() => enumerateStayDates('2026-06-15', '2026-06-16', true), /INVALID_DAY_USE_DATES/);
  assert.throws(() => enumerateStayDates('2026-02-30', '2026-03-01', false), /INVALID_DATE/);
});

test('computeNightlyAvailability deducts OOO from sellable inventory while keeping OOS sellable', () => {
  const rows = computeNightlyAvailability({
    dates: ['2026-06-15', '2026-06-16'],
    roomTypes: [{ id: 1, code: 'STD', name: 'Standard', baseRateMinor: 1_200_000 }],
    rooms: [
      { id: 101, roomNumber: '101', roomTypeId: 1, isActive: true },
      { id: 102, roomNumber: '102', roomTypeId: 1, isActive: true },
      { id: 103, roomNumber: '103', roomTypeId: 1, isActive: true },
      { id: 104, roomNumber: '104', roomTypeId: 1, isActive: false }, // inactive ignored
    ],
    blocks: [
      { id: 1, roomId: 102, blockType: 'OOO', startDate: '2026-06-15', endDate: '2026-06-15', reason: 'Plomberie' },
      { id: 2, roomId: 103, blockType: 'OOS', startDate: '2026-06-15', endDate: '2026-06-16', reason: 'Retouche peinture' },
    ],
    activeNights: [
      { reservationId: 10, stayDate: '2026-06-15', roomTypeId: 1, roomId: 101, status: 'RESERVED' },
    ],
  });

  // 2026-06-15: 3 active, 1 OOO -> 2 sellable (OOS does NOT deduct), 1 sold -> 1 available
  assert.equal(rows[0].totalActiveRooms, 3);
  assert.equal(rows[0].oooRooms, 1);
  assert.equal(rows[0].oosRooms, 1);
  assert.equal(rows[0].sellableRooms, 2);
  assert.equal(rows[0].soldRooms, 1);
  assert.equal(rows[0].availableRooms, 1);

  // 2026-06-16: 3 active, 0 OOO -> 3 sellable, 0 sold -> 3 available
  assert.equal(rows[1].sellableRooms, 3);
  assert.equal(rows[1].availableRooms, 3);
});

test('resolveNightlyRates uses RTC room type pricing, daily overrides, fixed override, and blocks closed dates', () => {
  const stdType = { id: 1, code: 'STD', name: 'Standard', baseRateMinor: 1_200_000 };

  // Complimentary upgrade: physical DLX (id=2), billed as RTC STD (id=1)
  const resolved = resolveNightlyRates({
    stayDates: ['2026-06-15', '2026-06-16'],
    roomTypeId: 2,
    rtcRoomType: stdType,
    ratePlanId: 1,
    dailyPrices: [
      { ratePlanId: 1, roomTypeId: 1, stayDate: '2026-06-15', amountMinor: 1_450_000, isClosed: false },
    ],
  });

  assert.equal(resolved[0].roomTypeId, 2);
  assert.equal(resolved[0].rtcRoomTypeId, 1);
  assert.equal(resolved[0].rateMinor, 1_450_000);
  assert.equal(resolved[0].source, 'DAILY_PRICE');
  assert.equal(resolved[1].rateMinor, 1_200_000);
  assert.equal(resolved[1].source, 'BASE_RATE');

  // Closed daily price throws RATE_CLOSED
  assert.throws(
    () =>
      resolveNightlyRates({
        stayDates: ['2026-06-15'],
        roomTypeId: 2,
        rtcRoomType: stdType,
        ratePlanId: 1,
        dailyPrices: [
          { ratePlanId: 1, roomTypeId: 1, stayDate: '2026-06-15', amountMinor: 1_450_000, isClosed: true },
        ],
      }),
    /RATE_CLOSED/
  );

  // Fixed override bypasses daily price cleanly
  const fixed = resolveNightlyRates({
    stayDates: ['2026-06-15'],
    roomTypeId: 2,
    rtcRoomType: stdType,
    ratePlanId: 1,
    dailyPrices: [
      { ratePlanId: 1, roomTypeId: 1, stayDate: '2026-06-15', amountMinor: 1_450_000, isClosed: true },
    ],
    fixedRateMinor: 990_000,
  });
  assert.equal(fixed[0].rateMinor, 990_000);
  assert.equal(fixed[0].source, 'FIXED_OVERRIDE');
});

test('validateMovePreblockEligibility blocks CHECKED_IN, locked rooms, type mismatch, OOO, and conflicts', () => {
  const baseTarget = { id: 102, roomNumber: '102', roomTypeId: 1, isActive: true };

  assert.equal(
    validateMovePreblockEligibility({
      reservationId: 2,
      reservationStatus: 'CHECKED_IN',
      isRoomLocked: false,
      reservationRoomTypeId: 1,
      currentRoomId: 101,
      targetRoom: baseTarget,
      stayDates: ['2026-06-17'],
      targetRoomOooBlocks: [],
      targetRoomActiveNights: [],
    }).errorCode,
    'CANNOT_MOVE_CHECKED_IN'
  );

  assert.equal(
    validateMovePreblockEligibility({
      reservationId: 2,
      reservationStatus: 'CONFIRMED',
      isRoomLocked: true,
      reservationRoomTypeId: 1,
      currentRoomId: 101,
      targetRoom: baseTarget,
      stayDates: ['2026-06-17'],
      targetRoomOooBlocks: [],
      targetRoomActiveNights: [],
    }).errorCode,
    'ROOM_LOCKED'
  );

  assert.equal(
    validateMovePreblockEligibility({
      reservationId: 2,
      reservationStatus: 'CONFIRMED',
      isRoomLocked: false,
      reservationRoomTypeId: 1,
      currentRoomId: 101,
      targetRoom: { ...baseTarget, roomTypeId: 2 },
      stayDates: ['2026-06-17'],
      targetRoomOooBlocks: [],
      targetRoomActiveNights: [],
    }).errorCode,
    'ROOM_TYPE_MISMATCH'
  );

  assert.equal(
    validateMovePreblockEligibility({
      reservationId: 2,
      reservationStatus: 'CONFIRMED',
      isRoomLocked: false,
      reservationRoomTypeId: 1,
      currentRoomId: 101,
      targetRoom: baseTarget,
      stayDates: ['2026-06-17'],
      targetRoomOooBlocks: [
        { id: 1, roomId: 102, blockType: 'OOO', startDate: '2026-06-17', endDate: '2026-06-18', reason: 'Clim' },
      ],
      targetRoomActiveNights: [],
    }).errorCode,
    'TARGET_ROOM_OOO'
  );

  assert.equal(
    validateMovePreblockEligibility({
      reservationId: 2,
      reservationStatus: 'CONFIRMED',
      isRoomLocked: false,
      reservationRoomTypeId: 1,
      currentRoomId: 101,
      targetRoom: baseTarget,
      stayDates: ['2026-06-17'],
      targetRoomOooBlocks: [],
      targetRoomActiveNights: [
        { reservationId: 99, stayDate: '2026-06-17', roomTypeId: 1, roomId: 102, status: 'RESERVED' },
      ],
    }).errorCode,
    'TARGET_ROOM_CONFLICT'
  );

  assert.equal(
    validateMovePreblockEligibility({
      reservationId: 2,
      reservationStatus: 'CONFIRMED',
      isRoomLocked: false,
      reservationRoomTypeId: 1,
      currentRoomId: 101,
      targetRoom: baseTarget,
      stayDates: ['2026-06-17'],
      targetRoomOooBlocks: [],
      targetRoomActiveNights: [],
    }).ok,
    true
  );
});
