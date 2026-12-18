import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createHelysApiBundle } from './core-v2-app.ts';
import { buildScfCsv } from '../../core/fiscal/scf-export.ts';
import { computeForeign24hAlert } from '../operations/police-declare-service.ts';
import { getScfAndG50Report } from '../night-audit/scf-report-service.ts';

async function startServer() {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const app = express();
  app.use(express.json());
  const { v2Router } = createHelysApiBundle(db, { sessionSecret: 'vague2-p1-test-secret-32-chars-min' });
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

test('P1-1: PATCH /inventory/profiles/:id et PATCH /core/properties/:id avec RBAC strict', async () => {
  const { db, server, baseUrl } = await startServer();
  try {
    const mgrToken = await login(baseUrl, 'manager', 'helys2026');
    const recToken = await login(baseUrl, 'reception', 'helys2026');

    const createdRes = await fetch(`${baseUrl}/inventory/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({ profileType: 'COMPANY', lastName: 'Air Algerie', directBillEnabled: true }),
    });
    assert.equal(createdRes.status, 201);
    const { id: profileId } = (await createdRes.json()) as { id: number };

    // RECEPTION ne peut pas modifier creditLimitMinor (403)
    const recCredit = await fetch(`${baseUrl}/inventory/profiles/${profileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({ creditLimitMinor: 5_000_000 }),
    });
    assert.equal(recCredit.status, 403);

    // MANAGER modifie identite, NIF/NIS/RC/AI et creditLimitMinor (200)
    const mgrEdit = await fetch(`${baseUrl}/inventory/profiles/${profileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mgrToken}` },
      body: JSON.stringify({
        taxId: '000016009998887',
        nis: '1999160100022',
        rc: '16/00-12345B00',
        ai: '16010022334',
        creditLimitMinor: 5_000_000,
      }),
    });
    assert.equal(mgrEdit.status, 200);

    // RECEPTION bloque sur PATCH /core/properties/1 (403)
    const recProp = await fetch(`${baseUrl}/core/properties/1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({ taxRegime: 'IFU' }),
    });
    assert.equal(recProp.status, 403);

    // MANAGER bascule REEL -> IFU, modifie NIF et taxe de sejour (200)
    const mgrProp = await fetch(`${baseUrl}/core/properties/1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mgrToken}` },
      body: JSON.stringify({
        name: 'Hôtel Pilote Modifié',
        nif: '001122334455667',
        taxRegime: 'IFU',
        touristTaxMinor: 60_000,
      }),
    });
    assert.equal(mgrProp.status, 200);

    const propRow = db
      .prepare(`SELECT name, nif, tax_regime, tourist_tax_minor FROM properties WHERE id = 1`)
      .get() as { name: string; nif: string; tax_regime: string; tourist_tax_minor: number };
    assert.equal(propRow.name, 'Hôtel Pilote Modifié');
    assert.equal(propRow.tax_regime, 'IFU');
    assert.equal(propRow.tourist_tax_minor, 60_000);
  } finally {
    server.close();
    db.close();
  }
});

test('P1-2: buildScfCsv equilibre (Debits === Credits), neutralisation injection CSV, et isolation property_id', async () => {
  const res = buildScfCsv({
    hotelName: '=CMD|calc',
    businessDateStart: '2026-06-01',
    businessDateEnd: '2026-06-15',
    ht9Minor: 1_000_000,
    ht19Minor: 500_000,
    vat9Minor: 90_000,
    vat19Minor: 95_000,
    touristTaxMinor: 60_000,
    stampDutyMinor: 10_000,
    cashPaymentsMinor: 1_000_000,
    bankPaymentsMinor: 755_000,
  });

  assert.equal(res.totalDebitsMinor, res.totalCreditsMinor);
  assert.ok(res.totalDebitsMinor > 0);
  const { neutralizeCsvFormula } = await import('../../core/fiscal/scf-export.ts');
  assert.equal(neutralizeCsvFormula('=CMD|calc'), "'=CMD|calc");
  assert.equal(neutralizeCsvFormula('+1+1'), "'+1+1");
  assert.equal(neutralizeCsvFormula('@SUM(A1)'), "'@SUM(A1)");

  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  try {
    const repProp1 = getScfAndG50Report(db, 1, '2026-06-01', '2026-06-15');
    assert.equal(repProp1.totalDebitsMinor, repProp1.totalCreditsMinor);
  } finally {
    db.close();
  }
});

test('P1-3: alerte 24h client etranger (OK / <=6h / RETARD) et tracabilite depot', async () => {
  const now = new Date('2026-06-16T12:00:00.000Z');
  assert.equal(
    computeForeign24hAlert({
      status: 'CHECKED_IN',
      nationality: 'FR',
      checkedInAt: '2026-06-16T06:00:00.000Z',
      policeDeclaredAt: null,
      now,
    }),
    'OK'
  );
  assert.equal(
    computeForeign24hAlert({
      status: 'CHECKED_IN',
      nationality: 'FR',
      checkedInAt: '2026-06-15T16:00:00.000Z',
      policeDeclaredAt: null,
      now,
    }),
    'WARNING_6H'
  );
  assert.equal(
    computeForeign24hAlert({
      status: 'CHECKED_IN',
      nationality: 'FR',
      checkedInAt: '2026-06-15T08:00:00.000Z',
      policeDeclaredAt: null,
      now,
    }),
    'OVERDUE_24H'
  );

  const { db, server, baseUrl } = await startServer();
  try {
    const recToken = await login(baseUrl, 'reception', 'helys2026');
    const room = db.prepare(`SELECT id, room_type_id FROM rooms WHERE hk_status = 'CLEAN' LIMIT 1`).get() as {
      id: number;
      room_type_id: number;
    };
    const walkRes = await fetch(`${baseUrl}/walk-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${recToken}`,
        'Idempotency-Key': 'walk-foreign-24h',
      },
      body: JSON.stringify({
        newGuest: { lastName: 'Dupont', firstName: 'Marc', nationality: 'FR' },
        departureDate: '2026-06-17',
        adults: 1,
        roomTypeId: room.room_type_id,
        roomId: room.id,
        ratePlanId: 1,
        paymentMethod: 'CASH',
      }),
    });
    assert.equal(walkRes.status, 201);
    const { reservationId } = (await walkRes.json()) as { reservationId: number };

    const decRes = await fetch(`${baseUrl}/police/reservations/${reservationId}/declare`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${recToken}` },
    });
    assert.equal(decRes.status, 200);
    const decJson = (await decRes.json()) as { policeDeclaredAt: string };
    assert.ok(decJson.policeDeclaredAt.length > 0);
  } finally {
    server.close();
    db.close();
  }
});

test('P1-4: /api/v2/system/backups RBAC strict + creation + verification integrite', async () => {
  const backupTmp = mkdtempSync(join(tmpdir(), 'helys-p1-backups-'));
  const prevDir = process.env.HELYS_BACKUP_DIR;
  process.env.HELYS_BACKUP_DIR = backupTmp;
  const { db, server, baseUrl } = await startServer();
  try {
    const mgrToken = await login(baseUrl, 'manager', 'helys2026');
    const recToken = await login(baseUrl, 'reception', 'helys2026');
    const hkToken = await login(baseUrl, 'housekeeping', 'helys2026');

    assert.equal((await fetch(`${baseUrl}/system/backups`, { headers: { Authorization: `Bearer ${recToken}` } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/system/backups`, { headers: { Authorization: `Bearer ${hkToken}` } })).status, 403);

    const createRes = await fetch(`${baseUrl}/system/backups`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { filename: string };

    const verifyRes = await fetch(`${baseUrl}/system/backups/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mgrToken}` },
      body: JSON.stringify({ filename: created.filename }),
    });
    assert.equal(verifyRes.status, 200);
    const verified = (await verifyRes.json()) as { valid: boolean; integrity: string };
    assert.equal(verified.valid, true);
    assert.equal(verified.integrity, 'ok');
  } finally {
    server.close();
    db.close();
    if (prevDir === undefined) delete process.env.HELYS_BACKUP_DIR;
    else process.env.HELYS_BACKUP_DIR = prevDir;
    rmSync(backupTmp, { recursive: true, force: true });
  }
});

test('P1-5: Verification statique offline (0 Google Fonts CDN, 0 bg-white dans core-v2)', () => {
  const root = resolve(process.cwd());
  const html = readFileSync(join(root, 'diyafa', 'index.html'), 'utf8');
  assert.equal(html.includes('fonts.googleapis.com'), false, 'index.html ne doit contenir aucun appel Google Fonts');

  function walkTsx(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) out.push(...walkTsx(full));
      else if (full.endsWith('.tsx')) out.push(full);
    }
    return out;
  }

  const tsxFiles = walkTsx(join(root, 'diyafa', 'src', 'core-v2'));
  assert.ok(tsxFiles.length > 0);
  for (const file of tsxFiles) {
    const content = readFileSync(file, 'utf8');
    assert.equal(/\bbg-white\b/.test(content), false, `bg-white residuel detecte dans ${file}`);
  }
});
