import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { renderPoliceRegisterCsv } from '../../core/operations/police-form.ts';
import { renderMultiOccupantPolicePdf } from '../../core/pdf/police-multi-pdf.ts';
import { markPoliceDeclarationDeposited } from '../operations/police-declare-service.ts';
import type { UserRole } from '../../core/operations/types.ts';
import { resolveAuthorizedPropertyId } from '../inventory/db-tx.ts';
import {
  getReservationPoliceRecord,
  updateReservationPoliceGuest,
} from '../operations/police-service.ts';
import {
  addReservationOccupant,
  deleteReservationOccupant,
  listOccupantPoliceRecordsForReservation,
  listPropertyOccupantPoliceRegister,
  listReservationOccupants,
} from '../operations/occupants-service.ts';
import type { OccupantRole } from '../operations/occupants-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const POLICE_ALLOWED_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'RECEPTION'];

function parsePositiveInt(raw: unknown, field: string): number {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(`INVALID_${field.toUpperCase()}: entier positif attendu pour ${field}.`);
  }
  return n;
}

function resolveOptionalPropertyId(req: AuthedRequest, source: 'query' | 'body'): number | undefined {
  const body = req.body as { propertyId?: unknown } | undefined;
  const raw =
    source === 'query'
      ? req.query.propertyId
      : body?.propertyId ?? req.header('x-property-id');
  // Le client envoie X-Property-Id par défaut : sans cela, on retombe sur la
  // propriété active globale au lieu du contexte réellement sélectionné.
  const value = raw ?? req.header('x-property-id');
  if (value === undefined || value === null || value === '') return undefined;
  return parsePositiveInt(value, 'propertyId');
}

function safeFilenamePart(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 48) || 'dossier';
}

/**
 * Routes Fiche de Police 24h scopées `property_id` et protégées par RBAC :
 * - Autorisé : ADMIN, MANAGER, RECEPTION
 * - Refusé (403) : HOUSEKEEPING, AUDITOR
 */
export function createPoliceRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer);

  router.use('/police', requireAuth, requireRoles(...POLICE_ALLOWED_ROLES));

  router.get('/police/register', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveAuthorizedPropertyId(
        db,
        req.actor!.userId,
        resolveOptionalPropertyId(req, 'query')
      );
      const date = typeof req.query.date === 'string' ? req.query.date : undefined;
      const records = listPropertyOccupantPoliceRegister(db, propertyId, { date });
      res.json({
        propertyId,
        count: records.length,
        incompleteCount: records.filter((r) => !r.isComplete).length,
        records,
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get('/police/register.csv', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveAuthorizedPropertyId(
        db,
        req.actor!.userId,
        resolveOptionalPropertyId(req, 'query')
      );
      const date = typeof req.query.date === 'string' ? req.query.date : undefined;
      const records = listPropertyOccupantPoliceRegister(db, propertyId, { date });
      const csv = renderPoliceRegisterCsv(records);
      const tag = safeFilenamePart(date || 'actifs');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="registre-police-24h-${tag}.csv"`);
      res.send(csv);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get('/police/reservations/:reservationId', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveAuthorizedPropertyId(
        db,
        req.actor!.userId,
        resolveOptionalPropertyId(req, 'query')
      );
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      const record = getReservationPoliceRecord(db, reservationId, propertyId);
      res.json({ record });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.patch('/police/reservations/:reservationId', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveAuthorizedPropertyId(
        db,
        req.actor!.userId,
        resolveOptionalPropertyId(req, 'body')
      );
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      const body = (req.body ?? {}) as Record<string, unknown>;
      const record = updateReservationPoliceGuest(db, {
        reservationId,
        propertyId,
        actorUserId: req.actor!.userId,
        lastName: body.lastName as string | undefined,
        firstName: body.firstName as string | null | undefined,
        birthDate: body.birthDate as string | null | undefined,
        birthPlace: body.birthPlace as string | null | undefined,
        nationality: body.nationality as string | null | undefined,
        idDocType: body.idDocType as string | null | undefined,
        idDocNumber: body.idDocNumber as string | null | undefined,
        idIssueDate: body.idIssueDate as string | null | undefined,
        idIssuePlace: body.idIssuePlace as string | null | undefined,
        fatherName: body.fatherName as string | null | undefined,
        motherName: body.motherName as string | null | undefined,
        profession: body.profession as string | null | undefined,
        address: body.address as string | null | undefined,
        comingFrom: body.comingFrom as string | null | undefined,
        goingTo: body.goingTo as string | null | undefined,
        phone: body.phone as string | null | undefined,
      });
      res.json({ record });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get('/police/reservations/:reservationId/pdf', async (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveAuthorizedPropertyId(
        db,
        req.actor!.userId,
        resolveOptionalPropertyId(req, 'query')
      );
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      const records = listOccupantPoliceRecordsForReservation(db, reservationId, propertyId);
      const pdfBuffer = await renderMultiOccupantPolicePdf(records);
      const filePart = safeFilenamePart(records[0].confirmationNo);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="fiche-police-${filePart}.pdf"`);
      res.send(pdfBuffer);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get('/police/reservations/:reservationId/csv', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveAuthorizedPropertyId(
        db,
        req.actor!.userId,
        resolveOptionalPropertyId(req, 'query')
      );
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      const records = listOccupantPoliceRecordsForReservation(db, reservationId, propertyId);
      const csv = renderPoliceRegisterCsv(records);
      const filePart = safeFilenamePart(records[0]?.confirmationNo ?? String(reservationId));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="fiche-police-${filePart}.csv"`);
      res.send(csv);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.get('/police/reservations/:reservationId/occupants', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveAuthorizedPropertyId(
        db,
        req.actor!.userId,
        resolveOptionalPropertyId(req, 'query')
      );
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      const occupants = listReservationOccupants(db, reservationId, propertyId);
      res.json({ reservationId, occupants });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.post('/police/reservations/:reservationId/occupants', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveAuthorizedPropertyId(
        db,
        req.actor!.userId,
        resolveOptionalPropertyId(req, 'body')
      );
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      const body = (req.body ?? {}) as Record<string, unknown>;
      const occupants = addReservationOccupant(db, {
        propertyId,
        reservationId,
        actorUserId: req.actor!.userId,
        profileId: body.profileId !== undefined ? parsePositiveInt(body.profileId, 'profileId') : undefined,
        occupantRole: String(body.occupantRole ?? 'COMPANION').toUpperCase() as OccupantRole,
        lastName: body.lastName as string | undefined,
        firstName: body.firstName as string | null | undefined,
        nationality: body.nationality as string | null | undefined,
        birthDate: body.birthDate as string | null | undefined,
        birthPlace: body.birthPlace as string | null | undefined,
        idDocType: body.idDocType as string | null | undefined,
        idDocNumber: body.idDocNumber as string | null | undefined,
        phone: body.phone as string | null | undefined,
      });
      res.status(201).json({ reservationId, occupants });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  router.delete(
    '/police/reservations/:reservationId/occupants/:occupantId',
    (req: AuthedRequest, res: Response) => {
      try {
        const propertyId = resolveAuthorizedPropertyId(
          db,
          req.actor!.userId,
          resolveOptionalPropertyId(req, 'query')
        );
        const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
        const occupantId = parsePositiveInt(req.params.occupantId, 'occupantId');
        const occupants = deleteReservationOccupant(db, {
          propertyId,
          reservationId,
          occupantId,
          actorUserId: req.actor!.userId,
        });
        res.json({ reservationId, occupants });
      } catch (err) {
        sendApiError(res, err);
      }
    }
  );

  router.post('/police/reservations/:reservationId/declare', (req: AuthedRequest, res: Response) => {
    try {
      const propertyId = resolveAuthorizedPropertyId(
        db,
        req.actor!.userId,
        resolveOptionalPropertyId(req, 'body')
      );
      const reservationId = parsePositiveInt(req.params.reservationId, 'reservationId');
      const out = markPoliceDeclarationDeposited(db, {
        reservationId,
        propertyId,
        actorUserId: req.actor!.userId,
      });
      res.json(out);
    } catch (err) {
      sendApiError(res, err);
    }
  });

  return router;
}
