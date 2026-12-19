import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  listHardwareDispatchLogs,
  listHardwareEndpoints,
  upsertHardwareEndpoint,
} from '../hardware/fias-bridge-service.ts';
import type { HardwareEndpointKind } from '../hardware/fias-bridge-service.ts';
import {
  acknowledgeOtaCancellation,
  buildPolicyJsonLd,
  upsertChannelMapping,
  upsertPolicyMaster,
} from '../channels/channel-manager-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

export function createHardwareAndChannelsRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);

  const propIdOf = (req: AuthedRequest) =>
    Number(req.query.propertyId ?? (req.body as { propertyId?: unknown } | undefined)?.propertyId ?? req.header('x-property-id') ?? 1);

  router.get('/hardware/endpoints', requireAuth, (req: AuthedRequest, res: Response) => {
    const propertyId = propIdOf(req);
    res.json({
      endpoints: listHardwareEndpoints(db, propertyId),
      logs: listHardwareDispatchLogs(db, propertyId, 30),
    });
  });

  router.post(
    '/hardware/endpoints',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const ep = upsertHardwareEndpoint(db, {
          propertyId: propIdOf(req),
          kind: String(b.kind ?? 'ONITY_FIAS').toUpperCase() as HardwareEndpointKind,
          name: String(b.name ?? 'Encodeur Principal'),
          host: String(b.host ?? '127.0.0.1'),
          port: Number(b.port ?? 5000),
          isEnabled: b.isEnabled !== false,
        });
        res.status(201).json(ep);
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.get('/channels/overview', requireAuth, (req: AuthedRequest, res: Response) => {
    const propertyId = propIdOf(req);
    res.json({
      policy: buildPolicyJsonLd(db, propertyId),
      mappings: db
        .prepare(`SELECT * FROM channel_mappings WHERE property_id = ? ORDER BY channel_code, external_room_id`)
        .all(propertyId),
      queue: db
        .prepare(
          `SELECT id, channel_code, direction, external_ref, status, attempts, last_error, created_at
           FROM channel_sync_queue WHERE property_id = ? ORDER BY id DESC LIMIT 50`
        )
        .all(propertyId),
      unmapped: db
        .prepare(`SELECT * FROM ota_unmapped_reservations WHERE property_id = ? AND unmapped_rate_flag = 1`)
        .all(propertyId),
      cancellationAcks: db
        .prepare(`SELECT * FROM ota_cancellation_acks WHERE property_id = ? ORDER BY id DESC LIMIT 50`)
        .all(propertyId),
    });
  });

  router.post(
    '/channels/mappings',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const b = (req.body ?? {}) as Record<string, unknown>;
        upsertChannelMapping(db, {
          propertyId: propIdOf(req),
          channelCode: String(b.channelCode ?? 'BOOKING'),
          externalRoomId: String(b.externalRoomId ?? ''),
          roomTypeId: Number(b.roomTypeId),
          externalRateId: String(b.externalRateId ?? ''),
          ratePlanId: Number(b.ratePlanId),
          mealPlanCode: String(b.mealPlanCode ?? 'RO').toUpperCase() as 'RO' | 'BB' | 'HB' | 'FB' | 'AI',
        });
        res.status(201).json({ ok: true });
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.put(
    '/channels/policy-master',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const out = upsertPolicyMaster(db, {
          propertyId: propIdOf(req),
          checkinTime: String(b.checkinTime ?? '14:00'),
          checkoutTime: String(b.checkoutTime ?? '12:00'),
          starRating: Number(b.starRating ?? 4),
          totalRoomsDeclared: Number(b.totalRoomsDeclared ?? 0),
          alcoholPolicy: String(b.alcoholPolicy ?? 'NO_ALCOHOL'),
          petsAllowed: Boolean(b.petsAllowed),
          minCheckinAge: Math.max(18, Number(b.minCheckinAge ?? 18)),
          shuttlePolicyJson: typeof b.shuttlePolicyJson === 'string' ? b.shuttlePolicyJson : '{}',
        });
        res.json(out);
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.post(
    '/channels/cancellations/:id/ack',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER', 'RECEPTION'),
    (req: AuthedRequest, res: Response) => {
      acknowledgeOtaCancellation(db, Number(req.params.id), req.actor!.userId);
      res.json({ ok: true });
    }
  );

  return router;
}
