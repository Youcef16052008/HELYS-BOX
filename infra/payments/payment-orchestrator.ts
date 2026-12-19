import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import type { UserRole } from '../../core/operations/types.ts';
import {
  getCurrentBusinessDate,
  hasTable,
  insertAuditLog,
  withTransaction,
} from '../inventory/db-tx.ts';
import { postPaymentOrDeposit } from '../ledger/folio-service.ts';
import { assertPaymentReferenceNotReplayed } from '../ledger/payment-replay-shield.ts';

export type PaymentLinkProvider = 'MANUAL_BARIDIMOB' | 'BARIDPAY_QR' | 'CHARGILY' | 'SATIM';
export type PaymentLinkStatus = 'PENDING' | 'PAID' | 'EXPIRED' | 'FAILED';

export interface PaymentProviderAdapter {
  readonly provider: PaymentLinkProvider;
  createCheckout(input: {
    readonly externalRef: string;
    readonly amountMinor: number;
    readonly reservationId: number;
  }): { readonly checkoutUrl: string | null; readonly qrPayload: string };
}

class OfflineBaridiMobAdapter implements PaymentProviderAdapter {
  readonly provider: PaymentLinkProvider;
  constructor(provider: 'MANUAL_BARIDIMOB' | 'BARIDPAY_QR') {
    this.provider = provider;
  }
  createCheckout(input: {
    readonly externalRef: string;
    readonly amountMinor: number;
    readonly reservationId: number;
  }) {
    const da = (input.amountMinor / 100).toFixed(2);
    return {
      checkoutUrl: null,
      qrPayload: `HELYS-DZ|${this.provider}|REF:${input.externalRef}|RES:${input.reservationId}|AMT:${da}DZD`,
    };
  }
}

class EnvGatedGatewayAdapter implements PaymentProviderAdapter {
  readonly provider: 'CHARGILY' | 'SATIM';
  constructor(provider: 'CHARGILY' | 'SATIM') {
    this.provider = provider;
  }
  createCheckout(input: {
    readonly externalRef: string;
    readonly amountMinor: number;
    readonly reservationId: number;
  }) {
    const envKey =
      this.provider === 'CHARGILY' ? process.env.CHARGILY_API_KEY : process.env.SATIM_API_KEY;
    if (!envKey?.trim()) {
      throw new Error(
        `PROVIDER_NOT_CONFIGURED: ${this.provider} necessite une cle API explicite dans l environnement (aucun PAN stocke).`
      );
    }
    return {
      checkoutUrl: `https://pay.helys.local/${this.provider.toLowerCase()}/${input.externalRef}`,
      qrPayload: `HELYS-GW|${this.provider}|REF:${input.externalRef}`,
    };
  }
}

const ADAPTERS: Readonly<Record<PaymentLinkProvider, PaymentProviderAdapter>> = {
  MANUAL_BARIDIMOB: new OfflineBaridiMobAdapter('MANUAL_BARIDIMOB'),
  BARIDPAY_QR: new OfflineBaridiMobAdapter('BARIDPAY_QR'),
  CHARGILY: new EnvGatedGatewayAdapter('CHARGILY'),
  SATIM: new EnvGatedGatewayAdapter('SATIM'),
};

export function verifyWebhookHmacSignature(
  payload: string,
  signatureHex: string,
  secret: string
): boolean {
  if (!payload || !signatureHex || !secret) return false;
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHex.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export interface PaymentLinkRecord {
  readonly id: number;
  readonly propertyId: number;
  readonly reservationId: number;
  readonly provider: PaymentLinkProvider;
  readonly externalRef: string;
  readonly amountMinor: number;
  readonly status: PaymentLinkStatus;
  readonly checkoutUrl: string | null;
  readonly expiresAt: string;
  readonly paidAt: string | null;
  readonly createdBy: number;
  readonly createdAt: string;
  readonly qrPayload?: string;
}

interface RawPaymentLinkRow {
  id: number;
  property_id: number;
  reservation_id: number;
  provider: PaymentLinkProvider;
  external_ref: string;
  amount_minor: number;
  status: PaymentLinkStatus;
  checkout_url: string | null;
  expires_at: string;
  paid_at: string | null;
  created_by: number;
  created_at: string;
}

function mapLink(r: RawPaymentLinkRow): PaymentLinkRecord {
  return {
    id: r.id,
    propertyId: r.property_id,
    reservationId: r.reservation_id,
    provider: r.provider,
    externalRef: r.external_ref,
    amountMinor: r.amount_minor,
    status: r.status,
    checkoutUrl: r.checkout_url,
    expiresAt: r.expires_at,
    paidAt: r.paid_at,
    createdBy: r.created_by,
    createdAt: r.created_at,
  };
}

export function createPaymentLink(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly reservationId: number;
    readonly provider: PaymentLinkProvider;
    readonly amountMinor: number;
    readonly expiresHours?: number;
    readonly actorUserId: number;
    readonly now?: Date;
  }
): PaymentLinkRecord {
  if (!hasTable(db, 'payment_links')) {
    throw new Error('MIGRATION_REQUIRED: table payment_links absente.');
  }
  const adapter = ADAPTERS[input.provider];
  if (!adapter) throw new Error(`INVALID_PROVIDER: fournisseur inconnu (${input.provider}).`);
  const amount = Number(input.amountMinor);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error('INVALID_AMOUNT: montant du lien invalide (centimes > 0 requis).');
  }

  const res = db
    .prepare(`SELECT id FROM reservations WHERE id = ? AND property_id = ?`)
    .get(input.reservationId, input.propertyId);
  if (!res) {
    throw new Error(`RESERVATION_NOT_FOUND: reservation #${input.reservationId} introuvable.`);
  }

  const externalRef = `HLY-PAY-${randomBytes(4).toString('hex').toUpperCase()}`;
  const checkout = adapter.createCheckout({
    externalRef,
    amountMinor: amount,
    reservationId: input.reservationId,
  });
  const now = input.now ?? new Date();
  const createdAt = nowAlgiersIso(now);
  const expiresHours = Math.max(1, Math.min(720, Number(input.expiresHours ?? 48)));
  const expiresAt = nowAlgiersIso(new Date(now.getTime() + expiresHours * 3_600_000));

  return withTransaction(db, () => {
    const ins = db
      .prepare(
        `INSERT INTO payment_links (
           property_id, reservation_id, provider, external_ref, amount_minor,
           status, checkout_url, expires_at, created_by, created_at
         )
         VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)`
      )
      .run(
        input.propertyId,
        input.reservationId,
        input.provider,
        externalRef,
        amount,
        checkout.checkoutUrl,
        expiresAt,
        input.actorUserId,
        createdAt
      );
    const id = Number(ins.lastInsertRowid);

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'payment_links',
      entityId: id,
      action: 'PAYMENT_LINK_CREATED',
      userId: input.actorUserId,
      payload: { reservationId: input.reservationId, provider: input.provider, externalRef, amountMinor: amount },
    });

    return {
      id,
      propertyId: input.propertyId,
      reservationId: input.reservationId,
      provider: input.provider,
      externalRef,
      amountMinor: amount,
      status: 'PENDING',
      checkoutUrl: checkout.checkoutUrl,
      expiresAt,
      paidAt: null,
      createdBy: input.actorUserId,
      createdAt,
      qrPayload: checkout.qrPayload,
    };
  });
}

export function listPaymentLinksForReservation(
  db: DatabaseSync,
  propertyId: number,
  reservationId: number
): PaymentLinkRecord[] {
  if (!hasTable(db, 'payment_links')) return [];
  const rows = db
    .prepare(
      `SELECT id, property_id, reservation_id, provider, external_ref, amount_minor,
              status, checkout_url, expires_at, paid_at, created_by, created_at
       FROM payment_links
       WHERE property_id = ? AND reservation_id = ?
       ORDER BY id DESC`
    )
    .all(propertyId, reservationId) as unknown as RawPaymentLinkRow[];
  return rows.map(mapLink);
}

export function confirmManualPaymentLink(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly linkId: number;
    readonly paymentReference: string;
    readonly actorUserId: number;
    readonly actorRole: UserRole;
    readonly now?: Date;
  }
) {
  const normRef = (input.paymentReference ?? '').trim();
  if (normRef.length < 3) {
    throw new Error('PAYMENT_REFERENCE_REQUIRED: reference BaridiMob/CCP valide (min 3 car.) obligatoire.');
  }

  return withTransaction(db, () => {
    const link = db
      .prepare(
        `SELECT id, property_id, reservation_id, provider, external_ref, amount_minor, status
         FROM payment_links
         WHERE id = ? AND property_id = ?`
      )
      .get(input.linkId, input.propertyId) as
      | {
          id: number;
          property_id: number;
          reservation_id: number;
          provider: PaymentLinkProvider;
          external_ref: string;
          amount_minor: number;
          status: PaymentLinkStatus;
        }
      | undefined;
    if (!link) throw new Error(`PAYMENT_LINK_NOT_FOUND: lien #${input.linkId} introuvable.`);
    if (link.status === 'PAID') {
      throw new Error(`PAYMENT_LINK_ALREADY_PAID: lien ${link.external_ref} deja confirme.`);
    }

    // Bouclier anti-rejeu (ID-411)
    assertPaymentReferenceNotReplayed(db, {
      propertyId: input.propertyId,
      paymentCodeOrMethod: 'BANK_TRANSFER',
      reference: normRef,
    });

    const transferTx = db
      .prepare(`SELECT id FROM transaction_codes WHERE UPPER(code) = 'BANK_TRANSFER' LIMIT 1`)
      .get() as { id: number } | undefined;
    if (!transferTx) {
      throw new Error('TX_CODE_MISSING: code transaction BANK_TRANSFER introuvable.');
    }

    const deposit = postPaymentOrDeposit(db, {
      reservationId: link.reservation_id,
      transactionCodeId: transferTx.id,
      entryType: 'DEPOSIT',
      amountMinor: link.amount_minor,
      windowNo: 1,
      isCashMovement: false,
      reference: normRef,
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
    });

    const paidAt = nowAlgiersIso(input.now);
    db.prepare(`UPDATE payment_links SET status = 'PAID', paid_at = ? WHERE id = ?`).run(paidAt, link.id);

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'payment_links',
      entityId: link.id,
      action: 'PAYMENT_LINK_CONFIRMED_MANUAL',
      userId: input.actorUserId,
      payload: {
        externalRef: link.external_ref,
        paymentReference: normRef,
        amountMinor: link.amount_minor,
        ledgerEntryId: deposit.id,
        businessDate: getCurrentBusinessDate(db, input.propertyId),
      },
    });

    return {
      linkId: link.id,
      externalRef: link.external_ref,
      status: 'PAID' as PaymentLinkStatus,
      paidAt,
      depositEntryId: deposit.id,
      amountMinor: link.amount_minor,
    };
  });
}
