import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildComparisonWindows,
  computeAdrMinor,
  computeOccupancyPct,
  computeRevparMinor,
  shiftIsoDays,
} from './dashboard-math.ts';

test('LOG-07: shiftIsoDays rejette les dates irréelles et les chaînes vides', () => {
  assert.throws(() => shiftIsoDays('2026-02-30', 1), /INVALID_DATE/);
  assert.throws(() => shiftIsoDays('', 1), /INVALID_DATE/);
  assert.throws(() => shiftIsoDays('2026-13-01', 1), /INVALID_DATE/);
  assert.equal(shiftIsoDays('2026-03-01', -1), '2026-02-28');
});

test('LOG-04/08: occupancy plafonnée, ADR/RevPAR négatifs conservés', () => {
  assert.equal(computeOccupancyPct(105, 100), 100);
  assert.equal(computeOccupancyPct(48, 45), 100);
  assert.equal(computeAdrMinor(-5_000, 2), -2_500);
  assert.equal(computeRevparMinor(-5_000, 100), -50);
});

test('LOG-06: la série journalière compare à J-1 comme le résumé', () => {
  const w = buildComparisonWindows('2026-06-15', 'day');
  assert.equal(w.previous.start, '2026-06-14');
  for (const sw of w.seriesWindows) {
    assert.ok(sw.previous);
    assert.equal(sw.previous.start, shiftIsoDays(sw.current.start, -1));
  }
});
