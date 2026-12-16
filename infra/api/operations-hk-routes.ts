import type { Request, Response, Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { ActorContext, HkStatus, TriggerArea, UserRole } from '../../core/operations/types.ts';
import {
  createRoomBlock,
  createTraceAlert,
  getHousekeepingBoard,
  listRoomBlocks,
  listTraceAlerts,
  removeRoomBlock,
  resolveTraceAlert,
  updateRoomBlock,
  updateRoomHkStatus,
} from '../operations/housekeeping-service.ts';
import {
  listHousekeepingDiscrepancies,
  reportPhysicalRoomCheck,
} from '../operations/housekeeping-discrepancy-service.ts';

interface AuthedRequest extends Request {
  actor?: ActorContext;
}

export interface OperationsRouteDeps {
  readonly requireRoles: (...allowed: readonly UserRole[]) => (req: AuthedRequest, res: Response, next: () => void) => void;
  readonly parsePositiveInt: (raw: unknown, field: string) => number;
  readonly resolveReqProp: (req: AuthedRequest) => number;
  readonly sendError: (res: Response, err: unknown) => void;
}

export function registerHousekeepingAndTraceRoutes(
  router: Router,
  db: DatabaseSync,
  deps: OperationsRouteDeps
): void {
  const { requireRoles, parsePositiveInt, resolveReqProp, sendError } = deps;
  const ALL_READ: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING', 'AUDITOR'];
  const HK_AND_FD_WRITE: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING'];

  // Housekeeping Board (strictly v_housekeeping_board, zero financial data)
  router.get('/housekeeping/board', requireRoles(...ALL_READ), (req: AuthedRequest, res: Response) => {
    try {
      const floor = typeof req.query.floor === 'string' ? req.query.floor : undefined;
      const hkStatus = typeof req.query.hkStatus === 'string' ? (req.query.hkStatus as HkStatus) : undefined;
      res.json({ rooms: getHousekeepingBoard(db, { propertyId: resolveReqProp(req), floor, hkStatus }) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/housekeeping/discrepancies', requireRoles(...ALL_READ), (req: AuthedRequest, res: Response) => {
    try {
      res.json({ discrepancies: listHousekeepingDiscrepancies(db, resolveReqProp(req)) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/housekeeping/rooms/:roomId/physical-check', requireRoles(...HK_AND_FD_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const roomId = parsePositiveInt(req.params.roomId, 'roomId');
      res.json(
        reportPhysicalRoomCheck(db, {
          roomId,
          reportedOccupancy: req.body?.reportedOccupancy,
          reportedPersons: req.body?.reportedPersons ?? null,
          actorUserId: req.actor!.userId,
        })
      );
    } catch (err) {
      sendError(res, err);
    }
  });

  router.patch('/rooms/:roomId/hk-status', requireRoles(...HK_AND_FD_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const roomId = parsePositiveInt(req.params.roomId, 'roomId');
      res.json(
        updateRoomHkStatus(db, {
          roomId,
          hkStatus: String(req.body?.hkStatus ?? ''),
          actorUserId: req.actor!.userId,
          reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
        })
      );
    } catch (err) {
      sendError(res, err);
    }
  });

  // Maintenance Tickets (OOO / OOS & Repair -> PICKUP)
  router.get('/room-blocks', requireRoles(...ALL_READ), (req: AuthedRequest, res: Response) => {
    try {
      const roomId = req.query.roomId ? parsePositiveInt(req.query.roomId, 'roomId') : undefined;
      const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
      const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;
      res.json({ blocks: listRoomBlocks(db, { propertyId: resolveReqProp(req), roomId, startDate, endDate }) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/room-blocks', requireRoles(...HK_AND_FD_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const block = createRoomBlock(db, {
        propertyId: resolveReqProp(req),
        roomId: parsePositiveInt(req.body?.roomId, 'roomId'),
        blockType: req.body?.blockType,
        startDate: String(req.body?.startDate ?? ''),
        endDate: String(req.body?.endDate ?? ''),
        reason: String(req.body?.reason ?? ''),
        createdByUserId: req.actor!.userId,
      });
      res.status(201).json(block);
    } catch (err) {
      sendError(res, err);
    }
  });

  router.patch('/room-blocks/:id', requireRoles(...HK_AND_FD_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const blockId = parsePositiveInt(req.params.id, 'id');
      res.json(
        updateRoomBlock(db, {
          blockId,
          blockType: req.body?.blockType,
          startDate: req.body?.startDate,
          endDate: req.body?.endDate,
          reason: req.body?.reason,
          actorUserId: req.actor!.userId,
        })
      );
    } catch (err) {
      sendError(res, err);
    }
  });

  const handleRepairOrRemoveBlock = (req: AuthedRequest, res: Response) => {
    try {
      const blockId = parsePositiveInt(req.params.id, 'id');
      res.json(removeRoomBlock(db, { blockId, actorUserId: req.actor!.userId }));
    } catch (err) {
      sendError(res, err);
    }
  };

  router.delete('/room-blocks/:id', requireRoles(...HK_AND_FD_WRITE), handleRepairOrRemoveBlock);
  router.post('/room-blocks/:id/repair', requireRoles(...HK_AND_FD_WRITE), handleRepairOrRemoveBlock);

  // Traces & Alerts (HOUSEKEEPING isolated strictly to triggerArea = HOUSEKEEPING)
  router.get('/traces-alerts', requireRoles(...ALL_READ), (req: AuthedRequest, res: Response) => {
    try {
      const isHk = req.actor!.role === 'HOUSEKEEPING';
      const reservationId = req.query.reservationId
        ? parsePositiveInt(req.query.reservationId, 'reservationId')
        : undefined;
      const requestedArea =
        typeof req.query.triggerArea === 'string' ? (req.query.triggerArea as TriggerArea) : undefined;
      const unresolvedOnly = req.query.unresolvedOnly === 'true' || req.query.unresolvedOnly === '1';
      res.json({
        tracesAlerts: listTraceAlerts(db, {
          reservationId,
          triggerArea: isHk ? 'HOUSEKEEPING' : requestedArea,
          unresolvedOnly,
        }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/traces-alerts', requireRoles(...HK_AND_FD_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const triggerArea = String(req.body?.triggerArea ?? '') as TriggerArea;
      if (req.actor!.role === 'HOUSEKEEPING' && triggerArea !== 'HOUSEKEEPING') {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Le role HOUSEKEEPING ne peut creer que des traces HOUSEKEEPING.',
        });
        return;
      }
      const created = createTraceAlert(db, {
        reservationId: parsePositiveInt(req.body?.reservationId, 'reservationId'),
        kind: req.body?.kind,
        triggerArea,
        targetDate: req.body?.targetDate ?? null,
        message: String(req.body?.message ?? ''),
        createdByUserId: req.actor!.userId,
      });
      res.status(201).json(created);
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/traces-alerts/:id/resolve', requireRoles(...HK_AND_FD_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const traceAlertId = parsePositiveInt(req.params.id, 'id');
      if (req.actor!.role === 'HOUSEKEEPING') {
        const existing = db
          .prepare(`SELECT trigger_area FROM traces_alerts WHERE id = ?`)
          .get(traceAlertId) as { trigger_area: TriggerArea } | undefined;
        if (existing && existing.trigger_area !== 'HOUSEKEEPING') {
          res.status(403).json({
            error: 'FORBIDDEN',
            message: 'Le role HOUSEKEEPING ne peut resoudre que des traces HOUSEKEEPING.',
          });
          return;
        }
      }
      res.json(resolveTraceAlert(db, { traceAlertId, resolvedByUserId: req.actor!.userId }));
    } catch (err) {
      sendError(res, err);
    }
  });
}
