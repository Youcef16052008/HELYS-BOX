import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { bootstrapCoreV2Database } from './sqlite-bootstrap.ts';
import { verifyManagerPin } from '../../core/ledger/accounting.ts';
import { readManagerPin } from '../api/idempotency.ts';

process.env.NODE_ENV = 'test';

// Regle d'isolation : aucun fichier de test ne doit sortir de HELYS-CODE.
const LOCAL_TMP_ROOT = resolve(process.cwd(), '.tmp-tests');
mkdirSync(LOCAL_TMP_ROOT, { recursive: true });

const BOOTSTRAP_URL = pathToFileURL(
  fileURLToPath(new URL('./sqlite-bootstrap.ts', import.meta.url))
).href;

function withRealDb<T>(fn: (db: DatabaseSync, dbPath: string, dir: string) => T): T {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-p0-'));
  const dbPath = join(dir, 'p0-real.sqlite');
  const db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
  try {
    return fn(db, dbPath, dir);
  } finally {
    try {
      db.close();
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // Windows peut conserver brievement un handle WAL.
      }
    }
  }
}

test('a) fichier disque reel en WAL : les 4 PRAGMA sont actifs', () => {
  withRealDb((db, dbPath) => {
    assert.equal(existsSync(dbPath), true, 'la base doit exister sur disque');

    const wal = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    assert.equal(String(wal.journal_mode).toLowerCase(), 'wal');

    const fk = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    assert.equal(fk.foreign_keys, 1);

    const sync = db.prepare('PRAGMA synchronous').get() as { synchronous: number };
    assert.equal(sync.synchronous, 2);

    const busy = db.prepare('PRAGMA busy_timeout').get() as { timeout: number };
    assert.equal(busy.timeout, 5000);

    assert.equal(readManagerPin({ header: () => undefined, body: {} } as never), undefined);
  });
});

test('b) cashier_sessions ferme : UPDATE et DELETE rejetes par trigger', () => {
  withRealDb((db) => {
    const open = db
      .prepare(`SELECT id FROM cashier_sessions WHERE status = 'OPEN' ORDER BY id LIMIT 1`)
      .get() as { id: number } | undefined;
    assert.ok(open, 'une session OPEN issue du seed est attendue');

    // La transition OPEN -> CLOSED reste autorisee.
    db.prepare(`UPDATE cashier_sessions SET status = 'CLOSED', closed_at = datetime('now') WHERE id = ?`).run(
      open.id
    );

    assert.throws(
      () => db.prepare(`UPDATE cashier_sessions SET opening_float_minor = 1 WHERE id = ?`).run(open.id),
      /CASHIER_SHIFT_SEALED/
    );
    assert.throws(
      () => db.prepare(`UPDATE cashier_sessions SET status = 'OPEN' WHERE id = ?`).run(open.id),
      /CASHIER_SHIFT_SEALED/
    );
    assert.throws(
      () => db.prepare(`DELETE FROM cashier_sessions WHERE id = ?`).run(open.id),
      /CASHIER_SHIFT_SEALED/
    );

    const still = db
      .prepare(`SELECT status, opening_float_minor FROM cashier_sessions WHERE id = ?`)
      .get(open.id) as { status: string; opening_float_minor: number };
    assert.equal(still.status, 'CLOSED');
    assert.notEqual(still.opening_float_minor, 1);
  });
});

test('c) folios : DELETE rejete et folio_windows preserves', () => {
  withRealDb((db) => {
    const folio = db.prepare(`SELECT id FROM folios ORDER BY id LIMIT 1`).get() as
      | { id: number }
      | undefined;
    assert.ok(folio, 'un folio issu du seed est attendu');
    const windowsBefore = (
      db.prepare(`SELECT COUNT(*) AS n FROM folio_windows WHERE folio_id = ?`).get(folio.id) as { n: number }
    ).n;
    assert.ok(windowsBefore > 0);

    assert.throws(
      () => db.prepare(`DELETE FROM folios WHERE id = ?`).run(folio.id),
      /FOLIO_DELETE_FORBIDDEN/
    );

    const remains = db.prepare(`SELECT COUNT(*) AS n FROM folios WHERE id = ?`).get(folio.id) as { n: number };
    assert.equal(remains.n, 1);
    const windowsAfter = (
      db.prepare(`SELECT COUNT(*) AS n FROM folio_windows WHERE folio_id = ?`).get(folio.id) as { n: number }
    ).n;
    assert.equal(windowsAfter, windowsBefore);
  });
});

test('d) hotel_state.current_business_date : modification directe rejetee', () => {
  withRealDb((db) => {
    const before = (
      db.prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`).get() as {
        current_business_date: string;
      }
    ).current_business_date;

    assert.throws(
      () =>
        db
          .prepare(`UPDATE hotel_state SET current_business_date = '2031-01-01' WHERE id = 1`)
          .run(),
      /BUSINESS_DATE_LOCKED/
    );

    // Un UPDATE qui ne touche pas la date metier reste autorise.
    db.prepare(`UPDATE hotel_state SET updated_at = datetime('now') WHERE id = 1`).run();

    const after = (
      db.prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`).get() as {
        current_business_date: string;
      }
    ).current_business_date;
    assert.equal(after, before);
  });
});

test('e) stamp_duty_brackets : INSERT, UPDATE et DELETE journalises dans audit_logs', () => {
  withRealDb((db) => {
    const countLogs = () =>
      (
        db
          .prepare(`SELECT COUNT(*) AS n FROM audit_logs WHERE entity_type = 'stamp_duty_brackets'`)
          .get() as { n: number }
      ).n;

    assert.equal(countLogs(), 0);

    db.prepare(
      `INSERT INTO stamp_duty_brackets
        (effective_from, min_amount_minor, max_amount_minor, rate_bps, min_duty_minor, max_duty_minor, is_active)
       VALUES ('2027-01-01', 0, 100, 0, 0, 0, 1)`
    ).run();
    const inserted = db.prepare(`SELECT MAX(id) AS id FROM stamp_duty_brackets`).get() as { id: number };
    assert.equal(countLogs(), 1);

    db.prepare(`UPDATE stamp_duty_brackets SET rate_bps = 250 WHERE id = ?`).run(inserted.id);
    assert.equal(countLogs(), 2);

    db.prepare(`DELETE FROM stamp_duty_brackets WHERE id = ?`).run(inserted.id);
    assert.equal(countLogs(), 3);

    const logs = db
      .prepare(
        `SELECT entity_id, action, user_id, payload
         FROM audit_logs WHERE entity_type = 'stamp_duty_brackets' ORDER BY id ASC`
      )
      .all() as Array<{ entity_id: number; action: string; user_id: number; payload: string }>;

    assert.deepEqual(
      logs.map((l) => l.action),
      ['STAMP_DUTY_BRACKET_INSERT', 'STAMP_DUTY_BRACKET_UPDATE', 'STAMP_DUTY_BRACKET_DELETE']
    );
    assert.ok(logs.every((l) => l.entity_id === inserted.id));
    assert.ok(logs.every((l) => Number.isInteger(l.user_id)));

    const insertPayload = JSON.parse(logs[0].payload) as Record<string, unknown>;
    const updatePayload = JSON.parse(logs[1].payload) as Record<string, unknown>;
    const deletePayload = JSON.parse(logs[2].payload) as Record<string, unknown>;
    assert.equal(insertPayload.event, 'INSERT');
    assert.equal(insertPayload.rate_bps, 0);
    assert.equal(updatePayload.event, 'UPDATE');
    assert.equal(updatePayload.old_rate_bps, 0);
    assert.equal(updatePayload.new_rate_bps, 250);
    assert.equal(deletePayload.event, 'DELETE');
  });
});

test('f) absence des comptes verify... et rejet des identifiants par defaut hors NODE_ENV=test', () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-p0-sec-'));
  try {
    // 1. Base neuve sur disque : aucun compte verify...@helys.dz.
    const freshPath = join(dir, 'fresh.sqlite');
    const fresh = bootstrapCoreV2Database({ dbPath: freshPath, businessDate: '2026-06-15' });
    const verifyCount = (
      fresh
        .prepare(`SELECT COUNT(*) AS n FROM users WHERE LOWER(username) LIKE 'verify%@helys.dz'`)
        .get() as { n: number }
    ).n;
    assert.equal(verifyCount, 0);
    fresh.close();

    // 2. Un compte verify injecte est purge au bootstrap suivant.
    const purgeDb = new DatabaseSync(freshPath);
    purgeDb
      .prepare(
        `INSERT INTO users (username, password_hash, full_name, role, is_active)
         VALUES ('verify55075@helys.dz', 'x', 'verify', 'ADMIN', 0)`
      )
      .run();
    purgeDb.close();
    const reopened = bootstrapCoreV2Database({ dbPath: freshPath, businessDate: '2026-06-15' });
    const afterPurge = (
      reopened
        .prepare(`SELECT COUNT(*) AS n FROM users WHERE LOWER(username) LIKE 'verify%@helys.dz'`)
        .get() as { n: number }
    ).n;
    assert.equal(afterPurge, 0);
    reopened.close();

    const childScript = `
      const { bootstrapCoreV2Database } = await import(${JSON.stringify(BOOTSTRAP_URL)});
      const db = bootstrapCoreV2Database({ dbPath: process.env.HELYS_DB_PATH, businessDate: '2026-06-15' });
      db.close();
      console.log('BOOTSTRAP_OK');
    `;
    const runChild = (env: Record<string, string>) =>
      spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', childScript], {
        env: { ...process.env, NODE_ENV: 'production', HELYS_SEED_PASSWORD: '', HELYS_SEED_MANAGER_PIN: '', ...env },
        encoding: 'utf8',
      });

    // 3. Hors test, sans variables d'environnement : bootstrap refuse.
    const noEnv = runChild({ HELYS_DB_PATH: join(dir, 'prod-none.sqlite') });
    assert.notEqual(noEnv.status, 0);
    assert.match(`${noEnv.stdout}\n${noEnv.stderr}`, /HELYS_SECURITY/);

    // 4. Hors test, identifiants par defaut explicites : refuses aussi.
    const defaultEnv = runChild({
      HELYS_DB_PATH: join(dir, 'prod-default.sqlite'),
      HELYS_SEED_PASSWORD: 'helys2026',
      HELYS_SEED_MANAGER_PIN: '4829',
    });
    assert.notEqual(defaultEnv.status, 0);
    assert.match(`${defaultEnv.stdout}\n${defaultEnv.stderr}`, /HELYS_SECURITY/);

    // 5. Hors test, variables fortes : bootstrap OK et identifiants reels poses.
    const strongPath = join(dir, 'prod-strong.sqlite');
    const strong = runChild({
      HELYS_DB_PATH: strongPath,
      HELYS_SEED_PASSWORD: 'Pilote!2026-Strong-Pass',
      HELYS_SEED_MANAGER_PIN: '7391',
    });
    assert.equal(strong.status, 0, strong.stderr);
    assert.match(strong.stdout, /BOOTSTRAP_OK/);

    const prodDb = new DatabaseSync(strongPath);
    const manager = prodDb
      .prepare(`SELECT password_hash FROM users WHERE username = 'manager'`)
      .get() as { password_hash: string };
    assert.equal(verifyManagerPin('helys2026', manager.password_hash), false);
    assert.equal(verifyManagerPin('Pilote!2026-Strong-Pass', manager.password_hash), true);

    const policy = prodDb
      .prepare(`SELECT manager_pin_hash FROM hotel_security_policy WHERE property_id = 1`)
      .get() as { manager_pin_hash: string };
    assert.equal(verifyManagerPin('4829', policy.manager_pin_hash), false);
    assert.equal(verifyManagerPin('7391', policy.manager_pin_hash), true);
    prodDb.close();

    // 6. Le PIN gestionnaire par defaut est aussi bloque a la lecture HTTP hors test.
    const prevEnv = process.env.NODE_ENV;
    try {
      const fakeReq = { header: () => '4829', body: {} } as never;
      process.env.NODE_ENV = 'production';
      assert.equal(readManagerPin(fakeReq), undefined);
      process.env.NODE_ENV = 'test';
      assert.equal(readManagerPin(fakeReq), '4829');
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows peut conserver brievement un handle WAL : le nettoyage ne doit pas faire echouer le test.
    }
  }
});
