import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { DEFAULT_PROD_DB_PATH, resolveSandboxDbPath } from '../db/sandbox-runtime.ts';
import { neutralizeCsvFormula } from '../inventory/csv-import-service.ts';
import { buildMorningBrief } from './morning-brief-service.ts';
import { createHelysApiBundle } from './core-v2-app.ts';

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
  db.prepare(
    `INSERT INTO user_properties (user_id, property_id, role) VALUES (99, 1, 'ADMIN')`
  ).run();

  const app = express();
  app.use(express.json());
  const { v2Router } = createHelysApiBundle(db, {
    sessionSecret: 'sprint-1-1-c-test-secret-32-chars-min',
  });
  app.use('/api/v2', v2Router);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;
  try {
    await fn(baseUrl, db);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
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
  const data = (await res.json()) as { token: string };
  return data.token;
}

test('Sprint 1.1-C #1 (ID-057): Réclamations REC-YYYY-0001, trigger no-delete, OOO lié, PDF mensuel & alerte Brief du Matin', async () => {
  await withServer(async (baseUrl, db) => {
    const managerToken = await login(baseUrl, 'manager');
    const auditorToken = await login(baseUrl, 'auditor');

    // 1. Créer une réclamation maintenance avec OOO lié
    const c1 = await fetch(`${baseUrl}/operations/complaints`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: 'Client Test 1',
        roomId: 102,
        category: 'MAINTENANCE',
        severity: 'CRITICAL',
        description: 'Climatisation en panne totale',
        createMaintenanceOoo: true,
      }),
    });
    assert.equal(c1.status, 201);
    const data1 = (await c1.json()) as {
      complaint: { id: number; complaintNo: string; linkedOooBlockId: number | null };
    };
    assert.equal(data1.complaint.complaintNo, 'REC-2026-0001');
    assert.ok(data1.complaint.linkedOooBlockId !== null);

    // 2. Séquence continue -> REC-2026-0002
    const c2 = await fetch(`${baseUrl}/operations/complaints`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: 'Client Test 2',
        category: 'NOISE',
        severity: 'LOW',
        description: 'Bruit dans le couloir',
      }),
    });
    assert.equal(c2.status, 201);
    const data2 = (await c2.json()) as { complaint: { complaintNo: string } };
    assert.equal(data2.complaint.complaintNo, 'REC-2026-0002');

    // 3. Trigger BEFORE DELETE bloque toute suppression physique
    assert.throws(
      () => db.prepare(`DELETE FROM guest_complaints WHERE id = ?`).run(data1.complaint.id),
      /COMPLAINT_IMMUTABLE/
    );

    // 4. Alerte Brief du Matin si CRITICAL > 4h
    const sixHoursAgo = new Date(Date.now() - 6 * 3_600_000).toISOString();
    db.prepare(`UPDATE guest_complaints SET created_at = ? WHERE id = ?`).run(sixHoursAgo, data1.complaint.id);
    const brief = buildMorningBrief(db, { propertyId: 1 });
    assert.equal(
      brief.alerts.some((a) => a.code === 'CRITICAL_COMPLAINT_OVERDUE'),
      true
    );

    // 5. Export PDF mensuel UTF-8 valide
    const pdfRes = await fetch(`${baseUrl}/operations/complaints/monthly-pdf?month=2026-12`, {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(pdfRes.status, 200);
    const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
    assert.equal(new TextDecoder().decode(pdfBytes.slice(0, 5)), '%PDF-');
    assert.ok(pdfBytes.byteLength > 1000);
  });
});

test('Sprint 1.1-C #2 (ID-493): Importateur CSV dry-run, commit atomique 20 chambres + 10 profils & neutralisation =CMD', async () => {
  await withServer(async (baseUrl, db) => {
    const adminToken = await login(baseUrl, 'admin');

    // Neutralisation formule dangereuse
    assert.equal(neutralizeCsvFormula('=CMD|"/C calc"!A0'), `'=CMD|"/C calc"!A0`);

    // 1. Dry-run avec erreur ligne 3 -> n'écrit rien
    const badCsv = 'room_number,floor,room_type_code\n501,5,STD\n502,5,INCONNU';
    const previewBad = await fetch(`${baseUrl}/onboarding/import-preview`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'rooms', csv: badCsv }),
    });
    assert.equal(previewBad.status, 200);
    const badData = (await previewBad.json()) as { errors: Array<{ line: number }> };
    assert.equal(badData.errors.length, 1);
    assert.equal(badData.errors[0].line, 3);
    assert.equal(
      db.prepare(`SELECT id FROM rooms WHERE room_number = '501'`).get(),
      undefined
    );

    // 2. Commit 20 chambres valides
    const roomsCsvLines = ['room_number,floor,room_type_code'];
    for (let i = 1; i <= 20; i++) {
      roomsCsvLines.push(`6${String(i).padStart(2, '0')},6,STD`);
    }
    const commitRooms = await fetch(`${baseUrl}/onboarding/import-commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'rooms', csv: roomsCsvLines.join('\n') }),
    });
    assert.equal(commitRooms.status, 201);
    const roomRes = (await commitRooms.json()) as { insertedCount: number };
    assert.equal(roomRes.insertedCount, 20);

    // 3. Commit 10 profils + 1 doublon téléphone + formule neutralisée
    const profLines = ['profile_type,last_name,first_name,phone,tax_id'];
    for (let i = 1; i <= 10; i++) {
      const name = i === 1 ? '=CMD|test' : `Import${i}`;
      profLines.push(`INDIVIDUAL,${name},User${i},+213555000${String(i).padStart(3, '0')},`);
    }
    // Doublon sur le téléphone du 2e profil
    profLines.push('INDIVIDUAL,DupUser,Dup,+213555000002,');
    const commitProf = await fetch(`${baseUrl}/onboarding/import-commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'profiles', csv: profLines.join('\n') }),
    });
    assert.equal(commitProf.status, 201);
    const profRes = (await commitProf.json()) as { insertedCount: number; skippedDuplicates: number };
    assert.equal(profRes.insertedCount, 10);
    assert.equal(profRes.skippedDuplicates, 1);
    const neutralized = db.prepare(`SELECT last_name FROM profiles WHERE phone = '+213555000001'`).get() as {
      last_name: string;
    };
    assert.equal(neutralized.last_name, `'=CMD|test`);
  });
});

test('Sprint 1.1-C #3 (ID-273): Mode Sandbox isolé physiquement, 403 hors Sandbox & reset propre en Sandbox', async () => {
  await withServer(async (baseUrl) => {
    const adminToken = await login(baseUrl, 'admin');
    const prevSandbox = process.env.HELYS_SANDBOX_MODE;
    const prevDbPath = process.env.HELYS_DB_PATH;

    try {
      // 1. Hors mode Sandbox -> 403 SANDBOX_NOT_ACTIVE
      delete process.env.HELYS_SANDBOX_MODE;
      const denied = await fetch(`${baseUrl}/system/sandbox/reset`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(denied.status, 403);
      const deniedBody = (await denied.json()) as { error: string };
      assert.equal(deniedBody.error, 'SANDBOX_NOT_ACTIVE');

      // 2. Collision avec base de production refusée
      process.env.HELYS_SANDBOX_MODE = 'true';
      process.env.HELYS_DB_PATH = DEFAULT_PROD_DB_PATH;
      assert.throws(() => resolveSandboxDbPath(), /SANDBOX_PROD_COLLISION/);

      // 3. Reset propre en mode Sandbox
      delete process.env.HELYS_DB_PATH;
      const ok = await fetch(`${baseUrl}/system/sandbox/reset`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const okBodyText = await ok.text();
      assert.equal(ok.status, 200, `Expected 200, got ${ok.status}: ${okBodyText}`);
      const okBody = JSON.parse(okBodyText) as {
        ok: boolean;
        sandboxMode: boolean;
        roomsCount: number;
        reservationsCount: number;
        groupsCount: number;
      };
      assert.equal(okBody.ok, true);
      assert.equal(okBody.sandboxMode, true);
      assert.equal(okBody.roomsCount, 30);
      assert.equal(okBody.reservationsCount, 15);
      assert.equal(okBody.groupsCount, 2);
    } finally {
      if (prevSandbox === undefined) delete process.env.HELYS_SANDBOX_MODE;
      else process.env.HELYS_SANDBOX_MODE = prevSandbox;
      if (prevDbPath === undefined) delete process.env.HELYS_DB_PATH;
      else process.env.HELYS_DB_PATH = prevDbPath;
    }
  });
});
