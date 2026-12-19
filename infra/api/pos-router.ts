import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  chargePosOrderToRoom,
  closePosShiftBlind,
  createPosMenuItem,
  createPosOutlet,
  createSimplePosOrder,
  getBlindPosShiftView,
  openPosShift,
  voidSentKdsOrderLine,
} from '../pos/pos-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

function mapPosError(res: Response, err: unknown): void {
  const msg = err instanceof Error ? err.message : 'Erreur POS.';
  if (msg.includes('MANAGER_PIN_REQUIRED')) {
    res.status(403).json({ error: 'MANAGER_PIN_REQUIRED', message: msg });
    return;
  }
  if (msg.includes('NO_ALCOHOL_LOCK') || msg.includes('VOID_REASON_REQUIRED')) {
    res.status(400).json({ error: msg.split(':')[0].trim(), message: msg });
    return;
  }
  sendApiError(res, err);
}

export function createPosRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);
  const propIdOf = (req: AuthedRequest) =>
    Number(req.query.propertyId ?? (req.body as { propertyId?: unknown } | undefined)?.propertyId ?? req.header('x-property-id') ?? 1);

  router.use('/pos', requireAuth);

  router.get('/pos/kds', (req: AuthedRequest, res: Response) => {
    const propertyId = propIdOf(req);
    const station = String(req.query.station ?? 'HOT').toUpperCase();
    const lines = db
      .prepare(
        `SELECT l.id, l.order_id, o.order_no, o.table_no, o.service_slot,
                m.name AS item_name, l.qty, l.kds_station, l.kds_status, o.created_at
         FROM pos_order_lines l
         JOIN pos_orders o ON o.id = l.order_id
         JOIN pos_menu_items m ON m.id = l.menu_item_id
         WHERE o.property_id = ? AND l.kds_station = ?
           AND l.kds_status IN ('NEW', 'PREPARING', 'READY')
         ORDER BY l.id ASC`
      )
      .all(propertyId, station);
    res.json({ station, lines });
  });

  router.post('/pos/outlets', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.status(201).json(
        createPosOutlet(db, {
          propertyId: propIdOf(req),
          code: String(b.code ?? ''),
          name: String(b.name ?? ''),
          outletType: String(b.outletType ?? 'RESTAURANT'),
          defaultVatBps: Number(b.defaultVatBps ?? 900),
        })
      );
    } catch (err) {
      mapPosError(res, err);
    }
  });

  router.post('/pos/menu-items', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.status(201).json(
        createPosMenuItem(db, {
          propertyId: propIdOf(req),
          outletId: Number(b.outletId),
          sku: String(b.sku ?? ''),
          name: String(b.name ?? ''),
          category: String(b.category ?? 'MAIN'),
          priceTtcMinor: Number(b.priceTtcMinor ?? 0),
          vatBps: Number(b.vatBps ?? 900),
        })
      );
    } catch (err) {
      mapPosError(res, err);
    }
  });

  router.post('/pos/orders', (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.status(201).json(
        createSimplePosOrder(db, {
          propertyId: propIdOf(req),
          outletId: Number(b.outletId),
          businessDate: String(b.businessDate ?? new Date().toISOString().slice(0, 10)),
          waiterUserId: req.actor!.userId,
          coversCount: Number(b.coversCount ?? 1),
          tableNo: b.tableNo ? String(b.tableNo) : undefined,
          serviceSlot: b.serviceSlot as 'BREAKFAST' | 'LUNCH' | 'DINNER' | 'FTOUR' | 'SHOUR' | 'ROOM_SERVICE' | undefined,
          lines: (b.lines as Parameters<typeof createSimplePosOrder>[1]['lines']) ?? [],
        })
      );
    } catch (err) {
      mapPosError(res, err);
    }
  });

  router.post('/pos/order-lines/:id/void', (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const pin = req.header('x-manager-pin') ?? (b.managerPin ? String(b.managerPin) : undefined);
      res.json(
        voidSentKdsOrderLine(db, {
          propertyId: propIdOf(req),
          lineId: Number(req.params.id),
          voidReason: String(b.voidReason ?? ''),
          managerPin: pin,
          managerUserId: req.actor!.userId,
        })
      );
    } catch (err) {
      mapPosError(res, err);
    }
  });

  router.post('/pos/orders/:id/room-charge', (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.json(
        chargePosOrderToRoom(db, {
          propertyId: propIdOf(req),
          orderId: Number(req.params.id),
          reservationId: Number(b.reservationId),
          actorUserId: req.actor!.userId,
          actorRole: req.actor!.role,
        })
      );
    } catch (err) {
      mapPosError(res, err);
    }
  });

  router.post('/pos/shifts/open', (req: AuthedRequest, res: Response) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    res.status(201).json(
      openPosShift(db, {
        propertyId: propIdOf(req),
        outletId: Number(b.outletId),
        userId: req.actor!.userId,
        businessDate: String(b.businessDate ?? new Date().toISOString().slice(0, 10)),
        openingFloatMinor: Number(b.openingFloatMinor ?? 0),
      })
    );
  });

  router.get('/pos/shifts/:id/blind', (req: AuthedRequest, res: Response) => {
    const shift = getBlindPosShiftView(db, Number(req.params.id));
    if (!shift) {
      res.status(404).json({ error: 'SHIFT_NOT_FOUND' });
      return;
    }
    res.json(shift);
  });

  router.post('/pos/shifts/:id/close', (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.json(closePosShiftBlind(db, Number(req.params.id), Number(b.actualCashMinor ?? 0)));
    } catch (err) {
      mapPosError(res, err);
    }
  });

  return router;
}
