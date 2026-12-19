import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { verifyManagerPin } from '../../core/ledger/accounting.ts';
import type { ActorContext, UserRole } from '../../core/operations/types.ts';
import {
  createFixedCharge,
  getNightAuditPrecheck,
  listFixedCharges,
  listNightAuditRuns,
  verifyNightAuditChain,
} from '../night-audit/precheck-and-chain.ts';
import { runAtomicNightAudit } from '../night-audit/night-audit-service.ts';
import {
  getAlgerianStatutoryReports,
  getManagerFlashReport,
  getTrialBalanceReport,
} from '../night-audit/reports-service.ts';
import { getScfAndG50Report } from '../night-audit/scf-report-service.ts';
import {
  HELYS_SOFTWARE_VERSION,
  listFiscalZSeals,
  verifyFiscalZChain,
} from '../night-audit/fiscal-z-service.ts';
import { renderAttestationCaisse2027Pdf } from '../../core/pdf/attestation-caisse-pdf.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { loadSecurityPolicyWithHash } from '../ledger/ledger-helpers.ts';
import {
  getPropertyFiscalContext,
  resolveAuthorizedPropertyId,
  resolveReservationPropertyId,
} from '../inventory/db-tx.ts';
import { readManagerPin } from './idempotency.ts';

const VALID_ROLES: ReadonlySet<string> = new Set<UserRole>([
  'ADMIN',
  'MANAGER',
  'RECEPTION',
  'HOUSEKEEPING',
  'AUDITOR',
]);

export interface NightAuditRouterOptions {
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

function mapNightAuditErrorStatus(message: string): number {
  if (message.includes('NOT_FOUND')) return 404;
  if (message.includes('FORBIDDEN') || message.includes('MANAGER_PIN_REQUIRED')) return 403;
  if (message.includes('INVALID_')) return 400;
  if (
    message.includes('ALREADY_COMPLETED') ||
    message.includes('OVERDUE_DEPARTURES_BLOCKER') ||
    message.includes('NIGHT_AUDIT_SEALED') ||
    message.includes('NIGHT_AUDIT_BLOCKED') ||
    message.includes('MEAL_ALREADY_INCLUDED') ||
    message.includes('UNIQUE constraint')
  ) {
    return 409;
  }
  return 422;
}

function sendError(res: Response, err: unknown): void {
  const message = err instanceof Error ? err.message : 'Erreur Night Audit inconnue.';
  const status = mapNightAuditErrorStatus(message);
  const code = message.includes(':') ? message.split(':')[0].trim() : 'NIGHT_AUDIT_ERROR';
  res.status(status).json({ error: code, message });
}

export function createNightAuditRouter(db: DatabaseSync, options: NightAuditRouterOptions): Router {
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

  const FIXED_CHARGE_READ: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'AUDITOR'];
  const FIXED_CHARGE_WRITE: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION'];
  const AUDIT_READ: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION', 'AUDITOR'];
  const AUDIT_RUN: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION'];
  const REPORTS_READ: readonly UserRole[] = ['ADMIN', 'MANAGER', 'AUDITOR'];

  const resolveReqProp = (req: AuthedRequest, source: 'query' | 'body' = 'query'): number => {
    const raw = (source === 'body' ? req.body?.propertyId : req.query.propertyId) ?? req.header('x-property-id');
    return resolveAuthorizedPropertyId(db, req.actor!.userId, raw ? parsePositiveInt(raw, 'propertyId') : undefined);
  };

  // 1. Fixed Charges (Front Desk + Management)
  router.get('/fixed-charges/:reservationId', requireRoles(...FIXED_CHARGE_READ), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      resolveAuthorizedPropertyId(db, req.actor!.userId, resolveReservationPropertyId(db, reservationId));
      res.json({ fixedCharges: listFixedCharges(db, reservationId) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/fixed-charges/:reservationId', requireRoles(...FIXED_CHARGE_WRITE), (req: AuthedRequest, res: Response) => {
    try {
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      resolveAuthorizedPropertyId(db, req.actor!.userId, resolveReservationPropertyId(db, reservationId));
      const created = createFixedCharge(db, {
        reservationId,
        transactionCodeId: parsePositiveInt(req.body?.transactionCodeId, 'transactionCodeId'),
        amountMinor: Number(req.body?.amountMinor),
        quantity: req.body?.quantity !== undefined ? Number(req.body.quantity) : 1,
        startDate: String(req.body?.startDate ?? ''),
        endDate: String(req.body?.endDate ?? ''),
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
        managerPin: readManagerPin(req),
        confirmDuplicateMeal: Boolean(req.body?.confirmDuplicateMeal),
      });
      res.status(201).json(created);
    } catch (err) {
      sendError(res, err);
    }
  });

  // 2. Night Audit Precheck, Execution, History & Chain Audit
  router.get('/night-audit/precheck', requireRoles(...AUDIT_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'query');
      const allowOverdueDepartures = req.query.allowOverdueDepartures === 'true';
      res.json(getNightAuditPrecheck(db, { propertyId, allowOverdueDepartures }));
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post('/night-audit/run', requireRoles(...AUDIT_RUN), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'body');
      const allowOverdueDepartures = Boolean(req.body?.allowOverdueDepartures);

      if (
        allowOverdueDepartures &&
        (req.actor!.role === 'RECEPTION' || req.actor!.role === 'AUDITOR')
      ) {
        const { managerPinHash } = loadSecurityPolicyWithHash(db, propertyId);
        if (!verifyManagerPin(readManagerPin(req), managerPinHash)) {
          res.status(403).json({
            error: 'MANAGER_PIN_REQUIRED',
            message: 'PIN Gerant requis pour executer le Night Audit avec derogation departs en retard.',
          });
          return;
        }
      }

      const result = runAtomicNightAudit(db, {
        propertyId,
        actorUserId: req.actor!.userId,
        allowOverdueDepartures,
        chargeNoShowFirstNight: Boolean(req.body?.chargeNoShowFirstNight),
        roomTransactionCodeId:
          req.body?.roomTransactionCodeId !== undefined
            ? parsePositiveInt(req.body.roomTransactionCodeId, 'roomTransactionCodeId')
            : undefined,
        taxTransactionCodeId:
          req.body?.taxTransactionCodeId !== undefined
            ? parsePositiveInt(req.body.taxTransactionCodeId, 'taxTransactionCodeId')
            : undefined,
      });
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/night-audit/runs', requireRoles(...AUDIT_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'query');
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 30;
      res.json({ runs: listNightAuditRuns(db, Number.isFinite(limit) ? limit : 30, propertyId) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/night-audit/chain/verify', requireRoles(...AUDIT_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'query');
      res.json(verifyNightAuditChain(db, propertyId));
    } catch (err) {
      sendError(res, err);
    }
  });

  // 2b. Scellé fiscal Z perpétuel & Attestation Caisse 2027 PDF (ID-119)
  router.get('/night-audit/z-seals', requireRoles(...REPORTS_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'query');
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 60;
      res.json({
        propertyId,
        seals: listFiscalZSeals(db, propertyId, Number.isFinite(limit) ? limit : 60),
        chain: verifyFiscalZChain(db, propertyId),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/night-audit/attestation-2027/pdf', requireRoles(...REPORTS_READ), async (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'query');
      const fiscal = getPropertyFiscalContext(db, propertyId);
      const chain = verifyFiscalZChain(db, propertyId);
      const pdf = await renderAttestationCaisse2027Pdf({
        hotelName: fiscal.hotelName,
        nif: fiscal.nif,
        nis: fiscal.nis,
        rc: fiscal.rc,
        ai: fiscal.ai,
        softwareVersion: HELYS_SOFTWARE_VERSION,
        currencyCode: fiscal.currencyCode,
        issuedAtIso: nowAlgiersIso(),
        latestSeqNo: chain.latestSeqNo,
        grandTotalCumulativeMinor: chain.grandTotalCumulativeMinor,
        latestSealHash: chain.latestSealHash,
        checkedCount: chain.checkedCount,
        chainValid: chain.valid,
        chainError: chain.error,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="attestation-caisse-helys-2027.pdf"');
      res.send(pdf);
    } catch (err) {
      sendError(res, err);
    }
  });

  // 3. Management Reports (Manager Flash KPIs, Trial Balance, Algerian Statutory F12/F7/F31/F36)
  router.get('/reports/manager-flash', requireRoles(...REPORTS_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'query');
      const businessDate = typeof req.query.businessDate === 'string' ? req.query.businessDate : undefined;
      res.json(getManagerFlashReport(db, businessDate, propertyId));
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/reports/trial-balance', requireRoles(...REPORTS_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'query');
      const businessDate = typeof req.query.businessDate === 'string' ? req.query.businessDate : undefined;
      res.json(getTrialBalanceReport(db, businessDate, propertyId));
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/reports/statutory', requireRoles(...REPORTS_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'query');
      const businessDate = typeof req.query.businessDate === 'string' ? req.query.businessDate : undefined;
      res.json(getAlgerianStatutoryReports(db, businessDate, propertyId));
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/reports/scf-g50', requireRoles(...REPORTS_READ), (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveReqProp(req, 'query');
      const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
      const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;
      const out = getScfAndG50Report(db, propertyId, startDate, endDate);
      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="helys-scf-export.csv"');
        res.send(out.csv);
        return;
      }
      res.json(out);
    } catch (err) {
      sendError(res, err);
    }
  });

  return router;
}
