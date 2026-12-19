import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { computeSpaKpis, createSpaBooking } from '../spa/spa-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

function mapSpaError(res: Response, err: unknown): void {
  const msg = err instanceof Error ? err.message : 'Erreur Spa.';
  if (
    msg.includes('GENDER_SLOT_VIOLATION') ||
    msg.includes('THERAPIST_GENDER_MISMATCH') ||
    msg.includes('CAPACITY_EXCEEDED')
  ) {
    res.status(409).json({ error: msg.split(':')[0].trim(), message: msg });
    return;
  }
  sendApiError(res, err);
}

export function createSpaRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);
  const propIdOf = (req: AuthedRequest) =>
    Number(req.query.propertyId ?? (req.body as { propertyId?: unknown } | undefined)?.propertyId ?? req.header('x-property-id') ?? 1);

  router.use('/spa', requireAuth);

  router.get('/spa/overview', (req: AuthedRequest, res: Response) => {
    const propertyId = propIdOf(req);
    const date = String(req.query.date ?? new Date().toISOString().slice(0, 10));
    res.json({
      facilities: db.prepare(`SELECT * FROM spa_facilities WHERE property_id = ?`).all(propertyId),
      slots: db.prepare(`SELECT * FROM spa_gender_slots WHERE property_id = ?`).all(propertyId),
      therapists: db.prepare(`SELECT * FROM spa_therapists WHERE property_id = ?`).all(propertyId),
      treatments: db.prepare(`SELECT * FROM spa_treatments WHERE property_id = ?`).all(propertyId),
      bookings: db.prepare(`SELECT * FROM spa_bookings WHERE property_id = ? AND booking_date = ?`).all(propertyId, date),
      kpis: computeSpaKpis(db, propertyId, date),
    });
  });

  router.get('/spa/kpis', (req: AuthedRequest, res: Response) => {
    const propertyId = propIdOf(req);
    const date = String(req.query.date ?? new Date().toISOString().slice(0, 10));
    res.json(computeSpaKpis(db, propertyId, date));
  });

  router.post(
    '/spa/bookings',
    requireRoles('ADMIN', 'MANAGER', 'RECEPTION'),
    (req: AuthedRequest, res: Response) => {
      try {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const out = createSpaBooking(db, {
          propertyId: propIdOf(req),
          facilityId: Number(b.facilityId),
          treatmentId: b.treatmentId ? Number(b.treatmentId) : null,
          therapistId: b.therapistId ? Number(b.therapistId) : null,
          reservationId: b.reservationId ? Number(b.reservationId) : null,
          guestProfileId: b.guestProfileId ? Number(b.guestProfileId) : null,
          guestGender: String(b.guestGender ?? 'F').toUpperCase() === 'M' ? 'M' : 'F',
          bookingDate: String(b.bookingDate ?? ''),
          startTime: String(b.startTime ?? ''),
          endTime: String(b.endTime ?? ''),
          paxCount: Number(b.paxCount ?? 1),
          allergyNote: b.allergyNote ? String(b.allergyNote) : null,
          strictTherapistGender: b.strictTherapistGender !== false,
          chargeToFolio: Boolean(b.chargeToFolio),
          actorUserId: req.actor!.userId,
          actorRole: req.actor!.role,
        });
        res.status(201).json(out);
      } catch (err) {
        mapSpaError(res, err);
      }
    }
  );

  return router;
}
