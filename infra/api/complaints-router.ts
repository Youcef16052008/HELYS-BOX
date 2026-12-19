import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import type { UserRole } from '../../core/operations/types.ts';
import { renderComplaintsMonthlyPdf } from '../../core/pdf/complaints-monthly-pdf.ts';
import { getPropertyFiscalContext, resolveAuthorizedPropertyId } from '../inventory/db-tx.ts';
import {
  createComplaint,
  listComplaints,
  updateComplaintStatus,
} from '../operations/complaints-service.ts';
import type {
  ComplaintCategory,
  ComplaintSeverity,
  ComplaintStatus,
} from '../operations/complaints-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const READ_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING', 'AUDITOR'];
const WRITE_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING'];
const PDF_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'AUDITOR'];

export function createComplaintsRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);

  const resolveReqProp = (req: AuthedRequest): number => {
    const raw =
      req.query.propertyId ??
      (req.body as { propertyId?: unknown } | undefined)?.propertyId ??
      req.header('x-property-id');
    return resolveAuthorizedPropertyId(db, req.actor!.userId, raw ? Number(raw) : undefined);
  };

  router.get('/operations/complaints', requireAuth, requireRoles(...READ_ROLES), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const month = typeof req.query.month === 'string' ? req.query.month : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      res.json({ propertyId, complaints: listComplaints(db, { propertyId, month, status }) });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post('/operations/complaints', requireAuth, requireRoles(...WRITE_ROLES), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      const created = createComplaint(db, {
        propertyId,
        reservationId: b.reservationId ? Number(b.reservationId) : null,
        roomId: b.roomId ? Number(b.roomId) : null,
        guestName: String(b.guestName ?? ''),
        category: String(b.category ?? 'OTHER').toUpperCase() as ComplaintCategory,
        severity: String(b.severity ?? 'MEDIUM').toUpperCase() as ComplaintSeverity,
        description: String(b.description ?? ''),
        assignedToRole: typeof b.assignedToRole === 'string' ? b.assignedToRole : null,
        createMaintenanceOoo: Boolean(b.createMaintenanceOoo),
        actorUserId: req.actor!.userId,
      });
      res.status(201).json({ complaint: created });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.patch(
    '/operations/complaints/:id/status',
    requireAuth,
    requireRoles(...WRITE_ROLES),
    (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveReqProp(req);
        const b = (req.body ?? {}) as Record<string, unknown>;
        const updated = updateComplaintStatus(db, {
          propertyId,
          complaintId: Number(req.params.id),
          status: String(b.status ?? 'IN_PROGRESS').toUpperCase() as ComplaintStatus,
          resolutionNote: typeof b.resolutionNote === 'string' ? b.resolutionNote : null,
          actorUserId: req.actor!.userId,
        });
        res.json({ complaint: updated });
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.get(
    '/operations/complaints/monthly-pdf',
    requireAuth,
    requireRoles(...PDF_ROLES),
    async (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveReqProp(req);
        const fiscal = getPropertyFiscalContext(db, propertyId);
        const month =
          typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
            ? req.query.month
            : fiscal.businessDate.slice(0, 7);
        const rows = listComplaints(db, { propertyId, month });
        const pdf = await renderComplaintsMonthlyPdf({
          hotelName: fiscal.hotelName,
          nif: fiscal.nif,
          rc: fiscal.rc,
          month,
          issuedAtIso: nowAlgiersIso(),
          complaints: rows,
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="registre-reclamations-${month}.pdf"`
        );
        res.send(pdf);
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  return router;
}
