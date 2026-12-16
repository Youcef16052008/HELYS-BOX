import type { Request, Response, Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { ActorContext, UserRole } from '../../core/operations/types.ts';
import {
  closeCashierSession,
  getOpenCashierSession,
  getReceptionRecentPayments,
  listCashierSessions,
  openCashierSession,
} from '../ledger/cashier-invoice-service.ts';
import { resolveAuthorizedPropertyId } from '../inventory/db-tx.ts';
import { runIdempotentJson } from './idempotency.ts';

interface AuthedRequest extends Request {
  actor?: ActorContext;
}

export interface LedgerShiftRouteDeps {
  readonly requireRoles: (...allowed: readonly UserRole[]) => (req: AuthedRequest, res: Response, next: () => void) => void;
  readonly parsePositiveInt: (raw: unknown, field: string) => number;
  readonly resolveReqProp: (req: AuthedRequest, source?: 'query' | 'body') => number;
  readonly sendError: (res: Response, err: unknown) => void;
}

function readOperatorPin(req: Request): string | undefined {
  const headerVal = req.headers['x-operator-pin'];
  const fromHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (typeof fromHeader === 'string' && fromHeader.trim().length > 0) return fromHeader.trim();
  const fromBody = req.body?.operatorPin ?? req.body?.operator_pin;
  return typeof fromBody === 'string' && fromBody.trim().length > 0 ? fromBody.trim() : undefined;
}

export function registerLedgerShiftRoutes(
  router: Router,
  db: DatabaseSync,
  deps: LedgerShiftRouteDeps
): void {
  const { requireRoles, parsePositiveInt, resolveReqProp, sendError } = deps;
  const FIN_READ: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'AUDITOR'];
  const FIN_WRITE: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION'];

  const handleOpenShift = (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'body');
      const session = openCashierSession(db, {
        propertyId,
        userId: req.actor!.userId,
        openingFloatMinor: Number(req.body?.openingFloatMinor ?? req.body?.opening_float_centimes ?? 0),
        actorRole: req.actor!.role,
      });
      res.status(201).json(session);
    } catch (err) {
      sendError(res, err);
    }
  };

  const handleCloseShift = (req: AuthedRequest, res: Response, explicitSessionId?: number) => {
    try {
      const propertyId = resolveReqProp(req, 'body');
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 200,
        execute: () => {
          let sessionId = explicitSessionId;
          if (!sessionId) {
            if (req.body?.sessionId) {
              sessionId = parsePositiveInt(req.body.sessionId, 'sessionId');
            } else {
              const open = getOpenCashierSession(db, {
                propertyId,
                userId: req.actor!.userId,
                role: req.actor!.role,
              });
              if (!open) throw new Error('CASHIER_SESSION_NOT_FOUND: aucune session de caisse ouverte.');
              sessionId = open.id;
            }
          }
          const rawDeclared = req.body?.actualDropMinor ?? req.body?.declared_cash_centimes;
          return closeCashierSession(db, {
            sessionId,
            actualDropMinor: rawDeclared !== undefined ? Number(rawDeclared) : undefined,
            operatorPin: readOperatorPin(req),
            actorUserId: req.actor!.userId,
            actorRole: req.actor!.role,
          });
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  };

  router.post('/cashier/open', requireRoles(...FIN_WRITE), handleOpenShift);
  router.post('/shifts/open', requireRoles(...FIN_WRITE), handleOpenShift);

  router.get('/shifts', requireRoles(...FIN_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'query');
      const sessions = listCashierSessions(db, {
        propertyId,
        userId: req.actor!.userId,
        role: req.actor!.role,
      });
      res.json({ shifts: sessions, sessions });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/cashier/current', requireRoles(...FIN_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'query');
      res.json({
        session: getOpenCashierSession(db, { propertyId, userId: req.actor!.userId, role: req.actor!.role }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/cashier/:sessionId/close', requireRoles(...FIN_WRITE), (req: AuthedRequest, res: Response) => {
    handleCloseShift(req, res, parsePositiveInt(req.params.sessionId, 'sessionId'));
  });
  router.post('/shifts/close', requireRoles(...FIN_WRITE), (req: AuthedRequest, res: Response) => {
    handleCloseShift(req, res);
  });

  router.get('/cashier/recent-payments', requireRoles(...FIN_READ), (req: AuthedRequest, res: Response) => {
    try {
      const reqProp = req.query.propertyId ? parsePositiveInt(req.query.propertyId, 'propertyId') : undefined;
      const propertyId = reqProp ? resolveAuthorizedPropertyId(db, req.actor!.userId, reqProp) : undefined;
      res.json({
        payments: getReceptionRecentPayments(db, propertyId, {
          actorUserId: req.actor!.userId,
          actorRole: req.actor!.role,
        }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });
}
