import { randomBytes } from 'node:crypto';

export interface SatimConfig {
  readonly baseUrl: string;
  readonly username: string;
  readonly password: string;
  readonly terminalId: string;
  readonly currencyCode: string;
  readonly mode: 'sandbox' | 'prod';
}

export interface SatimRegisterResult {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly formUrl: string;
  readonly qrPayload: string;
  readonly mode: 'sandbox' | 'prod';
}

export interface SatimConfirmResult {
  readonly status: 'PAID' | 'PENDING' | 'FAILED';
  readonly orderNumber: string;
  readonly authCode: string | null;
  readonly providerRef: string | null;
  readonly last4: string | null;
  readonly errorCode: string;
  readonly errorMessage: string;
}

/**
 * Configuration lue exclusivement depuis les variables d'environnement.
 * Zéro PAN / zéro CVV n'est jamais transmis ni conservé par HELYS.
 */
export function resolveSatimConfig(env: NodeJS.ProcessEnv = process.env): SatimConfig | null {
  const baseUrl = env.SATIM_API_BASE_URL?.trim();
  const username = env.SATIM_USERNAME?.trim();
  const password = env.SATIM_PASSWORD?.trim();
  const terminalId = env.SATIM_TERMINAL_ID?.trim();
  if (!baseUrl || !username || !password || !terminalId) {
    return null;
  }
  const mode: 'sandbox' | 'prod' =
    env.SATIM_MODE?.trim().toLowerCase() === 'prod' ? 'prod' : 'sandbox';
  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    username,
    password,
    terminalId,
    currencyCode: env.SATIM_CURRENCY_CODE?.trim() || '012', // DZD ISO 4217
    mode,
  };
}

export function generateSatimOrderNumber(prefix = 'HLY'): string {
  // SATIM exige un orderNumber unique <= 20 caractères alphanumériques
  const ts = Date.now().toString(36).toUpperCase().slice(-7);
  const rand = randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}${ts}${rand}`.slice(0, 20);
}

/**
 * Client REST SATIM CIBWeb / Edahabia (`register.do` & `confirmOrder.do`).
 * En l'absence de `fetch` réseau ou en test, accepte une fonction `fetchImpl` injectable.
 */
export class SatimAdapter {
  readonly provider = 'SATIM' as const;
  private readonly config: SatimConfig | null;
  private readonly fetchImpl: typeof fetch;

  constructor(config?: SatimConfig | null, fetchImpl: typeof fetch = fetch) {
    this.config = config === undefined ? resolveSatimConfig() : config;
    this.fetchImpl = fetchImpl;
  }

  private assertConfigured(): SatimConfig {
    if (!this.config) {
      throw new Error(
        'PROVIDER_NOT_CONFIGURED: SATIM necessite SATIM_API_BASE_URL, SATIM_USERNAME, SATIM_PASSWORD et SATIM_TERMINAL_ID.'
      );
    }
    return this.config;
  }

  async registerOrder(input: {
    readonly orderNumber: string;
    readonly amountMinor: number;
    readonly returnUrl: string;
    readonly failUrl: string;
    readonly language?: 'fr' | 'ar' | 'en';
  }): Promise<SatimRegisterResult> {
    const cfg = this.assertConfigured();
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new Error('INVALID_AMOUNT: montant SATIM en centimes > 0 requis.');
    }
    if (!input.orderNumber || input.orderNumber.length > 20) {
      throw new Error('INVALID_ORDER_NUMBER: orderNumber SATIM doit faire 1..20 caracteres.');
    }

    const params = new URLSearchParams({
      userName: cfg.username,
      password: cfg.password,
      orderNumber: input.orderNumber,
      amount: String(input.amountMinor),
      currency: cfg.currencyCode,
      returnUrl: input.returnUrl,
      failUrl: input.failUrl,
      language: input.language ?? 'fr',
      jsonParams: JSON.stringify({
        force_terminal_id: cfg.terminalId,
        udf1: input.orderNumber,
      }),
    });

    const url = `${cfg.baseUrl}/payment/rest/register.do?${params.toString()}`;
    const res = await this.fetchImpl(url, { method: 'POST' });
    const data = (await res.json()) as {
      orderId?: string;
      formUrl?: string;
      errorCode?: string | number;
      errorMessage?: string;
    };

    const errCode = String(data.errorCode ?? '0');
    if (!res.ok || errCode !== '0' || !data.orderId || !data.formUrl) {
      throw new Error(
        `SATIM_REGISTER_FAILED: code=${errCode} msg=${data.errorMessage ?? res.statusText}`
      );
    }

    return {
      orderId: data.orderId,
      orderNumber: input.orderNumber,
      formUrl: data.formUrl,
      qrPayload: `HELYS-SATIM|ORD:${input.orderNumber}|ID:${data.orderId}`,
      mode: cfg.mode,
    };
  }

  async checkStatus(orderId: string, orderNumber: string): Promise<SatimConfirmResult> {
    const cfg = this.assertConfigured();
    const params = new URLSearchParams({
      userName: cfg.username,
      password: cfg.password,
      orderId,
      language: 'fr',
    });
    const url = `${cfg.baseUrl}/payment/rest/confirmOrder.do?${params.toString()}`;
    const res = await this.fetchImpl(url, { method: 'POST' });
    const data = (await res.json()) as {
      orderStatus?: number;
      errorCode?: string | number;
      errorMessage?: string;
      approvalCode?: string;
      authCode?: string;
      actionCode?: string | number;
      cardAuthInfo?: { pan?: string; approvalCode?: string };
      orderNumber?: string;
    };

    const errorCode = String(data.errorCode ?? '0');
    // Ne jamais stocker le PAN masqué complet : uniquement les 4 derniers chiffres éventuels.
    const rawMasked = data.cardAuthInfo?.pan ?? '';
    const digits = rawMasked.replace(/\D/g, '');
    const last4 = digits.length >= 4 ? digits.slice(-4) : null;
    const authCode = data.approvalCode ?? data.authCode ?? data.cardAuthInfo?.approvalCode ?? null;

    if (data.orderStatus === 2 && errorCode === '0') {
      return {
        status: 'PAID',
        orderNumber: data.orderNumber ?? orderNumber,
        authCode,
        providerRef: orderId,
        last4,
        errorCode,
        errorMessage: data.errorMessage ?? 'OK',
      };
    }

    if (data.orderStatus === 0 || data.orderStatus === 1 || data.orderStatus === 5) {
      return {
        status: 'PENDING',
        orderNumber: data.orderNumber ?? orderNumber,
        authCode: null,
        providerRef: orderId,
        last4: null,
        errorCode,
        errorMessage: data.errorMessage ?? 'PENDING',
      };
    }

    return {
      status: 'FAILED',
      orderNumber: data.orderNumber ?? orderNumber,
      authCode: null,
      providerRef: orderId,
      last4,
      errorCode,
      errorMessage: data.errorMessage ?? 'FAILED',
    };
  }
}
