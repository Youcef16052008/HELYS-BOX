import test from 'node:test';
import assert from 'node:assert/strict';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { createWalSafeBackup } from '../db/backup-service.ts';
import { createCoreV2ApiRouter } from '../api/core-v2-app.ts';
import { createReservation } from '../inventory/reservation-service.ts';
import { checkInReservation } from '../operations/frontdesk-service.ts';
import { postCharge } from '../ledger/folio-service.ts';
import { getFolioSummary } from '../ledger/folio-query-service.ts';
import { verifyLedgerChain } from '../ledger/ledger-helpers.ts';
import { runAtomicNightAudit } from '../night-audit/night-audit-service.ts';
import { verifyNightAuditChain } from '../night-audit/precheck-and-chain.ts';

process.env.NODE_ENV = 'test';

const LOCAL_TMP_ROOT = resolve(process.cwd(), '.tmp-tests');
mkdirSync(LOCAL_TMP_ROOT, { recursive: true });

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(LOCAL_TMP_ROOT, prefix));
}

function getTxCodeId(db: DatabaseSync, code: string): number {
  const row = db
    .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = ? LIMIT 1`)
    .get(code.toUpperCase()) as { id: number } | undefined;
  assert.ok(row, `Transaction code ${code} not found`);
  return row.id;
}

async function startTestServer(db: DatabaseSync) {
  const app = express();
  app.use(express.json());
  app.use('/api/v2', createCoreV2ApiRouter(db, { sessionSecret: 'chaos-drill-secret-2026' }));
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/v2`;

  const loginRes = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'manager', password: 'helys2026' }),
  });
  assert.equal(loginRes.status, 200, 'manager login must succeed');
  const auth = (await loginRes.json()) as { token: string; user: { id: number } };

  return {
    baseUrl,
    token: auth.token,
    userId: auth.user.id,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

function collectDistFiles(dir: string): string[] {
  const results: string[] = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectDistFiles(full));
    else if (/\.(html|js|mjs|css)$/i.test(entry.name)) results.push(full);
  }
  return results;
}

test('Chaos 1 — Concurrence sur la derniere chambre : 1 seul 201, 1 seul 409, 0 double-booking', async () => {
  const dir = makeTempDir('chaos-last-room-');
  const dbPath = join(dir, 'chaos1.sqlite');
  const db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
  const srv = await startTestServer(db);

  try {
    // Type de chambre avec exactement 1 seule chambre disponible
    const rtInsert = db
      .prepare(
        `INSERT INTO room_types (property_id, code, name, base_rate_minor)
         VALUES (1, 'LAST', 'Derniere Chambre', 1500000)`
      )
      .run();
    const roomTypeId = Number(rtInsert.lastInsertRowid);
    const roomInsert = db
      .prepare(
        `INSERT INTO rooms (property_id, room_number, room_type_id, floor, hk_status, fo_status)
         VALUES (1, '901', ?, '9', 'CLEAN', 'VACANT')`
      )
      .run(roomTypeId);
    const roomId = Number(roomInsert.lastInsertRowid);

    const payloadA = { guestProfileId: 5, departureDate: '2026-06-16', adults: 1, roomTypeId, roomId, ratePlanId: 1, paymentMethod: 'CASH' };
    const payloadB = { guestProfileId: 6, departureDate: '2026-06-16', adults: 1, roomTypeId, roomId, ratePlanId: 1, paymentMethod: 'CASH' };

    const [resA, resB] = await Promise.all([
      fetch(`${srv.baseUrl}/walk-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${srv.token}`, 'Idempotency-Key': 'chaos-walkin-a' },
        body: JSON.stringify(payloadA),
      }),
      fetch(`${srv.baseUrl}/walk-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${srv.token}`, 'Idempotency-Key': 'chaos-walkin-b' },
        body: JSON.stringify(payloadB),
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409], `Expected [201, 409], got ${JSON.stringify(statuses)}`);

    const activeNights = db
      .prepare(
        `SELECT COUNT(*) AS n
         FROM reservation_nights
         WHERE room_id = ? AND stay_date = '2026-06-15'
           AND status NOT IN ('CANCELLED', 'NO_SHOW', 'RELEASED')`
      )
      .get(roomId) as { n: number };
    assert.equal(activeNights.n, 1, 'Exactly 1 active reservation_nights must exist for room 901');
  } finally {
    await srv.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Chaos 2 — Double-clic paiement & coupure apres validation (Idempotency-Key)', async () => {
  const dir = makeTempDir('chaos-idempotency-');
  const dbPath = join(dir, 'chaos2.sqlite');
  const db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
  const srv = await startTestServer(db);

  try {
    const resv = createReservation(db, {
      guestProfileId: 5,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      paymentMethod: 'CASH',
      createdByUserId: srv.userId,
    });
    checkInReservation(db, { reservationId: resv.id, roomId: 101, actorUserId: srv.userId });

    // Ouvre une session de caisse pour le manager si absente
    const openSession = db
      .prepare(`SELECT id, expected_drop_minor FROM cashier_sessions WHERE user_id = ? AND status = 'OPEN'`)
      .get(srv.userId) as { id: number; expected_drop_minor: number } | undefined;
    let sessionId: number;
    let initialDropMinor: number;
    if (openSession) {
      sessionId = openSession.id;
      initialDropMinor = openSession.expected_drop_minor;
    } else {
      const ins = db
        .prepare(
          `INSERT INTO cashier_sessions (property_id, user_id, business_date, status, opening_float_minor, expected_drop_minor)
           VALUES (1, ?, '2026-06-15', 'OPEN', 0, 0)`
        )
        .run(srv.userId);
      sessionId = Number(ins.lastInsertRowid);
      initialDropMinor = 0;
    }

    const roomCodeId = getTxCodeId(db, 'ROOM');
    const cashCodeId = getTxCodeId(db, 'CASH');
    const timbreCodeId = getTxCodeId(db, 'TIMBRE');

    postCharge(db, {
      reservationId: resv.id,
      transactionCodeId: roomCodeId,
      amountMinor: 1_000_000, // 10 000,00 DA + TVA 9% = 10 900,00 DA
      windowNo: 1,
      reference: 'CHAOS2-ROOM',
      actorUserId: srv.userId,
      actorRole: 'MANAGER',
    });

    const summaryBefore = getFolioSummary(db, resv.id);
    const dueMinor = summaryBefore.totalBalanceMinor;
    assert.equal(dueMinor, 1_090_000);

    const idempKey = 'chaos2-cash-pay-001';
    const body = JSON.stringify({
      transactionCodeId: cashCodeId,
      entryType: 'PAYMENT',
      amountMinor: dueMinor,
      windowNo: 1,
      isCashMovement: true,
      applyStampDuty: true,
      reference: 'CHAOS2-CASH',
    });

    // Rafale de 2 requetes identiques simultanees
    const [p1, p2] = await Promise.all([
      fetch(`${srv.baseUrl}/folios/${resv.id}/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${srv.token}`, 'Idempotency-Key': idempKey },
        body,
      }),
      fetch(`${srv.baseUrl}/folios/${resv.id}/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${srv.token}`, 'Idempotency-Key': idempKey },
        body,
      }),
    ]);

    // Re-emission identique apres coupure reseau simulee
    const p3 = await fetch(`${srv.baseUrl}/folios/${resv.id}/payments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${srv.token}`, 'Idempotency-Key': idempKey },
      body,
    });

    assert.equal(p1.status, 201);
    assert.equal(p2.status, 201);
    assert.equal(p3.status, 201);
    assert.equal(p3.headers.get('x-idempotency-replayed'), 'true');

    const json1 = (await p1.json()) as { entryId: number; stampDutyMinor: number };
    const json2 = (await p2.json()) as { entryId: number; stampDutyMinor: number };
    const json3 = (await p3.json()) as { entryId: number; stampDutyMinor: number };
    assert.equal(json1.entryId, json2.entryId);
    assert.equal(json1.entryId, json3.entryId);
    assert.ok(json1.stampDutyMinor > 0, 'Stamp duty must be applied on cash payment');

    const window1Id = summaryBefore.windows.find((w) => w.windowNo === 1)!.id;
    const payCount = db
      .prepare(
        `SELECT COUNT(*) AS n FROM ledger_entries
         WHERE folio_window_id = ? AND transaction_code_id = ? AND entry_type = 'PAYMENT'`
      )
      .get(window1Id, cashCodeId) as { n: number };
    const timbreCount = db
      .prepare(
        `SELECT COUNT(*) AS n FROM ledger_entries
         WHERE folio_window_id = ? AND transaction_code_id = ?`
      )
      .get(window1Id, timbreCodeId) as { n: number };

    assert.equal(payCount.n, 1, 'Exactly 1 PAYMENT entry must exist');
    assert.equal(timbreCount.n, 1, 'Exactly 1 TIMBRE entry must exist');

    const sessionAfter = db
      .prepare(`SELECT expected_drop_minor FROM cashier_sessions WHERE id = ?`)
      .get(sessionId) as { expected_drop_minor: number };
    assert.equal(
      sessionAfter.expected_drop_minor - initialDropMinor,
      dueMinor + json1.stampDutyMinor,
      'Cashier expected_drop_minor must be credited exactly once (principal + stamp duty)'
    );

    const summaryAfter = getFolioSummary(db, resv.id);
    assert.equal(summaryAfter.totalBalanceMinor, 0, 'Folio balance must be exactly 0');
  } finally {
    await srv.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Chaos 3 — Crash atomique en plein Night Audit + reprise + preuve 100% hors-ligne', () => {
  const dir = makeTempDir('chaos-night-audit-');
  const dbPath = join(dir, 'chaos3.sqlite');
  const db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });

  try {
    const resv = createReservation(db, {
      guestProfileId: 5,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-17',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      paymentMethod: 'CARD',
      createdByUserId: 2,
    });
    checkInReservation(db, { reservationId: resv.id, roomId: 101, actorUserId: 2 });

    const ledgerCountBefore = (db.prepare(`SELECT COUNT(*) AS n FROM ledger_entries`).get() as { n: number }).n;

    // Injecte un crash en plein milieu de la cloture Night Audit
    db.exec(`
      CREATE TRIGGER chaos_abort_night_audit
      BEFORE UPDATE OF status ON night_audit_runs
      WHEN NEW.status = 'COMPLETED'
      BEGIN
        SELECT RAISE(ABORT, 'CHAOS_SIMULATED_CRASH');
      END;
    `);

    assert.throws(
      () => runAtomicNightAudit(db, { propertyId: 1, actorUserId: 1, allowOverdueDepartures: true }),
      /CHAOS_SIMULATED_CRASH/
    );

    // Verification rollback atomique complet
    const hsDate = (db.prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`).get() as { current_business_date: string }).current_business_date;
    const propDate = (db.prepare(`SELECT current_business_date FROM properties WHERE id = 1`).get() as { current_business_date: string }).current_business_date;
    const naRunsCount = (db.prepare(`SELECT COUNT(*) AS n FROM night_audit_runs`).get() as { n: number }).n;
    const ledgerCountAfterFail = (db.prepare(`SELECT COUNT(*) AS n FROM ledger_entries`).get() as { n: number }).n;

    assert.equal(hsDate, '2026-06-15');
    assert.equal(propDate, '2026-06-15');
    assert.equal(naRunsCount, 0, 'No partial night_audit_runs row may remain after rollback');
    assert.equal(ledgerCountAfterFail, ledgerCountBefore, 'No partial ledger postings may remain after rollback');

    // Leve la panne et relance le Night Audit
    db.exec(`DROP TRIGGER chaos_abort_night_audit;`);
    const auditResult = runAtomicNightAudit(db, {
      propertyId: 1,
      actorUserId: 1,
      allowOverdueDepartures: true,
    });

    assert.equal(auditResult.status, 'COMPLETED');
    assert.match(auditResult.auditHash ?? '', /^[0-9a-f]{64}$/);
    const hsNext = (db.prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`).get() as { current_business_date: string }).current_business_date;
    const propNext = (db.prepare(`SELECT current_business_date FROM properties WHERE id = 1`).get() as { current_business_date: string }).current_business_date;
    assert.equal(hsNext, '2026-06-16');
    assert.equal(propNext, '2026-06-16');

    // Preuve statique 100% hors-ligne sur diyafa/dist
    const distDir = resolve(process.cwd(), 'diyafa', 'dist');
    const distFiles = collectDistFiles(distDir);
    assert.ok(distFiles.length > 0, 'diyafa/dist must exist (run vite build first)');
    const forbidden = [
      'fonts.googleapis.com',
      'fonts.gstatic.com',
      'cdn.jsdelivr.net',
      'unpkg.com',
      'cdnjs.cloudflare.com',
    ];
    for (const file of distFiles) {
      const content = readFileSync(file, 'utf8');
      for (const host of forbidden) {
        assert.equal(content.includes(host), false, `Forbidden external URL "${host}" found in ${file}`);
      }
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Chaos 4 — Backup VACUUM INTO & Restauration isolee avec verification cryptographique', () => {
  const dir = makeTempDir('chaos-backup-restore-');
  const dbPath = join(dir, 'source.sqlite');
  const backupDir = join(dir, 'backups');
  const restoreDir = join(dir, 'restore');
  mkdirSync(backupDir, { recursive: true });
  mkdirSync(restoreDir, { recursive: true });

  const db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
  let restoredDb: DatabaseSync | null = null;

  try {
    const resv = createReservation(db, {
      guestProfileId: 5,
      arrivalDate: '2026-06-15',
      departureDate: '2026-06-16',
      adults: 1,
      roomTypeId: 1,
      ratePlanId: 1,
      paymentMethod: 'CARD',
      createdByUserId: 2,
    });
    checkInReservation(db, { reservationId: resv.id, roomId: 101, actorUserId: 2 });
    const roomCodeId = getTxCodeId(db, 'ROOM');
    postCharge(db, {
      reservationId: resv.id,
      transactionCodeId: roomCodeId,
      amountMinor: 1_200_000,
      windowNo: 1,
      reference: 'CHAOS4-ROOM',
      actorUserId: 1,
      actorRole: 'MANAGER',
    });
    runAtomicNightAudit(db, { propertyId: 1, actorUserId: 1, allowOverdueDepartures: true });

    const sourceDate = (db.prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`).get() as { current_business_date: string }).current_business_date;
    const sourceInvoiceCount = (db.prepare(`SELECT COUNT(*) AS n FROM invoices`).get() as { n: number }).n;
    const sourceBalance = getFolioSummary(db, resv.id).totalBalanceMinor;

    const backup = createWalSafeBackup({ dbPath, outPath: backupDir });
    assert.ok(existsSync(backup.backupPath));
    assert.ok(existsSync(backup.manifestPath));
    assert.match(backup.manifest.backup_sha256, /^[0-9a-f]{64}$/);

    // Copie UNIQUEMENT le fichier .sqlite (sans -wal ni -shm) dans un dossier isole
    const restoredPath = join(restoreDir, 'restored-only.sqlite');
    const t0 = performance.now();
    copyFileSync(backup.backupPath, restoredPath);
    assert.equal(existsSync(`${restoredPath}-wal`), false);
    assert.equal(existsSync(`${restoredPath}-shm`), false);

    restoredDb = new DatabaseSync(restoredPath);
    const integrity = (restoredDb.prepare(`PRAGMA integrity_check`).get() as { integrity_check: string }).integrity_check;
    const restoredDate = (restoredDb.prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`).get() as { current_business_date: string }).current_business_date;
    const restoredInvoiceCount = (restoredDb.prepare(`SELECT COUNT(*) AS n FROM invoices`).get() as { n: number }).n;
    const restoredBalance = getFolioSummary(restoredDb, resv.id).totalBalanceMinor;
    const ledgerChain = verifyLedgerChain(restoredDb);
    const naChain = verifyNightAuditChain(restoredDb);
    const restoreMs = Math.round((performance.now() - t0) * 100) / 100;

    console.log(`[Chaos 4] Isolated restore + integrity + hash chains verified in ${restoreMs} ms`);

    assert.equal(integrity, 'ok');
    assert.equal(restoredDate, sourceDate);
    assert.equal(restoredInvoiceCount, sourceInvoiceCount);
    assert.equal(restoredBalance, sourceBalance);
    assert.equal(ledgerChain.valid, true, 'Restored ledger hash chain must be valid');
    assert.equal(naChain.valid, true, 'Restored night audit hash chain must be valid');
  } finally {
    restoredDb?.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
