import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../core/operations/types.ts';
import { resolveAuthorizedPropertyId } from '../inventory/db-tx.ts';
import {
  acknowledgeShiftHandover,
  createLogbookEntry,
  listLogbookEntries,
  resolveLogbookEntry,
} from '../operations/logbook-service.ts';
import type {
  LogbookCategory,
  LogbookPriority,
  ShiftSlot,
} from '../operations/logbook-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const LOGBOOK_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING'];

export function createLogbookRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);

  const resolveReqProp = (req: AuthedRequest): number => {
    const raw = req.query.propertyId ?? (req.body as { propertyId?: unknown } | undefined)?.propertyId ?? req.header('x-property-id');
    return resolveAuthorizedPropertyId(db, req.actor!.userId, raw ? Number(raw) : undefined);
  };

  router.use('/operations/logbook', requireAuth, requireRoles(...LOGBOOK_ROLES));

  router.get('/operations/logbook', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const businessDate = typeof req.query.businessDate === 'string' ? req.query.businessDate : undefined;
      const shiftSlot = typeof req.query.shiftSlot === 'string' ? (req.query.shiftSlot.toUpperCase() as ShiftSlot) : undefined;
      const unresolvedOnly = req.query.unresolvedOnly === 'true';
      if (req.actor!.role === 'HOUSEKEEPING' && String(req.query.category ?? '').toUpperCase() === 'PAYMENT') {
        res.status(403).json({ error: 'FORBIDDEN', message: 'HOUSEKEEPING ne peut pas acceder aux consignes PAYMENT.' });
        return;
      }
      const data = listLogbookEntries(db, {
        propertyId,
        businessDate,
        shiftSlot,
        unresolvedOnly,
        actorRole: req.actor!.role,
      });
      res.json({ propertyId, ...data });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post('/operations/logbook', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const entry = createLogbookEntry(db, {
        propertyId,
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
        businessDate: typeof body.businessDate === 'string' ? body.businessDate : undefined,
        shiftSlot: typeof body.shiftSlot === 'string' ? (body.shiftSlot as ShiftSlot) : undefined,
        category: String(body.category ?? 'HANDOVER') as LogbookCategory,
        roomId: body.roomId ? Number(body.roomId) : null,
        reservationId: body.reservationId ? Number(body.reservationId) : null,
        priority: typeof body.priority === 'string' ? (body.priority as LogbookPriority) : 'NORMAL',
        message: String(body.message ?? ''),
      });
      res.status(201).json({ entry });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.patch('/operations/logbook/:id/resolve', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const entryId = Number(req.params.id);
      if (!Number.isSafeInteger(entryId) || entryId <= 0) {
        res.status(400).json({ error: 'INVALID_ID', message: 'Identifiant consigne invalide.' });
        return;
      }
      const out = resolveLogbookEntry(db, {
        propertyId,
        entryId,
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
      });
      res.json(out);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post('/operations/logbook/ack', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const out = acknowledgeShiftHandover(db, {
        propertyId,
        userId: req.actor!.userId,
        businessDate: typeof body.businessDate === 'string' ? body.businessDate : undefined,
        shiftSlot: typeof body.shiftSlot === 'string' ? (body.shiftSlot as ShiftSlot) : undefined,
      });
      res.status(201).json(out);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  return router;
}
