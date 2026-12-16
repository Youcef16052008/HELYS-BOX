import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { bootstrapCoreV2Database } from './sqlite-bootstrap.ts';
import { createWalSafeBackup } from './backup-service.ts';
import { runAtomicNightAudit } from '../night-audit/night-audit-service.ts';

process.env.NODE_ENV = 'test';

const LOCAL_TMP_ROOT = resolve(process.cwd(), '.tmp-tests');
mkdirSync(LOCAL_TMP_ROOT, { recursive: true });

const AUTH_URL = pathToFileURL(fileURLToPath(new URL('../api/session-auth.ts', import.meta.url))).href;
const BOOTSTRAP_URL = pathToFileURL(fileURLToPath(new URL('./sqlite-bootstrap.ts', import.meta.url))).href;

// ---------------------------------------------------------------------------
// b) Secret de session : refus de demarrage hors test si absent ou trop court
// ---------------------------------------------------------------------------
test('b) HELYS_SESSION_SECRET : refus hors test si absent ou < 32 caracteres, fallback en test', () => {
  const childScript = `
    const { resolveSessionSecret } = await import(${JSON.stringify(AUTH_URL)});
    try {
      const secret = resolveSessionSecret();
      console.log('SECRET_OK:' + secret.length);
    } catch (err) {
      console.error(String(err && err.message ? err.message : err));
      process.exit(3);
    }
  `;

  const runChild = (env: Record<string, string>) =>
    spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', childScript], {
      env: { ...process.env, HELYS_SESSION_SECRET: '', ...env },
      encoding: 'utf8',
    });

  // 1. Hors test, secret absent -> refus explicite
  const missing = runChild({ NODE_ENV: 'production', HELYS_SESSION_SECRET: '' });
  assert.notEqual(missing.status, 0, 'sans secret le demarrage doit echouer');
  assert.match(`${missing.stdout}\n${missing.stderr}`, /HELYS_SECURITY/);
  assert.match(`${missing.stdout}\n${missing.stderr}`, /HELYS_SESSION_SECRET absent/);

  // 2. Hors test, secret trop court -> refus explicite
  const short = runChild({ NODE_ENV: 'production', HELYS_SESSION_SECRET: 'trop-court' });
  assert.notEqual(short.status, 0);
  assert.match(`${short.stdout}\n${short.stderr}`, /HELYS_SESSION_SECRET trop court/);

  // 3. Hors test, secret de 31 caracteres -> encore refuse (limite stricte 32)
  const almost = runChild({ NODE_ENV: 'production', HELYS_SESSION_SECRET: 'a'.repeat(31) });
  assert.notEqual(almost.status, 0);
  assert.match(`${almost.stdout}\n${almost.stderr}`, /trop court \(31 caracteres, minimum 32\)/);

  // 4. Hors test, secret >= 32 -> accepte
  const strong = runChild({ NODE_ENV: 'production', HELYS_SESSION_SECRET: 'a'.repeat(32) });
  assert.equal(strong.status, 0, strong.stderr);
  assert.match(strong.stdout, /SECRET_OK:32/);

  // 5. En test, fallback dedie : demarrage sans variable
  const testFallback = runChild({ NODE_ENV: 'test', HELYS_SESSION_SECRET: '' });
  assert.equal(testFallback.status, 0, testFallback.stderr);
  assert.match(testFallback.stdout, /SECRET_OK:/);
});

// ---------------------------------------------------------------------------
// c) HELYS_SEED_MODE=production : base neuve sans donnees fictives
// ---------------------------------------------------------------------------
test('c) seed production : base neuve sans reservation, folio ni ledger_entries, compte initial unique', () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-seed-prod-'));
  const dbPath = join(dir, 'production.sqlite');

  const childScript = `
    const { bootstrapCoreV2Database } = await import(${JSON.stringify(BOOTSTRAP_URL)});
    const db = bootstrapCoreV2Database({ dbPath: process.env.HELYS_DB_PATH, businessDate: '2026-06-15' });
    db.close();
    console.log('BOOTSTRAP_OK');
  `;

  try {
    const child = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', childScript], {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HELYS_DB_PATH: dbPath,
        HELYS_SEED_MODE: 'production',
        HELYS_SEED_PASSWORD: 'Pilote!2026-Strong-Pass',
        HELYS_SEED_MANAGER_PIN: '7391',
      },
      encoding: 'utf8',
    });
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    assert.match(child.stdout, /BOOTSTRAP_OK/);

    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const count = (table: string) =>
        (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

      // Aucune donnee operationnelle fictive
      assert.equal(count('reservations'), 0, 'aucune reservation fictive en production');
      assert.equal(count('reservation_nights'), 0);
      assert.equal(count('folios'), 0, 'aucun folio fictif en production');
      assert.equal(count('folio_windows'), 0);
      assert.equal(count('ledger_entries'), 0, 'aucune ecriture de grand livre fictive');
      assert.equal(count('cashier_sessions'), 0);
      assert.equal(count('profiles'), 0);
      assert.equal(count('night_audit_runs'), 0);

      // Configuration hotel + fiscale bien presente
      assert.equal(count('hotel_state'), 1);
      assert.equal(count('organizations'), 1);
      assert.equal(count('properties'), 1);
      assert.equal(count('stamp_duty_brackets'), 4, 'table fiscale initialisee');
      assert.ok(count('transaction_codes') >= 13, 'codes transaction fiscaux initialises');
      assert.equal(count('hotel_security_policy'), 1);

      // Un seul compte initial, role MANAGER, pas de mot de passe partage entre roles
      const users = db.prepare(`SELECT username, role FROM users ORDER BY id`).all() as Array<{
        username: string;
        role: string;
      }>;
      assert.equal(users.length, 1);
      assert.equal(users[0].username, 'manager');
      assert.equal(users[0].role, 'MANAGER');
      assert.equal(count('users'), 1);

      // Mode WAL reel conserve
      const wal = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
      assert.equal(wal.journal_mode.toLowerCase(), 'wal');
    } finally {
      db.close();
    }
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows peut conserver un handle WAL quelques millisecondes.
    }
  }
});

// ---------------------------------------------------------------------------
// d) Backup automatique post-Night Audit via HELYS_BACKUP_DIR
// ---------------------------------------------------------------------------
test('d) Night Audit COMPLETED : backup VACUUM INTO + manifeste JSON automatiques dans HELYS_BACKUP_DIR', () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-auto-backup-'));
  const dbPath = join(dir, 'audit.sqlite');
  const backupDir = join(dir, 'backups');
  const previousBackupDir = process.env.HELYS_BACKUP_DIR;

  try {
    const db = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
    process.env.HELYS_BACKUP_DIR = backupDir;

    try {
      assert.equal(existsSync(backupDir), false, 'le dossier de backup ne doit pas exister avant');

      const result = runAtomicNightAudit(db, { actorUserId: 1 });
      assert.equal(result.status, 'COMPLETED');
      assert.equal(result.summary.nextBusinessDate, '2026-06-16');

      // Backup automatique expose dans le resultat
      assert.ok(result.autoBackup, 'un backup automatique doit etre produit apres le Night Audit');
      const backupPath = result.autoBackup!.backupPath;
      const manifestPath = result.autoBackup!.manifestPath;

      assert.equal(existsSync(backupPath), true, 'fichier de backup genere');
      assert.equal(existsSync(manifestPath), true, 'manifeste JSON genere');
      assert.ok(resolve(backupPath).startsWith(resolve(backupDir)), 'backup ecrit dans HELYS_BACKUP_DIR');
      assert.match(backupPath, /helys-backup-\d{8}T\d{6}Z\.sqlite$/);

      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        manifest_version: number;
        backup_file: string;
        backup_sha256: string;
        backup_size_bytes: number;
        current_business_date: string;
        last_audit_run_id: number;
        last_audit_business_date: string;
        table_counts: Record<string, number>;
      };
      assert.equal(manifest.manifest_version, 1);
      assert.equal(manifest.current_business_date, '2026-06-16');
      assert.equal(manifest.last_audit_run_id, result.id);
      assert.equal(manifest.last_audit_business_date, '2026-06-15');
      assert.ok(manifest.backup_sha256.length === 64);
      assert.ok(manifest.backup_size_bytes > 0);
      assert.equal(manifest.table_counts.night_audit_runs, 1);

      // Le backup est une base autonome et coherente
      const restored = new DatabaseSync(backupPath, { readOnly: true });
      try {
        assert.equal(
          (restored.prepare(`SELECT COUNT(*) AS n FROM night_audit_runs WHERE status = 'COMPLETED'`).get() as {
            n: number;
          }).n,
          1
        );
        const integrity = restored.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
        assert.equal(integrity.integrity_check, 'ok');
      } finally {
        restored.close();
      }

      // Anti-ecrasement : un backup manuel sur le meme chemin est refuse
      assert.throws(
        () => createWalSafeBackup({ dbPath, outPath: backupPath }),
        /BACKUP_DESTINATION_EXISTS/
      );
    } finally {
      db.close();
    }

    // Sans HELYS_BACKUP_DIR : aucun backup automatique (comportement neutre)
    delete process.env.HELYS_BACKUP_DIR;
    const db2Path = join(dir, 'no-backup.sqlite');
    const db2 = bootstrapCoreV2Database({ dbPath: db2Path, businessDate: '2026-06-15' });
    try {
      const result2 = runAtomicNightAudit(db2, { actorUserId: 1 });
      assert.equal(result2.status, 'COMPLETED');
      assert.equal(result2.autoBackup, null);
    } finally {
      db2.close();
    }
  } finally {
    if (previousBackupDir === undefined) delete process.env.HELYS_BACKUP_DIR;
    else process.env.HELYS_BACKUP_DIR = previousBackupDir;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Nettoyage best-effort sous Windows.
    }
  }
});
