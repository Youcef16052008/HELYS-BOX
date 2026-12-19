import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { ActorContext, UserRole } from '../../core/operations/types.ts';
import {
  createRoutingRule,
  getFolioSummary,
  listRoutingRules,
  postAdjustmentOrVoid,
  postCharge,
  postPaymentOrDeposit,
  postStayChargesUpfront,
} from '../ledger/folio-service.ts';
import { verifyLedgerChain } from '../ledger/ledger-helpers.ts';
import {
  checkOutReservation,
  getInvoiceWithPdf,
  issueInvoice,
  listManagerNotifications,
  upsertSecurityPolicy,
  verifyInvoiceChain,
} from '../ledger/cashier-invoice-service.ts';
import { listReservationInvoices } from '../ledger/invoice-query-service.ts';
import { transferEntryBetweenWindows } from '../ledger/window-transfer-service.ts';
import { renderInvoicePdfUnicode } from '../../core/pdf/unicode-pdf.ts';
import {
  hasTable,
  resolveAuthorizedPropertyId,
  resolveFolioWindowPropertyId,
  resolveReservationPropertyId,
} from '../inventory/db-tx.ts';
import { readManagerPin, runIdempotentJson } from './idempotency.ts';
import { registerLedgerShiftRoutes } from './ledger-shift-routes.ts';

const VALID_ROLES: ReadonlySet<string> = new Set<UserRole>([
  'ADMIN',
  'MANAGER',
  'RECEPTION',
  'HOUSEKEEPING',
  'AUDITOR',
]);

export interface LedgerRouterOptions {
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

function mapLedgerErrorStatus(message: string): number {
  if (message.includes('NOT_FOUND')) return 404;
  if (
    message.includes('FORBIDDEN') ||
    message.includes('MANAGER_PIN_REQUIRED') ||
    message.includes('OPERATOR_PIN_REQUIRED') ||
    message.includes('AR_CREDIT_LIMIT_EXCEEDED')
  ) {
    return 403;
  }
  if (
    message.includes('INVALID_') ||
    message.includes('REASON_CODE_REQUIRED') ||
    message.includes('PAYMENT_REFERENCE_REQUIRED')
  ) {
    return 400;
  }
  if (
    message.includes('UNIQUE constraint') ||
    message.includes('ALREADY_') ||
    message.includes('MEAL_ALREADY_INCLUDED') ||
    message.includes('DUPLICATE_PAYMENT_REFERENCE') ||
    message.includes('FOLIO_SETTLED') ||
    message.includes('NO_POST_FLAG') ||
    message.includes('CASHIER_SESSION_REQUIRED') ||
    message.includes('CHECK_OUT_UNSETTLED') ||
    message.includes('ILLEGAL_') ||
    message.includes('LEDGER_IMMUTABLE') ||
    message.includes('INVOICE_IMMUTABLE')
  ) {
    return 409;
  }
  return 422;
}

function sendError(res: Response, err: unknown): void {
  const message = err instanceof Error ? err.message : 'Erreur financiere inconnue.';
  const status = mapLedgerErrorStatus(message);
  const code = message.includes(':') ? message.split(':')[0].trim() : 'LEDGER_ERROR';
  res.status(status).json({ error: code, message });
}

export function createLedgerRouter(db: DatabaseSync, options: LedgerRouterOptions): Router {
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
        res.status(403).json({ error: 'FORBIDDEN', message: 'Acces financier refuse pour ce role.' });
        return;
      }
      next();
    };

  router.use(authenticate);

  const FIN_READ: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'AUDITOR'];
  const FIN_WRITE: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION'];
  const MGMT_ONLY: readonly UserRole[] = ['ADMIN', 'MANAGER'];
  const AUDIT_READ: readonly UserRole[] = ['ADMIN', 'MANAGER', 'AUDITOR'];

  const resolveReqProp = (req: AuthedRequest, source: 'query' | 'body' = 'query'): number => {
    const raw = (source === 'body' ? req.body?.propertyId : req.query.propertyId) ?? req.header('x-property-id');
    return resolveAuthorizedPropertyId(db, req.actor!.userId, raw ? parsePositiveInt(raw, 'propertyId') : undefined);
  };

  const authorizeReservationProp = (req: AuthedRequest, reservationId: number): number => {
    const resvPropId = resolveReservationPropertyId(db, reservationId);
    return resolveAuthorizedPropertyId(db, req.actor!.userId, resvPropId);
  };

  // 1. Folio & Routing
  router.get('/folios/:reservationId', requireRoles(...FIN_READ), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      authorizeReservationProp(req, reservationId);
      res.json(getFolioSummary(db, reservationId));
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/reservations/:reservationId/routing', requireRoles(...FIN_READ), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      authorizeReservationProp(req, reservationId);
      res.json({ rules: listRoutingRules(db, reservationId) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/reservations/:reservationId/routing', requireRoles(...FIN_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      authorizeReservationProp(req, reservationId);
      const rule = createRoutingRule(db, {
        reservationId,
        transactionCodeId: parsePositiveInt(req.body?.transactionCodeId, 'transactionCodeId'),
        targetWindowNo: Number(req.body?.targetWindowNo) as 1 | 2,
        startDate: String(req.body?.startDate ?? ''),
        endDate: String(req.body?.endDate ?? ''),
        actorUserId: req.actor!.userId,
      });
      res.status(201).json(rule);
    } catch (err) {
      sendError(res, err);
    }
  });

  // 2. Postings, Payments, Deposits, Adjustments, Voids
  router.post('/folios/:reservationId/post-stay-charges', requireRoles(...FIN_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      const propertyId = authorizeReservationProp(req, reservationId);
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 200,
        execute: () =>
          postStayChargesUpfront(db, {
            reservationId,
            actorUserId: req.actor!.userId,
            actorRole: req.actor!.role,
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/folios/:reservationId/charges', requireRoles(...FIN_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      const propertyId = authorizeReservationProp(req, reservationId);
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 201,
        execute: () =>
          postCharge(db, {
            reservationId,
            transactionCodeId: parsePositiveInt(req.body?.transactionCodeId, 'transactionCodeId'),
            amountMinor: Number(req.body?.amountMinor),
            priceMode:
              req.body?.priceMode === 'TTC' ? 'TTC' : req.body?.priceMode === 'HT' ? 'HT' : undefined,
            quantity: req.body?.quantity !== undefined ? Number(req.body.quantity) : 1,
            discountPct: req.body?.discountPct !== undefined ? Number(req.body.discountPct) : undefined,
            windowNo: req.body?.windowNo !== undefined ? (Number(req.body.windowNo) as 1 | 2) : undefined,
            reference: req.body?.reference ?? null,
            supplement: req.body?.supplement ?? null,
            allowWhenNoPost: Boolean(req.body?.allowWhenNoPost),
            confirmDuplicateMeal: Boolean(req.body?.confirmDuplicateMeal),
            taxTransactionCodeId:
              req.body?.taxTransactionCodeId !== undefined
                ? parsePositiveInt(req.body.taxTransactionCodeId, 'taxTransactionCodeId')
                : undefined,
            managerPin: readManagerPin(req),
            actorUserId: req.actor!.userId,
            actorRole: req.actor!.role,
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/folios/:reservationId/payments', requireRoles(...FIN_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      const propertyId = authorizeReservationProp(req, reservationId);
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 201,
        execute: () =>
          postPaymentOrDeposit(db, {
            reservationId,
            transactionCodeId: parsePositiveInt(req.body?.transactionCodeId, 'transactionCodeId'),
            entryType: req.body?.entryType === 'DEPOSIT' ? 'DEPOSIT' : 'PAYMENT',
            amountMinor: Number(req.body?.amountMinor),
            windowNo: req.body?.windowNo !== undefined ? (Number(req.body.windowNo) as 1 | 2) : 1,
            isCashMovement: req.body?.isCashMovement !== undefined ? Boolean(req.body.isCashMovement) : undefined,
            isRefund: Boolean(req.body?.isRefund),
            applyStampDuty: Boolean(req.body?.applyStampDuty),
            reference: req.body?.reference ?? null,
            managerPin: readManagerPin(req),
            actorUserId: req.actor!.userId,
            actorRole: req.actor!.role,
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/entries/:entryId/adjust-or-void', requireRoles(...FIN_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const entryId = parsePositiveInt(req.params.entryId, 'entryId');
      const parentWin = db
        .prepare(`SELECT folio_window_id FROM ledger_entries WHERE id = ?`)
        .get(entryId) as { folio_window_id: number } | undefined;
      const propertyId = parentWin
        ? resolveAuthorizedPropertyId(db, req.actor!.userId, resolveFolioWindowPropertyId(db, parentWin.folio_window_id))
        : resolveReqProp(req, 'body');
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 201,
        execute: () =>
          postAdjustmentOrVoid(db, {
            parentEntryId: entryId,
            entryType: req.body?.entryType === 'VOID' ? 'VOID' : 'ADJUSTMENT',
            transactionCodeId: parsePositiveInt(req.body?.transactionCodeId, 'transactionCodeId'),
            amountMinor: req.body?.amountMinor !== undefined ? Number(req.body.amountMinor) : undefined,
            reasonCode: String(req.body?.reasonCode ?? ''),
            managerPin: readManagerPin(req),
            actorUserId: req.actor!.userId,
            actorRole: req.actor!.role,
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 2b. Transfert ecriture Fenetre 1 <-> Fenetre 2
  router.post('/entries/:entryId/transfer-window', requireRoles(...FIN_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const entryId = parsePositiveInt(req.params.entryId, 'entryId');
      const targetWindowNo = Number(req.body?.targetWindowNo) === 2 ? 2 : 1;
      const propertyId = resolveReqProp(req, 'body');
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 201,
        execute: () =>
          transferEntryBetweenWindows(db, {
            entryId,
            targetWindowNo,
            propertyId,
            actorUserId: req.actor!.userId,
            reasonCode: typeof req.body?.reasonCode === 'string' ? req.body.reasonCode : undefined,
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 3. Cashier & Shifts (Blind Closing)
  registerLedgerShiftRoutes(router, db, { requireRoles, parsePositiveInt, resolveReqProp, sendError });

  // 4. Invoices (JSON + PDF + Chain) & Check-out
  router.get('/folios/:reservationId/invoices', requireRoles(...FIN_READ), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      authorizeReservationProp(req, reservationId);
      res.json({ invoices: listReservationInvoices(db, reservationId) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/invoices', requireRoles(...FIN_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const folioWindowId = parsePositiveInt(req.body?.folioWindowId, 'folioWindowId');
      const propertyId = resolveAuthorizedPropertyId(
        db,
        req.actor!.userId,
        resolveFolioWindowPropertyId(db, folioWindowId)
      );
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 201,
        execute: () =>
          issueInvoice(db, {
            folioWindowId,
            actorUserId: req.actor!.userId,
            actorRole: req.actor!.role,
            docType: (typeof req.body?.docType === 'string' ? req.body.docType : 'INV') as 'INV' | 'CN' | 'REC',
            managerPin: readManagerPin(req),
            reasonCode: typeof req.body?.reasonCode === 'string' ? req.body.reasonCode : undefined,
            originInvoiceId:
              req.body?.originInvoiceId === undefined
                ? undefined
                : parsePositiveInt(req.body.originInvoiceId, 'originInvoiceId'),
          }).invoice,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/invoices/chain/verify', requireRoles(...AUDIT_READ), (req: AuthedRequest, res: Response) => {
    try {
      res.json(verifyInvoiceChain(db, resolveReqProp(req, 'query')));
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/invoices/:id/pdf', requireRoles(...FIN_READ), async (req: AuthedRequest, res: Response) => {
    try {
      const invoiceId = parsePositiveInt(req.params.id, 'id');
      if (hasTable(db, 'properties')) {
        const invRow = db
          .prepare(
            `SELECT COALESCE(inv.property_id, r.property_id) AS property_id
             FROM invoices inv
             LEFT JOIN folio_windows fw ON fw.id = inv.folio_window_id
             LEFT JOIN folios f ON f.id = fw.folio_id
             LEFT JOIN reservations r ON r.id = f.reservation_id
             WHERE inv.id = ?`
          )
          .get(invoiceId) as { property_id?: number } | undefined;
        if (invRow?.property_id) {
          resolveAuthorizedPropertyId(db, req.actor!.userId, invRow.property_id);
        }
      }
      const isDuplicate = req.query.duplicate === '1' || req.query.duplicate === 'true';
      const { invoice, pdfBuffer: fallbackBuffer } = getInvoiceWithPdf(db, invoiceId, isDuplicate);
      const snapStr = JSON.stringify(invoice.snapshot);
      const needsUnicode = isDuplicate || Array.from(snapStr).some((ch) => ch.charCodeAt(0) > 255);
      const pdfBuffer = needsUnicode
        ? await renderInvoicePdfUnicode(invoice.snapshot, {
            isDuplicate,
            docHash: invoice.docHash,
          }).catch(() => fallbackBuffer)
        : fallbackBuffer;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${invoice.invoiceNo}.pdf"`);
      res.send(pdfBuffer);
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/reservations/:reservationId/check-out', requireRoles(...FIN_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      const propertyId = authorizeReservationProp(req, reservationId);
      runIdempotentJson(db, req, res, {
        propertyId,
        actorUserId: req.actor!.userId,
        defaultStatus: 200,
        execute: () =>
          checkOutReservation(db, {
            reservationId,
            actorUserId: req.actor!.userId,
            actorRole: req.actor!.role,
            isOpenFolio: Boolean(req.body?.isOpenFolio ?? req.body?.is_open_folio),
            managerPin: readManagerPin(req),
            reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
          }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // 5. Security Policy, Manager Notifications & SHA-256 Chain Verification
  router.put('/security-policy', requireRoles(...MGMT_ONLY), (req: AuthedRequest, res: Response) => {
    try {
      const policy = upsertSecurityPolicy(db, {
        propertyId: resolveReqProp(req, 'body'),
        managerPin: typeof req.body?.managerPin === 'string' ? req.body.managerPin : undefined,
        receptionMaxDiscountPct: req.body?.receptionMaxDiscountPct,
        receptionMaxCashoutMinor: req.body?.receptionMaxCashoutMinor,
        receptionDailyCashoutLimitMinor: req.body?.receptionDailyCashoutLimitMinor,
        blindCashierClosing: req.body?.blindCashierClosing,
        actorUserId: req.actor!.userId,
      });
      res.json(policy);
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/manager-notifications', requireRoles(...AUDIT_READ), (req: AuthedRequest, res: Response) => {
    try {
      const unacknowledgedOnly = req.query.unacknowledgedOnly === 'true';
      const rawProp = req.query.propertyId ?? req.header('x-property-id');
      const reqProp = rawProp ? parsePositiveInt(rawProp, 'propertyId') : undefined;
      const propertyId = reqProp ? resolveAuthorizedPropertyId(db, req.actor!.userId, reqProp) : undefined;
      res.json({ notifications: listManagerNotifications(db, { propertyId, unacknowledgedOnly }) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/chain/verify', requireRoles(...AUDIT_READ), (req: AuthedRequest, res: Response) => {
    try {
      res.json(verifyLedgerChain(db, resolveReqProp(req, 'query')));
    } catch (err) {
      sendError(res, err);
    }
  });

  return router;
}
