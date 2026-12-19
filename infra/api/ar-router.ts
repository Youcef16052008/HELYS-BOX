import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../core/operations/types.ts';
import { renderArStatementPdf } from '../../core/pdf/ar-statement-pdf.ts';
import { getPropertyFiscalContext, resolveAuthorizedPropertyId } from '../inventory/db-tx.ts';
import {
  getArAgingReport,
  getCompanyArStatement,
  recordArSettlement,
} from '../ledger/ar-service.ts';
import type { ArPaymentMethod } from '../ledger/ar-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const AR_READ_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'AUDITOR'];
const AR_WRITE_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER'];

function mapArError(res: Response, err: unknown): void {
  const msg = err instanceof Error ? err.message : 'Erreur AR.';
  if (msg.includes('DUPLICATE_PAYMENT_REFERENCE') || msg.includes('CASHIER_SESSION_REQUIRED')) {
    res.status(409).json({ error: msg.split(':')[0].trim(), message: msg });
    return;
  }
  if (msg.includes('PAYMENT_REFERENCE_REQUIRED') || msg.includes('OVERPAYMENT_REJECTED')) {
    res.status(400).json({ error: msg.split(':')[0].trim(), message: msg });
    return;
  }
  sendApiError(res, err);
}

export function createArRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);

  const resolveReqProp = (req: AuthedRequest): number => {
    const raw =
      req.query.propertyId ??
      (req.body as { propertyId?: unknown } | undefined)?.propertyId ??
      req.header('x-property-id');
    return resolveAuthorizedPropertyId(db, req.actor!.userId, raw ? Number(raw) : undefined);
  };

  router.get('/ar/aging', requireAuth, requireRoles(...AR_READ_ROLES), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const asOfDate = typeof req.query.asOfDate === 'string' ? req.query.asOfDate : undefined;
      res.json(getArAgingReport(db, propertyId, asOfDate));
    } catch (err) {
      mapArError(res, err);
    }
  });

  router.post('/ar/settlements', requireAuth, requireRoles(...AR_WRITE_ROLES), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      const out = recordArSettlement(db, {
        propertyId,
        invoiceId: Number(b.invoiceId),
        amountMinor: Number(b.amountMinor),
        paymentMethod: String(b.paymentMethod ?? 'BANK_TRANSFER').toUpperCase() as ArPaymentMethod,
        paymentReference: typeof b.paymentReference === 'string' ? b.paymentReference : null,
        receivedAt: typeof b.receivedAt === 'string' ? b.receivedAt : undefined,
        actorUserId: req.actor!.userId,
      });
      res.status(201).json(out);
    } catch (err) {
      mapArError(res, err);
    }
  });

  router.get(
    '/ar/companies/:profileId/statement/pdf',
    requireAuth,
    requireRoles(...AR_READ_ROLES),
    async (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveReqProp(req);
        const profileId = Number(req.params.profileId);
        const asOfDate = typeof req.query.asOfDate === 'string' ? req.query.asOfDate : undefined;
        const stmt = getCompanyArStatement(db, propertyId, profileId, asOfDate);
        const fiscal = getPropertyFiscalContext(db, propertyId);
        const pdf = await renderArStatementPdf({
          hotelName: fiscal.hotelName,
          nif: fiscal.nif,
          nis: fiscal.nis,
          rc: fiscal.rc,
          ai: fiscal.ai,
          currencyCode: fiscal.currencyCode,
          asOfDate: stmt.asOfDate,
          companyName: stmt.companyName,
          companyTaxId: stmt.companyTaxId,
          paymentTermsDays: stmt.paymentTermsDays,
          lines: stmt.lines,
          totalOutstandingMinor: stmt.totalOutstandingMinor,
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="releve-ar-${profileId}.pdf"`
        );
        res.send(pdf);
      } catch (err) {
        mapArError(res, err);
      }
    }
  );

  return router;
}
