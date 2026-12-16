import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { ActorContext, UserRole } from '../../core/operations/types.ts';
import { resolveAuthorizedPropertyId } from '../inventory/db-tx.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';
import { buildMorningBrief } from './morning-brief-service.ts';

const MORNING_BRIEF_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'AUDITOR'];

function parsePropertyId(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('INVALID_PARAM: propertyId doit etre un entier positif.');
  }
  return value;
}

/**
 * Brief du Matin (R1-R7) : reserve a ADMIN, MANAGER et AUDITOR (403 sinon).
 * Toutes les donnees proviennent de la base SQLite du Backend B.
 */
export function createMorningBriefRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer);

  router.get(
    '/morning-brief',
    requireAuth,
    requireRoles(...MORNING_BRIEF_ROLES),
    (req: AuthedRequest, res: Response) => {
      try {
        const actor = req.actor as ActorContext;
        const requestedPropertyId = parsePropertyId(req.query.propertyId);
        const propertyId = resolveAuthorizedPropertyId(db, actor.userId, requestedPropertyId);
        res.json(buildMorningBrief(db, { propertyId }));
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  return router;
}
