import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../core/operations/types.ts';
import {
  getUsali12Statement,
  recordEwwReading,
  upsertPayrollFte,
} from '../night-audit/usali12-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const EXEC_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'AUDITOR'];

export function createUsaliRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);
  const propIdOf = (req: AuthedRequest) =>
    Number(req.query.propertyId ?? (req.body as { propertyId?: unknown } | undefined)?.propertyId ?? req.header('x-property-id') ?? 1);

  router.use('/usali12', requireAuth, requireRoles(...EXEC_ROLES));

  router.get('/usali12/statement', (req: AuthedRequest, res: Response) => {
    const propertyId = propIdOf(req);
    const from = String(req.query.from ?? new Date().toISOString().slice(0, 7));
    const to = String(req.query.to ?? from);
    res.json(getUsali12Statement(db, propertyId, from, to));
  });

  router.get('/usali12/schedules/:schedule', (req: AuthedRequest, res: Response) => {
    const propertyId = propIdOf(req);
    const from = String(req.query.from ?? new Date().toISOString().slice(0, 7));
    const to = String(req.query.to ?? from);
    const stmt = getUsali12Statement(db, propertyId, from, to);
    const key = String(req.params.schedule).toUpperCase();
    res.json({
      schedule: key,
      data:
        (stmt.schedules as Record<string, unknown>)[key] ??
        stmt.bridge.bySchedule[key] ??
        null,
    });
  });

  router.post('/usali12/eww', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.status(201).json(
        recordEwwReading(db, {
          propertyId: propIdOf(req),
          periodMonth: String(b.periodMonth ?? new Date().toISOString().slice(0, 7)),
          utilityType: String(b.utilityType ?? 'ELECTRICITY_KWH'),
          quantity: Number(b.quantity ?? 0),
          costMinor: Number(b.costMinor ?? 0),
          scopeEmission: String(b.scopeEmission ?? 'SCOPE_2').toUpperCase() as 'SCOPE_1' | 'SCOPE_2' | 'NONE',
          co2FactorKgPerUnit: Number(b.co2FactorKgPerUnit ?? 0),
          actorUserId: req.actor!.userId,
        })
      );
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post('/usali12/fte', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.status(201).json(
        upsertPayrollFte(db, {
          propertyId: propIdOf(req),
          periodMonth: String(b.periodMonth ?? new Date().toISOString().slice(0, 7)),
          departmentSchedule: String(b.departmentSchedule ?? 'SCH1_ROOMS'),
          staffTier: String(b.staffTier ?? 'NON_MANAGEMENT').toUpperCase() as 'MANAGEMENT' | 'NON_MANAGEMENT',
          paidHours: Number(b.paidHours ?? 0),
          grossCostMinor: Number(b.grossCostMinor ?? 0),
        })
      );
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get('/usali12/export/csv', (req: AuthedRequest, res: Response) => {
    const propertyId = propIdOf(req);
    const from = String(req.query.from ?? new Date().toISOString().slice(0, 7));
    const to = String(req.query.to ?? from);
    const stmt = getUsali12Statement(db, propertyId, from, to);
    const rows = [
      'schedule,amount_minor',
      ...Object.entries(stmt.bridge.bySchedule).map(([k, v]) => `${k},${v}`),
      `UNMAPPED,${stmt.bridge.unmappedMinor}`,
      `GOP_USALI12,${stmt.bridge.gopUsali12Minor}`,
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="usali12-${from}-${to}.csv"`);
    res.send(rows.join('\n'));
  });

  return router;
}
