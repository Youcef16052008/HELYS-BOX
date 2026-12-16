import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MARGINAL_COST_FLOOR_MULTIPLIER,
  MAX_DEFRAG_EVALUATIONS,
  RECEPTION_MAX_CARDS,
  RESCUE_ROUND_STEP_MINOR,
  buildDistressedRoomRescueCards,
  buildEconomatRunwayInputs,
  buildHousekeepingWaves,
  computeRoomPlanDefragCards,
  evaluateHotelDataReadiness,
  getHotelFlowForRole,
} from './hotel-adapter.ts';
import type { HotelSnapshot } from './types.ts';

function createBaseSnapshot(overrides?: Partial<HotelSnapshot>): HotelSnapshot {
  return {
    businessDate: '2026-06-15',
    currencyCode: 'DZD',
    closedBusinessDaysCount: 20,
    roomTypes: [
      {
        id: 1,
        code: 'STD',
        name: 'Standard Double',
        baseRateMinor: 1_200_000, // 12 000 DA
        marginalCostMinor: 350_000, // 3 500 DA -> floor 402 500 -> 410 000 (4 100 DA)
        maxRescueDiscountPct: 30,
      },
    ],
    rooms: [
      { id: 101, roomNumber: '101', roomTypeId: 1, roomTypeCode: 'STD', floor: '1', hkStatus: 'CLEAN', foStatus: 'VACANT', isActive: true, isOooToday: false },
      { id: 102, roomNumber: '102', roomTypeId: 1, roomTypeCode: 'STD', floor: '1', hkStatus: 'CLEAN', foStatus: 'VACANT', isActive: true, isOooToday: false },
      { id: 103, roomNumber: '103', roomTypeId: 1, roomTypeCode: 'STD', floor: '1', hkStatus: 'CLEAN', foStatus: 'VACANT', isActive: true, isOooToday: true }, // OOO
    ],
    reservations: [],
    reservationNights: [],
    economatArticles: [],
    restaurantCoversByDate: {},
    ...overrides,
  };
}

// Helper: Algiers is UTC+1 year-round (no DST)
function algiersTime(ymd: string, hh: number, mm = 0): Date {
  const h = String(hh).padStart(2, '0');
  const m = String(mm).padStart(2, '0');
  return new Date(`${ymd}T${h}:${m}:00+01:00`);
}

test('1. evaluateHotelDataReadiness enforces >= 14 closed business days cold-start guardrail', () => {
  const day0 = evaluateHotelDataReadiness(createBaseSnapshot({ closedBusinessDaysCount: 0 }));
  assert.equal(day0.isHighConfidenceReady, false);
  assert.equal(day0.confidenceLevel, 'LOW');
  assert.equal(day0.remainingDaysToHighConfidence, 14);

  const day13 = evaluateHotelDataReadiness(createBaseSnapshot({ closedBusinessDaysCount: 13 }));
  assert.equal(day13.isHighConfidenceReady, false);
  assert.equal(day13.confidenceLevel, 'MEDIUM');
  assert.equal(day13.remainingDaysToHighConfidence, 1);

  const day14 = evaluateHotelDataReadiness(createBaseSnapshot({ closedBusinessDaysCount: 14 }));
  assert.equal(day14.isHighConfidenceReady, true);
  assert.equal(day14.confidenceLevel, 'HIGH');
  assert.equal(day14.remainingDaysToHighConfidence, 0);
});

test('2. buildDistressedRoomRescueCards respects 15h-22h Algiers window, excludes OOO, enforces floor * 1.15 and 100 DA rounding', () => {
  const snapshot = createBaseSnapshot({
    roomTypes: [
      {
        id: 1,
        code: 'STD',
        name: 'Standard Double',
        baseRateMinor: 1_000_000, // 10 000 DA
        marginalCostMinor: 750_000, // 7 500 DA -> * 1.15 = 862 500 -> rounded up to 870 000 (8 700 DA)
        maxRescueDiscountPct: 40, // 40% off would be 6 000 DA, MUST be clamped to floor 8 700 DA!
      },
    ],
  });

  // Before 15:00 Algiers -> inactive
  assert.equal(buildDistressedRoomRescueCards(snapshot, algiersTime('2026-06-15', 14, 59)).length, 0);
  // At 22:00 Algiers -> inactive
  assert.equal(buildDistressedRoomRescueCards(snapshot, algiersTime('2026-06-15', 22, 0)).length, 0);

  // At 18:00 Algiers -> active
  const cards = buildDistressedRoomRescueCards(snapshot, algiersTime('2026-06-15', 18, 0));
  assert.equal(cards.length, 1);
  const proposal = cards[0].proposal;
  assert.equal(proposal.kind, 'PUBLISH_RESCUE_RATE');

  // Room 103 is OOO -> only 2 sellable unsold rooms (101, 102)
  assert.equal(proposal.unsoldRooms, 2);

  // Never below marginalCostMinor * 1.15 AND multiple of 100 DA (10_000 minor units)
  const hardFloor = Math.ceil(750_000 * MARGINAL_COST_FLOOR_MULTIPLIER);
  assert.ok(proposal.suggestedRateMinor >= hardFloor);
  assert.equal(proposal.suggestedRateMinor % RESCUE_ROUND_STEP_MINOR, 0);
  assert.equal(proposal.suggestedRateMinor, 870_000);
  assert.ok(cards[0].estimatedGainMinor > 0);
});

test('3. buildEconomatRunwayInputs computes J..J+3 exact demand, excludes expired/blocked FEFO lots, and emits BLOCKER', () => {
  const snapshot = createBaseSnapshot({
    reservations: [
      {
        id: 1,
        confirmationNo: 'HLY-100',
        status: 'CHECKED_IN',
        arrivalDate: '2026-06-14',
        departureDate: '2026-06-17', // checkout within J..J+3
        isDayUse: false,
        adults: 2,
        children: 1, // 3 breakfast pax per night
        includesBreakfast: true,
        roomTypeId: 1,
        roomId: 101,
        isRoomLocked: false,
        eta: null,
        queueEnteredAt: null,
        vipLevel: 'NONE',
      },
    ],
    reservationNights: [
      { reservationId: 1, stayDate: '2026-06-15', roomTypeId: 1, roomId: 101, status: 'IN_HOUSE' },
      { reservationId: 1, stayDate: '2026-06-16', roomTypeId: 1, roomId: 101, status: 'IN_HOUSE' },
      // Outside J..J+3 horizon (J+4 = 2026-06-19) -> must be ignored
      { reservationId: 1, stayDate: '2026-06-19', roomTypeId: 1, roomId: 101, status: 'RESERVED' },
    ],
    restaurantCoversByDate: {
      '2026-06-15': 20,
      '2026-06-16': 10,
      '2026-06-19': 99, // outside J..J+3
    },
    economatArticles: [
      {
        id: 10,
        code: 'CAFE-GR',
        name: 'Cafe Grain Petit-Dejeuner',
        category: 'BREAKFAST',
        unit: 'kg',
        consumptionBasis: 'PER_BREAKFAST_PAX',
        qtyPerUnit: 0.5, // 6 breakfast pax over 2 nights -> 3 kg confirmed demand
        minSafetyDays: 2,
        lastUnitCostMinor: 250_000,
        onOrderQty: 0.5,
        isActive: true,
        lots: [
          { id: 1, lotNumber: 'L-VALID', qtyRemaining: 1.5, expiryDate: '2026-06-25', isBlocked: false },
          { id: 2, lotNumber: 'L-EXPIRED', qtyRemaining: 50, expiryDate: '2026-06-14', isBlocked: false },
          { id: 3, lotNumber: 'L-BLOCKED', qtyRemaining: 50, expiryDate: '2026-12-01', isBlocked: true },
        ],
      },
      {
        id: 11,
        code: 'SAVON-CH',
        name: 'Savon Accueil Chambre',
        category: 'ROOM_AMENITIES',
        unit: 'pce',
        consumptionBasis: 'PER_CHECKOUT_TURNOVER',
        qtyPerUnit: 2, // 1 checkout turnover -> 2 pce confirmed demand
        minSafetyDays: 1,
        lastUnitCostMinor: 15_000,
        onOrderQty: 0,
        isActive: true,
        lots: [{ id: 4, lotNumber: 'L-OK', qtyRemaining: 20, expiryDate: null, isBlocked: false }],
      },
      {
        id: 12,
        code: 'HUILE-REST',
        name: 'Huile Cuisine Restaurant',
        category: 'KITCHEN_FOOD',
        unit: 'L',
        consumptionBasis: 'PER_COVERT_RESTAURANT',
        qtyPerUnit: 0.1, // 30 covers -> 3 L confirmed demand
        minSafetyDays: 2,
        lastUnitCostMinor: 40_000,
        onOrderQty: 0,
        isActive: true,
        lots: [{ id: 5, lotNumber: 'L-LOW', qtyRemaining: 3.5, expiryDate: '2026-08-01', isBlocked: false }],
      },
    ],
  });

  const runway = buildEconomatRunwayInputs(snapshot);
  const cafe = runway.find((r) => r.articleCode === 'CAFE-GR');
  const savon = runway.find((r) => r.articleCode === 'SAVON-CH');
  const huile = runway.find((r) => r.articleCode === 'HUILE-REST');

  assert.ok(cafe && savon && huile);
  // Cafe: usable 1.5 + onOrder 0.5 = 2.0 < confirmedDemand 3.0 => BLOCKER
  assert.equal(cafe.usableStock, 1.5);
  assert.equal(cafe.blockedOrExpiredStock, 100);
  assert.equal(cafe.confirmedDemand, 3);
  assert.equal(cafe.status, 'BLOCKER');
  assert.equal(cafe.deficitQty, 1);

  // Savon: usable 20 >= demand 2 + safety => OK
  assert.equal(savon.confirmedDemand, 2);
  assert.equal(savon.status, 'OK');

  // Huile: usable 3.5 >= demand 3.0 but < demand 3.0 + safety 1.5 => WARNING
  assert.equal(huile.confirmedDemand, 3);
  assert.equal(huile.status, 'WARNING');
});

test('4. computeRoomPlanDefragCards eliminates 1-night orphan gap, never moves CHECKED_IN or locked rooms, and respects MAX_DEFRAG_EVALUATIONS = 500', () => {
  // Room 101: occupied 06-15 (res1 CHECKED_IN), FREE 06-16 (orphan!), occupied 06-17..18 (res2 CONFIRMED unlocked)
  // Room 102: FREE 06-15..19 -> moving res2 from 101 to 102 removes orphan on 06-16!
  const snapshot = createBaseSnapshot({
    rooms: [
      { id: 101, roomNumber: '101', roomTypeId: 1, roomTypeCode: 'STD', floor: '1', hkStatus: 'CLEAN', foStatus: 'OCCUPIED', isActive: true, isOooToday: false },
      { id: 102, roomNumber: '102', roomTypeId: 1, roomTypeCode: 'STD', floor: '1', hkStatus: 'CLEAN', foStatus: 'VACANT', isActive: true, isOooToday: false },
    ],
    reservations: [
      {
        id: 1, confirmationNo: 'HLY-CI', status: 'CHECKED_IN', arrivalDate: '2026-06-15', departureDate: '2026-06-16',
        isDayUse: false, adults: 1, children: 0, includesBreakfast: false, roomTypeId: 1, roomId: 101, isRoomLocked: false,
        eta: null, queueEnteredAt: null, vipLevel: 'NONE',
      },
      {
        id: 2, confirmationNo: 'HLY-MOVABLE', status: 'CONFIRMED', arrivalDate: '2026-06-17', departureDate: '2026-06-19',
        isDayUse: false, adults: 2, children: 0, includesBreakfast: false, roomTypeId: 1, roomId: 101, isRoomLocked: false,
        eta: null, queueEnteredAt: null, vipLevel: 'NONE',
      },
    ],
    reservationNights: [
      { reservationId: 1, stayDate: '2026-06-15', roomTypeId: 1, roomId: 101, status: 'IN_HOUSE' },
      { reservationId: 2, stayDate: '2026-06-17', roomTypeId: 1, roomId: 101, status: 'RESERVED' },
      { reservationId: 2, stayDate: '2026-06-18', roomTypeId: 1, roomId: 101, status: 'RESERVED' },
    ],
  });

  const stats = { evaluations: 0 };
  const cards = computeRoomPlanDefragCards(snapshot, { statsOut: stats });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].proposal.kind, 'MOVE_PREBLOCK');
  assert.equal(cards[0].proposal.confirmationNo, 'HLY-MOVABLE');
  assert.equal(cards[0].proposal.fromRoomId, 101);
  assert.equal(cards[0].proposal.toRoomId, 102);
  assert.equal(cards[0].proposal.eliminatesOrphanDate, '2026-06-16');
  assert.ok(stats.evaluations > 0 && stats.evaluations <= MAX_DEFRAG_EVALUATIONS);

  // If res2 is locked (isRoomLocked = true), ZERO move proposals may be emitted (res1 is CHECKED_IN -> untouched)
  const lockedSnapshot = createBaseSnapshot({
    rooms: snapshot.rooms,
    reservations: snapshot.reservations.map((r) => (r.id === 2 ? { ...r, isRoomLocked: true } : r)),
    reservationNights: snapshot.reservationNights,
  });
  assert.equal(computeRoomPlanDefragCards(lockedSnapshot).length, 0);

  // Stress test: 60 rooms with alternating orphan patterns MUST stop at <= MAX_DEFRAG_EVALUATIONS (500)
  const bigRooms = Array.from({ length: 60 }, (_, idx) => ({
    id: 200 + idx,
    roomNumber: String(200 + idx),
    roomTypeId: 1,
    roomTypeCode: 'STD',
    floor: String(Math.floor(idx / 10) + 1),
    hkStatus: 'CLEAN' as const,
    foStatus: 'VACANT' as const,
    isActive: true,
    isOooToday: false,
  }));
  const bigReservations = bigRooms.flatMap((room, idx) => [
    {
      id: idx * 2 + 1, confirmationNo: `C-${idx}-A`, status: 'CONFIRMED' as const,
      arrivalDate: '2026-06-15', departureDate: '2026-06-16', isDayUse: false, adults: 1, children: 0,
      includesBreakfast: false, roomTypeId: 1, roomId: room.id, isRoomLocked: false, eta: null, queueEnteredAt: null, vipLevel: 'NONE' as const,
    },
    {
      id: idx * 2 + 2, confirmationNo: `C-${idx}-B`, status: 'CONFIRMED' as const,
      arrivalDate: '2026-06-17', departureDate: '2026-06-18', isDayUse: false, adults: 1, children: 0,
      includesBreakfast: false, roomTypeId: 1, roomId: room.id, isRoomLocked: false, eta: null, queueEnteredAt: null, vipLevel: 'NONE' as const,
    },
  ]);
  const bigNights = bigReservations.map((r) => ({
    reservationId: r.id,
    stayDate: r.arrivalDate,
    roomTypeId: 1,
    roomId: r.roomId,
    status: 'RESERVED' as const,
  }));
  const stressStats = { evaluations: 0 };
  computeRoomPlanDefragCards(
    createBaseSnapshot({ rooms: bigRooms, reservations: bigReservations, reservationNights: bigNights }),
    { maxEvaluations: 9999, statsOut: stressStats }
  );
  assert.equal(stressStats.evaluations, MAX_DEFRAG_EVALUATIONS);
});

test('5. buildHousekeepingWaves ranks Queue > VIP / ETA<2h (Wave 1), same-day arrivals (Wave 2), stayovers/vacants by floor (Wave 3)', () => {
  const snapshot = createBaseSnapshot({
    rooms: [
      { id: 1, roomNumber: '305', roomTypeId: 1, roomTypeCode: 'STD', floor: '3', hkStatus: 'DIRTY', foStatus: 'VACANT', isActive: true, isOooToday: false },
      { id: 2, roomNumber: '102', roomTypeId: 1, roomTypeCode: 'STD', floor: '1', hkStatus: 'PICKUP', foStatus: 'OCCUPIED', isActive: true, isOooToday: false },
      { id: 3, roomNumber: '201', roomTypeId: 1, roomTypeCode: 'STD', floor: '2', hkStatus: 'DIRTY', foStatus: 'VACANT', isActive: true, isOooToday: false },
      { id: 4, roomNumber: '202', roomTypeId: 1, roomTypeCode: 'STD', floor: '2', hkStatus: 'DIRTY', foStatus: 'VACANT', isActive: true, isOooToday: false },
      { id: 5, roomNumber: '203', roomTypeId: 1, roomTypeCode: 'STD', floor: '2', hkStatus: 'DIRTY', foStatus: 'VACANT', isActive: true, isOooToday: false },
      { id: 6, roomNumber: '104', roomTypeId: 1, roomTypeCode: 'STD', floor: '1', hkStatus: 'CLEAN', foStatus: 'VACANT', isActive: true, isOooToday: false }, // clean -> ignored
    ],
    reservations: [
      // Room 201: VIP2 arriving at 18:00
      {
        id: 11, confirmationNo: 'VIP-1', status: 'CONFIRMED', arrivalDate: '2026-06-15', departureDate: '2026-06-17',
        isDayUse: false, adults: 1, children: 0, includesBreakfast: false, roomTypeId: 1, roomId: 3, isRoomLocked: false,
        eta: '18:00', queueEnteredAt: null, vipLevel: 'VIP2',
      },
      // Room 202: Waiting in Queue -> MUST be #1 in Wave 1 ahead of VIP!
      {
        id: 12, confirmationNo: 'Q-1', status: 'CONFIRMED', arrivalDate: '2026-06-15', departureDate: '2026-06-16',
        isDayUse: false, adults: 1, children: 0, includesBreakfast: false, roomTypeId: 1, roomId: 4, isRoomLocked: false,
        eta: '14:00', queueEnteredAt: '2026-06-15T11:30:00+01:00', vipLevel: 'NONE',
      },
      // Room 203: Standard arrival at 17:00 (> 2h from 12:00) -> Wave 2
      {
        id: 13, confirmationNo: 'ARR-2', status: 'CONFIRMED', arrivalDate: '2026-06-15', departureDate: '2026-06-16',
        isDayUse: false, adults: 2, children: 0, includesBreakfast: false, roomTypeId: 1, roomId: 5, isRoomLocked: false,
        eta: '17:00', queueEnteredAt: null, vipLevel: 'NONE',
      },
    ],
  });

  const waves = buildHousekeepingWaves(snapshot, algiersTime('2026-06-15', 12, 0));
  assert.equal(waves.totalDirtyRooms, 5);
  assert.deepEqual(waves.wave1.map((r) => r.roomNumber), ['202', '201']);
  assert.deepEqual(waves.wave2.map((r) => r.roomNumber), ['203']);
  // Wave 3 grouped by floor: floor 1 (102) before floor 3 (305)
  assert.deepEqual(waves.wave3.map((r) => r.roomNumber), ['102', '305']);
});

test('6. getHotelFlowForRole enforces strict RBAC isolation across ADMIN, RECEPTION, and HOUSEKEEPING', () => {
  const snapshot = createBaseSnapshot({
    rooms: [
      { id: 101, roomNumber: '101', roomTypeId: 1, roomTypeCode: 'STD', floor: '1', hkStatus: 'DIRTY', foStatus: 'OCCUPIED', isActive: true, isOooToday: false },
      { id: 102, roomNumber: '102', roomTypeId: 1, roomTypeCode: 'STD', floor: '1', hkStatus: 'DIRTY', foStatus: 'VACANT', isActive: true, isOooToday: false },
      { id: 103, roomNumber: '103', roomTypeId: 1, roomTypeCode: 'STD', floor: '1', hkStatus: 'DIRTY', foStatus: 'VACANT', isActive: true, isOooToday: false },
      { id: 104, roomNumber: '104', roomTypeId: 1, roomTypeCode: 'STD', floor: '1', hkStatus: 'CLEAN', foStatus: 'VACANT', isActive: true, isOooToday: false },
    ],
    reservations: [
      {
        id: 1, confirmationNo: 'R-CI', status: 'CHECKED_IN', arrivalDate: '2026-06-15', departureDate: '2026-06-16',
        isDayUse: false, adults: 1, children: 0, includesBreakfast: true, roomTypeId: 1, roomId: 101, isRoomLocked: false,
        eta: null, queueEnteredAt: null, vipLevel: 'NONE',
      },
      {
        id: 2, confirmationNo: 'R-DEFRAG', status: 'CONFIRMED', arrivalDate: '2026-06-17', departureDate: '2026-06-18',
        isDayUse: false, adults: 1, children: 0, includesBreakfast: false, roomTypeId: 1, roomId: 101, isRoomLocked: false,
        eta: null, queueEnteredAt: null, vipLevel: 'NONE',
      },
      {
        id: 3, confirmationNo: 'R-Q', status: 'CONFIRMED', arrivalDate: '2026-06-15', departureDate: '2026-06-16',
        isDayUse: false, adults: 1, children: 0, includesBreakfast: false, roomTypeId: 1, roomId: 102, isRoomLocked: false,
        eta: '18:00', queueEnteredAt: '2026-06-15T17:10:00+01:00', vipLevel: 'NONE',
      },
      {
        id: 4, confirmationNo: 'R-ARR', status: 'CONFIRMED', arrivalDate: '2026-06-15', departureDate: '2026-06-16',
        isDayUse: false, adults: 1, children: 0, includesBreakfast: false, roomTypeId: 1, roomId: 103, isRoomLocked: false,
        eta: '21:30', queueEnteredAt: null, vipLevel: 'NONE',
      },
    ],
    reservationNights: [
      { reservationId: 1, stayDate: '2026-06-15', roomTypeId: 1, roomId: 101, status: 'IN_HOUSE' },
      { reservationId: 2, stayDate: '2026-06-17', roomTypeId: 1, roomId: 101, status: 'RESERVED' },
      { reservationId: 3, stayDate: '2026-06-15', roomTypeId: 1, roomId: 102, status: 'RESERVED' },
    ],
  });

  const now = algiersTime('2026-06-15', 18, 0);

  const adminFlow = getHotelFlowForRole(snapshot, 'ADMIN', now);
  assert.ok(adminFlow.cards.some((c) => c.source === 'DISTRESSED_ROOM_RESCUE'));
  assert.ok(adminFlow.cards.some((c) => c.estimatedGainMinor > 0));

  const receptionFlow = getHotelFlowForRole(snapshot, 'RECEPTION', now);
  assert.ok(receptionFlow.cards.length > 0 && receptionFlow.cards.length <= RECEPTION_MAX_CARDS);
  for (const card of receptionFlow.cards) {
    assert.ok(card.source === 'HOUSEKEEPING_WAVES' || card.source === 'ROOM_PLAN_DEFRAG');
    assert.equal(card.estimatedGainMinor, 0);
  }

  const hkFlow = getHotelFlowForRole(snapshot, 'HOUSEKEEPING', now);
  assert.equal(hkFlow.cards.length, 0);
  assert.equal(hkFlow.housekeepingWaves.totalDirtyRooms, 3);
});
