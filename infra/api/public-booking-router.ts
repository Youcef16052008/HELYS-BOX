import { Router } from 'express';
import type { Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  renderBookingVoucherPdfBuffer,
  signBookingVoucherQr,
} from '../../core/pdf/booking-voucher-pdf.ts';
import {
  createDirectBookingHold,
  getDirectBookingAvailability,
  resolvePropertyByCode,
} from '../booking/direct-booking-service.ts';
import { buildPolicyJsonLd } from '../channels/channel-manager-service.ts';
import { getLiveSpaGenderSlots } from '../spa/spa-service.ts';
import type { DirectMealPlan, DirectPaymentProvider } from '../booking/direct-booking-service.ts';
import { processPaymentWebhook } from '../payments/payment-reconciler.ts';
import { createBoundedRateLimiter } from './rate-limit.ts';

export interface PublicBookingRouterOptions {
  readonly webhookSecret?: string;
  readonly qrSecret?: string;
  readonly maxRequestsPerWindow?: number;
}

export function resolvePublicSecrets(options?: PublicBookingRouterOptions) {
  const fallback = process.env.HELYS_SESSION_SECRET ?? 'helys-local-v1-2-secret';
  return {
    webhookSecret:
      options?.webhookSecret ??
      process.env.CHARGILY_WEBHOOK_SECRET ??
      process.env.SATIM_WEBHOOK_SECRET ??
      fallback,
    qrSecret: options?.qrSecret ?? process.env.HELYS_VOUCHER_QR_SECRET ?? fallback,
  };
}

/**
 * Routeur public du moteur de réservation direct `.dz` et des webhooks de paiement.
 * Protégé par rate-limiting borné dédié, aucune donnée interne exposée.
 */
export function createPublicBookingRouter(
  db: DatabaseSync,
  options?: PublicBookingRouterOptions
): Router {
  const router = Router();
  const secrets = resolvePublicSecrets(options);
  const limiter = createBoundedRateLimiter(60_000, options?.maxRequestsPerWindow ?? 60);

  const checkRateLimit = (req: Request, res: Response): boolean => {
    const bucket = `pub:${req.ip ?? 'local'}`;
    if (limiter.isThrottled(bucket)) {
      res.status(429).json({
        error: 'TOO_MANY_REQUESTS',
        message: 'Limite de requetes publiques atteinte. Patientez un instant.',
      });
      return false;
    }
    limiter.record(bucket);
    return true;
  };

  router.get('/spa/:propertyCode/live-slots', (req: Request, res: Response) => {
    if (!checkRateLimit(req, res)) return;
    try {
      const property = resolvePropertyByCode(db, String(req.params.propertyCode));
      res.json({
        propertyCode: property.code,
        hotelName: property.name,
        slots: getLiveSpaGenderSlots(db, property.id),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur live-slots spa.';
      res.status(msg.includes('NOT_FOUND') ? 404 : 400).json({ error: 'SPA_ERROR', message: msg });
    }
  });

  router.get('/booking/:propertyCode/policy.jsonld', (req: Request, res: Response) => {
    if (!checkRateLimit(req, res)) return;
    try {
      const property = resolvePropertyByCode(db, String(req.params.propertyCode));
      res.setHeader('Content-Type', 'application/ld+json; charset=utf-8');
      res.json(buildPolicyJsonLd(db, property.id));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur policy.jsonld.';
      res.status(msg.includes('NOT_FOUND') ? 404 : 400).json({ error: 'POLICY_ERROR', message: msg });
    }
  });

  router.get('/booking/:propertyCode/availability', (req: Request, res: Response) => {
    if (!checkRateLimit(req, res)) return;
    try {
      const arrivalDate = String(req.query.arrival ?? '');
      const departureDate = String(req.query.departure ?? '');
      const adults = Number(req.query.adults ?? 1);
      const children = Number(req.query.children ?? 0);
      const avail = getDirectBookingAvailability(db, {
        propertyCode: String(req.params.propertyCode),
        arrivalDate,
        departureDate,
        adults,
        children,
      });
      res.json(avail);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur disponibilite.';
      const status = msg.includes('NOT_FOUND') ? 404 : 400;
      res.status(status).json({ error: msg.split(':')[0].trim(), message: msg });
    }
  });

  router.post('/booking/:propertyCode/holds', (req: Request, res: Response) => {
    if (!checkRateLimit(req, res)) return;
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const guest = (b.guest ?? {}) as Record<string, unknown>;
      const out = createDirectBookingHold(db, {
        propertyCode: String(req.params.propertyCode),
        roomTypeId: Number(b.roomTypeId),
        ratePlanId: b.ratePlanId !== undefined ? Number(b.ratePlanId) : undefined,
        arrivalDate: String(b.arrivalDate ?? ''),
        departureDate: String(b.departureDate ?? ''),
        adults: Number(b.adults ?? 1),
        children: Number(b.children ?? 0),
        mealPlanCode: String(b.mealPlanCode ?? 'RO').toUpperCase() as DirectMealPlan,
        guest: {
          lastName: String(guest.lastName ?? ''),
          firstName: guest.firstName ? String(guest.firstName) : undefined,
          email: guest.email ? String(guest.email) : undefined,
          phone: guest.phone ? String(guest.phone) : undefined,
          nationality: guest.nationality ? String(guest.nationality) : undefined,
        },
        provider: String(b.provider ?? 'SATIM').toUpperCase() as DirectPaymentProvider,
        depositRatioPct: b.depositRatioPct !== undefined ? Number(b.depositRatioPct) : 100,
        qrSecret: secrets.qrSecret,
      });
      res.status(201).json(out);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur reservation directe.';
      const status =
        msg.includes('NO_AVAILABILITY') || msg.includes('QUOTA')
          ? 409
          : msg.includes('NOT_FOUND')
            ? 404
            : 400;
      res.status(status).json({ error: msg.split(':')[0].trim(), message: msg });
    }
  });

  router.get('/booking/:propertyCode/vouchers/:confirmationNo/pdf', async (req: Request, res: Response) => {
    if (!checkRateLimit(req, res)) return;
    try {
      const property = resolvePropertyByCode(db, String(req.params.propertyCode));
      const confirmationNo = String(req.params.confirmationNo);
      const row = db
        .prepare(
          `SELECT r.id, r.confirmation_no, r.arrival_date, r.departure_date,
                  r.adults, r.children, r.meal_plan_code,
                  TRIM(COALESCE(p.first_name, '') || ' ' || p.last_name) AS guest_name,
                  rt.name AS room_type_name,
                  COALESCE((SELECT SUM(rate_minor) FROM reservation_nights WHERE reservation_id = r.id), 0) AS ht_minor,
                  COALESCE((SELECT SUM(amount_minor) FROM direct_booking_holds WHERE reservation_id = r.id), 0) AS _unused
           FROM reservations r
           JOIN profiles p ON p.id = r.guest_profile_id
           JOIN room_types rt ON rt.id = r.room_type_id
           WHERE r.property_id = ? AND r.confirmation_no = ?
           LIMIT 1`
        )
        .get(property.id, confirmationNo) as
        | {
            id: number;
            confirmation_no: string;
            arrival_date: string;
            departure_date: string;
            adults: number;
            children: number;
            meal_plan_code: string;
            guest_name: string;
            room_type_name: string;
            ht_minor: number;
          }
        | undefined;

      if (!row) {
        res.status(404).json({ error: 'VOUCHER_NOT_FOUND', message: 'Bon de reservation introuvable.' });
        return;
      }

      const hold = db
        .prepare(
          `SELECT total_ttc_minor, deposit_required_minor
           FROM direct_booking_holds WHERE reservation_id = ? LIMIT 1`
        )
        .get(row.id) as { total_ttc_minor: number; deposit_required_minor: number } | undefined;

      const totalTtcMinor = hold?.total_ttc_minor ?? row.ht_minor;
      const depositPaidMinor = hold?.deposit_required_minor ?? 0;

      const expected = signBookingVoucherQr(
        {
          propertyCode: property.code,
          confirmationNo: row.confirmation_no,
          arrivalDate: row.arrival_date,
          departureDate: row.departure_date,
          totalTtcMinor,
        },
        secrets.qrSecret
      );

      const sig = String(req.query.sig ?? '').trim().toLowerCase();
      if (sig && sig !== expected.signature.toLowerCase()) {
        res.status(401).json({ error: 'INVALID_SIGNATURE', message: 'Signature HMAC du bon invalide.' });
        return;
      }

      const pl = db
        .prepare(
          `SELECT provider, order_number, auth_code
           FROM payment_links WHERE reservation_id = ? ORDER BY id DESC LIMIT 1`
        )
        .get(row.id) as
        | { provider: string; order_number: string | null; auth_code: string | null }
        | undefined;

      const pdf = await renderBookingVoucherPdfBuffer(
        {
          confirmationNo: row.confirmation_no,
          propertyCode: property.code,
          hotelName: property.name,
          guestName: row.guest_name,
          roomTypeName: row.room_type_name,
          mealPlanCode: row.meal_plan_code || 'RO',
          arrivalDate: row.arrival_date,
          departureDate: row.departure_date,
          adults: row.adults,
          children: row.children,
          totalTtcMinor,
          depositPaidMinor,
          currencyCode: property.currencyCode,
          paymentProvider: pl?.provider ?? null,
          orderNumber: pl?.order_number ?? null,
          authCode: pl?.auth_code ?? null,
        },
        secrets.qrSecret
      );

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="voucher-${row.confirmation_no}.pdf"`
      );
      res.setHeader('X-Helys-Voucher-Signature', pdf.signature);
      res.send(pdf.buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur generation PDF bon.';
      res.status(500).json({ error: 'VOUCHER_PDF_ERROR', message: msg });
    }
  });

  router.post('/payments/webhooks/:provider', (req: Request, res: Response) => {
    try {
      const provider = String(req.params.provider ?? '').toUpperCase();
      const rawBody =
        typeof (req as Request & { rawBody?: string }).rawBody === 'string'
          ? (req as Request & { rawBody?: string }).rawBody!
          : JSON.stringify(req.body ?? {});
      const signature = String(
        req.header('signature') ?? req.header('x-signature') ?? req.header('x-webhook-signature') ?? ''
      );
      const out = processPaymentWebhook(db, {
        provider,
        rawBody,
        signatureHeader: signature,
        secret: secrets.webhookSecret,
      });
      res.json(out);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur webhook.';
      const status = msg.includes('INVALID_WEBHOOK_SIGNATURE')
        ? 401
        : msg.includes('NOT_FOUND')
          ? 404
          : 400;
      res.status(status).json({ error: msg.split(':')[0].trim(), message: msg });
    }
  });

  return router;
}
