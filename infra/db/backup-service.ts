import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const BACKUP_FILE_PREFIX = 'helys-backup';
const MANIFEST_SUFFIX = '.manifest.json';

const dbPathRegistry = new WeakMap<object, string>();

export function registerDatabasePath(db: object, dbPath: string): void {
  // ':memory:' n'est pas un chemin fichier : le resolver de backup doit le
  // reconnaître et refuser un backup auto plutôt que d'ouvrir /workspace/:memory:.
  dbPathRegistry.set(db, dbPath === ':memory:' ? ':memory:' : resolve(dbPath));
}

export function getRegisteredDatabasePath(db: object): string | undefined {
  return dbPathRegistry.get(db);
}

export function resolveAutoBackupDir(): string | null {
  const raw = process.env.HELYS_BACKUP_DIR?.trim();
  if (raw) return resolve(raw);
  if (process.env.NODE_ENV === 'test') return null;
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'backups');
}

export function maybeCreateAutoBackupAfterNightAudit(db: DatabaseSync): WalSafeBackupResult | null {
  const outDir = resolveAutoBackupDir();
  if (!outDir) return null;
  const dbPath = getRegisteredDatabasePath(db);
  if (!dbPath || dbPath === ':memory:') return null;
  return createWalSafeBackup({ dbPath, outPath: outDir });
}

export interface BackupManifest {
  readonly manifest_version: 1;
  readonly created_at_utc: string;
  readonly source_db_path: string;
  readonly backup_file: string;
  readonly backup_sha256: string;
  readonly backup_size_bytes: number;
  readonly current_business_date: string | null;
  readonly last_entry_hash: string | null;
  readonly last_entry_chain_seq: number | null;
  readonly last_entry_business_date: string | null;
  readonly last_audit_hash: string | null;
  readonly last_audit_business_date: string | null;
  readonly last_audit_run_id: number | null;
  readonly table_counts: {
    readonly stamp_duty_brackets: number;
    readonly invoices: number;
    readonly night_audit_runs: number;
    readonly ledger_entries: number;
    readonly cashier_sessions: number;
  };
}

export interface CreateWalSafeBackupOptions {
  readonly dbPath: string;
  /** Absolute or relative path. A directory (existing or trailing separator) receives a generated filename. */
  readonly outPath: string;
  readonly now?: Date;
}

export interface WalSafeBackupResult {
  readonly backupPath: string;
  readonly manifestPath: string;
  readonly manifest: BackupManifest;
}

function tableExists(db: DatabaseSync, table: string): boolean {
  return Boolean(
    db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table)
  );
}

function countRows(db: DatabaseSync, table: string): number {
  if (!tableExists(db, table)) return 0;
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
  return row.n;
}

function readCurrentBusinessDate(db: DatabaseSync): string | null {
  if (tableExists(db, 'hotel_state')) {
    const row = db
      .prepare(`SELECT current_business_date FROM hotel_state WHERE id = 1`)
      .get() as { current_business_date: string } | undefined;
    if (row) return row.current_business_date;
  }
  if (tableExists(db, 'properties')) {
    const row = db
      .prepare(`SELECT current_business_date FROM properties WHERE id = 1`)
      .get() as { current_business_date: string } | undefined;
    if (row) return row.current_business_date;
  }
  return null;
}

function readLastLedgerEntry(db: DatabaseSync): {
  readonly entryHash: string | null;
  readonly chainSeq: number | null;
  readonly businessDate: string | null;
} {
  if (!tableExists(db, 'ledger_entries')) {
    return { entryHash: null, chainSeq: null, businessDate: null };
  }

  const chained = db
    .prepare(
      `SELECT entry_hash, chain_seq, business_date
       FROM ledger_entries
       WHERE chain_seq IS NOT NULL
       ORDER BY chain_seq DESC
       LIMIT 1`
    )
    .get() as { entry_hash: string; chain_seq: number; business_date: string } | undefined;
  if (chained) {
    return {
      entryHash: chained.entry_hash,
      chainSeq: chained.chain_seq,
      businessDate: chained.business_date,
    };
  }

  const last = db
    .prepare(`SELECT entry_hash, chain_seq, business_date FROM ledger_entries ORDER BY id DESC LIMIT 1`)
    .get() as { entry_hash: string | null; chain_seq: number | null; business_date: string } | undefined;
  return last
    ? { entryHash: last.entry_hash, chainSeq: last.chain_seq, businessDate: last.business_date }
    : { entryHash: null, chainSeq: null, businessDate: null };
}

function readLastCompletedNightAudit(db: DatabaseSync): {
  readonly auditHash: string | null;
  readonly businessDate: string | null;
  readonly runId: number | null;
} {
  if (!tableExists(db, 'night_audit_runs')) {
    return { auditHash: null, businessDate: null, runId: null };
  }
  const row = db
    .prepare(
      `SELECT id, business_date, audit_hash
       FROM night_audit_runs
       WHERE status = 'COMPLETED'
       ORDER BY id DESC
       LIMIT 1`
    )
    .get() as { id: number; business_date: string; audit_hash: string | null } | undefined;
  return row
    ? { auditHash: row.audit_hash, businessDate: row.business_date, runId: row.id }
    : { auditHash: null, businessDate: null, runId: null };
}

function utcStamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function looksLikeDirectory(outPath: string): boolean {
  if (outPath.endsWith('/') || outPath.endsWith('\\')) return true;
  if (existsSync(outPath)) {
    try {
      return statSync(outPath).isDirectory();
    } catch {
      return false;
    }
  }
  return extname(outPath) === '';
}

function resolveBackupDestination(outPath: string, now: Date): {
  readonly backupPath: string;
  readonly manifestPath: string;
} {
  const absoluteOut = resolve(outPath);
  const backupPath = looksLikeDirectory(outPath)
    ? resolve(absoluteOut, `${BACKUP_FILE_PREFIX}-${utcStamp(now)}.sqlite`)
    : absoluteOut;
  return {
    backupPath,
    manifestPath: `${backupPath}${MANIFEST_SUFFIX}`,
  };
}

function sha256FileSync(path: string): string {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead = 0;
    while ((bytesRead = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

/**
 * Sauvegarde WAL-safe : VACUUM INTO produit un fichier SQLite autonome et consistant
 * (jamais une copie brute du .sqlite + .sqlite-wal), puis un manifeste JSON d'ancre
 * externe scelle le SHA-256, la taille et les derniers maillons SHA-256 de la base.
 */
export function createWalSafeBackup(options: CreateWalSafeBackupOptions): WalSafeBackupResult {
  const sourcePath = resolve(options.dbPath);
  if (!existsSync(sourcePath)) {
    throw new Error(`BACKUP_SOURCE_NOT_FOUND: base source introuvable (${sourcePath}).`);
  }

  const now = options.now ?? new Date();
  const { backupPath, manifestPath } = resolveBackupDestination(options.outPath, now);

  if (backupPath === sourcePath) {
    throw new Error('BACKUP_DESTINATION_IS_SOURCE: la sauvegarde ne peut pas ecraser la base source.');
  }
  if (existsSync(backupPath)) {
    throw new Error(`BACKUP_DESTINATION_EXISTS: fichier de sauvegarde deja present (${backupPath}).`);
  }
  if (existsSync(manifestPath)) {
    throw new Error(`BACKUP_MANIFEST_EXISTS: manifeste deja present (${manifestPath}).`);
  }

  mkdirSync(dirname(backupPath), { recursive: true });

  const db = new DatabaseSync(sourcePath);
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    // VACUUM INTO lit une vue transactionnellement coherente, WAL inclus.
    db.prepare('VACUUM INTO ?').run(backupPath);

    const currentBusinessDate = readCurrentBusinessDate(db);
    const ledger = readLastLedgerEntry(db);
    const audit = readLastCompletedNightAudit(db);

    const backupSizeBytes = statSync(backupPath).size;
    const backupSha256 = sha256FileSync(backupPath);

    const manifest: BackupManifest = {
      manifest_version: 1,
      created_at_utc: now.toISOString(),
      source_db_path: sourcePath,
      backup_file: basename(backupPath),
      backup_sha256: backupSha256,
      backup_size_bytes: backupSizeBytes,
      current_business_date: currentBusinessDate,
      last_entry_hash: ledger.entryHash,
      last_entry_chain_seq: ledger.chainSeq,
      last_entry_business_date: ledger.businessDate,
      last_audit_hash: audit.auditHash,
      last_audit_business_date: audit.businessDate,
      last_audit_run_id: audit.runId,
      table_counts: {
        stamp_duty_brackets: countRows(db, 'stamp_duty_brackets'),
        invoices: countRows(db, 'invoices'),
        night_audit_runs: countRows(db, 'night_audit_runs'),
        ledger_entries: countRows(db, 'ledger_entries'),
        cashier_sessions: countRows(db, 'cashier_sessions'),
      },
    };

    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    });

    return { backupPath, manifestPath, manifest };
  } catch (error) {
    // Une sauvegarde sans manifeste n'est pas une ancre valide : on ne la laisse pas passer pour telle.
    try {
      if (existsSync(backupPath)) {
        writeFileSync(`${backupPath}.INCOMPLETE`, 'Backup sans manifeste scelle.\n', { flag: 'wx' });
      }
    } catch {
      // Le rapport d'erreur d'origine reste prioritaire.
    }
    throw error;
  } finally {
    db.close();
  }
}

interface CliOptions {
  readonly dbPath: string;
  readonly outPath: string;
}

function usage(): string {
  return [
    'Usage: node infra/db/backup-service.ts --db <base.sqlite> --out <fichier|dossier>',
    '',
    'Exemple:',
    '  node infra/db/backup-service.ts --db data/helys-core-v2.sqlite --out data/backups',
    '',
    'Le fichier produit est un VACUUM INTO autonome, accompagne de <backup>.manifest.json.',
  ].join('\n');
}

function parseCliArgs(argv: readonly string[]): CliOptions {
  let dbPath = process.env.HELYS_DB_PATH?.trim() || resolve(process.cwd(), 'data', 'helys-core-v2.sqlite');
  let outPath = '';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--db') {
      dbPath = argv[++i] ?? '';
    } else if (arg.startsWith('--db=')) {
      dbPath = arg.slice('--db='.length);
    } else if (arg === '--out') {
      outPath = argv[++i] ?? '';
    } else if (arg.startsWith('--out=')) {
      outPath = arg.slice('--out='.length);
    } else if (arg === '--help' || arg === '-h') {
      process.stdout.write(`${usage()}\n`);
      process.exit(0);
    } else {
      throw new Error(`BACKUP_CLI_UNKNOWN_ARGUMENT: ${arg}`);
    }
  }

  if (!dbPath) throw new Error('BACKUP_CLI_DB_REQUIRED: --db est obligatoire.');
  if (!outPath) throw new Error('BACKUP_CLI_OUT_REQUIRED: --out est obligatoire.');
  return { dbPath, outPath };
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return Boolean(entry) && resolve(entry) === resolve(fileURLToPath(import.meta.url));
}

if (isMainModule()) {
  try {
    const options = parseCliArgs(process.argv.slice(2));
    const result = createWalSafeBackup({ dbPath: options.dbPath, outPath: options.outPath });
    process.stdout.write(
      `${JSON.stringify(
        {
          backupPath: result.backupPath,
          manifestPath: result.manifestPath,
          backupSha256: result.manifest.backup_sha256,
          backupSizeBytes: result.manifest.backup_size_bytes,
          currentBusinessDate: result.manifest.current_business_date,
          lastEntryHash: result.manifest.last_entry_hash,
          lastAuditHash: result.manifest.last_audit_hash,
        },
        null,
        2
      )}\n`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exit(1);
  }
}
