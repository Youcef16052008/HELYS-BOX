import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import type { Response } from 'express';
import { createWalSafeBackup, getRegisteredDatabasePath } from '../db/backup-service.ts';
import { isSandboxModeEnabled } from '../db/sandbox-runtime.ts';
import { insertAuditLog } from '../inventory/db-tx.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function resolveSystemBackupDir(): string {
  const raw = process.env.HELYS_BACKUP_DIR?.trim();
  return raw ? resolve(raw) : resolve(PROJECT_ROOT, 'data', 'backups');
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function isSafeBackupFilename(name: string): boolean {
  const clean = basename(name);
  return clean === name && /^[a-zA-Z0-9._-]+\.(sqlite|json)$/.test(clean);
}

export function createBackupRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);
  const MGMT = ['ADMIN', 'MANAGER'] as const;

  router.get('/system/status', requireAuth, requireRoles(...MGMT), (_req: AuthedRequest, res: Response) => {
    try {
      const dir = resolveSystemBackupDir();
      const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.sqlite')).sort().reverse() : [];
      const lastBackupAt = files[0] ? statSync(join(dir, files[0])).mtime.toISOString() : null;
      const staleWarning = !lastBackupAt || Date.now() - Date.parse(lastBackupAt) > 24 * 60 * 60 * 1000;
      res.json({
        ok: true,
        version: '1.1.0',
        sandboxMode: isSandboxModeEnabled(),
        deployMode: process.env.HELYS_DEPLOY_MODE ?? 'local-box',
        domain: process.env.HELYS_DOMAIN ?? 'localhost',
        dbPath: getRegisteredDatabasePath(db) ?? 'data/helys-core-v2.sqlite',
        backupDir: dir,
        backupCount: files.length,
        lastBackupAt,
        staleWarning,
        uptimeSec: Math.round(process.uptime()),
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get('/system/backups', requireAuth, requireRoles(...MGMT), (_req: AuthedRequest, res: Response) => {
    try {
      const dir = resolveSystemBackupDir();
      if (!existsSync(dir)) {
        res.json({ backupDir: dir, backups: [], lastBackupAt: null, staleWarning: true });
        return;
      }

      const files = readdirSync(dir)
        .filter((f) => f.endsWith('.sqlite'))
        .sort()
        .reverse();

      const backups = files.map((filename) => {
        const full = join(dir, filename);
        const st = statSync(full);
        const manifestFile = `${filename}.manifest.json`;
        const hasManifest = existsSync(join(dir, manifestFile));
        let sha256: string | null = null;
        if (hasManifest) {
          try {
            const m = JSON.parse(readFileSync(join(dir, manifestFile), 'utf8')) as { backup_sha256?: string };
            sha256 = m.backup_sha256 ?? null;
          } catch {
            sha256 = null;
          }
        }
        return {
          filename,
          sizeBytes: st.size,
          createdAt: st.mtime.toISOString(),
          hasManifest,
          sha256,
        };
      });

      const lastBackupAt = backups[0]?.createdAt ?? null;
      const staleWarning =
        !lastBackupAt || Date.now() - Date.parse(lastBackupAt) > 24 * 60 * 60 * 1000;

      res.json({ backupDir: dir, backups, lastBackupAt, staleWarning });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post('/system/backups', requireAuth, requireRoles(...MGMT), (req: AuthedRequest, res: Response) => {
    try {
      const dir = resolveSystemBackupDir();
      mkdirSync(dir, { recursive: true });
      const dbPath = getRegisteredDatabasePath(db);
      if (!dbPath || dbPath === ':memory:') {
        const fallbackPath = join(dir, `helys-backup-${Date.now()}.sqlite`);
        db.prepare('VACUUM INTO ?').run(fallbackPath);
        const sha256 = sha256File(fallbackPath);
        insertAuditLog(db, {
          entityType: 'system_backups',
          entityId: 1,
          action: 'MANUAL_BACKUP_CREATED',
          userId: req.actor!.userId,
          payload: { filename: basename(fallbackPath), sha256 },
        });
        res.status(201).json({
          filename: basename(fallbackPath),
          sizeBytes: statSync(fallbackPath).size,
          sha256,
          hasManifest: false,
        });
        return;
      }

      const result = createWalSafeBackup({ dbPath, outPath: dir });
      insertAuditLog(db, {
        entityType: 'system_backups',
        entityId: 1,
        action: 'MANUAL_BACKUP_CREATED',
        userId: req.actor!.userId,
        payload: { filename: result.manifest.backup_file, sha256: result.manifest.backup_sha256 },
      });
      res.status(201).json({
        filename: result.manifest.backup_file,
        sizeBytes: result.manifest.backup_size_bytes,
        sha256: result.manifest.backup_sha256,
        hasManifest: true,
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get(
    '/system/backups/:filename/download',
    requireAuth,
    requireRoles(...MGMT),
    (req: AuthedRequest, res: Response) => {
      try {
        const filename = String(req.params.filename ?? '');
        if (!isSafeBackupFilename(filename)) {
          res.status(400).json({ error: 'INVALID_FILENAME', message: 'Nom de fichier invalide.' });
          return;
        }
        const full = join(resolveSystemBackupDir(), filename);
        if (!existsSync(full)) {
          res.status(404).json({ error: 'BACKUP_NOT_FOUND', message: 'Sauvegarde introuvable.' });
          return;
        }
        res.download(full, filename);
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.post(
    '/system/backups/verify',
    requireAuth,
    requireRoles(...MGMT),
    (req: AuthedRequest, res: Response) => {
      try {
        const filename = String((req.body as { filename?: unknown })?.filename ?? '');
        if (!isSafeBackupFilename(filename) || !filename.endsWith('.sqlite')) {
          res.status(400).json({ error: 'INVALID_FILENAME', message: 'Nom de fichier .sqlite requis.' });
          return;
        }
        const dir = resolveSystemBackupDir();
        const full = join(dir, filename);
        if (!existsSync(full)) {
          res.status(404).json({ error: 'BACKUP_NOT_FOUND', message: 'Sauvegarde introuvable.' });
          return;
        }

        const actualSha256 = sha256File(full);
        let manifestSha256: string | null = null;
        const manifestPath = `${full}.manifest.json`;
        if (existsSync(manifestPath)) {
          const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as { backup_sha256?: string };
          manifestSha256 = parsed.backup_sha256 ?? null;
        }
        const shaValid = manifestSha256 ? actualSha256 === manifestSha256 : true;

        const checkDb = new DatabaseSync(full, { readOnly: true });
        let integrity = 'error';
        try {
          const row = checkDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
          integrity = row?.integrity_check ?? 'error';
        } finally {
          checkDb.close();
        }

        res.json({
          filename,
          valid: shaValid && integrity === 'ok',
          integrity,
          shaValid,
          sha256: actualSha256,
        });
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  return router;
}
