import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const LOCAL_TMP_ROOT = resolve(process.cwd(), '.tmp-tests');
mkdirSync(LOCAL_TMP_ROOT, { recursive: true });

const DEV_RUNTIME_URL = pathToFileURL(
  fileURLToPath(new URL('./dev-runtime.ts', import.meta.url))
).href;

test('dev-runtime: auto-provisions and persists local dev secret, keeps strict production fail-fast', () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-dev-secret-'));
  const secretPath = join(dir, '.dev-session-secret');

  const childScript = `
    const { resolveRuntimeSessionSecret } = await import(${JSON.stringify(DEV_RUNTIME_URL)});
    try {
      const secret = resolveRuntimeSessionSecret({ devSecretPath: process.env.TEST_SECRET_PATH });
      console.log('SECRET:' + secret);
    } catch (err) {
      console.error(String(err && err.message ? err.message : err));
      process.exit(3);
    }
  `;

  const runChild = (env: Record<string, string>) =>
    spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', childScript], {
      env: { ...process.env, HELYS_SESSION_SECRET: '', TEST_SECRET_PATH: secretPath, ...env },
      encoding: 'utf8',
    });

  try {
    // 1. Production without secret -> strict fail-fast
    const prodMissing = runChild({ NODE_ENV: 'production', HELYS_SESSION_SECRET: '' });
    assert.notEqual(prodMissing.status, 0);
    assert.match(`${prodMissing.stdout}\n${prodMissing.stderr}`, /HELYS_SECURITY/);
    assert.equal(existsSync(secretPath), false, 'production must never auto-generate a dev secret');

    // 2. Production with short secret -> strict fail-fast
    const prodShort = runChild({ NODE_ENV: 'production', HELYS_SESSION_SECRET: 'short' });
    assert.notEqual(prodShort.status, 0);
    assert.match(`${prodShort.stdout}\n${prodShort.stderr}`, /HELYS_SESSION_SECRET trop court/);

    // 3. Development without secret -> generates & persists >= 64 hex chars
    const devFirst = runChild({ NODE_ENV: 'development', HELYS_SESSION_SECRET: '' });
    assert.equal(devFirst.status, 0, devFirst.stderr);
    assert.equal(existsSync(secretPath), true);
    const saved = readFileSync(secretPath, 'utf8').trim();
    assert.equal(saved.length, 64);
    assert.match(devFirst.stdout, new RegExp(`SECRET:${saved}`));

    // 4. Subsequent dev restart reuses persisted secret
    const devSecond = runChild({ NODE_ENV: 'development', HELYS_SESSION_SECRET: '' });
    assert.equal(devSecond.status, 0, devSecond.stderr);
    assert.match(devSecond.stdout, new RegExp(`SECRET:${saved}`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dev-runtime: blank DB boots onboarding-ready without hardcoded credentials', () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-blank-db-'));
  const dbPath = join(dir, 'blank.sqlite');

  const childScript = `
    const { bootstrapRuntimeDatabase } = await import(${JSON.stringify(DEV_RUNTIME_URL)});
    const db = bootstrapRuntimeDatabase({ dbPath: process.env.HELYS_DB_PATH, businessDate: '2026-06-15' });
    db.close();
    console.log('BLANK_BOOT_OK');
  `;

  try {
    const child = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', childScript], {
      env: {
        ...process.env,
        NODE_ENV: 'development',
        HELYS_DB_PATH: dbPath,
        HELYS_SEED_PASSWORD: '',
        HELYS_SEED_MANAGER_PIN: '',
      },
      encoding: 'utf8',
    });
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    assert.match(child.stdout, /BLANK_BOOT_OK/);

    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const usersCount = (db.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;
      assert.equal(usersCount, 0, 'zero hardcoded users on blank onboarding-ready boot');

      const state = db
        .prepare(`SELECT hotel_name, current_business_date, onboarding_pending FROM hotel_state WHERE id = 1`)
        .get() as { hotel_name: string; current_business_date: string; onboarding_pending: number };
      assert.equal(state.current_business_date, '2026-06-15');
      assert.equal(state.onboarding_pending, 1);

      const tcCount = (db.prepare(`SELECT COUNT(*) AS n FROM transaction_codes`).get() as { n: number }).n;
      assert.ok(tcCount >= 13);

      const policyCount = (
        db.prepare(`SELECT COUNT(*) AS n FROM hotel_security_policy WHERE id = 1`).get() as { n: number }
      ).n;
      assert.equal(policyCount, 1);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
