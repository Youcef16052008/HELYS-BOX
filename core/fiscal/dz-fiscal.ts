import { createHash } from 'node:crypto';

export type TaxRegime = 'REEL' | 'IFU';
export type DocumentType = 'INV' | 'CN' | 'REC';
export type DzPaymentMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'DIRECT_BILL' | 'CHEQUE';

export interface StampDutyBracket {
  readonly id?: number;
  readonly effectiveFrom?: string;
  readonly minAmountMinor: number;
  readonly maxAmountMinor: number | null;
  readonly rateBps: number;
  readonly minDutyMinor: number;
  readonly maxDutyMinor: number | null;
  readonly isActive?: boolean;
}

export interface PropertyFiscalIdentity {
  readonly taxRegime: TaxRegime;
  readonly nif: string;
  readonly nis: string;
  readonly rc: string;
  readonly ai: string;
  readonly vatAccommodationBps: number;
  readonly vatFbBps: number;
  readonly touristTaxMinor: number;
}

export interface FiscalLineInput {
  readonly txCode: string;
  readonly category: 'CHARGE' | 'TAX' | 'PAYMENT' | 'DEPOSIT' | 'ADJUSTMENT' | 'REFUND';
  readonly amountMinor: number;
}

export interface InvoiceFiscalSummary {
  readonly taxRegime: TaxRegime;
  readonly hotelFiscalIds: {
    readonly nif: string;
    readonly nis: string;
    readonly rc: string;
    readonly ai: string;
  };
  readonly subtotalHtMinor: number;
  readonly vat9Minor: number;
  readonly vat19Minor: number;
  readonly otherTaxMinor: number;
  readonly touristTaxMinor: number;
  readonly stampDutyMinor: number;
  readonly totalTtcMinor: number;
  readonly legalMention: string;
}

export interface InvoiceChainHashInput {
  readonly propertyId: number;
  readonly docType: DocumentType;
  readonly invoiceNo: string;
  readonly folioWindowId: number;
  readonly businessDate: string;
  readonly totalMinor: number;
  readonly snapshotJson: string;
  readonly prevHash: string;
}

export const DEFAULT_DZ_STAMP_DUTY_BRACKETS: readonly StampDutyBracket[] = [
  { minAmountMinor: 0, maxAmountMinor: 30_000, rateBps: 0, minDutyMinor: 0, maxDutyMinor: 0 },
  { minAmountMinor: 30_001, maxAmountMinor: 3_000_000, rateBps: 100, minDutyMinor: 500, maxDutyMinor: null },
  { minAmountMinor: 3_000_001, maxAmountMinor: 10_000_000, rateBps: 150, minDutyMinor: 500, maxDutyMinor: null },
  { minAmountMinor: 10_000_001, maxAmountMinor: null, rateBps: 200, minDutyMinor: 500, maxDutyMinor: null },
];

const REFERENCE_MANDATORY_CODES = new Set([
  'CHEQUE',
  'CHECK',
  'BANK_TRANSFER',
  'VIREMENT',
  'TRANSFER',
]);

export function requiresPaymentReference(paymentCodeOrMethod: string): boolean {
  return REFERENCE_MANDATORY_CODES.has(paymentCodeOrMethod.trim().toUpperCase());
}

/**
 * Règle R4 (Spec v1.1) : tout encaissement par chèque ou virement bancaire
 * exige une référence bancaire / numéro de chèque non vide.
 */
export function assertPaymentReferenceIfRequired(
  paymentCodeOrMethod: string,
  reference?: string | null
): void {
  if (!requiresPaymentReference(paymentCodeOrMethod)) return;
  if (!reference || reference.trim().length < 3) {
    throw new Error(
      `PAYMENT_REFERENCE_REQUIRED: une reference bancaire ou numero de cheque valide (min 3 car.) est obligatoire pour ${paymentCodeOrMethod.toUpperCase()}.`
    );
  }
}

/**
 * Résout le taux de TVA effectif (en basis points) selon le régime fiscal DZ :
 * - IFU : 0 bps (TVA non applicable)
 * - REEL : taux paramétré sur le code transaction (ex: 900 = 9%, 1900 = 19%)
 */
export function resolveEffectiveVatBps(taxRegime: TaxRegime, txDefaultTaxBps: number): number {
  if (taxRegime === 'IFU') return 0;
  if (!Number.isInteger(txDefaultTaxBps) || txDefaultTaxBps < 0 || txDefaultTaxBps > 5000) {
    throw new Error(`INVALID_VAT_BPS: taux TVA invalide (${txDefaultTaxBps}).`);
  }
  return txDefaultTaxBps;
}

/**
 * Extrait le montant HT et la TVA (en centimes entiers) à partir d'un montant TTC saisi,
 * en garantissant strictement `htMinor + taxMinor === ttcMinor`.
 */
export function splitTtcToHtAndTaxMinor(
  ttcMinor: number,
  effectiveTaxBps: number
): { readonly htMinor: number; readonly taxMinor: number } {
  if (!Number.isInteger(ttcMinor) || ttcMinor < 0) {
    throw new Error(`INVALID_TTC_AMOUNT: montant TTC invalide (${ttcMinor}).`);
  }
  if (!Number.isInteger(effectiveTaxBps) || effectiveTaxBps < 0 || effectiveTaxBps > 5000) {
    throw new Error(`INVALID_VAT_BPS: taux TVA invalide (${effectiveTaxBps}).`);
  }
  if (effectiveTaxBps === 0 || ttcMinor === 0) {
    return { htMinor: ttcMinor, taxMinor: 0 };
  }
  const htMinor = Math.round((ttcMinor * 10_000) / (10_000 + effectiveTaxBps));
  const taxMinor = ttcMinor - htMinor;
  return { htMinor, taxMinor };
}

const STAMP_SLICE_MINOR = 10_000; // Tranche de 100 DA entamée (10 000 centimes)

/**
 * Calcule le droit de timbre algérien (LF 2025/2026, en centimes entiers) :
 * - Uniquement sur la part espèces (CASH) ; CIB / Chèque / Virement / Direct Bill -> 0 DA.
 * - <= 300 DA (30 000 centimes) -> 0 DA.
 * - 300,01 DA .. 30 000 DA -> 1 % par tranche de 100 DA entamée (min 5 DA).
 * - 30 000,01 DA .. 100 000 DA -> 1,5 % par tranche de 100 DA entamée.
 * - > 100 000 DA -> 2 % par tranche de 100 DA entamée.
 */
export function computeStampDutyMinor(
  cashAmountMinor: number,
  brackets: readonly StampDutyBracket[] = DEFAULT_DZ_STAMP_DUTY_BRACKETS,
  paymentMethod: string = 'CASH'
): number {
  if (!Number.isInteger(cashAmountMinor) || cashAmountMinor < 0) {
    throw new Error(`INVALID_STAMP_AMOUNT: montant especes invalide (${cashAmountMinor}).`);
  }
  if (paymentMethod.trim().toUpperCase() !== 'CASH') return 0;
  if (cashAmountMinor === 0) return 0;

  const active = brackets.filter((b) => b.isActive !== false);
  const bracket = active.find(
    (b) =>
      cashAmountMinor >= b.minAmountMinor &&
      (b.maxAmountMinor === null || cashAmountMinor <= b.maxAmountMinor)
  );
  if (!bracket || bracket.rateBps === 0) return 0;

  const roundedBaseMinor = Math.ceil(cashAmountMinor / STAMP_SLICE_MINOR) * STAMP_SLICE_MINOR;
  let duty = Math.round((roundedBaseMinor * bracket.rateBps) / 10_000);
  if (duty < bracket.minDutyMinor) duty = bracket.minDutyMinor;
  if (bracket.maxDutyMinor !== null && duty > bracket.maxDutyMinor) duty = bracket.maxDutyMinor;
  return duty;
}

/**
 * Barème légal algérien de la taxe de séjour par adulte et par nuitée (en centimes entiers)
 * — CIDTA Art. 266 bis 3 / LF 2027 : 0★ = 50 DA → 5★ = 600 DA (hors TVA).
 */
export const DZ_TOURIST_TAX_MINOR_BY_STARS: Readonly<Record<number, number>> = {
  0: 5_000,
  1: 10_000,
  2: 20_000,
  3: 30_000,
  4: 50_000,
  5: 60_000,
};

export function legalTouristTaxMinorForStars(stars: number): number {
  const clamped = Math.max(0, Math.min(5, Math.floor(Number(stars) || 0)));
  return DZ_TOURIST_TAX_MINOR_BY_STARS[clamped] ?? 10_000;
}

/**
 * Calcule la taxe de séjour communale (en centimes entiers) = adultes * nuits * tarif unitaire.
 */
export function computeTouristTaxMinor(
  adults: number,
  nights: number,
  rateMinorPerAdultNight: number
): number {
  if (!Number.isInteger(adults) || adults < 0) {
    throw new Error(`INVALID_ADULTS_COUNT: ${adults}`);
  }
  if (!Number.isInteger(nights) || nights < 0) {
    throw new Error(`INVALID_NIGHTS_COUNT: ${nights}`);
  }
  if (!Number.isInteger(rateMinorPerAdultNight) || rateMinorPerAdultNight < 0) {
    throw new Error(`INVALID_TOURIST_TAX_RATE: ${rateMinorPerAdultNight}`);
  }
  return adults * nights * rateMinorPerAdultNight;
}

/**
 * Formate un numéro documentaire continu (INV / CN / REC) par exercice fiscal :
 * ex. INV-2026-000001, CN-2026-000001, REC-2026-000001.
 */
export function formatSequentialDocNo(
  docType: DocumentType,
  fiscalYear: number,
  seq: number
): string {
  if (!Number.isInteger(seq) || seq <= 0) {
    throw new Error(`INVALID_DOC_SEQ: sequence documentaire invalide (${seq}).`);
  }
  return `${docType}-${fiscalYear}-${String(seq).padStart(6, '0')}`;
}

/**
 * Calcule le hash SHA-256 chaîné d'un document fiscal (facture / avoir / reçu).
 */
export function computeInvoiceDocHash(input: InvoiceChainHashInput): string {
  const payload = [
    String(input.propertyId),
    input.docType,
    input.invoiceNo,
    String(input.folioWindowId),
    input.businessDate,
    String(input.totalMinor),
    input.snapshotJson,
    input.prevHash,
  ].join('|');
  return createHash('sha256').update(payload).digest('hex');
}

/**
 * Construit le récapitulatif fiscal algérien (HT, TVA 9%, TVA 19%, Taxe séjour, Timbre, TTC)
 * à partir des écritures d'une fenêtre de folio.
 */
export function computeInvoiceFiscalSummary(
  lines: readonly FiscalLineInput[],
  fiscal: Pick<PropertyFiscalIdentity, 'taxRegime' | 'nif' | 'nis' | 'rc' | 'ai'>
): InvoiceFiscalSummary {
  let subtotalHtMinor = 0;
  let vat9Minor = 0;
  let vat19Minor = 0;
  let otherTaxMinor = 0;
  let touristTaxMinor = 0;
  let stampDutyMinor = 0;

  for (const line of lines) {
    const code = line.txCode.toUpperCase();
    if (line.category === 'PAYMENT' || line.category === 'DEPOSIT' || line.category === 'REFUND') {
      continue;
    }
    if (line.category === 'TAX') {
      if (code === 'TVA9') vat9Minor += line.amountMinor;
      else if (code === 'TVA19') vat19Minor += line.amountMinor;
      else if (code === 'TAXE_SEJOUR') touristTaxMinor += line.amountMinor;
      else if (code === 'TIMBRE') stampDutyMinor += line.amountMinor;
      else otherTaxMinor += line.amountMinor;
    } else {
      subtotalHtMinor += line.amountMinor;
    }
  }

  const totalTtcMinor =
    subtotalHtMinor + vat9Minor + vat19Minor + otherTaxMinor + touristTaxMinor + stampDutyMinor;

  const legalMention =
    fiscal.taxRegime === 'IFU'
      ? 'Regime IFU - TVA non applicable (Art. 282 bis CIDTA)'
      : 'Regime REEL - TVA applicable (9% Hebergement / 19% Prestations)';

  return {
    taxRegime: fiscal.taxRegime,
    hotelFiscalIds: {
      nif: fiscal.nif,
      nis: fiscal.nis,
      rc: fiscal.rc,
      ai: fiscal.ai,
    },
    subtotalHtMinor,
    vat9Minor,
    vat19Minor,
    otherTaxMinor,
    touristTaxMinor,
    stampDutyMinor,
    totalTtcMinor,
    legalMention,
  };
}
