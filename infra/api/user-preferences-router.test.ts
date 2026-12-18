import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createCoreV2ApiRouter } from './core-v2-app.ts';

async function startTestApp() {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-12-13' });
  const app = express();
  app.use(express.json());
  app.use('/api/v2', createCoreV2ApiRouter(db, { sessionSecret: 'test-prefs-secret' }));
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}

async function loginAs(baseUrl: string, username: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { token: string };
  return body.token;
}

test('User preferences persist per user with strict validation and isolation', async () => {
  const ctx = await startTestApp();
  try {
    const managerToken = await loginAs(ctx.baseUrl, 'manager', 'helys2026');
    const receptionToken = await loginAs(ctx.baseUrl, 'reception', 'helys2026');

    // 1. Default preferences
    const defRes = await fetch(`${ctx.baseUrl}/auth/preferences`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(defRes.status, 200);
    const defBody = (await defRes.json()) as {
      preferences: { layout: string; theme: string; locale: string; textSize: string; density: string };
    };
    assert.equal(defBody.preferences.layout, 'classic');
    assert.equal(defBody.preferences.locale, 'fr');

    // 2. Persist custom preferences for manager
    const patchRes = await fetch(`${ctx.baseUrl}/auth/preferences`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({
        layout: 'reception-pro',
        theme: 'light',
        locale: 'ar',
        textSize: 'large',
        density: 'compact',
      }),
    });
    assert.equal(patchRes.status, 200);

    // 3. Re-read confirms persistence for manager
    const reread = await fetch(`${ctx.baseUrl}/auth/preferences`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    const rereadBody = (await reread.json()) as {
      preferences: { layout: string; theme: string; locale: string; textSize: string; density: string };
    };
    assert.deepEqual(rereadBody.preferences, {
      layout: 'reception-pro',
      theme: 'light',
      colorPalette: 'petrol-signature',
      locale: 'ar',
      textSize: 'large',
      density: 'compact',
    });

    // 4. Isolation: reception still has default preferences
    const recRes = await fetch(`${ctx.baseUrl}/auth/preferences`, {
      headers: { Authorization: `Bearer ${receptionToken}` },
    });
    const recBody = (await recRes.json()) as { preferences: { layout: string; locale: string } };
    assert.equal(recBody.preferences.layout, 'classic');
    assert.equal(recBody.preferences.locale, 'fr');

    // 5. Reject invalid layout value
    const badRes = await fetch(`${ctx.baseUrl}/auth/preferences`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({ layout: 'hacked-layout' }),
    });
    assert.equal(badRes.status, 400);
  } finally {
    await ctx.close();
  }
});

test('Mono-hotel hides extra properties and Multi-hotel exposes property switcher with RBAC', async () => {
  const ctx = await startTestApp();
  try {
    const managerToken = await loginAs(ctx.baseUrl, 'manager', 'helys2026');
    const receptionToken = await loginAs(ctx.baseUrl, 'reception', 'helys2026');

    // Default SINGLE mode -> only 1 property in bootstrap
    const singleBoot = await fetch(`${ctx.baseUrl}/core/bootstrap`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    const singleData = (await singleBoot.json()) as {
      organization: { structureMode: string; properties: Array<{ id: number; name: string }> };
    };
    assert.equal(singleData.organization.structureMode, 'SINGLE');
    assert.equal(singleData.organization.properties.length, 1);

    // Reception cannot change organization mode (403)
    const forbidRes = await fetch(`${ctx.baseUrl}/core/organization-mode`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${receptionToken}`,
      },
      body: JSON.stringify({ structureMode: 'MULTI' }),
    });
    assert.equal(forbidRes.status, 403);

    // Manager enables MULTI mode -> multiple properties available
    const multiRes = await fetch(`${ctx.baseUrl}/core/organization-mode`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({ structureMode: 'MULTI' }),
    });
    assert.equal(multiRes.status, 200);
    const multiBody = (await multiRes.json()) as {
      structureMode: string;
      properties: Array<{ id: number; name: string }>;
    };
    assert.equal(multiBody.structureMode, 'MULTI');
    assert.ok(multiBody.properties.length >= 2);

    // Switch active property to second hotel
    const secondProp = multiBody.properties[1];
    const selRes = await fetch(`${ctx.baseUrl}/core/properties/select`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({ propertyId: secondProp.id }),
    });
    assert.equal(selRes.status, 200);
    const selBody = (await selRes.json()) as { hotelState: { hotelName: string }; activePropertyId: number };
    assert.equal(selBody.activePropertyId, secondProp.id);
    assert.equal(selBody.hotelState.hotelName, secondProp.name);
  } finally {
    await ctx.close();
  }
});
