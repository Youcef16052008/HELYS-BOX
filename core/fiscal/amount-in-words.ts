/**
 * Conversion déterministe d'un montant en centimes (DZD) en toutes lettres (français),
 * conforme aux exigences de facturation DGI Algérie (Décret exécutif n° 05-468).
 */

const UNITS = [
  'zéro',
  'un',
  'deux',
  'trois',
  'quatre',
  'cinq',
  'six',
  'sept',
  'huit',
  'neuf',
  'dix',
  'onze',
  'douze',
  'treize',
  'quatorze',
  'quinze',
  'seize',
  'dix-sept',
  'dix-huit',
  'dix-neuf',
] as const;

const TENS = [
  '',
  'dix',
  'vingt',
  'trente',
  'quarante',
  'cinquante',
  'soixante',
  'soixante',
  'quatre-vingt',
  'quatre-vingt',
] as const;

function underHundredToWords(n: number, isFinal: boolean): string {
  if (n < 20) return UNITS[n];

  const ten = Math.floor(n / 10);
  const unit = n % 10;

  if (ten === 7 || ten === 9) {
    const teen = 10 + unit;
    if (ten === 7 && unit === 1) {
      return 'soixante et onze';
    }
    return `${TENS[ten]}-${UNITS[teen]}`;
  }

  if (ten === 8) {
    if (unit === 0) return isFinal ? 'quatre-vingts' : 'quatre-vingt';
    return `quatre-vingt-${UNITS[unit]}`;
  }

  if (unit === 0) return TENS[ten];
  if (unit === 1) return `${TENS[ten]} et un`;
  return `${TENS[ten]}-${UNITS[unit]}`;
}

function underThousandToWords(n: number, isFinal: boolean): string {
  if (n < 100) return underHundredToWords(n, isFinal);

  const hundreds = Math.floor(n / 100);
  const remainder = n % 100;

  let head = '';
  if (hundreds === 1) {
    head = 'cent';
  } else if (remainder === 0 && isFinal) {
    head = `${UNITS[hundreds]} cents`;
  } else {
    head = `${UNITS[hundreds]} cent`;
  }

  if (remainder === 0) return head;
  return `${head} ${underHundredToWords(remainder, isFinal)}`;
}

/**
 * Convertit un entier non négatif (0 .. 999 999 999 999) en toutes lettres (français).
 */
export function integerToFrenchWords(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error(`INVALID_INTEGER_FOR_WORDS: valeur entière positive attendue (${n}).`);
  }
  if (n === 0) return 'zéro';
  if (n >= 1_000_000_000_000) {
    throw new Error(
      'AMOUNT_OUT_OF_SUPPORTED_RANGE: montant maximal 999 999 999 999 (les trillions ne sont pas supportés).'
    );
  }

  const parts: string[] = [];

  const billions = Math.floor(n / 1_000_000_000);
  const millions = Math.floor((n % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1_000);
  const remainder = n % 1_000;

  if (billions > 0) {
    // Devant "milliard", cent et vingt prennent la marque du pluriel (ex. deux cents milliards).
    const prefix = underThousandToWords(billions, true);
    parts.push(`${prefix} ${billions > 1 ? 'milliards' : 'milliard'}`);
  }

  if (millions > 0) {
    // Devant "million", cent et vingt prennent la marque du pluriel (ex. deux cents millions).
    const prefix = underThousandToWords(millions, true);
    parts.push(`${prefix} ${millions > 1 ? 'millions' : 'million'}`);
  }

  if (thousands > 0) {
    if (thousands === 1) {
      parts.push('mille');
    } else {
      // Devant "mille", cent et vingt restent invariables (ex. deux cent mille, quatre-vingt mille).
      parts.push(`${underThousandToWords(thousands, false)} mille`);
    }
  }

  if (remainder > 0) {
    parts.push(underThousandToWords(remainder, true));
  }

  return parts.join(' ');
}

function capitalizeFirst(text: string): string {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Formate un montant en centimes (minor units) en toutes lettres en dinars algériens.
 * Exemples :
 * - 0         -> "Zéro dinar algérien"
 * - 1250000   -> "Douze mille cinq cents dinars algériens"
 * - 1000050   -> "Dix mille dinars algériens et cinquante centimes"
 * - 2487550   -> "Vingt-quatre mille huit cent soixante-quinze dinars algériens et cinquante centimes"
 */
export function formatDzdAmountInWordsFr(amountMinor: number, currencyCode = 'DZD'): string {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error(`INVALID_AMOUNT_MINOR: montant en centimes invalide (${amountMinor}).`);
  }

  const isNegative = amountMinor < 0;
  const abs = Math.abs(amountMinor);
  const major = Math.floor(abs / 100);
  const minor = abs % 100;

  const isDzd = currencyCode.trim().toUpperCase() === 'DZD' || currencyCode.trim().toUpperCase() === 'DA';
  const unitSingular = isDzd ? 'dinar algérien' : currencyCode.trim().toUpperCase();
  const unitPlural = isDzd ? 'dinars algériens' : currencyCode.trim().toUpperCase();

  const majorWords = integerToFrenchWords(major);
  const exactMillionOrBillion = major >= 1_000_000 && major % 1_000_000 === 0;
  const majorLabel =
    major <= 1
      ? unitSingular
      : exactMillionOrBillion && isDzd
        ? `de ${unitPlural}`
        : unitPlural;

  let phrase = `${majorWords} ${majorLabel}`;
  if (minor > 0) {
    const minorWords = integerToFrenchWords(minor);
    const minorLabel = minor === 1 ? 'centime' : 'centimes';
    phrase += ` et ${minorWords} ${minorLabel}`;
  }

  if (isNegative) {
    phrase = `moins ${phrase}`;
  }

  return capitalizeFirst(phrase);
}

/**
 * Mention réglementaire complète DGI Algérie pour le pied de facture / avoir / reçu.
 */
export function formatInvoiceAmountInWordsMention(
  amountMinor: number,
  docType: 'INV' | 'CN' | 'REC' = 'INV',
  currencyCode = 'DZD'
): string {
  const words = formatDzdAmountInWordsFr(amountMinor, currencyCode);
  if (docType === 'CN') {
    return `Arrêté le présent avoir à la somme de : ${words}.`;
  }
  if (docType === 'REC') {
    return `Arrêté le présent reçu à la somme de : ${words}.`;
  }
  return `Arrêtée la présente facture à la somme de : ${words}.`;
}
