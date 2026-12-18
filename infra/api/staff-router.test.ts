import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createCoreV2ApiRouter } from './core-v2-app.ts';
import { hashManagerPin } from '../../core/ledger/accounting.ts';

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
  return json.token;
}

function mountApp(db: DatabaseSync) {
  const app = express();
  app.use(express.json());
  app.use('/api/v2', createCoreV2ApiRouter(db, { sessionSecret: 'staff-rbac-test-secret-32-characters-min' }));
  return app;
}

// ---------------------------------------------------------------------------
// 1. Inscription publique : fermee hors test des qu'un compte existe
// ---------------------------------------------------------------------------
test('1) /auth/register : 403 REGISTRATION_CLOSED hors test quand un compte existe, ouvert en test', async () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-register-lock-'));
  const dbPath = join(dir, 'register.sqlite');
  const previousNodeEnv = process.env.NODE_ENV;

  // Base de production : un seul compte MANAGER, aucun compte anonyme possible.
  process.env.NODE_ENV = 'production';
  process.env.HELYS_SEED_MODE = 'production';
  process.env.HELYS_SEED_PASSWORD = 'Pilote!2026-Register-Lock';
  process.env.HELYS_SEED_MANAGER_PIN = '7391';

  let db: DatabaseSync | null = null;
  try {
    db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n, 1);

    const app = mountApp(db);
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}/api/v2`;

    try {
      const attack = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          hotelName: 'Hotel Pirate',
          email: 'pirate@evil.dz',
          password: 'Pirate!2026-Pass',
          structureMode: 'MULTI',
        }),
      });
      assert.equal(attack.status, 403, 'inscription anonyme interdite hors test');
      const attackJson = (await attack.json()) as { error: string };
      assert.equal(attackJson.error, 'REGISTRATION_CLOSED');

      // Aucun compte n'a ete cree, aucun token ADMIN delivre.
      assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n, 1);
      assert.equal(
        (db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'ADMIN'`).get() as { n: number }).n,
        0
      );
      // Aucune trace d'escalade dans audit_logs.
      assert.equal(
        (db.prepare(`SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'PROPERTY_REGISTER'`).get() as {
          n: number;
        }).n,
        0
      );
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }

    // En NODE_ENV=test, le parcours d'inscription reste disponible (test 31 preserve).
    process.env.NODE_ENV = 'test';
    const appTest = mountApp(db);
    const serverTest = appTest.listen(0);
    const { port: portTest } = serverTest.address() as AddressInfo;
    try {
      const allowed = await fetch(`http://127.0.0.1:${portTest}/api/v2/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          hotelName: 'Groupe Test',
          email: 'owner@test.dz',
          password: 'ObsidianPassword2026!',
          structureMode: 'MULTI',
        }),
      });
      assert.equal(allowed.status, 201, 'en test, le parcours d inscription reste ouvert');
    } finally {
      await new Promise<void>((done) => serverTest.close(() => done()));
    }
  } finally {
    process.env.NODE_ENV = previousNodeEnv;
    delete process.env.HELYS_SEED_MODE;
    delete process.env.HELYS_SEED_PASSWORD;
    delete process.env.HELYS_SEED_MANAGER_PIN;
    db?.close();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows peut conserver un handle WAL quelques millisecondes.
    }
  }
});

// ---------------------------------------------------------------------------
// 2. Gestion de l'equipe : RBAC strict + creation/desactivation/reset + audit
// ---------------------------------------------------------------------------
test('2) /staff : RBAC strict, creation RECEPTION/HOUSEKEEPING/AUDITOR avec mots de passe distincts, audit_logs, reset', async () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-staff-'));
  const dbPath = join(dir, 'staff.sqlite');
  const db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
  const app = mountApp(db);
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;

  try {
    // La base de test est un vrai fichier disque en WAL.
    const wal = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    assert.equal(wal.journal_mode.toLowerCase(), 'wal');

    db.prepare(
      `INSERT INTO users (username, password_hash, full_name, role, is_active)
       VALUES ('admin', ?, 'Direction Generale', 'ADMIN', 1)`
    ).run(hashManagerPin('helys2026'));

    const mgrToken = await loginAs(baseUrl, 'manager');
    const recToken = await loginAs(baseUrl, 'reception');
    const hkToken = await loginAs(baseUrl, 'housekeeping');
    const audToken = await loginAs(baseUrl, 'auditor');
    const adminToken = await loginAs(baseUrl, 'admin');
    const mgrHeaders = { authorization: `Bearer ${mgrToken}` };
    const jsonHeaders = { 'content-type': 'application/json' };

    // --- RBAC : 401 anonyme sur les 3 routes
    const anonList = await fetch(`${baseUrl}/staff`);
    assert.equal(anonList.status, 401);
    const anonCreate = await fetch(`${baseUrl}/staff`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ fullName: 'X', username: 'x', role: 'RECEPTION', password: 'MotDePasse!2026' }),
    });
    assert.equal(anonCreate.status, 401);
    const anonStatus = await fetch(`${baseUrl}/staff/1/status`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ isActive: false }),
    });
    assert.equal(anonStatus.status, 401);

    // --- RBAC : 403 pour RECEPTION / HOUSEKEEPING / AUDITOR
    for (const [label, token] of [
      ['RECEPTION', recToken],
      ['HOUSEKEEPING', hkToken],
      ['AUDITOR', audToken],
    ] as Array<[string, string]>) {
      const headers = { ...jsonHeaders, authorization: `Bearer ${token}` };
      const list = await fetch(`${baseUrl}/staff`, { headers });
      assert.equal(list.status, 403, `${label} doit etre 403 sur GET /staff`);
      assert.equal(((await list.json()) as { error: string }).error, 'FORBIDDEN');

      const create = await fetch(`${baseUrl}/staff`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          fullName: 'Intrus',
          username: `intrus-${label.toLowerCase()}`,
          role: 'RECEPTION',
          password: 'Intrus!2026-Pass',
        }),
      });
      assert.equal(create.status, 403, `${label} doit etre 403 sur POST /staff`);

      const reset = await fetch(`${baseUrl}/staff/2/password`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ password: 'Nouveau!2026-Pass' }),
      });
      assert.equal(reset.status, 403, `${label} doit etre 403 sur PATCH /staff/:id/password`);
    }

    // --- Creation par MANAGER des 3 roles operationnels, mots de passe distincts
    const created: Record<string, { id: number; username: string; role: string; isActive: boolean }> = {};
    for (const [role, username, password] of [
      ['RECEPTION', 'sofia.reception', 'Sofia!2026-Reception'],
      ['HOUSEKEEPING', 'nadia.hk', 'Nadia!2026-Housekeep'],
      ['AUDITOR', 'rachid.audit', 'Rachid!2026-Auditor'],
    ] as Array<[string, string, string]>) {
      const res = await fetch(`${baseUrl}/staff`, {
        method: 'POST',
        headers: { ...jsonHeaders, ...mgrHeaders },
        body: JSON.stringify({
          fullName: `Compte ${role}`,
          username,
          role,
          password,
        }),
      });
      assert.equal(res.status, 201, `creation ${role} doit reussir`);
      const body = (await res.json()) as {
        staff: { id: number; username: string; role: string; isActive: boolean; password_hash?: unknown };
      };
      assert.equal(body.staff.role, role);
      assert.equal(body.staff.isActive, true);
      assert.equal(body.staff.password_hash, undefined, 'aucun hash ne doit fuiter');
      created[role] = body.staff;

      // Le compte cree peut reellement s'authentifier avec SON mot de passe.
      const login = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ username, password }),
      });
      assert.equal(login.status, 200, `le compte ${role} doit pouvoir se connecter`);
      const loginJson = (await login.json()) as { user: { role: string } };
      assert.equal(loginJson.user.role, role);
    }

    // Les mots de passe sont bien distincts : celui de RECEPTION n'ouvre pas HOUSEKEEPING.
    const crossLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ username: 'nadia.hk', password: 'Sofia!2026-Reception' }),
    });
    assert.equal(crossLogin.status, 401, 'aucun mot de passe partage entre roles');

    // --- Refus de mot de passe par defaut et de mot de passe trop court
    const weak = await fetch(`${baseUrl}/staff`, {
      method: 'POST',
      headers: { ...jsonHeaders, ...mgrHeaders },
      body: JSON.stringify({ fullName: 'Weak', username: 'weak.user', role: 'RECEPTION', password: 'court' }),
    });
    assert.equal(weak.status, 400);
    assert.equal(((await weak.json()) as { error: string }).error, 'WEAK_PASSWORD');

    // --- Anti-escalade : un MANAGER ne cree pas de MANAGER, un ADMIN si
    const mgrCreatesManager = await fetch(`${baseUrl}/staff`, {
      method: 'POST',
      headers: { ...jsonHeaders, ...mgrHeaders },
      body: JSON.stringify({
        fullName: 'Faux Directeur',
        username: 'faux.manager',
        role: 'MANAGER',
        password: 'Faux!2026-Manager',
      }),
    });
    assert.equal(mgrCreatesManager.status, 403);
    assert.equal(((await mgrCreatesManager.json()) as { error: string }).error, 'ROLE_NOT_ALLOWED_FOR_MANAGER');

    const adminCreatesManager = await fetch(`${baseUrl}/staff`, {
      method: 'POST',
      headers: { ...jsonHeaders, authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        fullName: 'Second Directeur',
        username: 'second.manager',
        role: 'MANAGER',
        password: 'Second!2026-Manager',
      }),
    });
    assert.equal(adminCreatesManager.status, 201, 'un ADMIN peut creer un MANAGER');

    // Aucun compte ADMIN ne peut etre cree par cette route.
    const adminCreation = await fetch(`${baseUrl}/staff`, {
      method: 'POST',
      headers: { ...jsonHeaders, authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        fullName: 'Faux Admin',
        username: 'faux.admin',
        role: 'ADMIN',
        password: 'Faux!2026-Admin',
      }),
    });
    assert.equal(adminCreation.status, 403);
    assert.equal(((await adminCreation.json()) as { error: string }).error, 'ROLE_NOT_CREATABLE');

    // --- Desactivation / reactivation
    const target = created.RECEPTION;
    const disable = await fetch(`${baseUrl}/staff/${target.id}/status`, {
      method: 'PATCH',
      headers: { ...jsonHeaders, ...mgrHeaders },
      body: JSON.stringify({ isActive: false }),
    });
    assert.equal(disable.status, 200);
    assert.equal(((await disable.json()) as { staff: { isActive: boolean } }).staff.isActive, false);

    const blockedLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ username: target.username, password: 'Sofia!2026-Reception' }),
    });
    assert.equal(blockedLogin.status, 401, 'un compte desactive ne peut plus se connecter');

    const enable = await fetch(`${baseUrl}/staff/${target.id}/status`, {
      method: 'PATCH',
      headers: { ...jsonHeaders, ...mgrHeaders },
      body: JSON.stringify({ isActive: true }),
    });
    assert.equal(enable.status, 200);
    assert.equal(((await enable.json()) as { staff: { isActive: boolean } }).staff.isActive, true);

    // --- Reset de mot de passe
    const reset = await fetch(`${baseUrl}/staff/${target.id}/password`, {
      method: 'PATCH',
      headers: { ...jsonHeaders, ...mgrHeaders },
      body: JSON.stringify({ password: 'Sofia!2026-Nouveau' }),
    });
    assert.equal(reset.status, 200);

    const oldPassword = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ username: target.username, password: 'Sofia!2026-Reception' }),
    });
    assert.equal(oldPassword.status, 401, 'l ancien mot de passe ne doit plus fonctionner');

    const newPassword = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ username: target.username, password: 'Sofia!2026-Nouveau' }),
    });
    assert.equal(newPassword.status, 200, 'le nouveau mot de passe doit fonctionner');

    // --- Journalisation audit_logs
    const actions = (
      db.prepare(`SELECT action FROM audit_logs WHERE entity_type = 'users' ORDER BY id`).all() as Array<{
        action: string;
      }>
    ).map((r) => r.action);
    assert.ok(actions.includes('STAFF_CREATE'), 'creation journalisee');
    assert.ok(actions.includes('STAFF_DISABLE'), 'desactivation journalisee');
    assert.ok(actions.includes('STAFF_ENABLE'), 'reactivation journalisee');
    assert.ok(actions.includes('STAFF_PASSWORD_RESET'), 'reset journalise');

    const createAuditCount = (
      db.prepare(`SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'STAFF_CREATE'`).get() as { n: number }
    ).n;
    assert.equal(createAuditCount, 4, 'une trace par creation reussie (3 operationnels + 1 MANAGER)');

    // --- GET /staff renvoie les comptes sans aucun hash
    const list = await fetch(`${baseUrl}/staff`, { headers: mgrHeaders });
    assert.equal(list.status, 200);
    const listJson = (await list.json()) as {
      staff: Array<{ username: string; role: string; password_hash?: unknown; isActive: boolean }>;
    };
    assert.ok(listJson.staff.length >= 6);
    assert.ok(listJson.staff.every((s) => s.password_hash === undefined), 'aucun hash dans la liste');
    assert.ok(listJson.staff.some((s) => s.username === 'nadia.hk' && s.role === 'HOUSEKEEPING'));
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
    db.close();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Nettoyage best-effort sous Windows.
    }
  }
});

// ---------------------------------------------------------------------------
// 3. Changement de mot de passe de SON PROPRE compte (pilote hors-ligne)
// ---------------------------------------------------------------------------
test('3) PATCH /auth/password : chaque role change son propre mot de passe, sans email sortant', async () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-self-password-'));
  const dbPath = join(dir, 'self-password.sqlite');
  const previousNodeEnv = process.env.NODE_ENV;
  const previousSeedMode = process.env.HELYS_SEED_MODE;
  const previousSeedPassword = process.env.HELYS_SEED_PASSWORD;
  const previousSeedPin = process.env.HELYS_SEED_MANAGER_PIN;

  process.env.NODE_ENV = 'production';
  process.env.HELYS_SEED_MODE = 'production';
  process.env.HELYS_SEED_PASSWORD = 'Pilote!2026-SelfPassword';
  process.env.HELYS_SEED_MANAGER_PIN = '7712';

  let db: DatabaseSync | null = null;
  try {
    db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
    const app = mountApp(db);
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}/api/v2`;
    const jsonHeaders = { 'content-type': 'application/json' };

    try {
      const mgrToken = await loginAs(baseUrl, 'manager', 'Pilote!2026-SelfPassword');
      const mgrHeaders = { ...jsonHeaders, authorization: `Bearer ${mgrToken}` };

      // Un MANAGER cree un RECEPTION.
      const created = await fetch(`${baseUrl}/staff`, {
        method: 'POST',
        headers: mgrHeaders,
        body: JSON.stringify({
          fullName: 'Sofia Self',
          username: 'sofia.self',
          role: 'RECEPTION',
          password: 'Sofia!2026-Initial',
        }),
      });
      assert.equal(created.status, 201);

      // --- Le RECEPTION change son propre mot de passe : autorise.
      const recToken = await loginAs(baseUrl, 'sofia.self', 'Sofia!2026-Initial');
      const recChange = await fetch(`${baseUrl}/auth/password`, {
        method: 'PATCH',
        headers: { ...jsonHeaders, authorization: `Bearer ${recToken}` },
        body: JSON.stringify({ currentPassword: 'Sofia!2026-Initial', newPassword: 'Sofia!2026-Changed' }),
      });
      assert.equal(recChange.status, 200, 'un RECEPTION doit pouvoir changer son propre mot de passe');

      const recNew = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ username: 'sofia.self', password: 'Sofia!2026-Changed' }),
      });
      assert.equal(recNew.status, 200, 'le nouveau mot de passe doit fonctionner');
      const recOld = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ username: 'sofia.self', password: 'Sofia!2026-Initial' }),
      });
      assert.equal(recOld.status, 401, 'l ancien mot de passe doit etre refuse');

      // --- Le MANAGER change aussi son propre mot de passe (aucun ADMIN au-dessus de lui).
      const mgrChange = await fetch(`${baseUrl}/auth/password`, {
        method: 'PATCH',
        headers: mgrHeaders,
        body: JSON.stringify({ currentPassword: 'Pilote!2026-SelfPassword', newPassword: 'Pilote!2026-Rotated' }),
      });
      assert.equal(mgrChange.status, 200, 'un MANAGER doit pouvoir changer son propre mot de passe hors-ligne');
      const mgrLogin = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ username: 'manager', password: 'Pilote!2026-Rotated' }),
      });
      assert.equal(mgrLogin.status, 200);

      // --- Re-connexion avec le nouveau mot de passe (l'ancien token est revoque)
      const freshRecToken = await loginAs(baseUrl, 'sofia.self', 'Sofia!2026-Changed');

      // --- Mauvais mot de passe actuel : refuse.
      const badCurrent = await fetch(`${baseUrl}/auth/password`, {
        method: 'PATCH',
        headers: { ...jsonHeaders, authorization: `Bearer ${freshRecToken}` },
        body: JSON.stringify({ currentPassword: 'PasLeBon!2026-x', newPassword: 'Sofia!2026-Other' }),
      });
      assert.equal(badCurrent.status, 401, 'un mauvais mot de passe actuel doit etre refuse');

      // --- Mot de passe trop court : refuse.
      const weak = await fetch(`${baseUrl}/auth/password`, {
        method: 'PATCH',
        headers: { ...jsonHeaders, authorization: `Bearer ${freshRecToken}` },
        body: JSON.stringify({ currentPassword: 'Sofia!2026-Changed', newPassword: 'abc' }),
      });
      assert.equal(weak.status, 400);

      // --- Sans authentification : refuse.
      const anon = await fetch(`${baseUrl}/auth/password`, {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ currentPassword: 'x', newPassword: 'Anon!2026-Password' }),
      });
      assert.equal(anon.status, 401);

      // --- Trace d'audit presente.
      const audit = (
        db.prepare(`SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'AUTH_PASSWORD_CHANGED'`).get() as { n: number }
      ).n;
      assert.equal(audit, 2, 'un evenement AUTH_PASSWORD_CHANGED par changement reussi');
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  } finally {
    if (db) db.close();
    process.env.NODE_ENV = previousNodeEnv;
    if (previousSeedMode === undefined) delete process.env.HELYS_SEED_MODE;
    else process.env.HELYS_SEED_MODE = previousSeedMode;
    if (previousSeedPassword === undefined) delete process.env.HELYS_SEED_PASSWORD;
    else process.env.HELYS_SEED_PASSWORD = previousSeedPassword;
    if (previousSeedPin === undefined) delete process.env.HELYS_SEED_MANAGER_PIN;
    else process.env.HELYS_SEED_MANAGER_PIN = previousSeedPin;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Nettoyage best-effort sous Windows.
    }
  }
});
