import { createHmac, timingSafeEqual } from 'node:crypto';

export interface BaridPayQrPayload {
  readonly externalRef: string;
  readonly amountMinor: number;
  readonly expiresAtIso: string;
  readonly qrString: string;
  readonly signature: string;
}

/**
 * Génère un QR dynamique BaridPay à montant exact et expiration,
 * signé HMAC-SHA256 pour empêcher toute altération de montant hors-ligne.
 */
export function buildBaridPayQrPayload(
  input: {
    readonly externalRef: string;
    readonly amountMinor: number;
    readonly expiresAtIso: string;
    readonly merchantCode?: string;
  },
  secret: string
): BaridPayQrPayload {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new Error('INVALID_AMOUNT: montant QR BaridPay doit etre un entier > 0.');
  }
  const merchant = (input.merchantCode ?? 'HELYS-DZ').trim().toUpperCase();
  const base = `BARIDPAY-V1|M:${merchant}|REF:${input.externalRef}|AMT:${input.amountMinor}|EXP:${input.expiresAtIso}`;
  const signature = createHmac('sha256', secret).update(base, 'utf8').digest('hex');
  return {
    externalRef: input.externalRef,
    amountMinor: input.amountMinor,
    expiresAtIso: input.expiresAtIso,
    qrString: `${base}|SIG:${signature}`,
    signature,
  };
}

export function verifyBaridPayQrPayload(
  qrString: string,
  secret: string,
  nowMs: number = Date.now()
): { readonly valid: boolean; readonly expired?: boolean; readonly externalRef?: string; readonly amountMinor?: number } {
  const idx = qrString.lastIndexOf('|SIG:');
  if (idx === -1 || !secret) return { valid: false };
  const base = qrString.slice(0, idx);
  const sig = qrString.slice(idx + 5).trim().toLowerCase();
  const expected = createHmac('sha256', secret).update(base, 'utf8').digest('hex').toLowerCase();
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { valid: false };

  const refMatch = /\|REF:([^|]+)/.exec(base);
  const amtMatch = /\|AMT:(\d+)/.exec(base);
  const expMatch = /\|EXP:([^|]+)/.exec(base);
  if (!refMatch || !amtMatch || !expMatch) return { valid: false };

  const expMs = Date.parse(expMatch[1]);
  if (Number.isFinite(expMs) && nowMs > expMs) {
    return { valid: false, expired: true, externalRef: refMatch[1], amountMinor: Number(amtMatch[1]) };
  }

  return {
    valid: true,
    expired: false,
    externalRef: refMatch[1],
    amountMinor: Number(amtMatch[1]),
  };
}
