import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { hasTable, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';
import { confirmDirectBookingHold } from '../booking/direct-booking-service.ts';
import { verifyWebhookHmacSignature } from './payment-orchestrator.ts';
import { verifyChargilyWebhookSignature } from './adapters/chargily-adapter.ts';

export interface ProviderStatusChecker {
  checkStatus(
    providerRef: string,
    orderNumber: string
  ): Promise<{
    readonly status: 'PAID' | 'PENDING' | 'FAILED';
    readonly authCode?: string | null;
    readonly providerRef?: string | null;
    readonly last4?: string | null;
  }>;
}

export interface ProcessWebhookInput {
  readonly provider: string;
  readonly rawBody: string;
  readonly signatureHeader: string;
  readonly secret: string;
  readonly now?: Date;
}

/**
 * Traitement idempotent des webhooks SATIM / Chargily / BaridPay (ID-410).
 * - Signature HMAC-SHA256 vérifiée en temps constant (`timingSafeEqual`).
 * - Un webhook rejoué N fois ne crée qu'1 seule réservation et 1 seul `DEPOSIT`.
 * - Zéro PAN / CVV enregistré.
 */
export function processPaymentWebhook(db: DatabaseSync, input: ProcessWebhookInput) {
  const provider = input.provider.trim().toUpperCase();
  const validSig =
    provider === 'CHARGILY'
      ? verifyChargilyWebhookSignature(input.rawBody, input.signatureHeader, input.secret)
      : verifyWebhookHmacSignature(input.rawBody, input.signatureHeader, input.secret);

  if (!validSig) {
    throw new Error('INVALID_WEBHOOK_SIGNATURE: signature HMAC invalide.');
  }

  const payload = JSON.parse(input.rawBody) as {
    orderNumber?: string;
    externalRef?: string;
    providerRef?: string;
    authCode?: string;
    last4?: string;
    status?: string;
    data?: {
      id?: string;
      status?: string;
      metadata?: { external_ref?: string; order_number?: string };
    };
  };

  const orderNumber =
    payload.orderNumber ??
    payload.data?.metadata?.order_number ??
    null;
  const externalRef =
    payload.externalRef ??
    payload.data?.metadata?.external_ref ??
    null;
  const status = String(payload.status ?? payload.data?.status ?? '').toUpperCase();
  const authCode = payload.authCode ?? null;
  const providerRef = payload.providerRef ?? payload.data?.id ?? null;
  const rawLast4 = payload.last4 ? payload.last4.replace(/\D/g, '').slice(-4) : null;
  const last4 = rawLast4 && rawLast4.length === 4 ? rawLast4 : null;

  return withTransaction(db, () => {
    const link = db
      .prepare(
        `SELECT id, property_id, hold_id, reservation_id, status, order_number, external_ref
         FROM payment_links
         WHERE (order_number IS NOT NULL AND order_number = ?)
            OR external_ref = ?
         LIMIT 1`
      )
      .get(orderNumber ?? '', externalRef ?? '') as
      | {
          id: number;
          property_id: number;
          hold_id: number | null;
          reservation_id: number;
          status: string;
          order_number: string | null;
          external_ref: string;
        }
      | undefined;

    if (!link) {
      throw new Error('PAYMENT_LINK_NOT_FOUND: transaction inconnue pour ce webhook.');
    }

    if (link.status === 'PAID') {
      return {
        idempotentReplay: true,
        paymentLinkId: link.id,
        status: 'PAID' as const,
        reservationId: link.reservation_id,
      };
    }

    if (status === 'FAILED' || status === 'CANCELED' || status === 'CANCELLED') {
      db.prepare(`UPDATE payment_links SET status = 'FAILED', provider_ref = COALESCE(?, provider_ref) WHERE id = ?`).run(
        providerRef,
        link.id
      );
      return {
        idempotentReplay: false,
        paymentLinkId: link.id,
        status: 'FAILED' as const,
        reservationId: link.reservation_id,
      };
    }

    if (status === 'PAID' || status === 'SUCCESS' || status === 'COMPLETED') {
      if (link.hold_id) {
        const confirmed = confirmDirectBookingHold(db, {
          propertyId: link.property_id,
          holdId: link.hold_id,
          paymentLinkId: link.id,
          orderNumber: orderNumber ?? link.order_number,
          authCode,
          providerRef,
          last4,
          now: input.now,
        });
        return {
          idempotentReplay: confirmed.alreadyConfirmed,
          paymentLinkId: link.id,
          status: 'PAID' as const,
          reservationId: confirmed.reservationId,
          confirmationNo: confirmed.confirmationNo,
        };
      }

      db.prepare(
        `UPDATE payment_links
         SET status = 'PAID', paid_at = ?, auth_code = COALESCE(?, auth_code),
             provider_ref = COALESCE(?, provider_ref), last4 = COALESCE(?, last4)
         WHERE id = ?`
      ).run(nowAlgiersIso(input.now), authCode, providerRef, last4, link.id);

      insertAuditLog(db, {
        propertyId: link.property_id,
        entityType: 'payment_links',
        entityId: link.id,
        action: 'PAYMENT_WEBHOOK_PAID',
        userId: 0,
        payload: { provider, externalRef: link.external_ref, authCode, last4 },
      });

      return {
        idempotentReplay: false,
        paymentLinkId: link.id,
        status: 'PAID' as const,
        reservationId: link.reservation_id,
      };
    }

    return {
      idempotentReplay: false,
      paymentLinkId: link.id,
      status: link.status,
      reservationId: link.reservation_id,
    };
  });
}

/**
 * Polling de rattrapage (ID-410) : interroge `checkStatus()` pour tous les
 * `payment_links` en `PENDING` afin de confirmer tout paiement dont le webhook
 * aurait été perdu lors d'une micro-coupure Internet.
 */
export async function reconcilePendingPayments(
  db: DatabaseSync,
  options: {
    readonly propertyId?: number;
    readonly checkers: Readonly<Record<string, ProviderStatusChecker>>;
    readonly actorUserId?: number;
    readonly now?: Date;
  }
) {
  if (!hasTable(db, 'payment_links')) {
    return { checkedCount: 0, confirmedCount: 0, failedCount: 0 };
  }

  const rows = (
    options.propertyId
      ? db
          .prepare(
            `SELECT id, property_id, hold_id, reservation_id, provider, external_ref, order_number, provider_ref
             FROM payment_links
             WHERE property_id = ? AND status = 'PENDING'
             ORDER BY id ASC`
          )
          .all(options.propertyId)
      : db
          .prepare(
            `SELECT id, property_id, hold_id, reservation_id, provider, external_ref, order_number, provider_ref
             FROM payment_links
             WHERE status = 'PENDING'
             ORDER BY id ASC`
          )
          .all()
  ) as Array<{
    id: number;
    property_id: number;
    hold_id: number | null;
    reservation_id: number;
    provider: string;
    external_ref: string;
    order_number: string | null;
    provider_ref: string | null;
  }>;

  let checkedCount = 0;
  let confirmedCount = 0;
  let failedCount = 0;

  for (const row of rows) {
    const checker = options.checkers[row.provider];
    if (!checker) continue;
    checkedCount += 1;
    const result = await checker.checkStatus(
      row.provider_ref ?? row.external_ref,
      row.order_number ?? row.external_ref
    );

    if (result.status === 'PAID') {
      if (row.hold_id) {
        const conf = confirmDirectBookingHold(db, {
          propertyId: row.property_id,
          holdId: row.hold_id,
          paymentLinkId: row.id,
          orderNumber: row.order_number,
          authCode: result.authCode ?? null,
          providerRef: result.providerRef ?? row.provider_ref,
          last4: result.last4 ?? null,
          actorUserId: options.actorUserId,
          now: options.now,
        });
        if (!conf.alreadyConfirmed) confirmedCount += 1;
      } else {
        db.prepare(
          `UPDATE payment_links
           SET status = 'PAID', paid_at = ?, auth_code = COALESCE(?, auth_code),
               provider_ref = COALESCE(?, provider_ref), last4 = COALESCE(?, last4)
           WHERE id = ?`
        ).run(
          nowAlgiersIso(options.now),
          result.authCode ?? null,
          result.providerRef ?? null,
          result.last4 ?? null,
          row.id
        );
        confirmedCount += 1;
      }
    } else if (result.status === 'FAILED') {
      db.prepare(`UPDATE payment_links SET status = 'FAILED' WHERE id = ?`).run(row.id);
      failedCount += 1;
    }
  }

  return { checkedCount, confirmedCount, failedCount };
}

export function listOnlinePaymentReconciliation(db: DatabaseSync, propertyId: number) {
  if (!hasTable(db, 'payment_links')) return { rows: [], totalPaidMinor: 0 };
  const rows = db
    .prepare(
      `SELECT id, reservation_id, hold_id, provider, external_ref, order_number,
              auth_code, provider_ref, last4, amount_minor, currency_code,
              status, bank_settlement_status, paid_at, created_at
       FROM payment_links
       WHERE property_id = ?
       ORDER BY id DESC
       LIMIT 200`
    )
    .all(propertyId) as Array<{
    id: number;
    reservation_id: number;
    hold_id: number | null;
    provider: string;
    external_ref: string;
    order_number: string | null;
    auth_code: string | null;
    provider_ref: string | null;
    last4: string | null;
    amount_minor: number;
    currency_code: string;
    status: string;
    bank_settlement_status: string;
    paid_at: string | null;
    created_at: string;
  }>;

  const totalPaidMinor = rows
    .filter((r) => r.status === 'PAID')
    .reduce((sum, r) => sum + r.amount_minor, 0);

  return { rows, totalPaidMinor };
}
