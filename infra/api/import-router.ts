import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../core/operations/types.ts';
import { resolveAuthorizedPropertyId } from '../inventory/db-tx.ts';
import {
  commitCsvImport,
  getCsvImportTemplate,
  previewCsvImport,
} from '../inventory/csv-import-service.ts';
import type { CsvImportType } from '../inventory/csv-import-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const IMPORT_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER'];
const VALID_TYPES = new Set<CsvImportType>(['rooms', 'profiles', 'reservations']);

export function createImportRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);

  const resolveReqProp = (req: AuthedRequest): number => {
    const raw =
      req.query.propertyId ??
      (req.body as { propertyId?: unknown } | undefined)?.propertyId ??
      req.header('x-property-id');
    return resolveAuthorizedPropertyId(db, req.actor!.userId, raw ? Number(raw) : undefined);
  };

  router.get(
    '/onboarding/import-templates/:type',
    requireAuth,
    requireRoles(...IMPORT_ROLES),
    (req: AuthedRequest, res: Response) => {
      const type = String(req.params.type ?? '').toLowerCase() as CsvImportType;
      if (!VALID_TYPES.has(type)) {
        res.status(400).json({ error: 'INVALID_IMPORT_TYPE', message: 'Type invalide (rooms, profiles, reservations).' });
        return;
      }
      const tpl = getCsvImportTemplate(type);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${tpl.filename}"`);
      res.send(tpl.content);
    }
  );

  router.post(
    '/onboarding/import-preview',
    requireAuth,
    requireRoles(...IMPORT_ROLES),
    (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveReqProp(req);
        const b = (req.body ?? {}) as Record<string, unknown>;
        const type = String(b.type ?? '').toLowerCase() as CsvImportType;
        if (!VALID_TYPES.has(type)) {
          res.status(400).json({ error: 'INVALID_IMPORT_TYPE', message: 'Type invalide.' });
          return;
        }
        const preview = previewCsvImport(db, propertyId, type, String(b.csv ?? ''));
        res.json(preview);
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.post(
    '/onboarding/import-commit',
    requireAuth,
    requireRoles(...IMPORT_ROLES),
    (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveReqProp(req);
        const b = (req.body ?? {}) as Record<string, unknown>;
        const type = String(b.type ?? '').toLowerCase() as CsvImportType;
        if (!VALID_TYPES.has(type)) {
          res.status(400).json({ error: 'INVALID_IMPORT_TYPE', message: 'Type invalide.' });
          return;
        }
        const result = commitCsvImport(db, {
          propertyId,
          type,
          rawCsv: String(b.csv ?? ''),
          actorUserId: req.actor!.userId,
        });
        res.status(201).json(result);
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  return router;
}
