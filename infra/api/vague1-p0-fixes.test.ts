import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { PDFDocument } from 'pdf-lib';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createHelysApiBundle } from './core-v2-app.ts';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import { renderInvoicePdfUnicode, renderPoliceFormPdfUnicode } from '../../core/pdf/unicode-pdf.ts';

async function startTestServer() {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const app = express();
  app.use(express.json());
  const { v2Router } = createHelysApiBundle(db, { sessionSecret: 'vague1-p0-test-secret-32-chars-min' });
  app.use('/api/v2', v2Router);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2`;
  return { db, server, baseUrl };
}

async function login(baseUrl: string, username: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200);
  const json = (await res.json()) as { token: string };
  return json.token;
}

test('P0-1: isolation multi-hotels par utilisateur, mode MULTI sans hotels fictifs, et verrou properties.current_business_date', async () => {
  const { db, server, baseUrl } = await startTestServer();
  try {
    db.prepare(
      `INSERT INTO properties (id, organization_id, code, name, property_type, wilaya, city, star_rating, currency_code, vat_accommodation_bps, vat_fb_bps, tourist_tax_minor, current_business_date, is_active)
       VALUES (2, 1, 'HTL-2', 'Hotel Deux', 'URBAN_BUSINESS', '31 - Oran', 'Oran', 4, 'DZD', 900, 1900, 50000, '2026-06-15', 1)`
    ).run();
    db.prepare(
      `INSERT INTO users (id, username, password_hash, full_name, role, is_active)
       VALUES (20, 'mgr2', ?, 'Manager 2', 'MANAGER', 1)`
    ).run(hashManagerPin('ManagerPass2026!'));
    const mgr1Id = (db.prepare(`SELECT id FROM users WHERE username = 'manager'`).get() as { id: number }).id;
    db.prepare(
      `INSERT OR IGNORE INTO user_properties (user_id, property_id, role)
       VALUES (?, 1, 'MANAGER'), (?, 2, 'MANAGER'), (20, 1, 'MANAGER'), (20, 2, 'MANAGER')`
    ).run(mgr1Id, mgr1Id);

    const tokenA = await login(baseUrl, 'manager', 'helys2026');
    const tokenB = await login(baseUrl, 'mgr2', 'ManagerPass2026!');

    // Mode MULTI hors NODE_ENV=test ne doit injecter aucun hotel fictif
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const multiRes = await fetch(`${baseUrl}/core/organization-mode`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ structureMode: 'MULTI' }),
      });
      assert.equal(multiRes.status, 200);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
    const fakeCount = (
      db.prepare(`SELECT COUNT(*) AS n FROM properties WHERE code IN ('HTL-ORN', 'HTL-ALG2')`).get() as { n: number }
    ).n;
    assert.equal(fakeCount, 0);

    const selA = await fetch(`${baseUrl}/core/properties/select`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ propertyId: 2 }),
    });
    assert.equal(selA.status, 200);

    const propsA = (await (await fetch(`${baseUrl}/core/properties`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })).json()) as { activePropertyId: number };
    const propsB = (await (await fetch(`${baseUrl}/core/properties`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    })).json()) as { activePropertyId: number };

    assert.equal(propsA.activePropertyId, 2);
    assert.equal(propsB.activePropertyId, 1, 'B doit rester sur hotel 1 quand A bascule sur hotel 2');

    // Trigger properties.current_business_date bloque UPDATE direct
    assert.throws(
      () => db.prepare(`UPDATE properties SET current_business_date = '2026-06-16' WHERE id = 2`).run(),
      /BUSINESS_DATE_LOCKED/
    );
  } finally {
    server.close();
    db.close();
  }
});

test('P0-2: POST /auth/logout revoque immediatement le token precedent (401)', async () => {
  const { db, server, baseUrl } = await startTestServer();
  try {
    const token = await login(baseUrl, 'manager', 'helys2026');
    const okRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(okRes.status, 200);

    const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(afterLogout.status, 401);
  } finally {
    server.close();
    db.close();
  }
});

test('P0-3: prolongation (bloquee si OOO) et depart anticipe (nuits COMPLETED intactes)', async () => {
  const { db, server, baseUrl } = await startTestServer();
  try {
    const token = await login(baseUrl, 'manager', 'helys2026');
    const room = db.prepare(`SELECT id, room_type_id FROM rooms WHERE hk_status = 'CLEAN' LIMIT 1`).get() as {
      id: number;
      room_type_id: number;
    };
    // Walk-in 3 nuits (15 -> 18)
    const walkRes = await fetch(`${baseUrl}/walk-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': 'walk-dates-1',
      },
      body: JSON.stringify({
        newGuest: { lastName: 'Khelifi', firstName: 'Sami' },
        departureDate: '2026-06-18',
        adults: 1,
        roomTypeId: room.room_type_id,
        roomId: room.id,
        ratePlanId: 1,
        paymentMethod: 'CASH',
      }),
    });
    assert.equal(walkRes.status, 201);
    const { reservationId } = (await walkRes.json()) as { reservationId: number };

    // Prolongation 18 -> 19 OK
    const extOk = await fetch(`${baseUrl}/inventory/reservations/${reservationId}/dates`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': 'ext-ok-1',
      },
      body: JSON.stringify({ newDepartureDate: '2026-06-19' }),
    });
    if (extOk.status !== 200) {
      assert.fail(`extOk ${extOk.status}: ${await extOk.text()}`);
    }

    // Bloc OOO le 2026-06-19 sur la chambre -> prolongation 19 -> 20 bloquee (409)
    db.prepare(
      `INSERT INTO room_blocks_ooo (property_id, room_id, block_type, start_date, end_date, reason, created_by)
       VALUES (1, ?, 'OOO', '2026-06-19', '2026-06-20', 'Plomberie', 1)`
    ).run(room.id);
    const extBlocked = await fetch(`${baseUrl}/inventory/reservations/${reservationId}/dates`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': 'ext-ooo-1',
      },
      body: JSON.stringify({ newDepartureDate: '2026-06-20' }),
    });
    assert.equal(extBlocked.status, 409);

    // Marquer la premiere nuit (2026-06-15) comme COMPLETED puis depart anticipe 19 -> 17
    db.prepare(`UPDATE reservation_nights SET status = 'COMPLETED' WHERE reservation_id = ? AND stay_date = '2026-06-15'`).run(
      reservationId
    );
    const earlyRes = await fetch(`${baseUrl}/inventory/reservations/${reservationId}/dates`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': 'early-ok-1',
      },
      body: JSON.stringify({ newDepartureDate: '2026-06-17' }),
    });
    assert.equal(earlyRes.status, 200);

    const completedCount = (
      db.prepare(`SELECT COUNT(*) AS n FROM reservation_nights WHERE reservation_id = ? AND status = 'COMPLETED'`).get(
        reservationId
      ) as { n: number }
    ).n;
    const cancelledCount = (
      db.prepare(`SELECT COUNT(*) AS n FROM reservation_nights WHERE reservation_id = ? AND status = 'CANCELLED'`).get(
        reservationId
      ) as { n: number }
    ).n;
    assert.equal(completedCount, 1);
    assert.equal(cancelledCount, 2);
  } finally {
    server.close();
    db.close();
  }
});

test('P0-4 & P0-5: Walk-in 2 adultes (taxe de sejour), remboursement plafond, transfert F1<->F2, historique factures & CN', async () => {
  const { db, server, baseUrl } = await startTestServer();
  try {
    db.prepare(`UPDATE properties SET tourist_tax_minor = 50000 WHERE id = 1`).run();
    const adminToken = await login(baseUrl, 'manager', 'helys2026');

    // Creer un compte RECEPTION et ouvrir sa caisse
    db.prepare(
      `INSERT INTO users (id, username, password_hash, full_name, role, is_active)
       VALUES (30, 'rec1', ?, 'Reception 1', 'RECEPTION', 1)`
    ).run(hashManagerPin('RecPass2026!'));
    db.prepare(`INSERT OR IGNORE INTO user_properties (user_id, property_id, role) VALUES (30, 1, 'RECEPTION')`).run();
    const recToken = await login(baseUrl, 'rec1', 'RecPass2026!');

    await fetch(`${baseUrl}/cashier/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({ openingFloatMinor: 1_000_000 }),
    });

    // Walk-in 2 adultes avec societe (Window 2)
    db.prepare(
      `INSERT INTO profiles (id, profile_type, last_name, tax_id, ar_account_no, direct_bill_enabled)
       VALUES (50, 'COMPANY', 'Sonatrach', '000016001234567', 'AR-50', 1)`
    ).run();
    const room = db.prepare(`SELECT id, room_type_id FROM rooms WHERE hk_status = 'CLEAN' LIMIT 1`).get() as {
      id: number;
      room_type_id: number;
    };
    const walkRes = await fetch(`${baseUrl}/walk-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${recToken}`,
        'Idempotency-Key': 'walk-2adults',
      },
      body: JSON.stringify({
        newGuest: { lastName: 'Mansouri', firstName: 'Karim' },
        companyProfileId: 50,
        departureDate: '2026-06-16',
        adults: 2,
        children: 1,
        roomTypeId: room.room_type_id,
        roomId: room.id,
        ratePlanId: 1,
        paymentMethod: 'CASH',
      }),
    });
    assert.equal(walkRes.status, 201);
    const { reservationId } = (await walkRes.json()) as { reservationId: number };

    const postStay = await fetch(`${baseUrl}/folios/${reservationId}/post-stay-charges`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${recToken}`,
        'Idempotency-Key': 'post-stay-2adults',
      },
      body: JSON.stringify({}),
    });
    assert.equal(postStay.status, 200);
    const stayJson = (await postStay.json()) as { touristTaxMinor: number };
    assert.equal(stayJson.touristTaxMinor, 100_000, '2 adultes * 500 DA = 1000 DA (100000 minor)');

    // Transfert F1 -> F2 d'une prestation ROOM
    const folioRes = (await (await fetch(`${baseUrl}/folios/${reservationId}`, {
      headers: { Authorization: `Bearer ${recToken}` },
    })).json()) as { windows: Array<{ id: number; windowNo: 1 | 2; entries: Array<{ id: number; transactionCode: string }> }> };
    const win1 = folioRes.windows.find((w) => w.windowNo === 1)!;
    const roomEntry = win1.entries.find((e) => e.transactionCode === 'ROOM')!;

    const xferRes = await fetch(`${baseUrl}/entries/${roomEntry.id}/transfer-window`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${recToken}`,
        'Idempotency-Key': 'xfer-f1-f2',
      },
      body: JSON.stringify({ targetWindowNo: 2 }),
    });
    assert.equal(xferRes.status, 201);

    // Configurer managerPin = '1234' pour le test de remboursement
    await fetch(`${baseUrl}/security-policy`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ managerPin: '1234', receptionMaxCashoutMinor: 200_000, receptionDailyCashoutLimitMinor: 300_000 }),
    });

    // Remboursement isRefund: plafond cashout applique (RECEPTION max 200_000 minor par op, 300_000/jour)
    const cashCode = (db.prepare(`SELECT id FROM transaction_codes WHERE code = 'CASH' LIMIT 1`).get() as { id: number }).id;
    const refOk = await fetch(`${baseUrl}/folios/${reservationId}/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${recToken}`,
        'X-Manager-PIN': '1234',
        'Idempotency-Key': 'refund-ok-1',
      },
      body: JSON.stringify({
        transactionCodeId: cashCode,
        entryType: 'PAYMENT',
        isRefund: true,
        amountMinor: 150_000,
        windowNo: 1,
        isCashMovement: true,
        reference: 'Remboursement trop-percu',
      }),
    });
    assert.equal(refOk.status, 201);

    // Emission facture sur F2 + verification GET /folios/:id/invoices + avoir CN lie
    const win2 = folioRes.windows.find((w) => w.windowNo === 2)!;
    const invRes = await fetch(`${baseUrl}/invoices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'Idempotency-Key': 'inv-f2-1',
      },
      body: JSON.stringify({ folioWindowId: win2.id }),
    });
    assert.equal(invRes.status, 201);
    const invJson = (await invRes.json()) as { id: number };

    const cnRes = await fetch(`${baseUrl}/invoices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'Idempotency-Key': 'cn-f2-1',
      },
      body: JSON.stringify({
        folioWindowId: win2.id,
        docType: 'CN',
        originInvoiceId: invJson.id,
        reasonCode: 'Erreur facturation',
      }),
    });
    assert.equal(cnRes.status, 201);

    const listInv = (await (await fetch(`${baseUrl}/folios/${reservationId}/invoices`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })).json()) as { invoices: Array<{ docType: string; originInvoiceId: number | null }> };
    assert.equal(listInv.invoices.length, 2);
    assert.equal(listInv.invoices[0].docType, 'CN');
    assert.equal(listInv.invoices[0].originInvoiceId, invJson.id);
  } finally {
    server.close();
    db.close();
  }
});

test('P0-6: PDF Facture & Police UTF-8 multipages (accents FR + arabe, 45 lignes -> >= 2 pages)', async () => {
  const manyLines = Array.from({ length: 45 }, (_, i) => ({
    date: '2026-06-15',
    code: 'ROOM',
    label: `Nuitée Hôtel Étoile — Réception #${i + 1} · محمد بن علي`,
    quantity: 1,
    amountMinor: 100_000,
  }));

  const invBuf = await renderInvoicePdfUnicode(
    {
      invoiceNo: 'INV-2026-000099',
      hotelName: 'Hôtel Étoile — Réception',
      currencyCode: 'DZD',
      businessDate: '2026-06-15',
      confirmationNo: 'HLY-20260615-AR',
      windowNo: 1,
      payerName: 'محمد بن علي',
      payerTaxId: null,
      lines: manyLines,
      totalChargesMinor: 4_500_000,
      totalPaymentsMinor: 0,
      balanceMinor: 4_500_000,
    },
    { isDuplicate: true }
  );

  const loadedInv = await PDFDocument.load(invBuf);
  assert.ok(loadedInv.getPageCount() >= 2, `Attendu >= 2 pages, obtenu ${loadedInv.getPageCount()}`);

  const policeBuf = await renderPoliceFormPdfUnicode({
    propertyId: 1,
    reservationId: 1,
    profileId: 1,
    hotelName: 'Hôtel Étoile — Réception',
    hotelCity: 'Alger',
    hotelWilaya: '16 - Alger',
    hotelAddress: 'Rue Didouche Mourad',
    hotelRc: 'RC-16-001',
    confirmationNo: 'HLY-20260615-AR',
    status: 'CHECKED_IN',
    roomNumber: '101',
    roomTypeCode: 'STD',
    adults: 2,
    children: 0,
    arrivalDate: '2026-06-15',
    departureDate: '2026-06-18',
    isComplete: true,
    missingFields: [],
    missingLabels: [],
    guest: {
      lastName: 'محمد',
      firstName: 'بن علي',
      birthDate: '1988-05-12',
      birthPlace: 'الجزائر',
      nationality: 'Algérienne',
      idDocType: 'CNI',
      idDocNumber: '109876543210',
      idIssueDate: '2022-01-10',
      idIssuePlace: 'Alger',
      fatherName: 'Ali',
      motherName: 'Fatima',
      profession: 'Ingenieur',
      address: 'Alger Centre',
      comingFrom: 'Oran',
      goingTo: 'Alger',
      phone: '0550000000',
    },
  });
  const loadedPolice = await PDFDocument.load(policeBuf);
  assert.ok(loadedPolice.getPageCount() >= 1);
  assert.ok(policeBuf.length > 5000);
});
