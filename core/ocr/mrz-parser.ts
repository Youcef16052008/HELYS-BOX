/**
 * Pure ICAO 9303 Machine Readable Zone (MRZ) parser for:
 * - TD3 Passport (2 lines × 44 chars)
 * - TD1 National ID / CNIBE Algérie (3 lines × 30 chars)
 */

export const ICAO_COUNTRY_MAP: Readonly<Record<string, string>> = {
  DZA: 'Algérienne',
  FRA: 'Française',
  TUN: 'Tunisienne',
  MAR: 'Marocaine',
  ESP: 'Espagnole',
  ITA: 'Italienne',
  DEU: 'Allemande',
  D: 'Allemande',
  GBR: 'Britannique',
  BEL: 'Belge',
  CHE: 'Suisse',
  CAN: 'Canadienne',
  USA: 'Américaine',
  TUR: 'Turque',
  EGY: 'Égyptienne',
  SAU: 'Saoudienne',
  ARE: 'Émiratie',
  QAT: 'Qatarienne',
  JOR: 'Jordanienne',
  LBN: 'Libanaise',
  LBY: 'Libyenne',
  MRT: 'Mauritanienne',
  CHN: 'Chinoise',
  RUS: 'Russe',
  PRT: 'Portugaise',
  NLD: 'Néerlandaise',
  SWE: 'Suédoise',
  SEN: 'Sénégalaise',
  MLI: 'Malienne',
  NER: 'Nigérienne',
};

export interface MrzParseResult {
  readonly format: 'TD3' | 'TD1';
  readonly idType: 'passport' | 'cin';
  readonly issuingCountry: string;
  readonly nationalityCode: string;
  readonly nationality: string;
  readonly isForeign: boolean;
  readonly lastName: string;
  readonly firstName: string;
  readonly idNumber: string;
  readonly birthDate: string;
  readonly expiryDate: string;
  readonly gender: 'm' | 'f' | '';
  readonly checks: {
    readonly docNumber: boolean;
    readonly birthDate: boolean;
    readonly expiryDate: boolean;
  };
  readonly checksumValid: boolean;
}

function isValidIsoYmd(iso: string): boolean {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function mrzCheckDigit(input: string): string {
  const weights = [7, 3, 1];
  const str = String(input || '').toUpperCase();
  let sum = 0;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    let val = 0;
    if (ch >= '0' && ch <= '9') val = ch.charCodeAt(0) - 48;
    else if (ch >= 'A' && ch <= 'Z') val = ch.charCodeAt(0) - 55;
    sum += val * weights[i % 3];
  }
  return String(sum % 10);
}

function mrzDateToIso(yymmdd: string, isExpiry = false): string {
  if (!/^\d{6}$/.test(yymmdd || '')) return '';
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  const dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return '';
  const nowYearShort = new Date().getFullYear() % 100;
  const yyyy = isExpiry
    ? yy <= 80
      ? 2000 + yy
      : 1900 + yy
    : yy > nowYearShort
      ? 1900 + yy
      : 2000 + yy;
  const iso = `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  return isValidIsoYmd(iso) ? iso : '';
}

function titleCaseName(raw: string): string {
  return String(raw || '')
    .replace(/<+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function parseMrzNames(nameField: string): { lastName: string; firstName: string } {
  const parts = String(nameField || '').split('<<');
  const lastName = titleCaseName(parts[0] || '');
  const firstName = titleCaseName(parts.slice(1).join(' '));
  return { lastName, firstName };
}

function cleanMrzLine(line: string): string {
  return String(line || '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9<]/g, '');
}

export function parseMrzText(rawText: string): MrzParseResult | null {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map(cleanMrzLine)
    .filter((l) => l.length >= 28 && /^[A-Z0-9<]+$/.test(l));

  if (!lines.length || !lines.some((l) => l.includes('<'))) return null;

  // TD3 Passport (2 consecutive lines of 42-44 chars, line1 starts with P)
  for (let i = 0; i < lines.length - 1; i += 1) {
    const l1 = lines[i];
    const l2 = lines[i + 1];
    if (l1.length >= 42 && l2.length >= 42 && l1.startsWith('P')) {
      const p1 = l1.padEnd(44, '<').slice(0, 44);
      const p2 = l2.padEnd(44, '<').slice(0, 44);
      const issuingCountry = p1.slice(2, 5).replace(/</g, '');
      const { lastName, firstName } = parseMrzNames(p1.slice(5, 44));
      const docNumberRaw = p2.slice(0, 9);
      const docNumberCheck = p2[9];
      const nationalityCode = p2.slice(10, 13).replace(/</g, '');
      const birthRaw = p2.slice(13, 19);
      const birthCheck = p2[19];
      const sexChar = p2[20];
      const expiryRaw = p2.slice(21, 27);
      const expiryCheck = p2[27];

      const checks = {
        docNumber: mrzCheckDigit(docNumberRaw) === docNumberCheck,
        birthDate: mrzCheckDigit(birthRaw) === birthCheck,
        expiryDate: mrzCheckDigit(expiryRaw) === expiryCheck,
      };

      const idNumber = docNumberRaw.replace(/</g, '');
      const nationality = ICAO_COUNTRY_MAP[nationalityCode] || nationalityCode || '';
      const gender: 'm' | 'f' | '' = sexChar === 'M' ? 'm' : sexChar === 'F' ? 'f' : '';

      return {
        format: 'TD3',
        idType: 'passport',
        issuingCountry,
        nationalityCode,
        nationality,
        isForeign: Boolean(nationalityCode && nationalityCode !== 'DZA'),
        lastName,
        firstName,
        idNumber,
        birthDate: mrzDateToIso(birthRaw, false),
        expiryDate: mrzDateToIso(expiryRaw, true),
        gender,
        checks,
        checksumValid: checks.docNumber && checks.birthDate && checks.expiryDate,
      };
    }
  }

  // TD1 National ID / CNIBE (3 consecutive lines of 28-32 chars)
  for (let i = 0; i <= lines.length - 3; i += 1) {
    const l1 = lines[i];
    const l2 = lines[i + 1];
    const l3 = lines[i + 2];
    if (
      l1.length >= 28 &&
      l1.length <= 32 &&
      l2.length >= 28 &&
      l2.length <= 32 &&
      l3.length >= 28 &&
      l3.length <= 32
    ) {
      const p1 = l1.padEnd(30, '<').slice(0, 30);
      const p2 = l2.padEnd(30, '<').slice(0, 30);
      const p3 = l3.padEnd(30, '<').slice(0, 30);
      if (!/^[IAC]/.test(p1[0])) continue;

      const issuingCountry = p1.slice(2, 5).replace(/</g, '');
      const docNumberRaw = p1.slice(5, 14);
      const docNumberCheck = p1[14];
      const birthRaw = p2.slice(0, 6);
      const birthCheck = p2[6];
      const sexChar = p2[7];
      const expiryRaw = p2.slice(8, 14);
      const expiryCheck = p2[14];
      const nationalityCode = p2.slice(15, 18).replace(/</g, '');
      const { lastName, firstName } = parseMrzNames(p3);

      const checks = {
        docNumber: mrzCheckDigit(docNumberRaw) === docNumberCheck,
        birthDate: mrzCheckDigit(birthRaw) === birthCheck,
        expiryDate: mrzCheckDigit(expiryRaw) === expiryCheck,
      };

      const idNumber = docNumberRaw.replace(/</g, '');
      const nationality = ICAO_COUNTRY_MAP[nationalityCode] || nationalityCode || '';
      const gender: 'm' | 'f' | '' = sexChar === 'M' ? 'm' : sexChar === 'F' ? 'f' : '';

      return {
        format: 'TD1',
        idType: 'cin',
        issuingCountry,
        nationalityCode,
        nationality,
        isForeign: Boolean(nationalityCode && nationalityCode !== 'DZA'),
        lastName,
        firstName,
        idNumber,
        birthDate: mrzDateToIso(birthRaw, false),
        expiryDate: mrzDateToIso(expiryRaw, true),
        gender,
        checks,
        checksumValid: checks.docNumber && checks.birthDate && checks.expiryDate,
      };
    }
  }

  return null;
}
