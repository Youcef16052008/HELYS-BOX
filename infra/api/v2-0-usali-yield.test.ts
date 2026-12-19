import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createHelysApiBundle } from './core-v2-app.ts';
import { computeUsali12Bridge } from '../../core/fiscal/usali12-engine.ts';
import { evaluateGroupDisplacement } from '../../core/yield/yield-engine.ts';
import { getUsali12Statement, upsertPayrollFte } from '../night-audit/usali12-service.ts';
import { applyRateWithBrandFloorGuard, runOtaCommissionAudit } from '../yield/yield-service.ts';
import { createReservation } from '../inventory/reservation-service.ts';

const TEST_SECRET = 'v2-0-e-test-session-secret-32chars!';
const BDATE = '2026-12-20';

function makeDb() {
  return bootstrapCoreV2Database({
    dbPath: ':memory:',
    seedDemoData: true,
    seedMode: 'demo',
    businessDate: BDATE,
  });
}

describe('Sprint v2.0-E — Double Grand Livre SCF ↔ USALI 12 & Yield Management', () => {
  it('1. USALI 12 : invariant totalOrigin === totalMapped + unmapped, reclassement déchets neutre sur GOP, ETP SCH15 et marketing digital', () => {
    const db = makeDb();
    try {
      const bridge11 = computeUsali12Bridge([
        { scfAccount: '7061', amountMinor: 10_000_000, schedule: 'SCH1_ROOMS' },
        { scfAccount: '7062', amountMinor: 3_000_000, schedule: 'SCH2_FB' },
        { scfAccount: '6150', amountMinor: 1_500_000, schedule: 'SCH8_POM' }, // POM + déchets
        { scfAccount: '6999', amountMinor: 200_000, schedule: null }, // non mappé
      ]);
      const bridge12 = computeUsali12Bridge([
        { scfAccount: '7061', amountMinor: 10_000_000, schedule: 'SCH1_ROOMS' },
        { scfAccount: '7062', amountMinor: 3_000_000, schedule: 'SCH2_FB' },
        { scfAccount: '6150', amountMinor: 1_100_000, schedule: 'SCH8_POM' },
        { scfAccount: '6158', amountMinor: 400_000, schedule: 'SCH9_EWW', isWasteReclassFromPom: true },
        { scfAccount: '6999', amountMinor: 200_000, schedule: null },
      ]);

      assert.equal(bridge11.invariantBalanced, true);
      assert.equal(bridge12.invariantBalanced, true);
      assert.equal(bridge12.totalOriginMinor, bridge12.totalMappedMinor + bridge12.unmappedMinor);
      assert.equal(bridge12.gopUsali12Minor, bridge11.gopUsali12Minor);
      assert.equal(bridge12.gopDeltaMinor, 0);

      // ETP SCH15
      const fte = upsertPayrollFte(db, {
        propertyId: 1,
        periodMonth: '2026-12',
        departmentSchedule: 'SCH1_ROOMS',
        staffTier: 'NON_MANAGEMENT',
        paidHours: 346.66,
        grossCostMinor: 4_000_000,
      });
      assert.equal(fte.fteCount, 2);

      // 3 lignes marketing digital
      for (const lineType of ['PAID_SEARCH', 'DISPLAY', 'SOCIAL'] as const) {
        db.prepare(
          `INSERT INTO digital_marketing_spend (property_id, period_month, line_type, amount_minor, direct_bookings_attributed)
           VALUES (1, '2026-12', ?, 500000, 5)`
        ).run(lineType);
      }

      const stmt = getUsali12Statement(db, 1, '2026-12', '2026-12');
      assert.equal(stmt.schedules.DIGITAL_MARKETING.length, 3);
      assert.equal(stmt.schedules.SCH15_PAYROLL_FTE.length, 1);
    } finally {
      db.close();
    }
  });

  it('2. Yield Brand Floor : bloque RECEPTION et MANAGER sous le plancher ; autorise override ADMIN journalisé', () => {
    const db = makeDb();
    try {
      db.prepare(`UPDATE room_types SET brand_floor_minor = 1000000 WHERE id = 1`).run();

      assert.throws(
        () =>
          applyRateWithBrandFloorGuard(db, {
            propertyId: 1,
            roomTypeId: 1,
            stayDate: '2026-12-25',
            newRateMinor: 800_000,
            actorUserId: 2,
            actorRole: 'RECEPTION',
          }),
        /BELOW_BRAND_FLOOR/
      );

      assert.throws(
        () =>
          applyRateWithBrandFloorGuard(db, {
            propertyId: 1,
            roomTypeId: 1,
            stayDate: '2026-12-25',
            newRateMinor: 800_000,
            actorUserId: 1,
            actorRole: 'MANAGER',
          }),
        /BELOW_BRAND_FLOOR/
      );

      const ok = applyRateWithBrandFloorGuard(db, {
        propertyId: 1,
        roomTypeId: 1,
        stayDate: '2026-12-25',
        newRateMinor: 850_000,
        actorUserId: 1,
        actorRole: 'ADMIN',
        overrideFloor: true,
      });
      assert.equal(ok.ok, true);

      const auditCnt = (
        db.prepare(`SELECT COUNT(*) AS cnt FROM audit_logs WHERE action = 'BRAND_FLOOR_ADMIN_OVERRIDE'`).get() as {
          cnt: number;
        }
      ).cnt;
      assert.equal(auditCnt, 1);
    } finally {
      db.close();
    }
  });

  it('3. Group Displacement : détecte un groupe non rentable vs groupe rentable avec MICE', () => {
    const loss = evaluateGroupDisplacement({
      groupRooms: 10,
      groupNights: 2,
      groupRateMinor: 800_000,
      ancillaryMiceFbRevenueMinor: 0,
      variableCostPerRoomNightMinor: 200_000,
      displacedTransientRooms: 10,
      transientBarRateMinor: 1_500_000,
    });
    assert.equal(loss.recommendedAccept, false);
    assert.ok(loss.netGainMinor < 0);

    const win = evaluateGroupDisplacement({
      groupRooms: 10,
      groupNights: 2,
      groupRateMinor: 1_000_000,
      ancillaryMiceFbRevenueMinor: 12_000_000,
      variableCostPerRoomNightMinor: 200_000,
      displacedTransientRooms: 10,
      transientBarRateMinor: 1_500_000,
    });
    assert.equal(win.recommendedAccept, true);
    assert.ok(win.netGainMinor > 0);
  });

  it('4. Audit OTA : détecte commission facturée à tort sur NO_SHOW et CANCELLED', () => {
    const db = makeDb();
    try {
      const rNoShow = createReservation(db, {
        propertyId: 1,
        guestProfileId: 1,
        roomTypeId: 1,
        ratePlanId: 1,
        arrivalDate: '2026-12-22',
        departureDate: '2026-12-23',
        adults: 1,
        paymentMethod: 'CARD',
        createdByUserId: 2,
      });
      db.prepare(`UPDATE reservations SET status = 'NO_SHOW' WHERE id = ?`).run(rNoShow.id);

      const a1 = runOtaCommissionAudit(db, {
        propertyId: 1,
        periodMonth: '2026-12',
        channelCode: 'BOOKING',
        reservationId: rNoShow.id,
        grossAmountMinor: 1_200_000,
        commissionRateBps: 1700,
        billedCommissionMinor: 204_000,
      });
      assert.equal(a1.status, 'DISPUTE_NO_SHOW');

      const rCancel = createReservation(db, {
        propertyId: 1,
        guestProfileId: 2,
        roomTypeId: 1,
        ratePlanId: 1,
        arrivalDate: '2026-12-24',
        departureDate: '2026-12-25',
        adults: 1,
        paymentMethod: 'CARD',
        createdByUserId: 2,
      });
      db.prepare(`UPDATE reservations SET status = 'CANCELLED' WHERE id = ?`).run(rCancel.id);

      const a2 = runOtaCommissionAudit(db, {
        propertyId: 1,
        periodMonth: '2026-12',
        channelCode: 'BOOKING',
        reservationId: rCancel.id,
        grossAmountMinor: 1_200_000,
        commissionRateBps: 1700,
        billedCommissionMinor: 204_000,
      });
      assert.equal(a2.status, 'DISPUTE_CANCELLED');
    } finally {
      db.close();
    }
  });

  it('5. RBAC strict : RECEPTION et HOUSEKEEPING reçoivent 403 sur /usali12/* et /yield/*', async () => {
    const db = makeDb();
    const app = express();
    app.use(express.json());
    const bundle = createHelysApiBundle(db, { sessionSecret: TEST_SECRET });
    app.use('/api/v2', bundle.v2Router);
    const server = app.listen(0);
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const recToken = bundle.signer.sign({ userId: 2, role: 'RECEPTION', username: 'reception', fullName: 'Rec' });
      const hkToken = bundle.signer.sign({ userId: 3, role: 'HOUSEKEEPING', username: 'housekeeping', fullName: 'HK' });

      for (const token of [recToken, hkToken]) {
        const r1 = await fetch(`http://127.0.0.1:${port}/api/v2/usali12/statement`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(r1.status, 403);

        const r2 = await fetch(`http://127.0.0.1:${port}/api/v2/yield/ota-audit`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(r2.status, 403);
      }

      const mgrToken = bundle.signer.sign({ userId: 1, role: 'MANAGER', username: 'manager', fullName: 'Mgr' });
      const ok = await fetch(`http://127.0.0.1:${port}/api/v2/usali12/statement`, {
        headers: { Authorization: `Bearer ${mgrToken}` },
      });
      assert.equal(ok.status, 200);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      db.close();
    }
  });
});
