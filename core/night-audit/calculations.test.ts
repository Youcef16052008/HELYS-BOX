import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDailyHotelKpis,
  computeNightAuditHash,
  evaluatePrecheckReadiness,
} from './calculations.ts';

test('computeDailyHotelKpis calculates OCC%, ADR, RevPAR, TrevPAR, and ALOS accurately with OOO deduction', () => {
  const kpis = computeDailyHotelKpis({
    totalActiveRooms: 50,
    oooRooms: 10, // 40 sellable rooms
    occupiedRooms: 30, // 75% occupancy
    roomRevenueMinor: 3_600_000, // 36 000 DA -> ADR = 120 000 minor (1 200 DA), RevPAR = 90 000 minor (900 DA)
    otherRevenueMinor: 800_000, // Total rev = 4 400 000 -> TrevPAR = 110 000 minor
    paymentsCollectedMinor: 4_000_000,
    totalStayNights: 75,
    stayCount: 30, // ALOS = 2.5 nights
  });

  assert.equal(kpis.sellableRooms, 40);
  assert.equal(kpis.occupancyPct, 75);
  assert.equal(kpis.adrMinor, 120_000);
  assert.equal(kpis.revParMinor, 90_000);
  assert.equal(kpis.trevParMinor, 110_000);
  assert.equal(kpis.totalRevenueMinor, 4_400_000);
  assert.equal(kpis.alosNights, 2.5);

  const zero = computeDailyHotelKpis({
    totalActiveRooms: 5,
    oooRooms: 5,
    occupiedRooms: 0,
    roomRevenueMinor: 0,
    otherRevenueMinor: 0,
    paymentsCollectedMinor: 0,
    totalStayNights: 0,
    stayCount: 0,
  });
  assert.equal(zero.sellableRooms, 0);
  assert.equal(zero.occupancyPct, 0);
  assert.equal(zero.adrMinor, 0);
  assert.equal(zero.revParMinor, 0);
  assert.equal(zero.trevParMinor, 0);
  assert.equal(zero.alosNights, 0);
});

test('computeNightAuditHash is deterministic and sensitive to any tamper in summary or chain link', () => {
  const base = {
    businessDate: '2026-06-15',
    prevHash: null,
    ranByUserId: 1,
    summaryJson: '{"roomRevenueMinor":1200000}',
    ledgerLastChainSeq: 14,
    ledgerLastHash: 'abc123',
  };
  const h1 = computeNightAuditHash(base);
  const h2 = computeNightAuditHash(base);
  const tampered = computeNightAuditHash({ ...base, summaryJson: '{"roomRevenueMinor":1200001}' });
  const chained = computeNightAuditHash({ ...base, businessDate: '2026-06-16', prevHash: h1 });

  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
  assert.notEqual(h1, tampered);
  assert.notEqual(h1, chained);
});

test('evaluatePrecheckReadiness blocks duplicates and overdue departures unless overridden, and flags warnings', () => {
  const blocked = evaluatePrecheckReadiness({
    alreadyCompleted: false,
    hasRoomTransactionCode: true,
    openCashiersCount: 1,
    pendingArrivalsCount: 2,
    overdueDeparturesCount: 1,
    allowOverdueDepartures: false,
  });
  assert.equal(blocked.canRun, false);
  assert.ok(blocked.blockers.some((b) => b.includes('OVERDUE_DEPARTURES_BLOCKER')));
  assert.equal(blocked.warnings.length, 2);

  const overridden = evaluatePrecheckReadiness({
    alreadyCompleted: false,
    hasRoomTransactionCode: true,
    openCashiersCount: 1,
    pendingArrivalsCount: 2,
    overdueDeparturesCount: 1,
    allowOverdueDepartures: true,
  });
  assert.equal(overridden.canRun, true);
  assert.equal(overridden.blockers.length, 0);
  assert.equal(overridden.warnings.length, 3);

  const alreadyDone = evaluatePrecheckReadiness({
    alreadyCompleted: true,
    hasRoomTransactionCode: true,
    openCashiersCount: 0,
    pendingArrivalsCount: 0,
    overdueDeparturesCount: 0,
  });
  assert.equal(alreadyDone.canRun, false);
  assert.ok(alreadyDone.blockers.some((b) => b.includes('NIGHT_AUDIT_ALREADY_COMPLETED')));
});


test('LOG-04: l occupation est plafonnée à 100 % et le caisse négative reste visible', () => {
  const overbooked = computeDailyHotelKpis({
    totalActiveRooms: 50,
    oooRooms: 5, // 45 vendables
    occupiedRooms: 48,
    roomRevenueMinor: 450_000,
    otherRevenueMinor: 0,
    paymentsCollectedMinor: 0,
    totalStayNights: 48,
    stayCount: 48,
  });
  assert.equal(overbooked.sellableRooms, 45);
  assert.equal(overbooked.occupancyPct, 100); // et non 106.67

  const zeroCapacityRevenue = computeDailyHotelKpis({
    totalActiveRooms: 5,
    oooRooms: 5,
    occupiedRooms: 3,
    roomRevenueMinor: 300_000,
    otherRevenueMinor: 0,
    paymentsCollectedMinor: 0,
    totalStayNights: 3,
    stayCount: 1,
  });
  assert.equal(zeroCapacityRevenue.sellableRooms, 0);
  assert.equal(zeroCapacityRevenue.occupancyPct, 100);
  assert.equal(zeroCapacityRevenue.adrMinor, 100_000);

  const negativeDay = computeDailyHotelKpis({
    totalActiveRooms: 10,
    oooRooms: 0,
    occupiedRooms: 2,
    roomRevenueMinor: -50_000,
    otherRevenueMinor: 0,
    paymentsCollectedMinor: 0,
    totalStayNights: 2,
    stayCount: 2,
  });
  assert.equal(negativeDay.adrMinor, -25_000);
  assert.equal(negativeDay.revParMinor, -5_000);
});
