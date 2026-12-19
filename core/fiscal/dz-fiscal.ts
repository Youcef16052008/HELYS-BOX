import { createHash } from 'node:crypto';
import type { FiscalActiveFlags } from './feature-flags.ts';
import { PLF2027_UNCLASSIFIED_RATE_MINOR } from './feature-flags.ts';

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
  paymentMethod: string = 'CASH',
  activeFlags?: FiscalActiveFlags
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
  if (
    activeFlags?.stampCap10000Minor !== undefined &&
    activeFlags.stampCap10000Minor !== null &&
    duty > activeFlags.stampCap10000Minor
  ) {
    duty = activeFlags.stampCap10000Minor;
  }
  return duty;
}

/**
 * Barème de référence de la taxe de séjour algérienne (par personne et par nuitée,
 * en centimes entiers, hors TVA).
 *
 * IMPORTANT — statut juridique explicite :
 * - 1★ à 5★ : barème appliqué comme taux de référence en vigueur (effectiveFrom 2025-01-01).
 * - 0★      : le taux de 50 DA ne fait PAS partie du texte applicable à une date de séjour
 *             antérieure au 01/01/2027. C'est une ligne PROPOSEE par le projet de loi de
 *             finances 2027. Elle ne doit jamais être utilisée automatiquement pour un
 *             établissement non classe : voir resolveTouristTaxRateForStayDate().
 */
export const DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM = '2025-01-01';
export const DZ_TOURIST_TAX_ZERO_STARS_PROPOSED_EFFECTIVE_FROM = '2027-01-01';

export interface TouristTaxRateRow {
  readonly stars: number;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly rateMinorPerAdultNight: number;
  readonly childRateMinorPerNight: number;
  readonly status: 'IN_FORCE' | 'PROPOSED';
  readonly legalBasis: string;
}

export const DZ_TOURIST_TAX_RATE_TABLE: readonly TouristTaxRateRow[] = [
  {
    stars: 0,
    effectiveFrom: DZ_TOURIST_TAX_ZERO_STARS_PROPOSED_EFFECTIVE_FROM,
    effectiveTo: null,
    rateMinorPerAdultNight: 5_000,
    childRateMinorPerNight: 0,
    status: 'PROPOSED',
    legalBasis:
      'Projet de loi de finances 2027 (0 etoile) — non applicable automatiquement, hors configuration hoteliere approuvee',
  },
  {
    stars: 1,
    effectiveFrom: DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM,
    effectiveTo: null,
    rateMinorPerAdultNight: 10_000,
    childRateMinorPerNight: 0,
    status: 'IN_FORCE',
    legalBasis: 'Bareme de reference taxe de sejour (1 etoile), hors TVA',
  },
  {
    stars: 2,
    effectiveFrom: DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM,
    effectiveTo: null,
    rateMinorPerAdultNight: 20_000,
    childRateMinorPerNight: 0,
    status: 'IN_FORCE',
    legalBasis: 'Bareme de reference taxe de sejour (2 etoiles), hors TVA',
  },
  {
    stars: 3,
    effectiveFrom: DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM,
    effectiveTo: null,
    rateMinorPerAdultNight: 30_000,
    childRateMinorPerNight: 0,
    status: 'IN_FORCE',
    legalBasis: 'Bareme de reference taxe de sejour (3 etoiles), hors TVA',
  },
  {
    stars: 4,
    effectiveFrom: DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM,
    effectiveTo: null,
    rateMinorPerAdultNight: 50_000,
    childRateMinorPerNight: 0,
    status: 'IN_FORCE',
    legalBasis: 'Bareme de reference taxe de sejour (4 etoiles), hors TVA',
  },
  {
    stars: 5,
    effectiveFrom: DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM,
    effectiveTo: null,
    rateMinorPerAdultNight: 60_000,
    childRateMinorPerNight: 0,
    status: 'IN_FORCE',
    legalBasis: 'Bareme de reference taxe de sejour (5 etoiles), hors TVA',
  },
];

export const DZ_TOURIST_TAX_MINOR_BY_STARS: Readonly<Record<number, number>> = {
  0: 5_000,
  1: 10_000,
  2: 20_000,
  3: 30_000,
  4: 50_000,
  5: 60_000,
};

/**
 * Taux de référence par étoile (y compris 0★ = projet 2027).
 * Ne constitue pas une décision de légalité : utiliser
 * resolveTouristTaxRateForStayDate() pour savoir si un taux est applicable.
 */
export function legalTouristTaxMinorForStars(stars: number): number {
  const clamped = Math.max(0, Math.min(5, Math.floor(Number(stars) || 0)));
  return DZ_TOURIST_TAX_MINOR_BY_STARS[clamped] ?? 10_000;
}

export type TouristTaxRateSource = 'LEGAL_RATE' | 'HOTEL_CONFIGURATION' | 'HOTEL_CONFIGURATION_APPROVED';

export type TouristTaxRateFailureReason =
  | 'INVALID_STAR_RATING'
  | 'INVALID_DATE'
  | 'INVALID_RATE'
  | 'UNCLASSIFIED_TOURIST_TAX_NOT_IN_FORCE'
  | 'NO_RATE_FOR_STAY_DATE';

export type TouristTaxRateResolution =
  | {
      readonly ok: true;
      readonly stars: number;
      readonly rateMinorPerAdultNight: number;
      readonly childRateMinorPerNight: number;
      readonly effectiveFrom: string;
      readonly effectiveTo: string | null;
      readonly source: TouristTaxRateSource;
      readonly legalBasis: string;
      readonly approvalReference: string | null;
    }
  | {
      readonly ok: false;
      readonly stars: number;
      readonly reason: TouristTaxRateFailureReason;
      readonly message: string;
      readonly stayDate: string;
      readonly proposalRateMinorPerAdultNight: number | null;
      readonly proposalEffectiveFrom: string | null;
    };

const ISO_DATE_RE_STRICT = /^\d{4}-\d{2}-\d{2}$/;

export function isRealIsoDate(value: string): boolean {
  if (!ISO_DATE_RE_STRICT.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Résout le taux de taxe de séjour applicable à une date de séjour précise.
 *
 * Règles :
 * - 1★-5★ : taux du barème IN_FORCE dont la période couvre `businessDate` (défaut 2025-01-01).
 * - 0★    : aucun taux n'est appliqué automatiquement. Le taux de 50 DA est une proposition
 *           2027 ; il ne sert que si le propriétaire fournit un taux approuvé explicitement
 *           (approvedRateMinorPerAdultNight + référence d'approbation). Un taux de 0 explicite
 *           est accepté comme décision « non soumis ».
 *
 * Échec volontaire (fail closed) : l'appelant ne doit pas publier de taxe si ok === false.
 */
export function resolveTouristTaxRateForStayDate(params: {
  readonly stars: number;
  readonly businessDate: string;
  readonly approvedRateMinorPerAdultNight?: number | null;
  readonly approvalReference?: string | null;
  readonly activeFlags?: FiscalActiveFlags;
}): TouristTaxRateResolution {
  const stars = Number(params.stars);
  const stayDate = params.businessDate;

  if (!Number.isInteger(stars) || stars < 0 || stars > 5) {
    return {
      ok: false,
      stars: Number.isFinite(stars) ? stars : Number.NaN,
      reason: 'INVALID_STAR_RATING',
      message: `CLASSEMENT_INVALIDE: etoils attendus entre 0 et 5 (recu ${String(params.stars)}).`,
      stayDate,
      proposalRateMinorPerAdultNight: null,
      proposalEffectiveFrom: null,
    };
  }
  if (!isRealIsoDate(stayDate)) {
    return {
      ok: false,
      stars,
      reason: 'INVALID_DATE',
      message: `DATE_INVALIDE: date de séjour attendue au format calendaire YYYY-MM-DD (recu ${stayDate}).`,
      stayDate,
      proposalRateMinorPerAdultNight: null,
      proposalEffectiveFrom: null,
    };
  }

  if (stars === 0) {
    const approved = params.approvedRateMinorPerAdultNight;
    if (approved !== undefined && approved !== null) {
      if (!Number.isInteger(approved) || approved < 0) {
        return {
          ok: false,
          stars,
          reason: 'INVALID_RATE',
          message: `TAUX_INVALIDE: taux 0 etoile attendu en centimes entiers >= 0 (recu ${String(approved)}).`,
          stayDate,
          proposalRateMinorPerAdultNight: 5_000,
          proposalEffectiveFrom: DZ_TOURIST_TAX_ZERO_STARS_PROPOSED_EFFECTIVE_FROM,
        };
      }
      if (approved === 0) {
        return {
          ok: true,
          stars,
          rateMinorPerAdultNight: 0,
          childRateMinorPerNight: 0,
          effectiveFrom: stayDate,
          effectiveTo: null,
          source: 'HOTEL_CONFIGURATION',
          legalBasis:
            'Configuration hoteliere explicite : etablissement non classe non soumis a la taxe de sejour',
          approvalReference: null,
        };
      }
      return {
        ok: true,
        stars,
        rateMinorPerAdultNight: approved,
        childRateMinorPerNight: 0,
        effectiveFrom: stayDate,
        effectiveTo: null,
        source: 'HOTEL_CONFIGURATION_APPROVED',
        legalBasis: `Configuration hoteliere approuvee pour etablissement non classe (reference: ${params.approvalReference?.trim() || 'non fournie'})`,
        approvalReference: params.approvalReference?.trim() || null,
      };
    }

    if (params.activeFlags?.allowUnclassified50Da) {
      return {
        ok: true,
        stars,
        rateMinorPerAdultNight: PLF2027_UNCLASSIFIED_RATE_MINOR,
        childRateMinorPerNight: 0,
        effectiveFrom: DZ_TOURIST_TAX_ZERO_STARS_PROPOSED_EFFECTIVE_FROM,
        effectiveTo: null,
        source: 'HOTEL_CONFIGURATION_APPROVED',
        legalBasis: 'PLF 2027 (flag plf2027_unclassified_50da actif) : 50 DA / adulte / nuit',
        approvalReference: 'plf2027_unclassified_50da',
      };
    }

    return {
      ok: false,
      stars,
      reason: 'UNCLASSIFIED_TOURIST_TAX_NOT_IN_FORCE',
      message:
        'ETABLISSEMENT_NON_CLASSE: aucun taux de taxe de sejour applicable automatiquement. ' +
        'Le taux de 50 DA est une proposition PLF 2027 effective depuis 2027-01-01. ' +
        'Configurer un taux explicite (0 = non soumis) ou fournir un taux approuve avec reference.',
      stayDate,
      proposalRateMinorPerAdultNight: 5_000,
      proposalEffectiveFrom: DZ_TOURIST_TAX_ZERO_STARS_PROPOSED_EFFECTIVE_FROM,
    };
  }

  const applicable = DZ_TOURIST_TAX_RATE_TABLE.find(
    (row) =>
      row.stars === stars &&
      row.status === 'IN_FORCE' &&
      row.effectiveFrom <= stayDate &&
      (row.effectiveTo === null || stayDate <= row.effectiveTo)
  );

  if (!applicable) {
    return {
      ok: false,
      stars,
      reason: 'NO_RATE_FOR_STAY_DATE',
      message:
        `AUCUN_TAUX_APPLICABLE: pas de ligne du barème IN_FORCE pour ${stars} etoile(s) ` +
        `et une date de sejour ${stayDate} (effectivement au moins ${DZ_TOURIST_TAX_LEGAL_EFFECTIVE_FROM}).`,
      stayDate,
      proposalRateMinorPerAdultNight: null,
      proposalEffectiveFrom: null,
    };
  }

  return {
    ok: true,
    stars,
    rateMinorPerAdultNight: applicable.rateMinorPerAdultNight,
    childRateMinorPerNight: applicable.childRateMinorPerNight,
    effectiveFrom: applicable.effectiveFrom,
    effectiveTo: applicable.effectiveTo,
    source: 'LEGAL_RATE',
    legalBasis: applicable.legalBasis,
    approvalReference: null,
  };
}

/**
 * Règles de calcul explicites de la taxe de séjour.
 *
 * - Les adultes sont soumis au taux adulte par défaut.
 * - Les enfants sont exonérés par défaut (childRateMinorPerNight = 0) ; un taux enfant
 *   explicite peut être configuré, avec un nombre d'enfants exonérés par âge/âge limite.
 * - Une réduction de famille appliquée au sous-total est explicite (pourcentage 0-100),
 *   et ne s'applique que si le nombre d'adultes atteint le seuil configuré.
 * - Les drapeaux de soumission/éligibilité (subjectToTax, guestEligibleForTax) provoquent
 *   un total de 0 avec une base d'exemption traçable. Aucun défaut implicite d'exemption.
 */
export interface TouristTaxCalculationInput {
  readonly adults: number;
  readonly children: number;
  readonly nights: number;
  readonly adultRateMinorPerNight: number;
  readonly childRateMinorPerNight?: number;
  readonly childrenUnderExemptionAge?: number;
  readonly familyReductionPercent?: number;
  readonly familyReductionAppliesWhenAdultsAtLeast?: number;
  readonly subjectToTax?: boolean;
  readonly guestEligibleForTax?: boolean;
  readonly exemptionReason?: string | null;
}

export interface TouristTaxBreakdown {
  readonly adults: number;
  readonly children: number;
  readonly nights: number;
  readonly exemptChildren: number;
  readonly taxableChildren: number;
  readonly adultMinor: number;
  readonly childMinor: number;
  readonly subtotalMinor: number;
  readonly familyReductionMinor: number;
  readonly totalMinor: number;
  readonly subjectToTax: boolean;
  readonly exemptionBasis: string | null;
  readonly familyReductionPercent: number;
  readonly familyReductionThresholdAdults: number;
}

function assertNonNegativeInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`INVALID_TOURIST_TAX_INPUT: ${label} doit etre un entier >= 0 (recu ${String(value)}).`);
  }
}

export function applyFamilyReductionMinor(subtotalMinor: number, percent: number): number {
  if (!Number.isInteger(subtotalMinor) || subtotalMinor < 0) {
    throw new Error(`INVALID_FAMILY_REDUCTION_BASE: sous-total invalide (${subtotalMinor}).`);
  }
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new Error(`INVALID_FAMILY_REDUCTION: pourcentage attendu entre 0 et 100 (recu ${String(percent)}).`);
  }
  if (percent === 0 || subtotalMinor === 0) return 0;
  return Math.min(subtotalMinor, Math.round((subtotalMinor * percent) / 100));
}

export function computeTouristTaxForStay(
  input: TouristTaxCalculationInput
): TouristTaxBreakdown {
  assertNonNegativeInteger(input.adults, 'nombre d adultes');
  assertNonNegativeInteger(input.children, 'nombre d enfants');
  assertNonNegativeInteger(input.nights, 'nombre de nuits');
  assertNonNegativeInteger(input.adultRateMinorPerNight, 'taux adulte par nuit');

  const childRate = input.childRateMinorPerNight ?? 0;
  assertNonNegativeInteger(childRate, 'taux enfant par nuit');

  const ageExemptChildren = Math.min(
    input.children,
    Math.max(0, Math.trunc(input.childrenUnderExemptionAge ?? 0))
  );
  // A zero child rate means every child is in a zero-rate category (exemption by default).
  const zeroRateExemptChildren = childRate === 0 ? input.children : 0;
  const exemptChildren = Math.min(input.children, Math.max(ageExemptChildren, zeroRateExemptChildren));
  const taxableChildren = input.children - exemptChildren;
  const familyReductionPercent = input.familyReductionPercent ?? 0;
  if (!Number.isInteger(familyReductionPercent) || familyReductionPercent < 0 || familyReductionPercent > 100) {
    throw new Error(`INVALID_FAMILY_REDUCTION: pourcentage attendu entre 0 et 100 (recu ${String(input.familyReductionPercent)}).`);
  }
  const familyReductionThresholdAdults = input.familyReductionAppliesWhenAdultsAtLeast ?? 2;
  if (!Number.isInteger(familyReductionThresholdAdults) || familyReductionThresholdAdults < 0) {
    throw new Error(
      `INVALID_FAMILY_REDUCTION_THRESHOLD: seuil attendu entier >= 0 (recu ${String(input.familyReductionAppliesWhenAdultsAtLeast)}).`
    );
  }

  const subjectToTax = input.subjectToTax !== false && input.guestEligibleForTax !== false;
  const exemptionBasis = subjectToTax
    ? null
    : input.exemptionReason?.trim() ||
      (input.guestEligibleForTax === false ? 'EXEMPTION_GUEST_NOT_ELIGIBLE' : 'EXEMPTION_EXPLICIT_FLAG');

  const adultMinor = input.adults * input.nights * input.adultRateMinorPerNight;
  const childMinor = taxableChildren * input.nights * childRate;
  const subtotalMinor = adultMinor + childMinor;
  const familyReductionMinor =
    subjectToTax && familyReductionPercent > 0 && input.adults >= familyReductionThresholdAdults
      ? applyFamilyReductionMinor(subtotalMinor, familyReductionPercent)
      : 0;

  return {
    adults: input.adults,
    children: input.children,
    nights: input.nights,
    exemptChildren,
    taxableChildren,
    adultMinor,
    childMinor,
    subtotalMinor,
    familyReductionMinor,
    totalMinor: subjectToTax ? Math.max(0, subtotalMinor - familyReductionMinor) : 0,
    subjectToTax,
    exemptionBasis,
    familyReductionPercent,
    familyReductionThresholdAdults,
  };
}

/**
 * Détermine si une nuitée est soumise à la taxe de séjour à partir des drapeaux
 * explicites du séjour. `isDayUse` désigne la journée définitive (hors nuitée).
 */
export function resolveTouristTaxSubjection(params: {
  readonly isDayUse?: boolean;
  readonly subjectToTax?: boolean | null;
  readonly guestEligibleForTax?: boolean | null;
  readonly nights: number;
}): { readonly subjectToTax: boolean; readonly exemptionBasis: string | null } {
  if (params.nights <= 0) {
    return { subjectToTax: false, exemptionBasis: 'EXEMPTION_NO_NIGHTS' };
  }
  if (params.isDayUse) {
    return { subjectToTax: false, exemptionBasis: 'EXEMPTION_DAY_USE' };
  }
  if (params.subjectToTax === false) {
    return { subjectToTax: false, exemptionBasis: 'EXEMPTION_EXPLICIT_FLAG' };
  }
  if (params.guestEligibleForTax === false) {
    return { subjectToTax: false, exemptionBasis: 'EXEMPTION_GUEST_NOT_ELIGIBLE' };
  }
  return { subjectToTax: true, exemptionBasis: null };
}

/**
 * Calcule la taxe de séjour d'un adulte et de nuits (API historique, sans enfants).
 * Conserve la compatibilité des appels existants : 0 enfant, taux enfant 0, aucune réduction.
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
  return computeTouristTaxForStay({
    adults,
    children: 0,
    nights,
    adultRateMinorPerNight: rateMinorPerAdultNight,
  }).totalMinor;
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
