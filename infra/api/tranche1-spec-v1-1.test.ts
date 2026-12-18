import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createCoreV2ApiRouter } from './core-v2-app.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';

async function loginAs(baseUrl: string, username: string, password = 'helys2026'): Promise<string> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200);
  const json = (await res.json()) as { token: string };
  return json.token;
}

test('Tranche 1 Spec v1.1: DZ fiscality (REEL vs IFU, R4 payment_reference, stamp duty, doc_sequences, SHA-256 invoices & immutability)', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const app = express();
  app.use(express.json());
  app.use('/api/v2', createCoreV2ApiRouter(db, { sessionSecret: 'tranche1-fiscal-secret' }));

  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;

  try {
    const recToken = await loginAs(baseUrl, 'reception');
    const mgrToken = await loginAs(baseUrl, 'manager');
    const recHeaders = { 'content-type': 'application/json', authorization: `Bearer ${recToken}` };
    const mgrHeaders = { 'content-type': 'application/json', authorization: `Bearer ${mgrToken}` };

    // 1. Default reception_max_discount_pct = 0 blocks even 1% discount without Manager PIN
    const blockedDiscount = await fetch(`${baseUrl}/folios/1/charges`, {
      method: 'POST',
      headers: recHeaders,
      body: JSON.stringify({ transactionCodeId: 4, amountMinor: 100_000, discountPct: 1 }),
    });
    assert.equal(blockedDiscount.status, 403);

    // Valid Manager PIN authorizes override and REEL auto-posts TVA19 (19%)
    const okDiscount = await fetch(`${baseUrl}/folios/1/charges`, {
      method: 'POST',
      headers: recHeaders,
      body: JSON.stringify({
        transactionCodeId: 4, // REST (1900 bps)
        amountMinor: 100_000,
        discountPct: 10,
        managerPin: '4829',
      }),
    });
    assert.equal(okDiscount.status, 201);
    const okJson = (await okDiscount.json()) as { amountMinor: number; taxAmountMinor: number; taxEntryId: number };
    assert.equal(okJson.amountMinor, 90_000);
    assert.equal(okJson.taxAmountMinor, 17_100); // 19% of 90,000
    assert.ok(okJson.taxEntryId > 0);

    // 2. R4: CHEQUE (tx 12) & BANK_TRANSFER (tx 13) blocked without payment_reference
    const chequeNoRef = await fetch(`${baseUrl}/folios/1/payments`, {
      method: 'POST',
      headers: recHeaders,
      body: JSON.stringify({ transactionCodeId: 12, entryType: 'PAYMENT', amountMinor: 50_000, reference: '' }),
    });
    assert.equal(chequeNoRef.status, 400);
    const chequeErr = (await chequeNoRef.json()) as { error: string };
    assert.equal(chequeErr.error, 'PAYMENT_REFERENCE_REQUIRED');

    const wireNoRef = await fetch(`${baseUrl}/folios/1/payments`, {
      method: 'POST',
      headers: recHeaders,
      body: JSON.stringify({ transactionCodeId: 13, entryType: 'PAYMENT', amountMinor: 50_000 }),
    });
    assert.equal(wireNoRef.status, 400);

    const chequeOk = await fetch(`${baseUrl}/folios/1/payments`, {
      method: 'POST',
      headers: recHeaders,
      body: JSON.stringify({
        transactionCodeId: 12,
        entryType: 'PAYMENT',
        amountMinor: 50_000,
        reference: 'CHQ-BNA-2026-4412',
      }),
    });
    assert.equal(chequeOk.status, 201);

    // 3. DZ Stamp Duty on cash payment (20,000 DA = 2,000,000 minor -> 1% = 20,000 minor)
    const cashWithStamp = await fetch(`${baseUrl}/folios/1/payments`, {
      method: 'POST',
      headers: recHeaders,
      body: JSON.stringify({
        transactionCodeId: 6,
        entryType: 'PAYMENT',
        amountMinor: 2_000_000,
        applyStampDuty: true,
        reference: 'CASH-TIMBRE-01',
      }),
    });
    assert.equal(cashWithStamp.status, 201);
    const stampJson = (await cashWithStamp.json()) as { stampDutyMinor: number; stampDutyEntryId: number };
    assert.equal(stampJson.stampDutyMinor, 20_000);
    assert.ok(stampJson.stampDutyEntryId > 0);

    // 4. Continuous doc_sequences (INV-2026-000001, INV-2026-000002, CN-2026-000001) + SHA-256 chain
    const folioRes = await fetch(`${baseUrl}/folios/1`, { headers: mgrHeaders });
    const folioJson = (await folioRes.json()) as { windows: Array<{ id: number; windowNo: number }> };
    const win1Id = folioJson.windows.find((w) => w.windowNo === 1)!.id;

    const inv1 = await fetch(`${baseUrl}/invoices`, {
      method: 'POST',
      headers: mgrHeaders,
      body: JSON.stringify({ folioWindowId: win1Id }),
    });
    assert.equal(inv1.status, 201);
    const inv1Json = (await inv1.json()) as {
      id: number;
      invoiceNo: string;
      prevHash: string;
      docHash: string;
      snapshot: { fiscal: { taxRegime: string; vat19Minor: number; stampDutyMinor: number; legalMention: string } };
    };
    assert.equal(inv1Json.invoiceNo, 'INV-2026-000001');
    assert.equal(inv1Json.prevHash, 'GENESIS');
    assert.equal(inv1Json.docHash.length, 64);
    assert.equal(inv1Json.snapshot.fiscal.taxRegime, 'REEL');
    assert.ok(inv1Json.snapshot.fiscal.vat19Minor > 0);
    assert.equal(inv1Json.snapshot.fiscal.stampDutyMinor, 20_000);

    const cn1 = await fetch(`${baseUrl}/invoices`, {
      method: 'POST',
      headers: mgrHeaders,
      body: JSON.stringify({ folioWindowId: win1Id, docType: 'CN', originInvoiceId: inv1Json.id }),
    });
    assert.equal(cn1.status, 201);
    const cn1Json = (await cn1.json()) as { invoiceNo: string; prevHash: string; docHash: string };
    assert.equal(cn1Json.invoiceNo, 'CN-2026-000001');
    assert.equal(cn1Json.prevHash, inv1Json.docHash);

    const chainRes = await fetch(`${baseUrl}/invoices/chain/verify`, { headers: mgrHeaders });
    assert.equal(chainRes.status, 200);
    const chainJson = (await chainRes.json()) as { valid: boolean; checkedCount: number };
    assert.equal(chainJson.valid, true);
    assert.equal(chainJson.checkedCount, 2);

    // 5. SQLite triggers enforce immutability on invoices and audit_logs
    assert.throws(
      () => db.prepare(`UPDATE invoices SET total_minor = 0 WHERE id = ?`).run(inv1Json.id),
      /INVOICE_IMMUTABLE/
    );
    assert.throws(
      () => db.prepare(`DELETE FROM invoices WHERE id = ?`).run(inv1Json.id),
      /INVOICE_IMMUTABLE/
    );
    assert.throws(
      () => db.prepare(`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = 1`).run(),
      /AUDIT_LOG_IMMUTABLE/
    );
    assert.throws(
      () => db.prepare(`DELETE FROM audit_logs WHERE id = 1`).run(),
      /AUDIT_LOG_IMMUTABLE/
    );

    // 6. Switch property 1 to IFU -> subsequent charge posts 0% VAT and invoice shows IFU legal mention
    db.prepare(`UPDATE properties SET tax_regime = 'IFU' WHERE id = 1`).run();
    const ifuPost = await fetch(`${baseUrl}/folios/2/charges`, {
      method: 'POST',
      headers: mgrHeaders,
      body: JSON.stringify({ transactionCodeId: 4, amountMinor: 100_000 }),
    });
    assert.equal(ifuPost.status, 201);
    const ifuPostJson = (await ifuPost.json()) as { taxAmountMinor: number; taxEntryId: number | null };
    assert.equal(ifuPostJson.taxAmountMinor, 0);
    assert.equal(ifuPostJson.taxEntryId, null);

    const folio2 = (await (await fetch(`${baseUrl}/folios/2`, { headers: mgrHeaders })).json()) as {
      windows: Array<{ id: number }>;
    };
    const invIfu = (await (
      await fetch(`${baseUrl}/invoices`, {
        method: 'POST',
        headers: mgrHeaders,
        body: JSON.stringify({ folioWindowId: folio2.windows[0].id }),
      })
    ).json()) as { invoiceNo: string; snapshot: { fiscal: { taxRegime: string; legalMention: string } } };
    assert.equal(invIfu.invoiceNo, 'INV-2026-000002');
    assert.equal(invIfu.snapshot.fiscal.taxRegime, 'IFU');
    assert.match(invIfu.snapshot.fiscal.legalMention, /IFU/);
  } finally {
    server.close();
    db.close();
  }
});

test('Tranche 1 Spec v1.1: Multi-property strict isolation & R7 physical housekeeping counter-checks (SLEEP/SKIP/PERSONS)', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const app = express();
  app.use(express.json());
  app.use('/api/v2', createCoreV2ApiRouter(db, { sessionSecret: 'tranche1-multi-secret' }));

  // Create Property 2 (Oran) with its own room type, room, and rate plan; authorize ONLY manager (user 1), NOT reception (user 2)
  db.prepare(`UPDATE organizations SET mode = 'MULTI' WHERE id = 1`).run();
  const p2Res = db
    .prepare(
      `INSERT INTO properties (organization_id, code, name, property_type, star_rating, wilaya, city, current_business_date, tax_regime)
       VALUES (1, 'HTL-ORN-2', 'Hôtel Corniche Oran', 'RESORT', 5, '31 - Oran', 'Oran', '2026-06-20', 'REEL')`
    )
    .run();
  const prop2Id = Number(p2Res.lastInsertRowid);
  db.prepare(`INSERT INTO user_properties (user_id, property_id, role) VALUES (1, ?, 'MANAGER')`).run(prop2Id);

  const rt2 = Number(
    db
      .prepare(`INSERT INTO room_types (property_id, code, name, base_rate_minor) VALUES (?, 'STD', 'Standard Oran', 1500000)`)
      .run(prop2Id).lastInsertRowid
  );
  const rm2 = Number(
    db
      .prepare(`INSERT INTO rooms (property_id, room_number, room_type_id, floor, hk_status, fo_status) VALUES (?, '501', ?, '5', 'INSPECTED', 'VACANT')`)
      .run(prop2Id, rt2).lastInsertRowid
  );
  const rp2 = Number(
    db
      .prepare(`INSERT INTO rate_plans (property_id, code, name) VALUES (?, 'BAR', 'Flexible Oran')`)
      .run(prop2Id).lastInsertRowid
  );

  // Create & check-in reservation strictly in Property 2 (business date 2026-06-20)
  const resP2 = createReservation(db, {
    propertyId: prop2Id,
    guestProfileId: 1,
    arrivalDate: '2026-06-20',
    departureDate: '2026-06-22',
    adults: 2,
    roomTypeId: rt2,
    ratePlanId: rp2,
    paymentMethod: 'CHEQUE',
    createdByUserId: 1,
  });
  checkInReservation(db, { reservationId: resP2.id, roomId: rm2, actorUserId: 1 });

  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;

  try {
    const mgrToken = await loginAs(baseUrl, 'manager');
    const recToken = await loginAs(baseUrl, 'reception');
    const hkToken = await loginAs(baseUrl, 'housekeeping');
    const mgrHeaders = { 'content-type': 'application/json', authorization: `Bearer ${mgrToken}` };
    const recHeaders = { 'content-type': 'application/json', authorization: `Bearer ${recToken}` };
    const hkHeaders = { 'content-type': 'application/json', authorization: `Bearer ${hkToken}` };

    // 1. Reception (not linked to prop2Id) gets 403 when querying Property 2
    const forbiddenBoard = await fetch(`${baseUrl}/housekeeping/board?propertyId=${prop2Id}`, {
      headers: recHeaders,
    });
    assert.equal(forbiddenBoard.status, 403);

    // 2. Manager sees strictly isolated boards (10 rooms in P1, 1 room '501' in P2)
    const p1Board = (await (await fetch(`${baseUrl}/housekeeping/board?propertyId=1`, { headers: mgrHeaders })).json()) as {
      rooms: Array<{ roomNumber: string }>;
    };
    const p2Board = (await (await fetch(`${baseUrl}/housekeeping/board?propertyId=${prop2Id}`, { headers: mgrHeaders })).json()) as {
      rooms: Array<{ roomNumber: string }>;
    };
    assert.equal(p1Board.rooms.length, 10);
    assert.equal(p2Board.rooms.length, 1);
    assert.equal(p2Board.rooms[0].roomNumber, '501');

    // 3. R7 Physical counter-checks in Property 1:
    // - Room 101 is VACANT -> HK reports OCCUPIED (2 pers) => SLEEP (CRITICAL)
    // - Room 201 is OCCUPIED (1 adult) -> HK reports VACANT => SKIP (CRITICAL)
    // - Room 301 is OCCUPIED (2 adults) -> HK reports OCCUPIED (4 pers) => PERSONS (WARNING)
    const sleepRes = await fetch(`${baseUrl}/housekeeping/rooms/101/physical-check`, {
      method: 'POST',
      headers: hkHeaders,
      body: JSON.stringify({ reportedOccupancy: 'OCCUPIED', reportedPersons: 2 }),
    });
    assert.equal(sleepRes.status, 200);
    const sleepJson = (await sleepRes.json()) as { discrepancy: { discrepancyType: string }; notificationId: number };
    assert.equal(sleepJson.discrepancy.discrepancyType, 'SLEEP');
    assert.ok(sleepJson.notificationId > 0);

    const skipRes = await fetch(`${baseUrl}/housekeeping/rooms/201/physical-check`, {
      method: 'POST',
      headers: hkHeaders,
      body: JSON.stringify({ reportedOccupancy: 'VACANT' }),
    });
    assert.equal(skipRes.status, 200);
    assert.equal(((await skipRes.json()) as { discrepancy: { discrepancyType: string } }).discrepancy.discrepancyType, 'SKIP');

    const personsRes = await fetch(`${baseUrl}/housekeeping/rooms/301/physical-check`, {
      method: 'POST',
      headers: hkHeaders,
      body: JSON.stringify({ reportedOccupancy: 'OCCUPIED', reportedPersons: 4 }),
    });
    assert.equal(personsRes.status, 200);
    assert.equal(((await personsRes.json()) as { discrepancy: { discrepancyType: string } }).discrepancy.discrepancyType, 'PERSONS');

    // 4. Discrepancies endpoint lists all 3 for Property 1 and 0 for Property 2
    const d1 = (await (await fetch(`${baseUrl}/housekeeping/discrepancies?propertyId=1`, { headers: mgrHeaders })).json()) as {
      discrepancies: Array<{ discrepancyType: string }>;
    };
    const d2 = (await (await fetch(`${baseUrl}/housekeeping/discrepancies?propertyId=${prop2Id}`, { headers: mgrHeaders })).json()) as {
      discrepancies: Array<{ discrepancyType: string }>;
    };
    assert.equal(d1.discrepancies.length, 3);
    assert.equal(d2.discrepancies.length, 0);

    // 5. Night Audit precheck on Property 1 surfaces R7_ROOM_DISCREPANCIES warning (and keeps Property 2 independent!)
    const pre1 = (await (await fetch(`${baseUrl}/night-audit/precheck?propertyId=1`, { headers: mgrHeaders })).json()) as {
      businessDate: string;
      roomDiscrepancies: unknown[];
      warnings: string[];
    };
    assert.equal(pre1.businessDate, '2026-06-15');
    assert.equal(pre1.roomDiscrepancies.length, 3);
    assert.ok(pre1.warnings.some((w) => w.includes('R7_ROOM_DISCREPANCIES')));

    const pre2 = (await (await fetch(`${baseUrl}/night-audit/precheck?propertyId=${prop2Id}`, { headers: mgrHeaders })).json()) as {
      businessDate: string;
      roomDiscrepancies: unknown[];
    };
    assert.equal(pre2.businessDate, '2026-06-20');
    assert.equal(pre2.roomDiscrepancies.length, 0);

    // 6. Dashboard summary reflects skipSleepDiscrepancies = 3 on Property 1
    const dash = (await (await fetch(`${baseUrl}/dashboard/summary?propertyId=1`, { headers: mgrHeaders })).json()) as {
      operationsLive: { alerts: { skipSleepDiscrepancies: number } };
    };
    assert.equal(dash.operationsLive.alerts.skipSleepDiscrepancies, 3);
  } finally {
    server.close();
    db.close();
  }
});
