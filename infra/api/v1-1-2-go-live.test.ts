import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createHelysApiBundle } from './core-v2-app.ts';
import { createReservationGroupAtomic, importGroupRoomingCsv } from '../inventory/group-service.ts';
import { runAtomicNightAudit } from '../night-audit/night-audit-service.ts';
import { listFiscalZSeals } from '../night-audit/fiscal-z-service.ts';

process.env.NODE_ENV = 'test';

async function withServer(
  fn: (baseUrl: string, db: ReturnType<typeof bootstrapCoreV2Database>) => Promise<void>
) {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-12-30', seedMode: 'demo' });
  const passHash = hashManagerPin(process.env.HELYS_SEED_PASSWORD ?? 'helys2026');
  db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, cashier_no)
     VALUES (99, 'admin', ?, 'Admin Test', 'ADMIN', NULL)`
  ).run(passHash);
  db.prepare(`INSERT INTO user_properties (user_id, property_id, role) VALUES (99, 1, 'ADMIN')`).run();

  const app = express();
  app.use(express.json());
  const { v2Router } = createHelysApiBundle(db, {
    sessionSecret: 'v1-1-2-go-live-test-secret-32-chars-min',
  });
  app.use('/api/v2', v2Router);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolveSrv) => {
    const s = app.listen(0, '127.0.0.1', () => resolveSrv(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;
  try {
    await fn(baseUrl, db);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    db.close();
  }
}

async function login(baseUrl: string, username: string): Promise<string> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: process.env.HELYS_SEED_PASSWORD ?? 'helys2026' }),
  });
  assert.equal(res.status, 200, `login failed for ${username}`);
  return ((await res.json()) as { token: string }).token;
}

test('v1.1.2 #1 [P1]: F31 (f31CashierReceipts) === Night Audit === fiscal_z_seals sur AR CASH + timbre', async () => {
  await withServer(async (baseUrl, db) => {
    const managerToken = await login(baseUrl, 'manager');

    // Ouvre une session de caisse pour le manager (id=1 dans le seed demo)
    const openRes = await fetch(`${baseUrl}/cashier/open`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ openingFloatMinor: 0 }),
    });
    assert.equal(openRes.status, 201);

    // Crée une facture Direct Bill société impayée (1 000 000 centimes)
    const comp = db.prepare(`SELECT id FROM profiles WHERE profile_type = 'COMPANY' LIMIT 1`).get() as { id: number };
    const win = db.prepare(`SELECT id FROM folio_windows WHERE window_no = 2 LIMIT 1`).get() as { id: number };
    db.prepare(`UPDATE folio_windows SET payer_profile_id = ? WHERE id = ?`).run(comp.id, win.id);
    const invIns = db
      .prepare(
        `INSERT INTO invoices (property_id, invoice_no, folio_window_id, business_date, total_minor, snapshot_json, issued_by, doc_type, due_date, ar_status)
         VALUES (1, 'FCT-V112-001', ?, '2026-12-30', 1000000, '{}', 1, 'INV', '2027-01-29', 'UNPAID')`
      )
      .run(win.id);
    const invoiceId = Number(invIns.lastInsertRowid);

    // Encaissement AR CASH de 1 000 000 centimes (+ 10 000 timbre)
    const setRes = await fetch(`${baseUrl}/ar/settlements`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceId,
        amountMinor: 1_000_000,
        paymentMethod: 'CASH',
      }),
    });
    assert.equal(setRes.status, 201);
    const settlement = (await setRes.json()) as { stampDutyMinor: number };
    assert.equal(settlement.stampDutyMinor, 10_000);

    // Vérifie F31 avant Night Audit
    const statRes = await fetch(`${baseUrl}/reports/statutory?date=2026-12-30`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(statRes.status, 200);
    const stat = (await statRes.json()) as {
      f31CashierReceipts: {
        rows: Array<{ paymentCode: string; collectedMinor: number }>;
        totalCollectedMinor: number;
      };
    };
    const f31CashTotal = stat.f31CashierReceipts.rows
      .filter((r) => r.paymentCode.toUpperCase() === 'CASH')
      .reduce((acc, r) => acc + r.collectedMinor, 0);

    // Exécute Night Audit (avec dérogation départs en retard si besoin)
    const na = runAtomicNightAudit(db, {
      propertyId: 1,
      actorUserId: 99,
      allowOverdueDepartures: true,
    });
    assert.equal(na.summary.imbalanceCentimes, 0);

    const seals = listFiscalZSeals(db, 1, 5);
    assert.ok(seals.length >= 1);
    const z = seals[0];

    assert.equal(f31CashTotal, z.totalCashMinor, 'F31 CASH doit egaler fiscal_z_seals.total_cash_minor');
    assert.ok(z.totalCashMinor >= 1_010_000);
    assert.ok(z.totalStampMinor >= 10_000);
  });
});

test('v1.1.2 #2 & #3 [P1]: IDOR cross-property bloque sur occupants et AR statement PDF', async () => {
  await withServer(async (baseUrl, db) => {
    const managerToken = await login(baseUrl, 'manager');

    // Crée un hôtel B (property_id = 2) et une société + profil client appartenant à B
    db.prepare(
      `INSERT INTO properties (id, organization_id, code, name, nif, nis, rc, ai, vat_accommodation_bps, vat_fb_bps, tourist_tax_minor, current_business_date, checkin_time, checkout_time)
       VALUES (2, 1, 'HTL-B', 'Hotel B Secret', '999999999999999', '000', 'RC-B', 'AI-B', 900, 1900, 0, '2026-12-30', '14:00', '12:00')`
    ).run();

    const guestB = db
      .prepare(
        `INSERT INTO profiles (property_id, profile_type, last_name, first_name, id_doc_number, phone)
         VALUES (2, 'INDIVIDUAL', 'SecretGuestB', 'Hidden', 'PASS-B-999', '0550999999')`
      )
      .run();
    const guestBId = Number(guestB.lastInsertRowid);

    const compB = db
      .prepare(
        `INSERT INTO profiles (property_id, profile_type, last_name, tax_id)
         VALUES (2, 'COMPANY', 'SecretCorpB', 'NIF-SECRET-B')`
      )
      .run();
    const compBId = Number(compB.lastInsertRowid);

    const resA = db.prepare(`SELECT id FROM reservations WHERE property_id = 1 LIMIT 1`).get() as { id: number };

    // IDOR #2 : rattacher guestB (hôtel B) à une réservation de l'hôtel A -> 404
    const occRes = await fetch(`${baseUrl}/police/reservations/${resA.id}/occupants`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId: guestBId, occupantRole: 'COMPANION' }),
    });
    assert.equal(occRes.status, 404);

    // IDOR #3 : relevé AR PDF de compB (hôtel B) depuis l'hôtel A -> 404
    const stmtRes = await fetch(`${baseUrl}/ar/companies/${compBId}/statement/pdf`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(stmtRes.status, 404);
  });
});

test('v1.1.2 #4 [P2]: importGroupRoomingCsv supporte separateur ; et neutralise =CMD|test', async () => {
  await withServer(async (_baseUrl, db) => {
    const grp = createReservationGroupAtomic(db, {
      propertyId: 1,
      groupName: 'Groupe Test CSV FR',
      groupType: 'FAMILY',
      payerProfileId: 1,
      actorUserId: 99,
      rooms: [
        {
          guestProfileId: 1,
          roomTypeId: 1,
          arrivalDate: '2027-01-10',
          departureDate: '2027-01-12',
          mealPlanCode: 'BB',
        },
      ],
    });

    const csvFr = [
      'last_name;first_name;id_doc_number;room_type_code;adults;children;meal_plan_code',
      '"=CMD|test";Karim;DZ123456;STD;1;0;BB',
    ].join('\r\n');

    const imported = importGroupRoomingCsv(db, {
      propertyId: 1,
      groupId: grp.id,
      csv: csvFr,
      arrivalDate: '2027-01-10',
      departureDate: '2027-01-12',
      actorUserId: 99,
    });
    assert.equal(imported.importedCount, 1);

    const row = db
      .prepare(
        `SELECT p.last_name
         FROM reservations r
         JOIN profiles p ON p.id = r.guest_profile_id
         WHERE r.id = ?`
      )
      .get(imported.imported[0].reservationId) as { last_name: string };
    assert.equal(row.last_name, "'=CMD|test");
  });
});

test('v1.1.2 #5 [P2]: GET /api/v2/night-audit/z-seals retourne 403 pour RECEPTION', async () => {
  await withServer(async (baseUrl) => {
    const receptionToken = await login(baseUrl, 'reception');
    const managerToken = await login(baseUrl, 'manager');

    const recRes = await fetch(`${baseUrl}/night-audit/z-seals`, {
      headers: { Authorization: `Bearer ${receptionToken}` },
    });
    assert.equal(recRes.status, 403);

    const mgrRes = await fetch(`${baseUrl}/night-audit/z-seals`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(mgrRes.status, 200);
  });
});

test('v1.1.2 #6 [P0]: docker-compose.prod.yml sans crontab et helys_data en RW pour helys-backup', () => {
  const composePath = resolve(process.cwd(), 'docker-compose.prod.yml');
  const content = readFileSync(composePath, 'utf8');
  assert.equal(/crontab/i.test(content), false, 'crontab ne doit plus apparaitre dans docker-compose.prod.yml');
  assert.equal(
    /helys_data:\/app\/data:ro/.test(content),
    false,
    'helys_data ne doit plus etre monte en :ro dans helys-backup'
  );
});
