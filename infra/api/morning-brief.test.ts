import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createCoreV2ApiRouter } from './core-v2-app.ts';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import { formatDaFromMinor } from './morning-brief-service.ts';
import type { MorningBriefResponse } from './morning-brief-service.ts';

process.env.NODE_ENV = 'test';

const LOCAL_TMP_ROOT = resolve(process.cwd(), '.tmp-tests');
mkdirSync(LOCAL_TMP_ROOT, { recursive: true });

async function loginAs(baseUrl: string, username: string, password = 'helys2026'): Promise<string> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200, `login ${username} doit reussir`);
  const json = (await res.json()) as { token: string };
  assert.ok(json.token.length > 20);
  return json.token;
}

test('Morning Brief R1-R7: SLEEP critique chiffre en DA, RBAC ADMIN/MANAGER/AUDITOR, base SQLite disque WAL', async () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-morning-brief-'));
  const dbPath = join(dir, 'morning-brief.sqlite');
  const db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });

  const app = express();
  app.use(express.json());
  app.use('/api/v2', createCoreV2ApiRouter(db, { sessionSecret: 'morning-brief-secret' }));

  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;

  try {
    // La base de test doit etre un vrai fichier disque en WAL.
    const wal = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    assert.equal(wal.journal_mode.toLowerCase(), 'wal');

    // Compte ADMIN de test (le seed n'en cree pas par defaut).
    db.prepare(`INSERT INTO users (username, password_hash, full_name, role, is_active)
       VALUES ('admin', ?, 'Direction Generale', 'ADMIN', 1)`
    ).run(hashManagerPin('helys2026'));
    db.prepare(`INSERT INTO user_properties (user_id, property_id, role) VALUES (?, 1, 'ADMIN')`)
      .run(Number(db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get()!.id));

    const mgrToken = await loginAs(baseUrl, 'manager');
    const recToken = await loginAs(baseUrl, 'reception');
    const hkToken = await loginAs(baseUrl, 'housekeeping');
    const audToken = await loginAs(baseUrl, 'auditor');
    const adminToken = await loginAs(baseUrl, 'admin');

    const mgrHeaders = { authorization: `Bearer ${mgrToken}` };

    // Etage declare la chambre 103 (PMS VACANT) comme OCCUPIED, 2 personnes.
    const check = await fetch(`${baseUrl}/housekeeping/rooms/103/physical-check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${hkToken}` },
      body: JSON.stringify({ reportedOccupancy: 'OCCUPIED', reportedPersons: 2 }),
    });
    assert.equal(check.status, 200);
    const checkJson = (await check.json()) as {
      discrepancy: { discrepancyType: string; severity: string } | null;
    };
    assert.equal(checkJson.discrepancy?.discrepancyType, 'SLEEP');
    assert.equal(checkJson.discrepancy?.severity, 'CRITICAL');

    // 1. MANAGER : brief complet et coherent
    const briefRes = await fetch(`${baseUrl}/morning-brief`, { headers: mgrHeaders });
    assert.equal(briefRes.status, 200);
    const brief = (await briefRes.json()) as MorningBriefResponse;

    assert.equal(brief.businessDate, '2026-06-15');
    assert.equal(brief.property.id, 1);
    assert.equal(brief.property.currencyCode, 'DZD');
    assert.deepEqual(
      brief.rules.map((r) => r.id),
      ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']
    );

    const r7 = brief.rules.find((r) => r.id === 'R7');
    assert.ok(r7);
    assert.equal(r7.status, 'CRITICAL');
    assert.equal(r7.count, 1);
    assert.equal(r7.exposureMinor, 1_200_000);
    assert.equal(r7.exposureDa, '12 000,00 DA');
    assert.equal(r7.exposureDaValue, 12_000);

    const sleep = brief.discrepancies.find(
      (d) => d.discrepancyType === 'SLEEP' && d.roomNumber === '103'
    );
    assert.ok(sleep, 'le SLEEP de la chambre 103 doit remonter dans le brief');
    assert.equal(sleep.severity, 'CRITICAL');
    assert.equal(sleep.foStatus, 'VACANT');
    assert.equal(sleep.hkReportedOccupancy, 'OCCUPIED');
    assert.equal(sleep.pmsPersons, 0);
    assert.equal(sleep.hkReportedPersons, 2);
    assert.equal(sleep.exposureMinor, 1_200_000);
    assert.equal(sleep.exposureDa, '12 000,00 DA');
    assert.equal(sleep.exposureDaValue, 12_000);
    assert.equal(sleep.exposureBasis, 'NIGHTLY_RATE');

    const sleepAlert = brief.alerts.find((a) => a.code === 'SLEEP' && a.roomNumber === '103');
    assert.ok(sleepAlert, 'alerte critique SLEEP attendue dans alerts');
    assert.equal(sleepAlert.severity, 'CRITICAL');
    assert.equal(sleepAlert.ruleId, 'R7');
    assert.equal(sleepAlert.exposureMinor, 1_200_000);
    assert.equal(sleepAlert.exposureDa, '12 000,00 DA');
    assert.equal(sleepAlert.exposureDaValue, 12_000);

    assert.ok(brief.summary.alertsCritical >= 1);
    assert.ok(brief.summary.totalExposureMinor >= 1_200_000);
    assert.equal(brief.summary.totalExposureDa, formatDaFromMinor(brief.summary.totalExposureMinor));
    assert.ok(brief.textSummary.includes('BRIEF MATINAL'));

    // 2. Controle d'unite : 1 200 000 centimes = 12 000,00 DA (jamais 1 200 000 DA)
    assert.equal(sleep.exposureMinor / 100, 12_000);
    assert.notEqual(sleep.exposureDaValue, 1_200_000);

    // 3. RBAC strict : RECEPTION et HOUSEKEEPING refuses, ADMIN / MANAGER / AUDITOR autorises
    const adminRes = await fetch(`${baseUrl}/morning-brief`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminRes.status, 200);
    const adminBrief = (await adminRes.json()) as MorningBriefResponse;
    assert.ok(adminBrief.alerts.some((a) => a.code === 'SLEEP' && a.roomNumber === '103'));

    const recRes = await fetch(`${baseUrl}/morning-brief`, {
      headers: { authorization: `Bearer ${recToken}` },
    });
    assert.equal(recRes.status, 403);
    assert.equal(((await recRes.json()) as { error: string }).error, 'FORBIDDEN');

    const hkRes = await fetch(`${baseUrl}/morning-brief`, {
      headers: { authorization: `Bearer ${hkToken}` },
    });
    assert.equal(hkRes.status, 403);

    const audRes = await fetch(`${baseUrl}/morning-brief`, {
      headers: { authorization: `Bearer ${audToken}` },
    });
    assert.equal(audRes.status, 200);
    const audBrief = (await audRes.json()) as MorningBriefResponse;
    assert.ok(audBrief.discrepancies.some((d) => d.discrepancyType === 'SLEEP'));

    // 4. Sans session : 401 ; etablissement non autorise : 403
    const anonRes = await fetch(`${baseUrl}/morning-brief`);
    assert.equal(anonRes.status, 401);

    const forbiddenProp = await fetch(`${baseUrl}/morning-brief?propertyId=999`, {
      headers: mgrHeaders,
    });
    assert.equal(forbiddenProp.status, 403);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
