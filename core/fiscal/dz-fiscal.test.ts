import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFamilyReductionMinor,
  DEFAULT_DZ_STAMP_DUTY_BRACKETS,
  assertPaymentReferenceIfRequired,
  computeInvoiceDocHash,
  computeInvoiceFiscalSummary,
  computeStampDutyMinor,
  computeTouristTaxForStay,
  computeTouristTaxMinor,
  formatSequentialDocNo,
  legalTouristTaxMinorForStars,
  resolveEffectiveVatBps,
  resolveTouristTaxRateForStayDate,
  resolveTouristTaxSubjection,
  splitTtcToHtAndTaxMinor,
} from './dz-fiscal.ts';
import { DETERMINISTIC_RULES, evaluateRoomDiscrepancy } from '../operations/discrepancies-and-rules.ts';

test('DZ fiscal: LF 2025/2026 stamp duty brackets (5 mandatory cases + tranche de 100 DA entamee + min 5 DA)', () => {
  // 1. <= 300 DA (250 DA = 25 000 centimes) cash -> 0 DA
  assert.equal(computeStampDutyMinor(0, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'CASH'), 0);
  assert.equal(computeStampDutyMinor(25_000, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'CASH'), 0);
  assert.equal(computeStampDutyMinor(30_000, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'CASH'), 0);

  // Just above 300 DA (301 DA = 30 100 centimes -> tranche 400 DA -> 1% = 4 DA -> min 5 DA = 500 centimes)
  assert.equal(computeStampDutyMinor(30_100, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'CASH'), 500);

  // 2. 12 500 DA (1 250 000 centimes) cash -> 1% = 125 DA (12 500 centimes)
  assert.equal(computeStampDutyMinor(1_250_000, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'CASH'), 12_500);

  // Tranche de 100 DA entamée : 12 510 DA -> 12 600 DA -> 1% = 126 DA (12 600 centimes)
  assert.equal(computeStampDutyMinor(1_251_000, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'CASH'), 12_600);

  // 3. 45 000 DA (4 500 000 centimes) cash -> 1,5% = 675 DA (67 500 centimes)
  assert.equal(computeStampDutyMinor(4_500_000, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'CASH'), 67_500);

  // 4. 120 000 DA (12 000 000 centimes) cash -> 2% = 2 400 DA (240 000 centimes)
  assert.equal(computeStampDutyMinor(12_000_000, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'CASH'), 240_000);

  // 5. 12 500 DA par CIB / Chèque / Virement -> 0 DA
  assert.equal(computeStampDutyMinor(1_250_000, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'CARD'), 0);
  assert.equal(computeStampDutyMinor(1_250_000, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'CHEQUE'), 0);
  assert.equal(computeStampDutyMinor(1_250_000, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'BANK_TRANSFER'), 0);
  assert.equal(computeStampDutyMinor(1_250_000, DEFAULT_DZ_STAMP_DUTY_BRACKETS, 'DIRECT_BILL'), 0);
});

test('DZ fiscal: REEL vs IFU VAT resolution and tourist tax calculation', () => {
  assert.equal(resolveEffectiveVatBps('REEL', 900), 900);
  assert.equal(resolveEffectiveVatBps('REEL', 1900), 1900);
  assert.equal(resolveEffectiveVatBps('IFU', 900), 0);
  assert.equal(resolveEffectiveVatBps('IFU', 1900), 0);

  assert.equal(computeTouristTaxMinor(2, 3, 60_000), 360_000);
  assert.equal(computeTouristTaxMinor(0, 3, 60_000), 0);

  assert.equal(legalTouristTaxMinorForStars(0), 5_000);
  assert.equal(legalTouristTaxMinorForStars(1), 10_000);
  assert.equal(legalTouristTaxMinorForStars(2), 20_000);
  assert.equal(legalTouristTaxMinorForStars(3), 30_000);
  assert.equal(legalTouristTaxMinorForStars(4), 50_000);
  assert.equal(legalTouristTaxMinorForStars(5), 60_000);
  assert.equal(legalTouristTaxMinorForStars(9), 60_000);
});

test('DZ fiscal: splitTtcToHtAndTaxMinor guarantees exact htMinor + taxMinor === ttcMinor', () => {
  const s9 = splitTtcToHtAndTaxMinor(1_090_000, 900);
  assert.equal(s9.htMinor, 1_000_000);
  assert.equal(s9.taxMinor, 90_000);
  assert.equal(s9.htMinor + s9.taxMinor, 1_090_000);

  const s19 = splitTtcToHtAndTaxMinor(1_000_000, 1900);
  assert.equal(s19.htMinor + s19.taxMinor, 1_000_000);
  assert.equal(s19.htMinor, 840_336);
  assert.equal(s19.taxMinor, 159_664);

  const sIfu = splitTtcToHtAndTaxMinor(1_000_000, 0);
  assert.equal(sIfu.htMinor, 1_000_000);
  assert.equal(sIfu.taxMinor, 0);
});

test('DZ fiscal: Rule R4 enforces mandatory payment_reference on CHEQUE and BANK_TRANSFER', () => {
  assert.doesNotThrow(() => assertPaymentReferenceIfRequired('CASH', null));
  assert.doesNotThrow(() => assertPaymentReferenceIfRequired('CARD', ''));
  assert.throws(() => assertPaymentReferenceIfRequired('CHEQUE', null), /PAYMENT_REFERENCE_REQUIRED/);
  assert.throws(() => assertPaymentReferenceIfRequired('CHEQUE', '  '), /PAYMENT_REFERENCE_REQUIRED/);
  assert.throws(() => assertPaymentReferenceIfRequired('BANK_TRANSFER', '12'), /PAYMENT_REFERENCE_REQUIRED/);
  assert.doesNotThrow(() => assertPaymentReferenceIfRequired('CHEQUE', 'CHQ-BNA-88412'));
  assert.doesNotThrow(() => assertPaymentReferenceIfRequired('BANK_TRANSFER', 'VIR-CPA-2026-09'));
});

test('DZ fiscal: sequential doc numbers, SHA-256 invoice chain hash, and fiscal summary', () => {
  assert.equal(formatSequentialDocNo('INV', 2026, 1), 'INV-2026-000001');
  assert.equal(formatSequentialDocNo('CN', 2026, 42), 'CN-2026-000042');
  assert.equal(formatSequentialDocNo('REC', 2026, 7), 'REC-2026-000007');

  const h1 = computeInvoiceDocHash({
    propertyId: 1,
    docType: 'INV',
    invoiceNo: 'INV-2026-000001',
    folioWindowId: 10,
    businessDate: '2026-06-15',
    totalMinor: 1_090_000,
    snapshotJson: '{"a":1}',
    prevHash: 'GENESIS',
  });
  const h2 = computeInvoiceDocHash({
    propertyId: 1,
    docType: 'INV',
    invoiceNo: 'INV-2026-000001',
    folioWindowId: 10,
    businessDate: '2026-06-15',
    totalMinor: 1_090_001,
    snapshotJson: '{"a":1}',
    prevHash: 'GENESIS',
  });
  assert.equal(h1.length, 64);
  assert.notEqual(h1, h2);

  const reelSummary = computeInvoiceFiscalSummary(
    [
      { txCode: 'ROOM', category: 'CHARGE', amountMinor: 1_000_000 },
      { txCode: 'TVA9', category: 'TAX', amountMinor: 90_000 },
      { txCode: 'REST', category: 'CHARGE', amountMinor: 200_000 },
      { txCode: 'TVA19', category: 'TAX', amountMinor: 38_000 },
      { txCode: 'TAXE_SEJOUR', category: 'TAX', amountMinor: 60_000 },
      { txCode: 'TIMBRE', category: 'TAX', amountMinor: 13_900 },
      { txCode: 'CASH', category: 'PAYMENT', amountMinor: -1_401_900 },
    ],
    { taxRegime: 'REEL', nif: '00161609001', nis: '09981601', rc: '16/00-01234', ai: '16019881' }
  );
  assert.equal(reelSummary.subtotalHtMinor, 1_200_000);
  assert.equal(reelSummary.vat9Minor, 90_000);
  assert.equal(reelSummary.vat19Minor, 38_000);
  assert.equal(reelSummary.touristTaxMinor, 60_000);
  assert.equal(reelSummary.stampDutyMinor, 13_900);
  assert.equal(reelSummary.totalTtcMinor, 1_401_900);
  assert.ok(reelSummary.legalMention.includes('REEL'));

  const ifuSummary = computeInvoiceFiscalSummary(
    [{ txCode: 'ROOM', category: 'CHARGE', amountMinor: 1_000_000 }],
    { taxRegime: 'IFU', nif: '00161609001', nis: '09981601', rc: '16/00-01234', ai: '16019881' }
  );
  assert.ok(ifuSummary.legalMention.includes('IFU'));
  assert.ok(ifuSummary.legalMention.includes('TVA non applicable'));
});

test('Operations: physical housekeeping counter-check (SLEEP / SKIP / PERSONS) and R1-R7 registry', () => {
  assert.equal(DETERMINISTIC_RULES.length, 7);
  assert.deepEqual(
    DETERMINISTIC_RULES.map((r) => r.id),
    ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']
  );

  const sleep = evaluateRoomDiscrepancy({
    roomId: 101,
    roomNumber: '101',
    foStatus: 'VACANT',
    pmsAdults: 0,
    pmsChildren: 0,
    hkReportedOccupancy: 'OCCUPIED',
    hkReportedPersons: 2,
  });
  assert.equal(sleep?.discrepancyType, 'SLEEP');
  assert.equal(sleep?.severity, 'CRITICAL');

  const skip = evaluateRoomDiscrepancy({
    roomId: 201,
    roomNumber: '201',
    foStatus: 'OCCUPIED',
    pmsAdults: 1,
    pmsChildren: 0,
    hkReportedOccupancy: 'VACANT',
    hkReportedPersons: 0,
  });
  assert.equal(skip?.discrepancyType, 'SKIP');
  assert.equal(skip?.severity, 'CRITICAL');

  const persons = evaluateRoomDiscrepancy({
    roomId: 301,
    roomNumber: '301',
    foStatus: 'OCCUPIED',
    pmsAdults: 2,
    pmsChildren: 0,
    hkReportedOccupancy: 'OCCUPIED',
    hkReportedPersons: 4,
  });
  assert.equal(persons?.discrepancyType, 'PERSONS');
  assert.equal(persons?.severity, 'WARNING');

  const ok = evaluateRoomDiscrepancy({
    roomId: 302,
    roomNumber: '302',
    foStatus: 'OCCUPIED',
    pmsAdults: 2,
    pmsChildren: 0,
    hkReportedOccupancy: 'OCCUPIED',
    hkReportedPersons: 2,
  });
  assert.equal(ok, null);
});

test('FIN-015: tourist tax applies explicit child exemption, family reduction and subjection flags', () => {
  const base = {
    adults: 2,
    children: 2,
    nights: 3,
    adultRateMinorPerNight: 60_000,
  };

  // Default: children are exempt (child rate 0), adults are charged.
  const defaultFamily = computeTouristTaxForStay(base);
  assert.equal(defaultFamily.adultMinor, 360_000);
  assert.equal(defaultFamily.childMinor, 0);
  assert.equal(defaultFamily.exemptChildren, 2);
  assert.equal(defaultFamily.taxableChildren, 0);
  assert.equal(defaultFamily.familyReductionMinor, 0);
  assert.equal(defaultFamily.totalMinor, 360_000);
  assert.equal(defaultFamily.subjectToTax, true);
  assert.equal(defaultFamily.exemptionBasis, null);

  // Explicit child rate: children are charged only when the hotel configures it.
  const withChildRate = computeTouristTaxForStay({ ...base, childRateMinorPerNight: 30_000 });
  assert.equal(withChildRate.childMinor, 180_000);
  assert.equal(withChildRate.subtotalMinor, 540_000);
  assert.equal(withChildRate.totalMinor, 540_000);

  // Family reduction is explicit and applies to the subtotal, capped at 100%.
  const reduced = computeTouristTaxForStay({
    ...base,
    childRateMinorPerNight: 30_000,
    familyReductionPercent: 20,
  });
  assert.equal(reduced.familyReductionMinor, 108_000);
  assert.equal(reduced.totalMinor, 432_000);
  assert.equal(applyFamilyReductionMinor(100_000, 20), 20_000);
  assert.equal(applyFamilyReductionMinor(100_000, 100), 100_000);
  assert.equal(applyFamilyReductionMinor(100_000, 0), 0);
  assert.throws(() => applyFamilyReductionMinor(100_000, 150), /INVALID_FAMILY_REDUCTION/);

  // Reduction threshold is respected: a single adult does not get the family reduction.
  const singleAdult = computeTouristTaxForStay({
    adults: 1,
    children: 2,
    nights: 3,
    adultRateMinorPerNight: 60_000,
    childRateMinorPerNight: 30_000,
    familyReductionPercent: 50,
  });
  assert.equal(singleAdult.familyReductionMinor, 0);
  assert.equal(singleAdult.totalMinor, 360_000);

  // Children under the configured exemption count are not charged even with a child rate.
  const underAge = computeTouristTaxForStay({
    ...base,
    childRateMinorPerNight: 30_000,
    childrenUnderExemptionAge: 1,
  });
  assert.equal(underAge.exemptChildren, 1);
  assert.equal(underAge.childMinor, 90_000);
  assert.equal(underAge.totalMinor, 450_000);

  // Explicit exemption flags produce zero with a traceable basis (no implicit exemption).
  const explicitExemption = computeTouristTaxForStay({ ...base, subjectToTax: false });
  assert.equal(explicitExemption.totalMinor, 0);
  assert.equal(explicitExemption.exemptionBasis, 'EXEMPTION_EXPLICIT_FLAG');
  const notEligible = computeTouristTaxForStay({ ...base, guestEligibleForTax: false });
  assert.equal(notEligible.totalMinor, 0);
  assert.equal(notEligible.exemptionBasis, 'EXEMPTION_GUEST_NOT_ELIGIBLE');
  const customReason = computeTouristTaxForStay({
    ...base,
    subjectToTax: false,
    exemptionReason: 'EXONERATION_CONJONCTIONNELLE',
  });
  assert.equal(customReason.exemptionBasis, 'EXONERATION_CONJONCTIONNELLE');

  // Invalid inputs are rejected rather than silently producing an amount.
  assert.throws(() => computeTouristTaxForStay({ ...base, adults: -1 }), /INVALID_TOURIST_TAX_INPUT/);
  assert.throws(() => computeTouristTaxForStay({ ...base, nights: 1.5 }), /INVALID_TOURIST_TAX_INPUT/);
  assert.throws(() => computeTouristTaxForStay({ ...base, childRateMinorPerNight: -1 }), /INVALID_TOURIST_TAX_INPUT/);
  assert.throws(
    () => computeTouristTaxForStay({ ...base, familyReductionPercent: 150 }),
    /INVALID_FAMILY_REDUCTION/
  );
});

test('FIN-016: 0-star 50 DA is a 2027 proposal and requires explicit hotel approval; 1-5 use dated legal rates', () => {
  const legal = resolveTouristTaxRateForStayDate({ stars: 3, businessDate: '2026-06-15' });
  assert.equal(legal.ok, true);
  if (legal.ok) {
    assert.equal(legal.rateMinorPerAdultNight, 30_000);
    assert.equal(legal.effectiveFrom, '2025-01-01');
    assert.equal(legal.source, 'LEGAL_RATE');
  }

  const beforeLaw = resolveTouristTaxRateForStayDate({ stars: 1, businessDate: '2024-12-31' });
  assert.equal(beforeLaw.ok, false);
  if (!beforeLaw.ok) assert.equal(beforeLaw.reason, 'NO_RATE_FOR_STAY_DATE');

  // Unclassified property in 2026 must not silently receive the 50 DA proposal.
  const unclassified = resolveTouristTaxRateForStayDate({ stars: 0, businessDate: '2026-06-15' });
  assert.equal(unclassified.ok, false);
  if (!unclassified.ok) {
    assert.equal(unclassified.reason, 'UNCLASSIFIED_TOURIST_TAX_NOT_IN_FORCE');
    assert.equal(unclassified.proposalRateMinorPerAdultNight, 5_000);
    assert.equal(unclassified.proposalEffectiveFrom, '2027-01-01');
  }

  // Even after the proposal effective date, it remains a proposal without explicit approval.
  const stillProposed = resolveTouristTaxRateForStayDate({ stars: 0, businessDate: '2027-06-01' });
  assert.equal(stillProposed.ok, false);
  if (!stillProposed.ok) assert.equal(stillProposed.reason, 'UNCLASSIFIED_TOURIST_TAX_NOT_IN_FORCE');

  // Explicit approved configuration is accepted and exposes the effective date/reference.
  const approved = resolveTouristTaxRateForStayDate({
    stars: 0,
    businessDate: '2026-06-15',
    approvedRateMinorPerAdultNight: 7_500,
    approvalReference: 'HOTEL-APPROVAL-2026-01',
  });
  assert.equal(approved.ok, true);
  if (approved.ok) {
    assert.equal(approved.rateMinorPerAdultNight, 7_500);
    assert.equal(approved.source, 'HOTEL_CONFIGURATION_APPROVED');
    assert.equal(approved.effectiveFrom, '2026-06-15');
    assert.equal(approved.approvalReference, 'HOTEL-APPROVAL-2026-01');
  }

  // Explicit zero is a valid "not subject" configuration for an unclassified property.
  const notSubject = resolveTouristTaxRateForStayDate({ stars: 0, businessDate: '2026-06-15', approvedRateMinorPerAdultNight: 0 });
  assert.equal(notSubject.ok, true);
  if (notSubject.ok) {
    assert.equal(notSubject.rateMinorPerAdultNight, 0);
    assert.equal(notSubject.source, 'HOTEL_CONFIGURATION');
  }

  // Invalid star/date/rate fail closed.
  const badStars = resolveTouristTaxRateForStayDate({ stars: 6, businessDate: '2026-06-15' });
  assert.equal(badStars.ok, false);
  if (!badStars.ok) assert.equal(badStars.reason, 'INVALID_STAR_RATING');
  const badDate = resolveTouristTaxRateForStayDate({ stars: 3, businessDate: '2026-02-30' });
  assert.equal(badDate.ok, false);
  if (!badDate.ok) assert.equal(badDate.reason, 'INVALID_DATE');
  const badRate = resolveTouristTaxRateForStayDate({
    stars: 0,
    businessDate: '2026-06-15',
    approvedRateMinorPerAdultNight: -1,
  });
  assert.equal(badRate.ok, false);
  if (!badRate.ok) assert.equal(badRate.reason, 'INVALID_RATE');
});

test('FIN-015: subjection resolution respects day-use, nights and explicit eligibility flags', () => {
  assert.deepEqual(resolveTouristTaxSubjection({ isDayUse: true, nights: 1 }), {
    subjectToTax: false,
    exemptionBasis: 'EXEMPTION_DAY_USE',
  });
  assert.deepEqual(resolveTouristTaxSubjection({ nights: 0 }), {
    subjectToTax: false,
    exemptionBasis: 'EXEMPTION_NO_NIGHTS',
  });
  assert.deepEqual(resolveTouristTaxSubjection({ subjectToTax: false, nights: 1 }), {
    subjectToTax: false,
    exemptionBasis: 'EXEMPTION_EXPLICIT_FLAG',
  });
  assert.deepEqual(resolveTouristTaxSubjection({ guestEligibleForTax: false, nights: 1 }), {
    subjectToTax: false,
    exemptionBasis: 'EXEMPTION_GUEST_NOT_ELIGIBLE',
  });
  assert.deepEqual(resolveTouristTaxSubjection({ nights: 1 }), {
    subjectToTax: true,
    exemptionBasis: null,
  });
});
