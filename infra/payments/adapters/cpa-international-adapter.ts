/**
 * Interface prête pour l'acquisition internationale CPA (Visa / Mastercard).
 * Conforme PCI-DSS : 0 PAN, 0 CVV. Uniquement montant affiché en DZD,
 * code devise ISO, `orderNumber`, `authCode`, et journalisation de litige éventuel.
 */
export interface CpaInternationalPaymentRequest {
  readonly orderNumber: string;
  readonly amountDzdMinor: number;
  readonly displayCurrencyCode: 'DZD' | 'EUR' | 'USD';
  readonly returnUrl: string;
  readonly failUrl: string;
}

export interface CpaInternationalStatus {
  readonly orderNumber: string;
  readonly currencyCode: string;
  readonly status: 'PENDING' | 'PAID' | 'FAILED' | 'DISPUTED';
  readonly authCode: string | null;
  readonly providerRef: string | null;
  readonly disputeNote: string | null;
}

export interface CpaInternationalAdapter {
  readonly provider: 'CPA_INTL';
  createHostedSession(req: CpaInternationalPaymentRequest): Promise<{
    readonly checkoutUrl: string;
    readonly providerRef: string;
  }>;
  checkStatus(orderNumber: string): Promise<CpaInternationalStatus>;
  recordDispute(orderNumber: string, note: string): Promise<CpaInternationalStatus>;
}

export class EnvGatedCpaInternationalAdapter implements CpaInternationalAdapter {
  readonly provider = 'CPA_INTL' as const;

  private assertConfigured(): void {
    if (!process.env.CPA_MERCHANT_ID?.trim() || !process.env.CPA_API_KEY?.trim()) {
      throw new Error(
        'PROVIDER_NOT_CONFIGURED: CPA_INTL necessite CPA_MERCHANT_ID et CPA_API_KEY dans l environnement (aucun PAN stocke).'
      );
    }
  }

  async createHostedSession(_req: CpaInternationalPaymentRequest): Promise<{
    readonly checkoutUrl: string;
    readonly providerRef: string;
  }> {
    this.assertConfigured();
    throw new Error('PROVIDER_NOT_IMPLEMENTED: endpoint CPA production non configure.');
  }

  async checkStatus(_orderNumber: string): Promise<CpaInternationalStatus> {
    this.assertConfigured();
    throw new Error('PROVIDER_NOT_IMPLEMENTED: polling CPA production non configure.');
  }

  async recordDispute(_orderNumber: string, _note: string): Promise<CpaInternationalStatus> {
    this.assertConfigured();
    throw new Error('PROVIDER_NOT_IMPLEMENTED: journalisation litige CPA non configuree.');
  }
}
