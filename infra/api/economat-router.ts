import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  consumeArticleFefo,
  receiveGoodsAndUpdateCump,
  recordSupplierInvoiceWithThreeWayMatch,
} from '../economat/economat-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

function mapEconError(res: Response, err: unknown): void {
  const msg = err instanceof Error ? err.message : 'Erreur economat.';
  if (
    msg.includes('CASH_LIMIT_1M_EXCEEDED') ||
    msg.includes('SUPPLIER_NIF_REQUIRED') ||
    msg.includes('LOT_EXPIRED')
  ) {
    res.status(400).json({ error: msg.split(':')[0].trim(), message: msg });
    return;
  }
  sendApiError(res, err);
}

export function createEconomatRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);
  const propIdOf = (req: AuthedRequest) =>
    Number(req.query.propertyId ?? (req.body as { propertyId?: unknown } | undefined)?.propertyId ?? req.header('x-property-id') ?? 1);

  router.use('/economat', requireAuth);

  router.get('/economat/articles', (req: AuthedRequest, res: Response) => {
    const propertyId = propIdOf(req);
    res.json({
      articles: db
        .prepare(
          `SELECT id, sku, name, category, unit, current_qty, cump_minor, min_stock_qty, halal_cert_required
           FROM economat_stock_items WHERE property_id = ? AND is_active = 1 ORDER BY name ASC`
        )
        .all(propertyId),
    });
  });

  router.post(
    '/economat/receipts',
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const b = (req.body ?? {}) as Record<string, unknown>;
        res.status(201).json(
          receiveGoodsAndUpdateCump(db, {
            propertyId: propIdOf(req),
            warehouseId: Number(b.warehouseId),
            poId: b.poId ? Number(b.poId) : null,
            deliveryNoteRef: b.deliveryNoteRef ? String(b.deliveryNoteRef) : null,
            lines: (b.lines as Parameters<typeof receiveGoodsAndUpdateCump>[1]['lines']) ?? [],
            actorUserId: req.actor!.userId,
          })
        );
      } catch (err) {
        mapEconError(res, err);
      }
    }
  );

  router.post(
    '/economat/consume',
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const b = (req.body ?? {}) as Record<string, unknown>;
        res.json(
          consumeArticleFefo(db, {
            propertyId: propIdOf(req),
            articleId: Number(b.articleId),
            qty: Number(b.qty),
            todayYmd: String(b.todayYmd ?? new Date().toISOString().slice(0, 10)),
            movementType: 'REQUISITION',
            costCenterCode: b.costCenterCode ? String(b.costCenterCode) : undefined,
            actorUserId: req.actor!.userId,
          })
        );
      } catch (err) {
        mapEconError(res, err);
      }
    }
  );

  router.post(
    '/economat/supplier-invoices',
    requireRoles('ADMIN', 'MANAGER'),
    (req: AuthedRequest, res: Response) => {
      try {
        const b = (req.body ?? {}) as Record<string, unknown>;
        res.status(201).json(
          recordSupplierInvoiceWithThreeWayMatch(db, {
            propertyId: propIdOf(req),
            poId: b.poId ? Number(b.poId) : null,
            grId: b.grId ? Number(b.grId) : null,
            supplierInvoiceNo: String(b.supplierInvoiceNo ?? ''),
            supplierNif: String(b.supplierNif ?? ''),
            totalHtMinor: Number(b.totalHtMinor ?? 0),
            totalVatMinor: Number(b.totalVatMinor ?? 0),
            totalTtcMinor: Number(b.totalTtcMinor ?? 0),
            billedQty: b.billedQty !== undefined ? Number(b.billedQty) : undefined,
            paymentMethod: String(b.paymentMethod ?? 'BANK_TRANSFER').toUpperCase() as 'BANK_TRANSFER' | 'CHEQUE' | 'CASH',
            paymentReference: b.paymentReference ? String(b.paymentReference) : null,
          })
        );
      } catch (err) {
        mapEconError(res, err);
      }
    }
  );

  return router;
}
