import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ActorContext,
  CancelCheckInHkStatus,
  RoomMoveReturnHkStatus,
  UserRole,
} from '../../core/operations/types.ts';
import {
  checkInReservation,
  dequeueReservation,
  enqueueReservation,
  listTodayArrivals,
  walkInCheckIn,
} from '../operations/frontdesk-service.ts';
import { cancelCheckIn, roomMove } from '../operations/stay-changes-service.ts';
import { modifyStayDates } from '../operations/stay-dates-service.ts';
import {
  createOptionHoldReservation,
  releaseExpiredOptionHolds,
  setReservationDoNotMove,
} from '../operations/option-hold-service.ts';
import { resolveAuthorizedPropertyId } from '../inventory/db-tx.ts';
import { readManagerPin, runIdempotentJson } from './idempotency.ts';
import { registerHousekeepingAndTraceRoutes } from './operations-hk-routes.ts';

const VALID_ROLES: ReadonlySet<string> = new Set<UserRole>([
  'ADMIN',
  'MANAGER',
  'RECEPTION',
  'HOUSEKEEPING',
  'AUDITOR',
]);

export interface OperationsRouterOptions {
  readonly resolveActor: (req: Request) => ActorContext | null;
}

interface AuthedRequest extends Request {
  actor?: ActorContext;
}

function parsePositiveInt(raw: unknown, field: string): number {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(`INVALID_PARAM: ${field} doit etre un entier positif.`);
  }
  return n;
}

function mapDomainErrorStatus(message: string): number {
  if (message.includes('NOT_FOUND')) return 404;
  if (message.includes('FORBIDDEN') || message.includes('GUEST_RESTRICTED') || message.includes('MANAGER_PIN_REQUIRED')) {
    return 403;
  }
  if (
    message.includes('INVALID_') ||
    message.includes('WRONG_DATE') ||
    message.includes('CHECK_IN_WRONG_DATE') ||
    message.includes('QUEUE_WRONG_DATE')
  ) {
    return 400;
  }
  if (
    message.includes('UNIQUE constraint') ||
    message.includes('DOUBLE_BOOKING') ||
    message.includes('CROSS_PROPERTY') ||
    message.includes('CONFLICT') ||
    message.includes('BLOCKED') ||
    message.includes('ILLEGAL_') ||
    message.includes('ROOM_NOT_') ||
    message.includes('ROOM_OOO') ||
    message.includes('ROOM_MOVE_LOCKED') ||
    message.includes('TARGET_ROOM_') ||
    message.includes('CLEAN_ROOM_AVAILABLE') ||
    message.includes('COMPANIONS_INCOMPLETE') ||
    message.includes('UNMAPPED_RATE_REQUIRES_REVIEW') ||
    message.includes('ALREADY_RESOLVED') ||
    message.includes('NO_AVAILABILITY') ||
    message.includes('RATE_CLOSED')
  ) {
    return 409;
  }
  return 422;
}

function sendError(res: Response, err: unknown): void {
  const message = err instanceof Error ? err.message : 'Erreur operationnelle inconnue.';
  const status = mapDomainErrorStatus(message);
  const code = message.includes(':') ? message.split(':')[0].trim() : 'OPERATIONS_ERROR';
  res.status(status).json({ error: code, message });
}

export function createOperationsRouter(
  db: DatabaseSync,
  options: OperationsRouterOptions
): Router {
  const router = Router();

  const authenticate = (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const actor = options.resolveActor(req);
    if (!actor || !Number.isSafeInteger(actor.userId) || !VALID_ROLES.has(actor.role)) {
      res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Authentification requise.' });
      return;
    }
    req.actor = actor;
    next();
  };

  const requireRoles =
    (...allowed: readonly UserRole[]) =>
    (req: AuthedRequest, res: Response, next: NextFunction): void => {
      if (!req.actor || !allowed.includes(req.actor.role)) {
        res.status(403).json({ error: 'FORBIDDEN', message: 'Acces refuse pour ce role.' });
        return;
      }
      next();
    };

  router.use(authenticate);

  const FRONTDESK_READ: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'AUDITOR'];
  const FRONTDESK_WRITE: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION'];

  const resolveReqProp = (req: AuthedRequest): number => {
    const raw = req.query.propertyId ?? req.body?.propertyId;
    return resolveAuthorizedPropertyId(db, req.actor!.userId, raw ? parsePositiveInt(raw, 'propertyId') : undefined);
  };

  // 1. Arrivées du jour
  router.get('/arrivals', requireRoles(...FRONTDESK_READ), (req: AuthedRequest, res: Response) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      res.json({ arrivals: listTodayArrivals(db, { search, propertyId: resolveReqProp(req) }) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 1b. Option Hold & Expiration Release + Do-Not-Move lock
  router.post('/reservations/option-hold', requireRoles(...FRONTDESK_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 201,
        execute: () =>
          createOptionHoldReservation(db, {
            propertyId,
            guestProfileId: parsePositiveInt(req.body?.guestProfileId, 'guestProfileId'),
            companyProfileId: req.body?.companyProfileId ? parsePositiveInt(req.body.companyProfileId, 'companyProfileId') : null,
            arrivalDate: String(req.body?.arrivalDate ?? ''),
            departureDate: String(req.body?.departureDate ?? ''),
            isDayUse: Boolean(req.body?.isDayUse),
            adults: Number(req.body?.adults ?? 1),
            children: req.body?.children !== undefined ? Number(req.body.children) : 0,
            roomTypeId: parsePositiveInt(req.body?.roomTypeId, 'roomTypeId'),
            rtcRoomTypeId: req.body?.rtcRoomTypeId ? parsePositiveInt(req.body.rtcRoomTypeId, 'rtcRoomTypeId') : undefined,
            roomId: req.body?.roomId ? parsePositiveInt(req.body.roomId, 'roomId') : null,
            ratePlanId: parsePositiveInt(req.body?.ratePlanId ?? 1, 'ratePlanId'),
            paymentMethod: req.body?.paymentMethod ?? 'CASH',
            holdExpiresAt: String(req.body?.holdExpiresAt ?? req.body?.hold_expires_at ?? ''),
            createdByUserId: req.actor!.userId,
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/reservations/option-holds/release-expired', requireRoles(...FRONTDESK_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      res.json(
        releaseExpiredOptionHolds(db, {
          propertyId: resolveReqProp(req),
          actorUserId: req.actor!.userId,
          now: typeof req.body?.nowIso === 'string' ? new Date(req.body.nowIso) : undefined,
        })
      );
    } catch (err) {
      sendError(res, err);
    }
  });

  router.patch('/reservations/:id/do-not-move', requireRoles(...FRONTDESK_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      res.json(
        setReservationDoNotMove(db, {
          reservationId: parsePositiveInt(req.params.id, 'id'),
          doNotMove: Boolean(req.body?.doNotMove ?? req.body?.do_not_move),
          actorUserId: req.actor!.userId,
        })
      );
    } catch (err) {
      sendError(res, err);
    }
  });

  // 2. Check-in (Idempotency-Key + X-Manager-PIN for restricted guests)
  router.post('/reservations/:id/check-in', requireRoles(...FRONTDESK_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 200,
        execute: () =>
          checkInReservation(db, {
            reservationId: parsePositiveInt(req.params.id, 'id'),
            roomId: parsePositiveInt(req.body?.roomId, 'roomId'),
            actorUserId: req.actor!.userId,
            actorRole: req.actor!.role,
            overrideCompanionCheck: Boolean(req.body?.overrideCompanionCheck),
            managerPin: readManagerPin(req),
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 3. Walk-in atomique
  router.post('/walk-in', requireRoles(...FRONTDESK_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const body = req.body ?? {};
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 201,
        execute: () =>
          walkInCheckIn(db, {
            propertyId,
            guestProfileId: body.guestProfileId !== undefined ? parsePositiveInt(body.guestProfileId, 'guestProfileId') : undefined,
            newGuest: body.newGuest,
            companyProfileId: body.companyProfileId ?? null,
            departureDate: String(body.departureDate ?? ''),
            isDayUse: Boolean(body.isDayUse),
            adults: Number(body.adults),
            children: body.children !== undefined ? Number(body.children) : 0,
            roomTypeId: parsePositiveInt(body.roomTypeId, 'roomTypeId'),
            rtcRoomTypeId: body.rtcRoomTypeId !== undefined ? parsePositiveInt(body.rtcRoomTypeId, 'rtcRoomTypeId') : undefined,
            roomId: parsePositiveInt(body.roomId, 'roomId'),
            ratePlanId: parsePositiveInt(body.ratePlanId, 'ratePlanId'),
            fixedRateMinor: body.fixedRateMinor ?? null,
            paymentMethod: body.paymentMethod,
            paymentReference: typeof body.paymentReference === 'string' ? body.paymentReference : undefined,
            actorUserId: req.actor!.userId,
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 4. Queue Reservations
  router.post('/reservations/:id/queue', requireRoles(...FRONTDESK_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      res.json(enqueueReservation(db, { reservationId: parsePositiveInt(req.params.id, 'id'), actorUserId: req.actor!.userId }));
    } catch (err) {
      sendError(res, err);
    }
  });

  router.delete('/reservations/:id/queue', requireRoles(...FRONTDESK_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      res.json(
        dequeueReservation(db, {
          reservationId: parsePositiveInt(req.params.id, 'id'),
          actorUserId: req.actor!.userId,
          reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
        })
      );
    } catch (err) {
      sendError(res, err);
    }
  });

  // 5. Cancel Check-in (Reverse C/I)
  router.post('/reservations/:id/cancel-check-in', requireRoles(...FRONTDESK_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 200,
        execute: () =>
          cancelCheckIn(db, {
            reservationId: parsePositiveInt(req.params.id, 'id'),
            returnHkStatus: String(req.body?.returnHkStatus ?? '') as CancelCheckInHkStatus,
            reason: String(req.body?.reason ?? ''),
            actorUserId: req.actor!.userId,
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 6. Room Move
  router.post('/reservations/:id/room-move', requireRoles(...FRONTDESK_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 200,
        execute: () =>
          roomMove(db, {
            reservationId: parsePositiveInt(req.params.id, 'id'),
            toRoomId: parsePositiveInt(req.body?.toRoomId, 'toRoomId'),
            returnHkStatus: String(req.body?.returnHkStatus ?? '') as RoomMoveReturnHkStatus,
            reason: String(req.body?.reason ?? ''),
            actorUserId: req.actor!.userId,
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 6b. Prolongation & Depart anticipe
  router.patch('/inventory/reservations/:id/dates', requireRoles(...FRONTDESK_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 200,
        execute: () =>
          modifyStayDates(db, {
            reservationId: parsePositiveInt(req.params.id, 'id'),
            propertyId,
            actorUserId: req.actor!.userId,
            newDepartureDate: String(req.body?.newDepartureDate ?? ''),
            reasonCode: typeof req.body?.reasonCode === 'string' ? req.body.reasonCode : undefined,
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 7-9. Housekeeping, Maintenance OOO/OOS & Traces
  registerHousekeepingAndTraceRoutes(router, db, {
    requireRoles,
    parsePositiveInt,
    resolveReqProp,
    sendError,
  });

  return router;
}
