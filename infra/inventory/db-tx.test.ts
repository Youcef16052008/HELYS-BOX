import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createHelysApiBundle } from '../api/core-v2-app.ts';
import { resolveAuthorizedPropertyId } from './db-tx.ts';
import { hashManagerPin } from '../../core/ledger/accounting.ts';

function createPropertyDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE properties (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE user_properties (
      user_id INTEGER NOT NULL,
      property_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      PRIMARY KEY (user_id, property_id)
    );
    CREATE TABLE hotel_state (
      id INTEGER PRIMARY KEY,
      active_property_id INTEGER NOT NULL DEFAULT 1
    );
  `);
  db.prepare(`INSERT INTO properties (id, name) VALUES (1, 'Hôtel Alger'), (2, 'Hôtel Oran')`).run();
  db.prepare(`INSERT INTO hotel_state (id, active_property_id) VALUES (1, 2)`).run();
  // user 1: both properties; user 2: property 1 only; user 3: no link at all
  db.prepare(`INSERT INTO user_properties (user_id, property_id, role) VALUES (1, 1, 'MANAGER'), (1, 2, 'MANAGER'), (2, 1, 'RECEPTION')`).run();
  return db;
}

test('FIN-026: user without any property link is denied instead of falling back to the default hotel', () => {
  const db = createPropertyDb();
  try {
    assert.throws(
      () => resolveAuthorizedPropertyId(db, 3),
      /FORBIDDEN_PROPERTY_ACCESS/,
      'a user with no membership must not resolve to the default/active property'
    );
    assert.throws(
      () => resolveAuthorizedPropertyId(db, 3, 1),
      /FORBIDDEN_PROPERTY_ACCESS/
    );
    assert.throws(
      () => resolveAuthorizedPropertyId(db, 3, 2),
      /FORBIDDEN_PROPERTY_ACCESS/
    );
  } finally {
    db.close();
  }
});

test('FIN-026: explicit property outside the membership is denied', () => {
  const db = createPropertyDb();
  try {
    assert.throws(() => resolveAuthorizedPropertyId(db, 2, 2), /FORBIDDEN_PROPERTY_ACCESS/);
    assert.equal(resolveAuthorizedPropertyId(db, 2, 1), 1);
  } finally {
    db.close();
  }
});

test('FIN-026: linked user resolves to the active property when it is in their membership', () => {
  const db = createPropertyDb();
  try {
    // Active property is #2 and user 1 is linked to #2 -> must use #2, not #1.
    assert.equal(resolveAuthorizedPropertyId(db, 1), 2);
    assert.equal(resolveAuthorizedPropertyId(db, 1, 1), 1);
    assert.equal(resolveAuthorizedPropertyId(db, 1, 2), 2);
  } finally {
    db.close();
  }
});

test('FIN-026: linked user without the active property falls back to their own first link', () => {
  const db = createPropertyDb();
  try {
    assert.equal(resolveAuthorizedPropertyId(db, 2), 1);
  } finally {
    db.close();
  }
});

test('FIN-026: legacy schema without user_properties keeps single-property behaviour', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE properties (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE hotel_state (id INTEGER PRIMARY KEY, active_property_id INTEGER NOT NULL DEFAULT 1);
  `);
  db.prepare(`INSERT INTO properties (id, name) VALUES (1, 'Hôtel Alger')`).run();
  try {
    assert.equal(resolveAuthorizedPropertyId(db, 999), 1);
  } finally {
    db.close();
  }
});

test('FIN-026: HTTP - unlinked authenticated user gets 403 on /core/bootstrap (no default hotel fallback)', async () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  const app = express();
  app.use(express.json());
  const { v2Router } = createHelysApiBundle(db, { sessionSecret: 'db-tx-test-secret-32-chars-min' });
  app.use('/api/v2', v2Router);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2`;
  try {
    db.prepare(
      `INSERT INTO users (username, password_hash, full_name, role, is_active)
       VALUES (?, ?, ?, 'RECEPTION', 1)`
    ).run('nolink', hashManagerPin('helys2026'), 'No Link User');

    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'nolink', password: 'helys2026' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = (await loginRes.json()) as { token: string };

    const res = await fetch(`${baseUrl}/core/bootstrap`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 403, 'unlinked user must not read the default hotel');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});