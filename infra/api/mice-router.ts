import { Router } from 'express';
import type { Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  renderMiceBeoPdf,
  renderMicePostEventPvPdf,
  renderMiceProFormaPdf,
} from '../../core/pdf/mice-documents-pdf.ts';
import {
  bookFunctionSpace,
  createFunctionSpace,
  createMiceEvent,
  createMiceInstallments,
  recordPostEventInspection,
  updateMicePipelineStage,
} from '../mice/mice-service.ts';
import type { MiceEventType, MicePipelineStage } from '../mice/mice-service.ts';
import { createAuthMiddleware, sendApiError } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

function mapMiceError(res: Response, err: unknown): void {
  const msg = err instanceof Error ? err.message : 'Erreur MICE.';
  if (msg.includes('SPACE_CONFLICT')) {
    res.status(409).json({ error: 'SPACE_CONFLICT', message: msg });
    return;
  }
  sendApiError(res, err);
}

export function createMiceRouter(db: DatabaseSync, signer: SessionSigner): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer, db);
  const propIdOf = (req: AuthedRequest) =>
    Number(req.query.propertyId ?? (req.body as { propertyId?: unknown } | undefined)?.propertyId ?? req.header('x-property-id') ?? 1);

  router.use('/mice', requireAuth);

  router.get('/mice/overview', (req: AuthedRequest, res: Response) => {
    const propertyId = propIdOf(req);
    res.json({
      spaces: db.prepare(`SELECT * FROM function_spaces WHERE property_id = ? ORDER BY id ASC`).all(propertyId),
      events: db.prepare(`SELECT * FROM mice_events WHERE property_id = ? ORDER BY id DESC`).all(propertyId),
      bookings: db.prepare(`SELECT * FROM mice_space_bookings WHERE property_id = ? ORDER BY id DESC`).all(propertyId),
      installments: db.prepare(`SELECT * FROM mice_installments WHERE property_id = ? ORDER BY due_date ASC`).all(propertyId),
    });
  });

  router.post('/mice/spaces', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.status(201).json(
        createFunctionSpace(db, {
          propertyId: propIdOf(req),
          code: String(b.code ?? ''),
          name: String(b.name ?? ''),
          parentSpaceId: b.parentSpaceId ? Number(b.parentSpaceId) : null,
          capacityTheater: Number(b.capacityTheater ?? 0),
          capacityBanquet: Number(b.capacityBanquet ?? 0),
          setupMinutes: Number(b.setupMinutes ?? 60),
          teardownMinutes: Number(b.teardownMinutes ?? 60),
          baseRateMinor: Number(b.baseRateMinor ?? 0),
        })
      );
    } catch (err) {
      mapMiceError(res, err);
    }
  });

  router.post('/mice/events', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.status(201).json(
        createMiceEvent(db, {
          propertyId: propIdOf(req),
          title: String(b.title ?? ''),
          eventType: String(b.eventType ?? 'SEMINAR').toUpperCase() as MiceEventType,
          organizerProfileId: Number(b.organizerProfileId),
          linkedGroupId: b.linkedGroupId ? Number(b.linkedGroupId) : null,
          startDatetime: String(b.startDatetime ?? ''),
          endDatetime: String(b.endDatetime ?? ''),
          guaranteedPax: Number(b.guaranteedPax ?? 1),
          securityDepositMinor: Number(b.securityDepositMinor ?? 0),
          parkingVehiclesExpected: Number(b.parkingVehiclesExpected ?? 0),
          actorUserId: req.actor!.userId,
        })
      );
    } catch (err) {
      mapMiceError(res, err);
    }
  });

  router.post('/mice/bookings', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      res.status(201).json(
        bookFunctionSpace(db, {
          propertyId: propIdOf(req),
          eventId: Number(b.eventId),
          spaceId: Number(b.spaceId),
          startDatetime: String(b.startDatetime ?? ''),
          endDatetime: String(b.endDatetime ?? ''),
          setupStyle: String(b.setupStyle ?? 'THEATER'),
        })
      );
    } catch (err) {
      mapMiceError(res, err);
    }
  });

  router.patch('/mice/events/:id/stage', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    res.json(
      updateMicePipelineStage(
        db,
        propIdOf(req),
        Number(req.params.id),
        String(b.stage ?? 'OPTION').toUpperCase() as MicePipelineStage
      )
    );
  });

  router.post('/mice/events/:id/installments', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    const b = (req.body ?? {}) as { installments?: Parameters<typeof createMiceInstallments>[1]['installments'] };
    res.status(201).json(
      createMiceInstallments(db, {
        propertyId: propIdOf(req),
        eventId: Number(req.params.id),
        installments: b.installments ?? [],
      })
    );
  });

  router.post('/mice/events/:id/inspection', requireRoles('ADMIN', 'MANAGER'), (req: AuthedRequest, res: Response) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    res.status(201).json(
      recordPostEventInspection(db, {
        propertyId: propIdOf(req),
        eventId: Number(req.params.id),
        checklist: (b.checklist as Record<string, unknown>) ?? {},
        damageMinor: Number(b.damageMinor ?? 0),
        depositAction: String(b.depositAction ?? 'RELEASE').toUpperCase() as 'RELEASE' | 'PARTIAL_RETAIN' | 'FULL_RETAIN',
        signedByOrganizerName: String(b.signedByOrganizerName ?? ''),
        inspectedBy: req.actor!.userId,
      })
    );
  });

  router.get('/mice/events/:id/beo.pdf', async (req: AuthedRequest, res: Response) => {
    const ev = db.prepare(`SELECT * FROM mice_events WHERE id = ?`).get(Number(req.params.id)) as
      | { event_code: string; title: string; start_datetime: string; end_datetime: string; guaranteed_pax: number; parking_vehicles_expected: number; no_alcohol_enforced: number }
      | undefined;
    if (!ev) {
      res.status(404).json({ error: 'EVENT_NOT_FOUND' });
      return;
    }
    const buf = await renderMiceBeoPdf({
      hotelName: 'HELYS Hotel',
      eventCode: ev.event_code,
      title: ev.title,
      startDatetime: ev.start_datetime,
      endDatetime: ev.end_datetime,
      guaranteedPax: ev.guaranteed_pax,
      parkingVehiclesExpected: ev.parking_vehicles_expected,
      noAlcoholEnforced: ev.no_alcohol_enforced === 1,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.send(buf);
  });

  router.get('/mice/events/:id/proforma.pdf', async (req: AuthedRequest, res: Response) => {
    const ev = db.prepare(`SELECT * FROM mice_events WHERE id = ?`).get(Number(req.params.id)) as
      | { event_code: string; title: string; no_alcohol_enforced: number; start_datetime: string }
      | undefined;
    if (!ev) {
      res.status(404).json({ error: 'EVENT_NOT_FOUND' });
      return;
    }
    const inst = db
      .prepare(`SELECT label, amount_minor, due_date FROM mice_installments WHERE event_id = ?`)
      .all(Number(req.params.id)) as Array<{ label: string; amount_minor: number; due_date: string }>;
    const total = inst.reduce((s, i) => s + i.amount_minor, 0);
    const buf = await renderMiceProFormaPdf({
      hotelName: 'HELYS Hotel',
      eventCode: ev.event_code,
      title: ev.title,
      version: 1,
      validUntil: ev.start_datetime.slice(0, 10),
      totalHtMinor: total,
      vatMinor: Math.round(total * 0.19),
      totalTtcMinor: Math.round(total * 1.19),
      noAlcoholEnforced: ev.no_alcohol_enforced === 1,
      installments: inst.map((i) => ({ label: i.label, amountMinor: i.amount_minor, dueDate: i.due_date })),
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.send(buf);
  });

  router.get('/mice/events/:id/pv.pdf', async (req: AuthedRequest, res: Response) => {
    const ev = db
      .prepare(
        `SELECT e.event_code, e.title, e.security_deposit_minor,
                i.damage_minor, i.deposit_action, i.signed_by_organizer_name, i.inspected_at
         FROM mice_events e
         JOIN mice_post_event_inspections i ON i.event_id = e.id
         WHERE e.id = ?`
      )
      .get(Number(req.params.id)) as
      | {
          event_code: string;
          title: string;
          security_deposit_minor: number;
          damage_minor: number;
          deposit_action: 'RELEASE' | 'PARTIAL_RETAIN' | 'FULL_RETAIN';
          signed_by_organizer_name: string;
          inspected_at: string;
        }
      | undefined;
    if (!ev) {
      res.status(404).json({ error: 'PV_NOT_FOUND' });
      return;
    }
    const buf = await renderMicePostEventPvPdf({
      hotelName: 'HELYS Hotel',
      eventCode: ev.event_code,
      title: ev.title,
      securityDepositMinor: ev.security_deposit_minor,
      damageMinor: ev.damage_minor,
      depositAction: ev.deposit_action,
      signedByOrganizerName: ev.signed_by_organizer_name,
      inspectedAt: ev.inspected_at,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.send(buf);
  });

  return router;
}
