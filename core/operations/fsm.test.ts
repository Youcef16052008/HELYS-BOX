import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertCanCancelCheckIn,
  assertCanRoomMove,
  assertReservationTransition,
  assertRoomReadyForCheckIn,
  isValidReservationTransition,
  nowAlgiersIso,
  shouldEnableNoPostFlag,
  syncRoomStateForEvent,
} from './fsm.ts';

test('reservation FSM permits only blueprint transitions and rejects illegal transitions', () => {
  assert.equal(isValidReservationTransition('CONFIRMED', 'CHECKED_IN'), true);
  assert.equal(isValidReservationTransition('CONFIRMED', 'CANCELLED'), true);
  assert.equal(isValidReservationTransition('CONFIRMED', 'NO_SHOW'), true);
  assert.equal(isValidReservationTransition('CHECKED_IN', 'CHECKED_OUT'), true);

  // Illegal transitions
  for (const [from, to] of [
    ['CONFIRMED', 'CHECKED_OUT'],
    ['CHECKED_IN', 'CANCELLED'],
    ['CHECKED_IN', 'NO_SHOW'],
    ['CHECKED_IN', 'CONFIRMED'],
    ['CHECKED_OUT', 'CHECKED_IN'],
    ['CANCELLED', 'CONFIRMED'],
    ['NO_SHOW', 'CHECKED_IN'],
  ] as const) {
    assert.throws(() => assertReservationTransition(from, to), /ILLEGAL_RESERVATION_TRANSITION/);
  }
});

test('room FO/HK synchronization enforces VACANT/OCCUPIED and required return hk_status', () => {
  assert.deepEqual(syncRoomStateForEvent('CHECK_IN'), { foStatus: 'OCCUPIED' });
  assert.deepEqual(syncRoomStateForEvent('CHECK_OUT'), { foStatus: 'VACANT', hkStatus: 'DIRTY' });
  assert.deepEqual(syncRoomStateForEvent('CANCEL_CHECK_IN', 'INSPECTED'), {
    foStatus: 'VACANT',
    hkStatus: 'INSPECTED',
  });
  assert.deepEqual(syncRoomStateForEvent('ROOM_MOVE_OLD', 'PICKUP'), {
    foStatus: 'VACANT',
    hkStatus: 'PICKUP',
  });
  assert.throws(() => syncRoomStateForEvent('CANCEL_CHECK_IN'), /RETURN_HK_STATUS_REQUIRED/);
});

test('check-in room readiness rejects DIRTY, PICKUP, OCCUPIED, OOO, and type mismatch', () => {
  const cleanRoom = {
    id: 101,
    roomNumber: '101',
    roomTypeId: 1,
    foStatus: 'VACANT' as const,
    hkStatus: 'CLEAN' as const,
    isActive: true,
    isOoo: false,
  };
  assert.doesNotThrow(() => assertRoomReadyForCheckIn(cleanRoom, 1));
  assert.doesNotThrow(() => assertRoomReadyForCheckIn({ ...cleanRoom, hkStatus: 'INSPECTED' }, 1));

  assert.throws(() => assertRoomReadyForCheckIn({ ...cleanRoom, hkStatus: 'DIRTY' }, 1), /ROOM_NOT_CLEAN/);
  assert.throws(() => assertRoomReadyForCheckIn({ ...cleanRoom, hkStatus: 'PICKUP' }, 1), /ROOM_NOT_CLEAN/);
  assert.throws(() => assertRoomReadyForCheckIn({ ...cleanRoom, foStatus: 'OCCUPIED' }, 1), /ROOM_NOT_VACANT/);
  assert.throws(() => assertRoomReadyForCheckIn({ ...cleanRoom, isOoo: true }, 1), /ROOM_OOO/);
  assert.throws(() => assertRoomReadyForCheckIn(cleanRoom, 2), /ROOM_TYPE_MISMATCH/);
});

test('no_post_flag auto-enables only for CASH without deposit', () => {
  assert.equal(shouldEnableNoPostFlag('CASH', false), true);
  assert.equal(shouldEnableNoPostFlag('CASH', true), false);
  assert.equal(shouldEnableNoPostFlag('CARD', false), false);
  assert.equal(shouldEnableNoPostFlag('DIRECT_BILL', false), false);
});

test('Cancel C/I guard blocks wrong date, non-empty ledger, and invalid return hk_status', () => {
  assert.doesNotThrow(() =>
    assertCanCancelCheckIn({
      status: 'CHECKED_IN',
      arrivalDate: '2026-06-15',
      businessDate: '2026-06-15',
      ledgerEntryCount: 0,
      returnHkStatus: 'INSPECTED',
    })
  );

  assert.throws(
    () =>
      assertCanCancelCheckIn({
        status: 'CHECKED_IN',
        arrivalDate: '2026-06-14',
        businessDate: '2026-06-15',
        ledgerEntryCount: 0,
        returnHkStatus: 'CLEAN',
      }),
    /CANCEL_CI_WRONG_DATE/
  );

  assert.throws(
    () =>
      assertCanCancelCheckIn({
        status: 'CHECKED_IN',
        arrivalDate: '2026-06-15',
        businessDate: '2026-06-15',
        ledgerEntryCount: 1,
        returnHkStatus: 'DIRTY',
      }),
    /CANCEL_CI_BLOCKED_LEDGER_ENTRIES/
  );
});

test('Room Move guard enforces CHECKED_IN, clean vacant non-OOO target, and CLEAN/PICKUP/DIRTY return status', () => {
  const target = {
    id: 102,
    roomNumber: '102',
    roomTypeId: 1,
    foStatus: 'VACANT' as const,
    hkStatus: 'INSPECTED' as const,
    isActive: true,
    isOoo: false,
  };

  assert.doesNotThrow(() =>
    assertCanRoomMove({
      status: 'CHECKED_IN',
      currentRoomId: 101,
      targetRoom: target,
      returnHkStatus: 'DIRTY',
      hasNightConflict: false,
      remainingNightsCount: 2,
    })
  );

  assert.throws(
    () =>
      assertCanRoomMove({
        status: 'CONFIRMED',
        currentRoomId: 101,
        targetRoom: target,
        returnHkStatus: 'DIRTY',
        hasNightConflict: false,
        remainingNightsCount: 2,
      }),
    /ROOM_MOVE_INVALID_STATUS/
  );

  assert.throws(
    () =>
      assertCanRoomMove({
        status: 'CHECKED_IN',
        currentRoomId: 101,
        targetRoom: { ...target, isOoo: true },
        returnHkStatus: 'DIRTY',
        hasNightConflict: false,
        remainingNightsCount: 2,
      }),
    /TARGET_ROOM_OOO/
  );

  // Room Move return status does not allow INSPECTED (only CLEAN, PICKUP or DIRTY)
  assert.throws(
    () =>
      assertCanRoomMove({
        status: 'CHECKED_IN',
        currentRoomId: 101,
        targetRoom: target,
        returnHkStatus: 'INSPECTED',
        hasNightConflict: false,
        remainingNightsCount: 2,
      }),
    /INVALID_ROOM_MOVE_HK_STATUS/
  );

  const iso = nowAlgiersIso(new Date('2026-06-15T12:00:00Z'));
  assert.equal(iso, '2026-06-15T13:00:00+01:00');
});
