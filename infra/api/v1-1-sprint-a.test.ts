import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { computeStampDutyMinor, DEFAULT_DZ_STAMP_DUTY_BRACKETS } from '../../core/fiscal/dz-fiscal.ts';
import { extractFiscalActiveFlags } from '../../core/fiscal/feature-flags.ts';
import { hashManagerPin } from '../../core/ledger/accounting.ts';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { loadPropertyFeatureFlags, updatePropertyFeatureFlags } from '../fiscal/property-flags-service.ts';
import { createHelysApiBundle } from './core-v2-app.ts';

process.env.NODE_ENV = 'test';

async function withServer(
  fn: (baseUrl: string, db: ReturnType<typeof bootstrapCoreV2Database>) => Promise<void>
) {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-12-30', seedMode: 'demo' });
  // Créer un compte ADMIN lié à la propriété 1 + une propriété 2 isolée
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
    sessionSecret: 'sprint-1-1-a-test-secret-32-chars-min',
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

test('Sprint 1.1-A #1 (ID-119): Scellé Z perpétuel auto au Night Audit, triggers immuables & PDF Attestation 2027', async () => {
  await withServer(async (baseUrl, db) => {
    const managerToken = await login(baseUrl, 'manager');
    const auditorToken = await login(baseUrl, 'auditor');

    // Night Audit #1 (2026-12-30)
    const run1 = await fetch(`${baseUrl}/night-audit/run`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowOverdueDepartures: true }),
    });
    assert.equal(run1.status, 201);

    // Night Audit #2 (2026-12-31)
    const run2 = await fetch(`${baseUrl}/night-audit/run`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowOverdueDepartures: true }),
    });
    assert.equal(run2.status, 201);

    // Vérifier chaîne et cumul perpétuel
    const zRes = await fetch(`${baseUrl}/night-audit/z-seals`, {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(zRes.status, 200);
    const zData = (await zRes.json()) as {
      seals: Array<{ seqNo: number; grandTotalCumulativeMinor: number }>;
      chain: { valid: boolean; checkedCount: number; latestSeqNo: number; grandTotalCumulativeMinor: number };
    };
    assert.equal(zData.chain.valid, true);
    assert.equal(zData.chain.checkedCount, 2);
    assert.equal(zData.chain.latestSeqNo, 2);
    const s1 = zData.seals.find((s) => s.seqNo === 1)!;
    const s2 = zData.seals.find((s) => s.seqNo === 2)!;
    assert.ok(s2.grandTotalCumulativeMinor >= s1.grandTotalCumulativeMinor);

    // Triggers SQL interdisent UPDATE / DELETE
    assert.throws(
      () => db.prepare(`UPDATE fiscal_z_seals SET total_cash_minor = 0 WHERE seq_no = 1`).run(),
      /FISCAL_Z_IMMUTABLE/
    );
    assert.throws(
      () => db.prepare(`DELETE FROM fiscal_z_seals WHERE seq_no = 1`).run(),
      /FISCAL_Z_IMMUTABLE/
    );

    // Génération PDF Attestation 2027 valide
    const pdfRes = await fetch(`${baseUrl}/night-audit/attestation-2027/pdf`, {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(pdfRes.status, 200);
    assert.ok((pdfRes.headers.get('content-type') ?? '').includes('application/pdf'));
    const bytes = new Uint8Array(await pdfRes.arrayBuffer());
    assert.ok(bytes.byteLength > 1000);
    assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
  });
});

test('Sprint 1.1-A #2 (ID-490): Feature flag plf2027_stamp_cap_10000 & RBAC PATCH /flags', async () => {
  await withServer(async (baseUrl, db) => {
    const adminToken = await login(baseUrl, 'admin');
    const receptionToken = await login(baseUrl, 'reception');

    // RECEPTION bloqué en 403 sur PATCH /flags
    const denied = await fetch(`${baseUrl}/core/properties/1/flags`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${receptionToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        updates: [{ key: 'plf2027_stamp_cap_10000', enabled: true, effectiveFrom: '2027-01-01' }],
      }),
    });
    assert.equal(denied.status, 403);

    // ADMIN active le flag à compter du 2027-01-01
    const ok = await fetch(`${baseUrl}/core/properties/1/flags`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        updates: [{ key: 'plf2027_stamp_cap_10000', enabled: true, effectiveFrom: '2027-01-01' }],
      }),
    });
    const okBody = await ok.text();
    assert.equal(ok.status, 200, `Expected 200, got ${ok.status}: ${okBody}`);

    const flags = loadPropertyFeatureFlags(db, 1);
    // 600 000 DA espèces (60 000 000 centimes) => 2% = 12 000 DA (1 200 000 centimes)
    const bigCashMinor = 60_000_000;

    // Avant effective_from : inactif (pas plafonné -> 12 000 DA)
    const before = computeStampDutyMinor(
      bigCashMinor,
      DEFAULT_DZ_STAMP_DUTY_BRACKETS,
      'CASH',
      extractFiscalActiveFlags(flags, '2026-12-31')
    );
    assert.equal(before, 1_200_000);

    // À partir de effective_from : plafonné à 10 000 DA (1 000 000 centimes)
    const after = computeStampDutyMinor(
      bigCashMinor,
      DEFAULT_DZ_STAMP_DUTY_BRACKETS,
      'CASH',
      extractFiscalActiveFlags(flags, '2027-01-01')
    );
    assert.equal(after, 1_000_000);
  });
});

test('Sprint 1.1-A #3 (ID-041): Accompagnants Police 24h (client DZ + conjoint étranger) & blocage strict_companion_police', async () => {
  await withServer(async (baseUrl, db) => {
    const receptionToken = await login(baseUrl, 'reception');
    const managerToken = await login(baseUrl, 'manager');

    // Récupérer la réservation en attente #4 (client DZ, 2 adultes, arrival=2026-12-30)
    const resRow = db
      .prepare(`SELECT id FROM reservations WHERE status = 'CONFIRMED' AND adults = 2 LIMIT 1`)
      .get() as { id: number };
    assert.ok(resRow?.id);

    // Activer strict_companion_police
    updatePropertyFeatureFlags(db, {
      propertyId: 1,
      actorUserId: 99,
      updates: [{ key: 'strict_companion_police', enabled: true, effectiveFrom: null }],
    });

    // Check-in bloqué car 1 occupant (PRIMARY) < 2 adultes
    const blocked = await fetch(`${baseUrl}/reservations/${resRow.id}/check-in`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'ci-strict-block-1',
      },
      body: JSON.stringify({ roomId: 202 }),
    });
    assert.equal(blocked.status, 409);
    const blockedBody = (await blocked.json()) as { error: string };
    assert.equal(blockedBody.error, 'COMPANIONS_INCOMPLETE');

    // Ajout conjoint étranger (FR)
    const addOcc = await fetch(`${baseUrl}/police/reservations/${resRow.id}/occupants`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${receptionToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        occupantRole: 'SPOUSE',
        lastName: 'Laurent',
        firstName: 'Camille',
        nationality: 'FR',
        birthDate: '1991-04-12',
        birthPlace: 'Lyon',
        idDocType: 'PASSPORT',
        idDocNumber: '22AB98765',
      }),
    });
    assert.equal(addOcc.status, 201);
    const addData = (await addOcc.json()) as { occupants: Array<{ id: number; occupantRole: string; isForeign: boolean }> };
    assert.equal(addData.occupants.length, 2);
    assert.equal(addData.occupants.some((o) => o.isForeign), true);

    // Suppression de PRIMARY interdite
    const primary = addData.occupants.find((o) => o.occupantRole === 'PRIMARY')!;
    const delPrimary = await fetch(
      `${baseUrl}/police/reservations/${resRow.id}/occupants/${primary.id}`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${receptionToken}` } }
    );
    assert.ok(delPrimary.status >= 400);

    // Check-in maintenant autorisé
    const ciOk = await fetch(`${baseUrl}/reservations/${resRow.id}/check-in`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${receptionToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'ci-strict-ok-1',
      },
      body: JSON.stringify({ roomId: 202 }),
    });
    assert.equal(ciOk.status, 200);

    // Alerte 24h Loi 08-11 remontée sur /inventory/reservations
    const invRes = await fetch(`${baseUrl}/inventory/reservations`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    const invData = (await invRes.json()) as { reservations: Array<{ id: number; nationality: string }> };
    const updatedRes = invData.reservations.find((r) => r.id === resRow.id)!;
    assert.equal(updatedRes.nationality, 'FR');

    // Registre CSV contient le conjoint étranger
    const csvRes = await fetch(`${baseUrl}/police/register.csv`, {
      headers: { Authorization: `Bearer ${receptionToken}` },
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('Laurent'));
    assert.ok(csvText.includes('22AB98765'));

    // PDF multi-occupants valide
    const pdfRes = await fetch(`${baseUrl}/police/reservations/${resRow.id}/pdf`, {
      headers: { Authorization: `Bearer ${receptionToken}` },
    });
    assert.equal(pdfRes.status, 200);
    const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
    assert.equal(new TextDecoder().decode(pdfBytes.slice(0, 5)), '%PDF-');
  });
});

test('Sprint 1.1-A #4 (ID-055): Logbook urgence, résolution, ack, RBAC HOUSEKEEPING & isolation property_id', async () => {
  await withServer(async (baseUrl, db) => {
    const receptionToken = await login(baseUrl, 'reception');
    const hkToken = await login(baseUrl, 'housekeeping');

    // Création consigne urgente
    const createRes = await fetch(`${baseUrl}/operations/logbook`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${receptionToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'VIP',
        priority: 'URGENT',
        roomId: 301,
        message: 'Accueil VIP Ministre 16h30',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { entry: { id: number } };

    // HOUSEKEEPING bloqué en 403 sur PAYMENT
    const hkPay = await fetch(`${baseUrl}/operations/logbook`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hkToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'PAYMENT',
        message: 'Vérifier caution espèces',
      }),
    });
    assert.equal(hkPay.status, 403);

    // Résolution
    const resolveRes = await fetch(`${baseUrl}/operations/logbook/${created.entry.id}/resolve`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${receptionToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(resolveRes.status, 200);

    // Accusé de réception de quart
    const ackRes = await fetch(`${baseUrl}/operations/logbook/ack`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${receptionToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ shiftSlot: 'MORNING' }),
    });
    assert.equal(ackRes.status, 201);

    // Isolation property_id : insérer une entrée sur property_id = 2 ne doit pas apparaître sur property_id = 1
    db.prepare(
      `INSERT INTO shift_logbook_entries (
         property_id, business_date, shift_slot, category, priority, message, created_by, created_at
       )
       VALUES (2, '2026-12-30', 'MORNING', 'HANDOVER', 'NORMAL', 'SECRET_PROP_2', 1, '2026-12-30T08:00:00+01:00')`
    ).run();

    const listRes = await fetch(`${baseUrl}/operations/logbook`, {
      headers: { Authorization: `Bearer ${receptionToken}` },
    });
    const listData = (await listRes.json()) as { entries: Array<{ message: string }> };
    assert.equal(
      listData.entries.some((e) => e.message === 'SECRET_PROP_2'),
      false
    );
  });
});
