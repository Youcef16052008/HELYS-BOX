import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../core/operations/types.ts';
import { evaluateGroupDisplacement } from '../../core/yield/yield-engine.ts';
import {
  applyRateWithBrandFloorGuard,
  runOtaCommissionAudit,
} from '../yield/yield-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const EXEC_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'AUDITOR'];

function mapYieldError(res: Response, err: unknown): void {
  const msg = err instanceof Error ? err.message : 'Erreur yield.';
  if (msg.includes('BELOW_BRAND_FLOOR')) {
    res.status(400).json({ error: 'BELOW_BRAND_FLOOR', message: msg });
    return;
  }
  sendApiError(res, err);
}

export function createYieldRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);
  const propIdOf = (req: AuthedRequest) =>
    Number(req.query.propertyId ?? (req.body as { propertyId?: unknown } | undefined)?.propertyId ?? req.header('x-property-id') ?? 1);

  router.use('/yield', requireAuth, requireRoles(...EXEC_ROLES));

  router.post('/yield/displacement', (req: AuthedRequest, res: Response) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    res.json(
      evaluateGroupDisplacement({
        groupRooms: Number(b.groupRooms ?? 0),
        groupNights: Number(b.groupNights ?? 1),
        groupRateMinor: Number(b.groupRateMinor ?? 0),
        ancillaryMiceFbRevenueMinor: Number(b.ancillaryMiceFbRevenueMinor ?? 0),
        variableCostPerRoomNightMinor: Number(b.variableCostPerRoomNightMinor ?? 0),
        displacedTransientRooms: Number(b.displacedTransientRooms ?? 0),
        transientBarRateMinor: Number(b.transientBarRateMinor ?? 0),
      })
    );
  });

  router.post('/yield/rates', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.json(
        applyRateWithBrandFloorGuard(db, {
          propertyId: propIdOf(req),
          roomTypeId: Number(b.roomTypeId),
          stayDate: String(b.stayDate ?? ''),
          newRateMinor: Number(b.newRateMinor ?? 0),
          actorUserId: req.actor!.userId,
          actorRole: req.actor!.role,
          overrideFloor: Boolean(b.overrideFloor),
        })
      );
    } catch (err) {
      mapYieldError(res, err);
    }
  });

  router.post('/yield/ota-audit', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.status(201).json(
        runOtaCommissionAudit(db, {
          propertyId: propIdOf(req),
          periodMonth: String(b.periodMonth ?? new Date().toISOString().slice(0, 7)),
          channelCode: String(b.channelCode ?? 'BOOKING'),
          reservationId: Number(b.reservationId),
          grossAmountMinor: Number(b.grossAmountMinor ?? 0),
          commissionRateBps: Number(b.commissionRateBps ?? 1700),
          billedCommissionMinor: Number(b.billedCommissionMinor ?? 0),
          currencyCode: b.currencyCode ? String(b.currencyCode) : 'EUR',
          fxOfficialRate: Number(b.fxOfficialRate ?? 1),
        })
      );
    } catch (err) {
      mapYieldError(res, err);
    }
  });

  router.get('/yield/ota-audit', (req: AuthedRequest, res: Response) => {
    const propertyId = propIdOf(req);
    res.json({
      audits: db
        .prepare(`SELECT * FROM ota_commission_audits WHERE property_id = ? ORDER BY id DESC LIMIT 100`)
        .all(propertyId),
    });
  });

  return router;
}
