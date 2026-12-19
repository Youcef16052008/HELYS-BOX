import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../core/operations/types.ts';
import { resolveAuthorizedPropertyId } from '../inventory/db-tx.ts';
import {
  confirmManualPaymentLink,
  createPaymentLink,
  listPaymentLinksForReservation,
} from '../payments/payment-orchestrator.ts';
import type { PaymentLinkProvider } from '../payments/payment-orchestrator.ts';
import {
  listOnlinePaymentReconciliation,
  reconcilePendingPayments,
} from '../payments/payment-reconciler.ts';
import type { ProviderStatusChecker } from '../payments/payment-reconciler.ts';
import { verifyBookingVoucherQr } from '../../core/pdf/booking-voucher-pdf.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const PAY_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION'];

function mapPayError(res: Response, err: unknown): void {
  const msg = err instanceof Error ? err.message : 'Erreur paiement.';
  if (msg.includes('DUPLICATE_PAYMENT_REFERENCE') || msg.includes('ALREADY_PAID')) {
    res.status(409).json({ error: msg.split(':')[0].trim(), message: msg });
    return;
  }
  if (msg.includes('PAYMENT_REFERENCE_REQUIRED') || msg.includes('PROVIDER_NOT_CONFIGURED')) {
    res.status(400).json({ error: msg.split(':')[0].trim(), message: msg });
    return;
  }
  sendApiError(res, err);
}

export function createPaymentLinksRouter(
  db: DatabaseSync,
  signer: SessionSigner,
  options?: { readonly statusCheckers?: Readonly<Record<string, ProviderStatusChecker>>; readonly qrSecret?: string }
): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);

  const resolveReqProp = (req: AuthedRequest): number => {
    const raw =
      req.query.propertyId ??
      (req.body as { propertyId?: unknown } | undefined)?.propertyId ??
      req.header('x-property-id');
    return resolveAuthorizedPropertyId(db, req.actor!.userId, raw ? Number(raw) : undefined);
  };

  router.use('/payments/links', requireAuth, requireRoles(...PAY_ROLES));

  router.post('/payments/links', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      const created = createPaymentLink(db, {
        propertyId,
        reservationId: Number(b.reservationId),
        provider: String(b.provider ?? 'MANUAL_BARIDIMOB').toUpperCase() as PaymentLinkProvider,
        amountMinor: Number(b.amountMinor),
        expiresHours: b.expiresHours !== undefined ? Number(b.expiresHours) : undefined,
        actorUserId: req.actor!.userId,
      });
      res.status(201).json(created);
    } catch (err) {
      mapPayError(res, err);
    }
  });

  router.get('/payments/links/:reservationId', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const reservationId = Number(req.params.reservationId);
      res.json({
        reservationId,
        links: listPaymentLinksForReservation(db, propertyId, reservationId),
      });
    } catch (err) {
      mapPayError(res, err);
    }
  });

  router.post('/payments/links/:id/confirm-manual', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req);
      const linkId = Number(req.params.id);
      const b = (req.body ?? {}) as Record<string, unknown>;
      const out = confirmManualPaymentLink(db, {
        propertyId,
        linkId,
        paymentReference: String(b.paymentReference ?? ''),
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
      });
      res.json(out);
    } catch (err) {
      mapPayError(res, err);
    }
  });

  router.get(
    '/payments/reconciliation',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER', 'AUDITOR'),
    (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveReqProp(req);
        res.json(listOnlinePaymentReconciliation(db, propertyId));
      } catch (err) {
        mapPayError(res, err);
      }
    }
  );

  router.post(
    '/payments/reconcile-pending',
    requireAuth,
    requireRoles('ADMIN', 'MANAGER'),
    async (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveReqProp(req);
        const result = await reconcilePendingPayments(db, {
          propertyId,
          checkers: options?.statusCheckers ?? {},
          actorUserId: req.actor!.userId,
        });
        res.json(result);
      } catch (err) {
        mapPayError(res, err);
      }
    }
  );

  router.post(
    '/operations/vouchers/verify-qr',
    requireAuth,
    requireRoles(...PAY_ROLES, 'AUDITOR'),
    (req: AuthedRequest, res: Response) => {
      const qrPayload = String((req.body as { qrPayload?: unknown } | undefined)?.qrPayload ?? '');
      const secret =
        options?.qrSecret ??
        process.env.HELYS_VOUCHER_QR_SECRET ??
        process.env.HELYS_SESSION_SECRET ??
        'helys-local-v1-2-secret';
      const verified = verifyBookingVoucherQr(qrPayload, secret);
      if (!verified.valid) {
        res.status(401).json({ valid: false, error: 'INVALID_QR_SIGNATURE' });
        return;
      }
      res.json(verified);
    }
  );

  return router;
}
