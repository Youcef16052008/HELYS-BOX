import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../core/operations/types.ts';
import { resolveAuthorizedPropertyId } from '../inventory/db-tx.ts';
import { checkInBreakfast, getBreakfastBoard } from '../operations/meal-entitlement-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const MEAL_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING'];

export function createMealRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);

  const resolveReqProp = (req: AuthedRequest): number => {
    const raw =
      req.query.propertyId ??
      (req.body as { propertyId?: unknown } | undefined)?.propertyId ??
      req.header('x-property-id');
    return resolveAuthorizedPropertyId(db, req.actor!.userId, raw ? Number(raw) : undefined);
  };

  router.use('/operations/breakfast-board', requireAuth, requireRoles(...MEAL_ROLES));

  router.get('/operations/breakfast-board', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const businessDate = typeof req.query.businessDate === 'string' ? req.query.businessDate : undefined;
      res.json(getBreakfastBoard(db, propertyId, businessDate));
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post(
    '/operations/breakfast-board/:reservationId/checkin',
    (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveReqProp(req);
        const reservationId = Number(req.params.reservationId);
        if (!Number.isSafeInteger(reservationId) || reservationId <= 0) {
          res.status(400).json({ error: 'INVALID_RESERVATION_ID', message: 'reservationId invalide.' });
          return;
        }
        const body = (req.body ?? {}) as Record<string, unknown>;
        const out = checkInBreakfast(db, {
          propertyId,
          reservationId,
          paxServed: body.paxServed !== undefined ? Number(body.paxServed) : undefined,
          businessDate: typeof body.businessDate === 'string' ? body.businessDate : undefined,
          actorUserId: req.actor!.userId,
        });
        res.json(out);
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  return router;
}
