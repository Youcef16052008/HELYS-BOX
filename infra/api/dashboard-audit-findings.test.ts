import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { buildDashboardSummary, resolveDashboardBusinessDate } from './dashboard-service.ts';
import { buildComparisonWindows, shiftIsoDays } from '../../core/dashboard/dashboard-math.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { postCharge } from '../ledger/folio-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';

const PROP = {
  id: 1,
  code: 'HTL-01',
  name: 'Hôtel El Aurassi Core',
  wilaya: '16 - Alger',
  city: 'Alger',
  starRating: 5,
  currentBusinessDate: '2026-06-15',
};

function summaryFor(
  db: ReturnType<typeof bootstrapCoreV2Database>,
  period: 'day' | 'month' | 'week' | 'year' = 'day'
) {
  return buildDashboardSummary(db, {
    authorizedProperties: [PROP],
    structureMode: 'SINGLE',
    selectedPropertyId: 1,
    period,
    includeFinance: true,
  });
}

function ensureFolioWindow(db: ReturnType<typeof bootstrapCoreV2Database>, reservationId: number, windowNo = 1): number {
  const folio = db.prepare(`SELECT id FROM folios WHERE reservation_id = ?`).get(reservationId) as
    | { id: number }
    | undefined;
  let folioId = folio?.id;
  if (!folioId) {
    folioId = Number(
      db.prepare(`INSERT INTO folios (reservation_id, status) VALUES (?, 'OPEN')`).run(reservationId).lastInsertRowid
    );
    db.prepare(`INSERT INTO folio_windows (folio_id, window_no, payer_profile_id) VALUES (?, ?, ?)`).run(
      folioId,
      windowNo,
      1
    );
  }
  const row = db.prepare(`SELECT id FROM folio_windows WHERE folio_id = ? AND window_no = ?`).get(folioId, windowNo) as {
    id: number;
  };
  return row.id;
}

function postRoomNight(
  db: ReturnType<typeof bootstrapCoreV2Database>,
  reservationId: number,
  stayDate: string,
  amountMinor: number,
  postingDate: string
): number {
  const windowId = ensureFolioWindow(db, reservationId, 1);
  const res = db
    .prepare(
      `INSERT INTO ledger_entries
        (business_date, folio_window_id, transaction_code_id, agent_user_id, counterparty_profile_id,
         entry_type, amount_minor, reference)
       VALUES (?, ?, 1, 1, 1, 'POSTING', ?, ?)`
    )
    .run(postingDate, windowId, amountMinor, `STAY:ROOM:${stayDate}`);
  return Number(res.lastInsertRowid);
}

function setNightStatus(
  db: ReturnType<typeof bootstrapCoreV2Database>,
  reservationId: number,
  stayDate: string,
  status: string
): void {
  db.prepare(`UPDATE reservation_nights SET status = ? WHERE reservation_id = ? AND stay_date = ?`).run(
    status,
    reservationId,
    stayDate
  );
}

test('FIN-021: month comparison buckets never leak past the previous month or overlap', () => {
  const cases = ['2026-03-31', '2026-07-31', '2026-04-30', '2026-03-01', '2026-02-28', '2026-12-31'];
  for (const businessDate of cases) {
    const w = buildComparisonWindows(businessDate, 'month');

    // Current buckets partition [current.start, current.end] exactly (no gap, no overlap).
    let expectedCurrent = w.current.start;
    for (const sw of w.seriesWindows) {
      assert.equal(sw.current.start, expectedCurrent, `${businessDate}: current bucket start gap/overlap`);
      expectedCurrent = shiftIsoDays(sw.current.end, 1);
    }
    assert.equal(expectedCurrent, shiftIsoDays(w.current.end, 1), `${businessDate}: current coverage`);

    // Previous buckets stay inside [previous.start, previous.end], contiguous, no overlap.
    let expectedPrevious = w.previous.start;
    let seenDays = 0;
    for (const sw of w.seriesWindows) {
      if (!sw.previous) continue;
      assert.equal(sw.previous.start, expectedPrevious, `${businessDate}: previous bucket gap/overlap`);
      assert.ok(sw.previous.end >= sw.previous.start, `${businessDate}: inverted previous window`);
      assert.ok(sw.previous.start >= w.previous.start, `${businessDate}: previous window before month`);
      assert.ok(sw.previous.end <= w.previous.end, `${businessDate}: previous window leaks past month`);
      expectedPrevious = shiftIsoDays(sw.previous.end, 1);
      seenDays += sw.previous.days;
    }
    assert.equal(expectedPrevious, shiftIsoDays(w.previous.end, 1), `${businessDate}: previous coverage`);
    assert.equal(seenDays, w.previous.days, `${businessDate}: previous days mismatch`);
  }

  // Explicit 28-day boundary: March 2026 (31d) vs February 2026 (28d).
  const mar = buildComparisonWindows('2026-03-31', 'month');
  assert.equal(mar.previous.end, '2026-02-28');
  const lastMar = mar.seriesWindows[mar.seriesWindows.length - 1];
  assert.equal(lastMar.current.end, '2026-03-31'); // last current day is not dropped
  assert.equal(lastMar.previous, null); // no comparable day -> null, never a leak
  const lastRealPrev = mar.seriesWindows
      .map((s) => s.previous)
      .filter((p): p is NonNullable<typeof p> => p !== null)
      .at(-1)!;
    assert.equal(lastRealPrev.end, '2026-02-28');

  // Explicit 30-day month vs 31-day March: no leak into April.
  const apr = buildComparisonWindows('2026-04-30', 'month');
  assert.equal(apr.previous.end, '2026-03-30');
  for (const sw of apr.seriesWindows) {
    if (sw.previous) assert.ok(sw.previous.end <= '2026-03-30');
  }
});

test('FIN-011: a future prepaid night posted early is not recognised in the current day', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  try {
    const before = summaryFor(db).financePerformance!;

    // 2-night stay 15 -> 17. Only the 15th is served; the 16th is still future.
    const res = createReservation(db, {
      guestProfileId: 1,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-17',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      roomId: 102,
      createdByUserId: 1,
    });
    checkInReservation(db, {
      reservationId: res.id,
      roomId: 102,
      actorUserId: 1,
    });
    setNightStatus(db, res.id, '2026-06-15', 'IN_HOUSE');
    setNightStatus(db, res.id, '2026-06-16', 'RESERVED'); // future night

    // Both nights are prepaid and posted with a 2026-06-15 business date (early posting).
    postRoomNight(db, res.id, '2026-06-15', 1_000_000, '2026-06-15');
    postRoomNight(db, res.id, '2026-06-16', 1_000_000, '2026-06-15');

    const after = summaryFor(db).financePerformance!;
    assert.equal(after.soldNightsCurrent - before.soldNightsCurrent, 1);
    // Only the served night is recognised: 1,000,000, not the 2,000,000 of both postings.
    assert.equal(after.accommodationRevenueMinor - before.accommodationRevenueMinor, 1_000_000);
  } finally {
    db.close();
  }
});

test('FIN-014: payment-method chart equals collections, Direct Bill receivables excluded', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  try {
    const _before = summaryFor(db).financePerformance!;

        // Un vrai creance Direct Bill (facturation directe, non encaissée) doit etre
        // comptée en receivable, jamais dans l'historique des encaissements.
        const directBillRes = createReservation(db, {
          guestProfileId: 3,
          arrivalDate: '2026-06-15',
          departureDate: '2026-06-16',
          adults: 1,
          roomTypeId: 1,
          ratePlanId: 1,
          roomId: 101,
                paymentMethod: 'DIRECT_BILL',
                createdByUserId: 1,
              });
              checkInReservation(db, {
                reservationId: directBillRes.id,
                roomId: 101,
          actorUserId: 1,
        });
        postCharge(db, {
          reservationId: directBillRes.id,
          transactionCodeId: 1,
          amountMinor: 300_000,
          actorUserId: 1,
          actorRole: 'RECEPTION',
        });

        const fp = summaryFor(db).financePerformance!;
        const sumMethods = fp.paymentMethods.reduce((a, m) => a + m.amountMinor, 0);

    // A Direct Bill charge without payment is a receivable, not a collection,
        // and must not appear in the payment-method chart.
    assert.ok(fp.directBillMinor > 0, 'expected a Direct Bill receivable');
    assert.equal(fp.paymentMethods.find((m) => m.key === 'DIRECT_BILL')!.amountMinor, 0);

    // Slices sum to real collections for the period (no receivables injected).
    assert.equal(sumMethods, fp.collectionsMinor.current);
    assert.equal(sumMethods, 714_200); // 500,000 CASH deposit + 214,200 CARD (180,000 HT + 34,200 TVA)
  } finally {
    db.close();
  }
});

test('FIN-034: negative net revenue and collections are preserved, never clamped to zero', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  try {
    const before = summaryFor(db).financePerformance!;

    const res = createReservation(db, {
          guestProfileId: 1,
          arrivalDate: '2026-06-15',
          departureDate: '2026-06-16',
          adults: 1,
          roomTypeId: 1,
          ratePlanId: 1,
          roomId: 102,
          createdByUserId: 1,
        });
        checkInReservation(db, {
          reservationId: res.id,
          roomId: 102,
          actorUserId: 1,
        });
        setNightStatus(db, res.id, '2026-06-15', 'IN_HOUSE');

    const postingId = postRoomNight(db, res.id, '2026-06-15', 1_000_000, '2026-06-15');
    const windowId = ensureFolioWindow(db, res.id, 1);

    // Credit/void of 10,000,000 against the posting (parent + reason required by schema).
    db.prepare(
      `INSERT INTO ledger_entries
        (business_date, folio_window_id, transaction_code_id, agent_user_id, counterparty_profile_id,
         entry_type, amount_minor, parent_entry_id, reason_code, reference)
       VALUES (?, ?, 1, 1, 1, 'VOID', -10_000_000, ?, 'REFUND', 'TEST-VOID')`
    ).run('2026-06-15', windowId, postingId);

    // Refund of 2,000,000 recorded as a PAYMENT -> collections go negative.
    db.prepare(
      `INSERT INTO ledger_entries
        (business_date, folio_window_id, transaction_code_id, agent_user_id, counterparty_profile_id,
         entry_type, amount_minor, reference)
       VALUES (?, ?, 4, 1, 1, 'PAYMENT', 2_000_000, 'TEST-REFUND')`
    ).run('2026-06-15', windowId);

    const after = summaryFor(db).financePerformance!;
        // 1,000,000 posting - 10,000,000 void = -9,000,000 net accommodation.
    assert.equal(after.accommodationRevenueMinor - before.accommodationRevenueMinor, -9_000_000);
    assert.equal(after.collectionsMinor.current - before.collectionsMinor.current, -2_000_000);
    assert.ok(after.totalRevenueMinor.current < 0, 'net revenue must stay negative');
    assert.ok(after.collectionsMinor.current < 0, 'collections must stay negative');
  } finally {
    db.close();
  }
});

test('FIN-022: le consolidé se calcule sur la date de clôture la plus ancienne', () => {
  assert.equal(resolveDashboardBusinessDate([PROP]), '2026-06-15');
  assert.equal(
    resolveDashboardBusinessDate([
      { ...PROP, currentBusinessDate: '2026-06-18' },
      { ...PROP, currentBusinessDate: '2026-06-12' },
    ]),
    '2026-06-12',
    'la date la plus ancienne doit gagner'
  );
  assert.throws(() => resolveDashboardBusinessDate([]), /DASHBOARD_NO_PROPERTY/);
});
