import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { bootstrapCoreV2Database } from './sqlite-bootstrap.ts';
import {
  createWalSafeBackup,
  maybeCreateAutoBackupAfterNightAudit,
  registerDatabasePath,
} from './backup-service.ts';
import { verifyLedgerChain } from '../ledger/ledger-helpers.ts';
import { verifyInvoiceChain } from '../ledger/invoice-query-service.ts';
import { verifyNightAuditChain } from '../night-audit/precheck-and-chain.ts';

process.env.NODE_ENV = 'test';

// Regle d'isolation : tous les artefacts restent sous HELYS-CODE/.tmp-tests.
const LOCAL_TMP_ROOT = resolve(process.cwd(), '.tmp-tests');
mkdirSync(LOCAL_TMP_ROOT, { recursive: true });

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

test('backup-service : VACUUM INTO + manifeste SHA-256, refus d ecrasement, restauration autonome', () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-backup-'));
  const dbPath = join(dir, 'source.sqlite');
  try {
    const source = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
    const expectedLast = source
      .prepare(
        `SELECT entry_hash, chain_seq
         FROM ledger_entries WHERE chain_seq IS NOT NULL
         ORDER BY chain_seq DESC LIMIT 1`
      )
      .get() as { entry_hash: string; chain_seq: number };
    const expectedLedgerCount = (
      source.prepare(`SELECT COUNT(*) AS n FROM ledger_entries`).get() as { n: number }
    ).n;
    source.close();

    const backupPath = join(dir, 'backup', 'manual.sqlite');
    const result = createWalSafeBackup({
      dbPath,
      outPath: backupPath,
      now: new Date('2026-06-15T12:34:56.000Z'),
    });

    assert.equal(result.backupPath, backupPath);
    assert.equal(result.manifestPath, `${backupPath}.manifest.json`);
    assert.equal(existsSync(result.backupPath), true);
    assert.equal(existsSync(result.manifestPath), true);
    assert.equal(existsSync(`${result.backupPath}-wal`), false);
    assert.equal(existsSync(`${result.backupPath}-shm`), false);

    const manifest = JSON.parse(readFileSync(result.manifestPath, 'utf8')) as {
      created_at_utc: string;
      backup_sha256: string;
      backup_size_bytes: number;
      current_business_date: string;
      last_entry_hash: string;
      last_entry_chain_seq: number;
      table_counts: Record<string, number>;
    };
    assert.equal(manifest.created_at_utc, '2026-06-15T12:34:56.000Z');
    assert.equal(manifest.current_business_date, '2026-06-15');
    assert.equal(manifest.last_entry_hash, expectedLast.entry_hash);
    assert.equal(manifest.last_entry_chain_seq, expectedLast.chain_seq);
    assert.equal(manifest.table_counts.ledger_entries, expectedLedgerCount);
    assert.equal(manifest.table_counts.stamp_duty_brackets, 4);
    assert.equal(manifest.table_counts.invoices, 0);
    assert.equal(manifest.table_counts.night_audit_runs, 0);
    assert.equal(manifest.backup_sha256, sha256File(result.backupPath));
    assert.equal(manifest.backup_size_bytes, statSync(result.backupPath).size);

    const restored = new DatabaseSync(result.backupPath, { readOnly: true });
    try {
      assert.equal(
        (restored.prepare(`SELECT COUNT(*) AS n FROM ledger_entries`).get() as { n: number }).n,
        expectedLedgerCount
      );
      assert.equal(verifyLedgerChain(restored, 1).valid, true);
      assert.equal(verifyInvoiceChain(restored, 1).valid, true);
      assert.equal(verifyNightAuditChain(restored, 1).valid, true);
      assert.equal(
        (restored.prepare(`SELECT COUNT(*) AS n FROM stamp_duty_brackets`).get() as { n: number }).n,
        4
      );
    } finally {
      restored.close();
    }

    assert.throws(
      () => createWalSafeBackup({ dbPath, outPath: backupPath }),
      /BACKUP_DESTINATION_EXISTS/
    );
    assert.throws(
      () => createWalSafeBackup({ dbPath, outPath: dbPath }),
      /BACKUP_DESTINATION_IS_SOURCE/
    );
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows peut conserver un handle WAL quelques millisecondes.
    }
  }
});

test('backup-service CLI : --db/--out, sortie JSON et refus du second ecrasement', () => {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-backup-cli-'));
  const dbPath = join(dir, 'cli-source.sqlite');
  const backupPath = join(dir, 'cli-backup.sqlite');
  try {
    const source = bootstrapCoreV2Database({ dbPath, businessDate: '2026-06-15' });
    source.close();

    const args = [
      '--no-warnings',
      'infra/db/backup-service.ts',
      '--db',
      dbPath,
      '--out',
      backupPath,
    ];
    const first = spawnSync(process.execPath, args, {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: 'test' },
      encoding: 'utf8',
    });
    assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
    const out = JSON.parse(first.stdout.trim()) as {
      backupPath: string;
      manifestPath: string;
      backupSha256: string;
      backupSizeBytes: number;
    };
    assert.equal(out.backupPath, backupPath);
    assert.equal(out.manifestPath, `${backupPath}.manifest.json`);
    assert.equal(existsSync(out.backupPath), true);
    assert.equal(existsSync(out.manifestPath), true);
    assert.equal(out.backupSha256, sha256File(out.backupPath));
    assert.equal(out.backupSizeBytes, statSync(out.backupPath).size);

    const second = spawnSync(process.execPath, args, {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: 'test' },
      encoding: 'utf8',
    });
    assert.notEqual(second.status, 0);
    assert.match(`${second.stdout}\n${second.stderr}`, /BACKUP_DESTINATION_EXISTS/);

    const missingOut = spawnSync(
      process.execPath,
      ['--no-warnings', 'infra/db/backup-service.ts', '--db', dbPath],
      {
        cwd: process.cwd(),
        env: { ...process.env, NODE_ENV: 'test' },
        encoding: 'utf8',
      }
    );
    assert.notEqual(missingOut.status, 0);
    assert.match(`${missingOut.stdout}\n${missingOut.stderr}`, /BACKUP_CLI_OUT_REQUIRED/);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows peut conserver un handle WAL quelques millisecondes.
    }
  }
});

test('HB-047: une base :memory: n est pas enregistree comme chemin et le backup auto est neutralise', () => {
  const db = bootstrapCoreV2Database({ dbPath: ':memory:', businessDate: '2026-06-15' });
  registerDatabasePath(db, ':memory:');
  const previous = process.env.HELYS_BACKUP_DIR;
  process.env.HELYS_BACKUP_DIR = join(LOCAL_TMP_ROOT, 'backups-memory');
  try {
    // Avant le correctif, le registre contenait /workspace/:memory: et le
    // backup auto tentait d'ouvrir ce fichier inexistant (BACKUP_SOURCE_NOT_FOUND).
    assert.equal(maybeCreateAutoBackupAfterNightAudit(db), null);
  } finally {
    if (previous === undefined) delete process.env.HELYS_BACKUP_DIR;
    else process.env.HELYS_BACKUP_DIR = previous;
    db.close();
  }
});
