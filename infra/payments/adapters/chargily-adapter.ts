import { createHmac, timingSafeEqual } from 'node:crypto';

export interface ChargilyConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly webhookSecret: string;
}

export interface ChargilyCheckoutResult {
  readonly checkoutId: string;
  readonly checkoutUrl: string;
  readonly qrPayload: string;
}

export interface ChargilyStatusResult {
  readonly status: 'PAID' | 'PENDING' | 'FAILED';
  readonly providerRef: string;
  readonly authCode: string | null;
}

export function resolveChargilyConfig(env: NodeJS.ProcessEnv = process.env): ChargilyConfig | null {
  const apiKey = env.CHARGILY_API_KEY?.trim();
  const webhookSecret = env.CHARGILY_WEBHOOK_SECRET?.trim() || apiKey;
  if (!apiKey || !webhookSecret) return null;
  const defaultBase = apiKey.startsWith('test_')
    ? 'https://pay.chargily.net/test/api/v2'
    : 'https://pay.chargily.net/api/v2';
  return {
    baseUrl: (env.CHARGILY_API_BASE_URL?.trim() || defaultBase).replace(/\/+$/, ''),
    apiKey,
    webhookSecret,
  };
}

export function verifyChargilyWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined | null,
  secret: string
): boolean {
  if (!rawBody || !signatureHeader || !secret) return false;
  const computed = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(signatureHeader.trim().toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Client REST Chargily Pay v2 (CIB / Edahabia).
 * Aucun PAN / CVV ne transite par HELYS.
 */
export class ChargilyAdapter {
  readonly provider = 'CHARGILY' as const;
  private readonly config: ChargilyConfig | null;
  private readonly fetchImpl: typeof fetch;

  constructor(config?: ChargilyConfig | null, fetchImpl: typeof fetch = fetch) {
    this.config = config === undefined ? resolveChargilyConfig() : config;
    this.fetchImpl = fetchImpl;
  }

  private assertConfigured(): ChargilyConfig {
    if (!this.config) {
      throw new Error(
        'PROVIDER_NOT_CONFIGURED: CHARGILY necessite CHARGILY_API_KEY et CHARGILY_WEBHOOK_SECRET.'
      );
    }
    return this.config;
  }

  async createCheckout(input: {
    readonly externalRef: string;
    readonly amountMinor: number;
    readonly successUrl: string;
    readonly failureUrl?: string;
    readonly metadata?: Record<string, string | number>;
  }): Promise<ChargilyCheckoutResult> {
    const cfg = this.assertConfigured();
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new Error('INVALID_AMOUNT: montant Chargily en centimes > 0 requis.');
    }

    const res = await this.fetchImpl(`${cfg.baseUrl}/checkouts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: Math.round(input.amountMinor / 100),
        currency: 'dzd',
        success_url: input.successUrl,
        failure_url: input.failureUrl ?? input.successUrl,
        metadata: {
          external_ref: input.externalRef,
          ...input.metadata,
        },
      }),
    });
    const data = (await res.json()) as {
      id?: string;
      checkout_url?: string;
      message?: string;
    };
    if (!res.ok || !data.id || !data.checkout_url) {
      throw new Error(`CHARGILY_CHECKOUT_FAILED: ${data.message ?? res.statusText}`);
    }
    return {
      checkoutId: data.id,
      checkoutUrl: data.checkout_url,
      qrPayload: `HELYS-CHARGILY|ID:${data.id}|REF:${input.externalRef}`,
    };
  }

  async checkStatus(checkoutId: string): Promise<ChargilyStatusResult> {
    const cfg = this.assertConfigured();
    const res = await this.fetchImpl(`${cfg.baseUrl}/checkouts/${encodeURIComponent(checkoutId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
    });
    const data = (await res.json()) as { id?: string; status?: string };
    const status = String(data.status ?? '').toLowerCase();
    if (status === 'paid') {
      return { status: 'PAID', providerRef: data.id ?? checkoutId, authCode: null };
    }
    if (status === 'pending' || status === 'processing') {
      return { status: 'PENDING', providerRef: data.id ?? checkoutId, authCode: null };
    }
    return { status: 'FAILED', providerRef: data.id ?? checkoutId, authCode: null };
  }
}
