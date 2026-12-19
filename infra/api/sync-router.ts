import { Router } from 'express';
import type { Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { executeCrossPropertyMove } from '../operations/cross-property-move-service.ts';
import {
  applyIncomingSyncBatch,
  getSyncStatusSummary,
  verifySyncBatchSignature,
} from '../sync/sync-outbox-service.ts';
import type { OutboxEventRecord } from '../sync/sync-outbox-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

export function createSyncRouter(
  db: DatabaseSync,
  signer: SessionSigner,
  options?: { readonly nodeSecret?: string }
): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);
  const nodeSecret =
    options?.nodeSecret ?? process.env.HELYS_SYNC_NODE_SECRET ?? process.env.HELYS_SESSION_SECRET ?? 'helys-sync-secret';

  router.post('/sync/push', (req: Request, res: Response) => {
    try {
      const rawBody = JSON.stringify(req.body ?? {});
      const sig = String(req.header('x-helys-sync-signature') ?? '');
      if (!verifySyncBatchSignature(rawBody, sig, nodeSecret)) {
        res.status(401).json({ error: 'INVALID_SYNC_SIGNATURE', message: 'Signature HMAC noeud invalide.' });
        return;
      }
      const b = (req.body ?? {}) as {
        sourceNodeId?: string;
        events?: OutboxEventRecord[];
      };
      const out = applyIncomingSyncBatch(db, {
        sourceNodeId: String(b.sourceNodeId ?? req.header('x-helys-node-id') ?? 'edge-unknown'),
        events: Array.isArray(b.events) ? b.events : [],
      });
      res.json(out);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get('/sync/pull', (req: Request, res: Response) => {
    const propertyId = Number(req.query.propertyId ?? 1);
    const afterSeq = Number(req.query.afterSeq ?? 0);
    const events = db
      .prepare(
        `SELECT seq_id, event_id, property_id, aggregate_type, aggregate_id,
                event_type, idempotency_key, payload_json, payload_sha256, created_at
         FROM sync_outbox_events
         WHERE property_id = ? AND seq_id > ?
         ORDER BY seq_id ASC
         LIMIT 100`
      )
      .all(propertyId, afterSeq);
    res.json({ propertyId, events });
  });

  router.get('/sync/status', requireAuth, (req: AuthedRequest, res: Response) => {
    const propertyId = Number(req.query.propertyId ?? req.header('x-property-id') ?? 1);
    res.json(getSyncStatusSummary(db, propertyId));
  });

  router.post(
    '/operations/reservations/:id/cross-property-move',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const out = executeCrossPropertyMove(db, {
          sourceReservationId: Number(req.params.id),
          targetPropertyId: Number(b.targetPropertyId),
          targetRoomTypeId: Number(b.targetRoomTypeId),
          targetRatePlanId: Number(b.targetRatePlanId ?? 1),
          reason: String(b.reason ?? ''),
          actorUserId: req.actor!.userId,
          actorRole: req.actor!.role,
        });
        res.status(201).json(out);
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  return router;
}
