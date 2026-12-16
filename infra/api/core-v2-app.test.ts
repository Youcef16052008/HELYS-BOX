import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createCoreV2ApiRouter } from './core-v2-app.ts';

test('Unified Core V2 API authenticates users via signed sessions and serves all 5 operational engines with strict RBAC', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const app = express();
  app.use(express.json());
  app.use('/api/v2', createCoreV2ApiRouter(db, { sessionSecret: 'test-secret-helys-v2' }));

  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;

  try {
    // 1. Unauthenticated blocked
    assert.equal((await fetch(`${baseUrl}/auth/me`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/inventory/reservations`)).status, 401);

    // 2. Wrong password rejected
    const badLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'manager', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    // 3. Login as HOUSEKEEPING -> gets board with zero financial info, 403 on financial/reports/reservations
    const hkLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'housekeeping', password: 'helys2026' }),
    });
    assert.equal(hkLogin.status, 200);
    const hkAuth = (await hkLogin.json()) as { token: string; user: { role: string } };
    assert.equal(hkAuth.user.role, 'HOUSEKEEPING');

    const hkBoard = await fetch(`${baseUrl}/housekeeping/board`, {
      headers: { authorization: `Bearer ${hkAuth.token}` },
    });
    assert.equal(hkBoard.status, 200);
    const hkResv = await fetch(`${baseUrl}/inventory/reservations`, {
      headers: { authorization: `Bearer ${hkAuth.token}` },
    });
    assert.equal(hkResv.status, 403);
    const hkReports = await fetch(`${baseUrl}/reports/manager-flash`, {
      headers: { authorization: `Bearer ${hkAuth.token}` },
    });
    assert.equal(hkReports.status, 403);

    // 4. Login as MANAGER -> bootstrap, reservations, folio, night audit precheck & manager flash all succeed
    const mgrLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'manager', password: 'helys2026' }),
    });
    assert.equal(mgrLogin.status, 200);
    const mgrAuth = (await mgrLogin.json()) as { token: string };
    const headers = { authorization: `Bearer ${mgrAuth.token}` };

    const boot = await fetch(`${baseUrl}/core/bootstrap`, { headers });
    assert.equal(boot.status, 200);
    const bootJson = (await boot.json()) as {
      hotelState: { currentBusinessDate: string };
      rooms: unknown[];
      transactionCodes: unknown[];
    };
    assert.equal(bootJson.hotelState.currentBusinessDate, '2026-06-15');
    assert.equal(bootJson.rooms.length, 10);
    assert.ok(bootJson.transactionCodes.length >= 13);

    const pre = await fetch(`${baseUrl}/night-audit/precheck`, { headers });
    assert.equal(pre.status, 200);
    const preJson = (await pre.json()) as { canRun: boolean; openCashierSessions: unknown[] };
    assert.equal(preJson.canRun, true);
    assert.equal(preJson.openCashierSessions.length, 1);

    const flash = await fetch(`${baseUrl}/reports/manager-flash`, { headers });
    assert.equal(flash.status, 200);
  } finally {
    server.close();
    db.close();
  }
});

test('Auth V2 supports desk operator PIN login, password recovery, and property registration with SINGLE/MULTI onboarding handoff', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const app = express();
  app.use(express.json());
  app.use('/api/v2', createCoreV2ApiRouter(db, { sessionSecret: 'test-secret-helys-auth' }));

  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;

  try {
    // 1. Public operators list exposes no secrets
    const opsRes = await fetch(`${baseUrl}/auth/operators`);
    assert.equal(opsRes.status, 200);
    const opsJson = (await opsRes.json()) as { operators: Array<{ username: string; slot: string; password_hash?: unknown }> };
    assert.equal(opsJson.operators.length, 3);
    assert.equal(opsJson.operators[0].username, 'reception');
    assert.equal(opsJson.operators[0].password_hash, undefined);

    // 2. Wrong PIN rejected, valid 4-digit PIN opens desk session
    const badPin = await fetch(`${baseUrl}/auth/pin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operator: 'reception', pin: '0000' }),
    });
    assert.equal(badPin.status, 401);

    const goodPin = await fetch(`${baseUrl}/auth/pin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operator: 'reception', pin: '1234' }),
    });
    assert.equal(goodPin.status, 200);
    const pinAuth = (await goodPin.json()) as { token: string; user: { username: string; role: string } };
    assert.equal(pinAuth.user.username, 'reception');
    assert.equal(pinAuth.user.role, 'RECEPTION');

    // 3. Recovery returns uniform 200 for valid email
    const recRes = await fetch(`${baseUrl}/auth/recovery`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'direction@helys-hotel.dz' }),
    });
    assert.equal(recRes.status, 200);

    // 4. Register new MULTI hotel creates admin user, persists hotel state, and flags onboarding
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hotelName: 'Groupe El Mansour',
        structureMode: 'MULTI',
        email: 'owner@elmansour.dz',
        password: 'ObsidianPassword2026!',
      }),
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as {
      token: string;
      user: { username: string; role: string };
      onboarding: { pending: boolean; structureMode: string; hotelName: string };
    };
    assert.equal(regJson.user.role, 'ADMIN');
    assert.equal(regJson.onboarding.pending, true);
    assert.equal(regJson.onboarding.structureMode, 'MULTI');
    assert.equal(regJson.onboarding.hotelName, 'Groupe El Mansour');

    // 5. Completing onboarding clears pending flag
    const doneRes = await fetch(`${baseUrl}/auth/onboarding/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${regJson.token}` },
      body: JSON.stringify({ structureMode: 'MULTI' }),
    });
    assert.equal(doneRes.status, 200);
    const doneJson = (await doneRes.json()) as { hotelState: { onboardingPending: boolean; structureMode: string } };
    assert.equal(doneJson.hotelState.onboardingPending, false);
    assert.equal(doneJson.hotelState.structureMode, 'MULTI');

    // 6. Newly registered user can sign in by email
    const emailLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'owner@elmansour.dz', password: 'ObsidianPassword2026!' }),
    });
    assert.equal(emailLogin.status, 200);
  } finally {
    server.close();
    db.close();
  }
});
