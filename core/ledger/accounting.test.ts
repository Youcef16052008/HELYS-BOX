import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBalanceMinor,
  computeLedgerEntryHash,
  computeTaxMinor,
  evaluateReceptionSecurityGate,
  hashManagerPin,
  renderInvoicePdfBuffer,
  resolveTargetWindowNo,
  verifyManagerPin,
} from './accounting.ts';

test('computeLedgerEntryHash is deterministic and detects 1-centime tampering', () => {
  const base = {
    chainSeq: 1,
    prevHash: null,
    businessDate: '2026-06-15',
    folioWindowId: 1,
    transactionCodeId: 1,
    agentUserId: 1,
    counterpartyProfileId: 1,
    entryType: 'POSTING' as const,
    amountMinor: 1_200_000,
    quantity: 1,
    reference: 'RM-101',
  };
  const h1 = computeLedgerEntryHash(base);
  assert.equal(h1.length, 64);
  assert.equal(h1, computeLedgerEntryHash(base));
  assert.notEqual(h1, computeLedgerEntryHash({ ...base, amountMinor: 1_200_001 }));
});

test('hashManagerPin uses salted scrypt and verifyManagerPin checks in constant time', () => {
  const hashA = hashManagerPin('849201');
  const hashB = hashManagerPin('849201');
  assert.ok(hashA.startsWith('scrypt$'));
  assert.notEqual(hashA, hashB); // unique random salt per hash
  assert.equal(verifyManagerPin('849201', hashA), true);
  assert.equal(verifyManagerPin('000000', hashA), false);
  assert.equal(verifyManagerPin('', hashA), false);
  assert.throws(() => hashManagerPin('123'), /INVALID_MANAGER_PIN/);
});

test('resolveTargetWindowNo routes matching transaction codes to Window 2 when active', () => {
  const rules = [
    {
      id: 1,
      reservationId: 10,
      transactionCodeId: 1,
      targetWindowNo: 2 as const,
      startDate: '2026-06-15',
      endDate: '2026-06-17',
    },
  ];
  assert.equal(
    resolveTargetWindowNo({
      routingRules: rules,
      transactionCodeId: 1,
      businessDate: '2026-06-16',
      hasWindow2: true,
    }),
    2
  );
  // Outside date range -> Window 1
  assert.equal(
    resolveTargetWindowNo({
      routingRules: rules,
      transactionCodeId: 1,
      businessDate: '2026-06-18',
      hasWindow2: true,
    }),
    1
  );
  // Non-routed code -> Window 1
  assert.equal(
    resolveTargetWindowNo({
      routingRules: rules,
      transactionCodeId: 9,
      businessDate: '2026-06-16',
      hasWindow2: true,
    }),
    1
  );
  // Explicit Window 2 when Window 2 missing -> throws
  assert.throws(
    () =>
      resolveTargetWindowNo({
        routingRules: [],
        transactionCodeId: 1,
        businessDate: '2026-06-16',
        hasWindow2: false,
        explicitWindowNo: 2,
      }),
    /FOLIO_WINDOW_2_MISSING/
  );
});

test('computeTaxMinor, computeBalanceMinor, and reception security policy enforce caps and PIN overrides', () => {
  assert.equal(computeTaxMinor(1_000_000, 900), 90_000); // 9% TVA
  assert.equal(computeBalanceMinor([1_000_000, 90_000, -500_000]), 590_000);

  const policy = {
    hasManagerPin: true,
    receptionMaxDiscountPct: 5,
    receptionMaxCashoutMinor: 200_000,
    receptionDailyCashoutLimitMinor: 500_000,
    blindCashierClosing: true,
  };

  // Discount within cap -> ok without PIN
  assert.equal(
    evaluateReceptionSecurityGate({
      role: 'RECEPTION',
      policy,
      discountPct: 5,
      managerPinVerified: false,
    }).requiresOverrideNotification,
    false
  );

  // Discount above cap without PIN -> blocked
  assert.throws(
    () =>
      evaluateReceptionSecurityGate({
        role: 'RECEPTION',
        policy,
        discountPct: 15,
        managerPinVerified: false,
      }),
    /MANAGER_PIN_REQUIRED/
  );

  // Discount above cap WITH valid PIN -> allowed + flags notification
  assert.equal(
    evaluateReceptionSecurityGate({
      role: 'RECEPTION',
      policy,
      discountPct: 15,
      managerPinVerified: true,
    }).requiresOverrideNotification,
    true
  );

  // Cashout exceeding daily cap without PIN -> blocked
  assert.throws(
    () =>
      evaluateReceptionSecurityGate({
        role: 'RECEPTION',
        policy,
        cashoutMinor: 150_000,
        todayCashoutMinor: 400_000,
        managerPinVerified: false,
      }),
    /MANAGER_PIN_REQUIRED/
  );
});

test('renderInvoicePdfBuffer outputs a valid PDF 1.4 document containing invoice details', () => {
  const pdf = renderInvoicePdfBuffer({
    invoiceNo: 'INV-2026-000001',
    hotelName: 'Helys Grand Alger',
    currencyCode: 'DZD',
    businessDate: '2026-06-15',
    confirmationNo: 'HLY-20260615-ABC',
    windowNo: 1,
    payerName: 'Amine Mansouri',
    payerTaxId: null,
    lines: [
      { date: '2026-06-15', code: 'ROOM', label: 'Nuitee Standard', quantity: 1, amountMinor: 1_200_000 },
      { date: '2026-06-15', code: 'CASH', label: 'Reglement Especes', quantity: 1, amountMinor: -1_200_000 },
    ],
    totalChargesMinor: 1_200_000,
    totalPaymentsMinor: -1_200_000,
    balanceMinor: 0,
  });

  const text = pdf.toString('utf8');
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.includes('INV-2026-000001'));
  assert.ok(text.includes('12000.00 DZD'));
  assert.ok(text.includes('Arretee la presente facture a la somme de : Douze mille dinars'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
});


test('LOG-01: le calcul de taxe est symétrique pour les montants négatifs', () => {
  assert.equal(computeTaxMinor(-250, 900), -23); // +250 -> 23, -250 -> -23 (plus de résidu)
  assert.equal(computeTaxMinor(-1, 900), 0);
  assert.equal(Object.is(computeTaxMinor(-1, 900), -0), false);
  assert.equal(computeTaxMinor(250, 900), 23);
});

test('LOG-03: la porte réception refuse les valeurs invalides et ne saute pas la caisse', () => {
  const policy = {
    hasManagerPin: true,
    receptionMaxDiscountPct: 5,
    receptionMaxCashoutMinor: 200_000,
    receptionDailyCashoutLimitMinor: 500_000,
    blindCashierClosing: true,
  };
  const gate = (p: Record<string, unknown>) =>
    evaluateReceptionSecurityGate({ role: 'RECEPTION', policy, managerPinVerified: false, ...p });

  assert.throws(() => gate({ discountPct: Number.NaN }), /INVALID_DISCOUNT_PCT/);
  assert.throws(() => gate({ discountPct: -1 }), /INVALID_DISCOUNT_PCT/);
  assert.throws(() => gate({ discountPct: 101 }), /INVALID_DISCOUNT_PCT/);
  assert.throws(() => gate({ cashoutMinor: -1 }), /INVALID_CASHOUT_MINOR/);
  assert.throws(() => gate({ cashoutMinor: 100_000 }), /INVALID_TODAY_CASHOUT_MINOR/);
  assert.throws(() => gate({ cashoutMinor: Number.NaN }), /INVALID_CASHOUT_MINOR/);
  assert.throws(
    () => evaluateReceptionSecurityGate({ role: 'HOUSEKEEPING', policy, discountPct: 1, managerPinVerified: false }),
    /FORBIDDEN_RECEPTION_GATE/
  );

  // Remise ET sortie de caisse dépassent : un PIN ne doit valider que les deux ensemble.
  const combined = evaluateReceptionSecurityGate({
    role: 'RECEPTION',
    policy,
    discountPct: 15,
    cashoutMinor: 150_000,
    todayCashoutMinor: 400_000,
    managerPinVerified: true,
  });
  assert.equal(combined.requiresOverrideNotification, true);
  assert.match(combined.overrideReason ?? '', /Remise/);
  assert.match(combined.overrideReason ?? '', /Sortie caisse/);

  assert.throws(
    () =>
      evaluateReceptionSecurityGate({
        role: 'RECEPTION',
        policy,
        discountPct: 15,
        cashoutMinor: 150_000,
        todayCashoutMinor: 400_000,
        managerPinVerified: false,
      }),
    /MANAGER_PIN_REQUIRED/
  );

  // Une remise dans les limites ne doit pas masquer une sortie de caisse excessive.
  assert.throws(
    () =>
      evaluateReceptionSecurityGate({
        role: 'RECEPTION',
        policy,
        discountPct: 2,
        cashoutMinor: 150_000,
        todayCashoutMinor: 400_000,
        managerPinVerified: false,
      }),
    /MANAGER_PIN_REQUIRED/
  );
});
