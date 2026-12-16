import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { DashboardPeriod } from '../../core/dashboard/dashboard-math.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';
import { buildDashboardSummary } from './dashboard-service.ts';

const VALID_PERIODS = new Set<DashboardPeriod>(['day', 'week', 'month', 'year']);

export function createDashboardRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(signer);

  router.get('/dashboard/summary', requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const actor = req.actor!;

      // HOUSEKEEPING est redirigé vers sa vue dédiée ; aucun accès Dashboard financier/ops global
      if (actor.role === 'HOUSEKEEPING') {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Le role Gouvernance utilise la vue dediee Housekeeping.',
        });
        return;
      }

      const periodRaw = typeof req.query.period === 'string' ? req.query.period.toLowerCase() : 'day';
      const period: DashboardPeriod = VALID_PERIODS.has(periodRaw as DashboardPeriod)
        ? (periodRaw as DashboardPeriod)
        : 'day';

      const orgRow = db
        .prepare(`SELECT mode FROM organizations ORDER BY id ASC LIMIT 1`)
        .get() as { mode?: string } | undefined;

      const authorizedProps = db
        .prepare(
          `SELECT p.id, p.code, p.name, p.wilaya, p.city, p.star_rating, p.current_business_date
           FROM properties p
           JOIN user_properties up ON up.property_id = p.id
           WHERE up.user_id = ? AND p.is_active = 1
           ORDER BY p.id ASC`
        )
        .all(actor.userId) as Array<{
        id: number;
        code: string;
        name: string;
        wilaya: string;
        city: string;
        star_rating: number;
        current_business_date: string;
      }>;

      if (authorizedProps.length === 0) {
        res.status(403).json({
          error: 'NO_AUTHORIZED_PROPERTY',
          message: 'Aucun etablissement autorise pour ce compte.',
        });
        return;
      }

      const structureMode: 'SINGLE' | 'MULTI' =
        orgRow?.mode === 'MULTI' && authorizedProps.length > 1 ? 'MULTI' : 'SINGLE';

      const propQueryRaw = typeof req.query.propertyId === 'string' ? req.query.propertyId.trim() : '';
      let selectedPropertyId: 'all' | number;

      if (!propQueryRaw || propQueryRaw.toLowerCase() === 'all') {
        selectedPropertyId = structureMode === 'MULTI' ? 'all' : authorizedProps[0].id;
      } else {
        const parsedId = Number(propQueryRaw);
        if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
          res.status(400).json({ error: 'INVALID_PROPERTY_ID', message: 'Identifiant etablissement invalide.' });
          return;
        }
        const allowed = authorizedProps.some((p) => p.id === parsedId);
        if (!allowed) {
          res.status(403).json({
            error: 'PROPERTY_FORBIDDEN',
            message: 'Acces refuse a cet etablissement.',
          });
          return;
        }
        selectedPropertyId = parsedId;
      }

      // Cloisonnement RBAC strict côté serveur : RECEPTION ne reçoit JAMAIS financePerformance
      const includeFinance =
        actor.role === 'ADMIN' || actor.role === 'MANAGER' || actor.role === 'AUDITOR';

      const summary = buildDashboardSummary(db, {
        authorizedProperties: authorizedProps.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          wilaya: p.wilaya,
          city: p.city,
          starRating: p.star_rating,
          currentBusinessDate: p.current_business_date,
        })),
        structureMode,
        selectedPropertyId,
        period,
        includeFinance,
      });

      res.json(summary);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  return router;
}
