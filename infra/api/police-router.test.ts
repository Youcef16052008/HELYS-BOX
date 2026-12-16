import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createHelysApiBundle } from './core-v2-app.ts';

process.env.NODE_ENV = 'test';

async function withServer(fn: (baseUrl: string, db: ReturnType<typeof bootstrapCoreV2Database>) => Promise<void>) {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const app = express();
  app.use(express.json());
  const { v2Router } = createHelysApiBundle(db, {
    sessionSecret: 'police-router-test-secret-32-chars-min',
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

test('Police 24h API: strict RBAC (RECEPTION/MANAGER allowed, HOUSEKEEPING/AUDITOR forbidden, anon 401)', async () => {
  await withServer(async (baseUrl) => {
    // 1. Anonymous -> 401
    const anon = await fetch(`${baseUrl}/police/register`);
    assert.equal(anon.status, 401);

    // 2. HOUSEKEEPING -> 403
    const hkToken = await login(baseUrl, 'housekeeping');
    const hkRes = await fetch(`${baseUrl}/police/register`, {
      headers: { Authorization: `Bearer ${hkToken}` },
    });
    assert.equal(hkRes.status, 403);

    // 3. AUDITOR -> 403
    const audToken = await login(baseUrl, 'auditor');
    const audRes = await fetch(`${baseUrl}/police/register`, {
      headers: { Authorization: `Bearer ${audToken}` },
    });
    assert.equal(audRes.status, 403);

    // 4. RECEPTION -> 200, highlights missing mandatory fields
    const recToken = await login(baseUrl, 'reception');
    const recRes = await fetch(`${baseUrl}/police/register`, {
      headers: { Authorization: `Bearer ${recToken}` },
    });
    assert.equal(recRes.status, 200);
    const body = (await recRes.json()) as {
      count: number;
      incompleteCount: number;
      records: Array<{ reservationId: number; isComplete: boolean; missingFields: string[] }>;
    };
    assert.ok(body.count >= 4);
    assert.ok(body.incompleteCount >= 1);
    const first = body.records[0];
    assert.equal(first.isComplete, false);
    assert.ok(first.missingFields.includes('birthDate'));
    assert.ok(first.missingFields.includes('birthPlace'));
    assert.ok(first.missingFields.includes('idDocType'));
    assert.ok(first.missingFields.includes('idDocNumber'));

    // 5. Update guest police fields via PATCH -> becomes complete
    const patchRes = await fetch(`${baseUrl}/police/reservations/${first.reservationId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${recToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        birthDate: '1987-03-22',
        birthPlace: 'Alger',
        nationality: 'Algérienne',
        idDocType: 'CNI',
        idDocNumber: '109876543210',
        idIssueDate: '2022-01-10',
        idIssuePlace: 'Daïra Bir Mourad Raïs',
        profession: 'Architecte',
        comingFrom: 'Oran',
        goingTo: 'Alger',
      }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as {
      record: { isComplete: boolean; missingFields: string[]; guest: { idDocNumber: string } };
    };
    assert.equal(patched.record.isComplete, true);
    assert.deepEqual(patched.record.missingFields, []);
    assert.equal(patched.record.guest.idDocNumber, '109876543210');

    // 6. Export single PDF & CSV + register CSV
    const pdfRes = await fetch(`${baseUrl}/police/reservations/${first.reservationId}/pdf`, {
      headers: { Authorization: `Bearer ${recToken}` },
    });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    const pdfText = Buffer.from(await pdfRes.arrayBuffer()).toString('utf8');
    assert.ok(pdfText.startsWith('%PDF-1.4\n'));
    assert.ok(pdfText.includes('109876543210'));

    const csvRes = await fetch(`${baseUrl}/police/register.csv`, {
      headers: { Authorization: `Bearer ${recToken}` },
    });
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type') ?? '', /text\/csv/);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('109876543210'));
    assert.ok(csvText.includes(',OUI,'));
  });
});

test('Police 24h API: strict property_id isolation prevents cross-property access', async () => {
  await withServer(async (baseUrl, db) => {
    const mgrToken = await login(baseUrl, 'manager');
    // Create second property #2 and grant manager access
    db.prepare(
      `INSERT INTO properties (
         id, organization_id, code, name, property_type, star_rating, wilaya, city,
         currency_code, vat_accommodation_bps, vat_fb_bps, tourist_tax_minor,
         current_business_date, is_active
       ) VALUES (2, 1, 'HTL-02', 'Hôtel Oran Pilot', 'URBAN_BUSINESS', 4, '31 - Oran', 'Oran', 'DZD', 900, 1900, 50000, '2026-06-15', 1)`
    ).run();
    db.prepare(`INSERT OR IGNORE INTO user_properties (user_id, property_id, role) VALUES (1, 2, 'MANAGER')`).run();

    // Reservation #1 belongs to property 1 -> requesting it under propertyId=2 must return 404
    const crossRes = await fetch(`${baseUrl}/police/reservations/1?propertyId=2`, {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(crossRes.status, 404);

    // Register for property 2 must be empty (0 leakage from property 1)
    const reg2 = await fetch(`${baseUrl}/police/register?propertyId=2`, {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(reg2.status, 200);
    const reg2Body = (await reg2.json()) as { count: number; records: unknown[] };
    assert.equal(reg2Body.count, 0);
    assert.deepEqual(reg2Body.records, []);
  });
});
