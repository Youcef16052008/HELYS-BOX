import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import type { UserRole } from '../../core/operations/types.ts';
import { renderGroupConsolidatedPdf } from '../../core/pdf/group-invoice-pdf.ts';
import { getPropertyFiscalContext, resolveAuthorizedPropertyId } from '../inventory/db-tx.ts';
import {
  createReservationGroupAtomic,
  getReservationGroupDetail,
  importGroupRoomingCsv,
  listReservationGroups,
} from '../inventory/group-service.ts';
import type { GroupRoomRequest, GroupType } from '../inventory/group-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const GROUP_READ: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'AUDITOR'];
const GROUP_WRITE: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION'];

export function createGroupRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);

  const resolveReqProp = (req: AuthedRequest): number => {
    const raw =
      req.query.propertyId ??
      (req.body as { propertyId?: unknown } | undefined)?.propertyId ??
      req.header('x-property-id');
    return resolveAuthorizedPropertyId(db, req.actor!.userId, raw ? Number(raw) : undefined);
  };

  router.get('/inventory/groups', requireAuth, requireRoles(...GROUP_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      res.json({ propertyId, groups: listReservationGroups(db, propertyId) });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get('/inventory/groups/:id', requireAuth, requireRoles(...GROUP_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      res.json(getReservationGroupDetail(db, propertyId, Number(req.params.id)));
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post('/inventory/groups', requireAuth, requireRoles(...GROUP_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      const rooms = Array.isArray(b.rooms) ? (b.rooms as GroupRoomRequest[]) : [];
      const created = createReservationGroupAtomic(db, {
        propertyId,
        groupName: String(b.groupName ?? ''),
        groupType: String(b.groupType ?? 'FAMILY').toUpperCase() as GroupType,
        payerProfileId: Number(b.payerProfileId),
        notes: typeof b.notes === 'string' ? b.notes : null,
        rooms,
        actorUserId: req.actor!.userId,
      });
      res.status(201).json(created);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post(
    '/inventory/groups/:id/import-rooming',
    requireAuth,
    requireRoles(...GROUP_WRITE),
    (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveReqProp(req);
        const b = (req.body ?? {}) as Record<string, unknown>;
        const out = importGroupRoomingCsv(db, {
          propertyId,
          groupId: Number(req.params.id),
          csv: String(b.csv ?? ''),
          arrivalDate: String(b.arrivalDate ?? ''),
          departureDate: String(b.departureDate ?? ''),
          actorUserId: req.actor!.userId,
        });
        res.status(201).json(out);
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.get(
    '/folios/groups/:id/consolidated-summary',
    requireAuth,
    requireRoles(...GROUP_READ),
    (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveReqProp(req);
        res.json(getReservationGroupDetail(db, propertyId, Number(req.params.id)));
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  const handleGroupPdf = async (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const detail = getReservationGroupDetail(db, propertyId, Number(req.params.id));
      const fiscal = getPropertyFiscalContext(db, propertyId);
      const pdf = await renderGroupConsolidatedPdf({
        hotelName: fiscal.hotelName,
        nif: fiscal.nif,
        nis: fiscal.nis,
        rc: fiscal.rc,
        ai: fiscal.ai,
        currencyCode: fiscal.currencyCode,
        groupCode: detail.groupCode,
        groupName: detail.groupName,
        groupType: detail.groupType,
        payerName: detail.payerName,
        issuedAtIso: nowAlgiersIso(),
        lines: detail.rooms.map((r) => ({
          confirmationNo: r.confirmationNo,
          guestName: r.guestName,
          roomLabel: r.roomNumber ? `Ch. ${r.roomNumber}` : r.roomTypeCode,
          mealPlanCode: r.mealPlanCode,
          stayLabel: `${r.arrivalDate} -> ${r.departureDate}`,
          balanceMinor: r.balanceMinor,
          estimatedTotalMinor: r.estimatedTotalMinor,
        })),
        totalEstimatedMinor: detail.totalEstimatedMinor,
        totalBalanceMinor: detail.totalBalanceMinor,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="facture-groupe-${detail.groupCode}.pdf"`
      );
      res.send(pdf);
    } catch (err) {
      sendApiError(res, err);
    }
  };

  router.post(
    '/folios/groups/:id/consolidated-invoice/pdf',
    requireAuth,
    requireRoles(...GROUP_READ),
    handleGroupPdf
  );
  router.get(
    '/folios/groups/:id/consolidated-invoice/pdf',
    requireAuth,
    requireRoles(...GROUP_READ),
    handleGroupPdf
  );

  return router;
}
