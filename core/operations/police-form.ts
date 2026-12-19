/**
 * Module domaine pur — Fiche individuelle de police 24h (Algérie).
 * - Vérification stricte des champs obligatoires réglementaires.
 * - Génération PDF 1.4 déterministe A4 avec mise en évidence des champs manquants.
 * - Export CSV UTF-8 RFC-4180 protégé contre l'injection de formules tableur.
 */

import { buildMultipageAsciiPdfBuffer, paginateLines } from '../pdf/multipage-pdf.ts';

export type PoliceIdDocType = 'CNI' | 'PASSPORT' | 'PERMIS';

export type PoliceMandatoryFieldKey =
  | 'lastName'
  | 'firstName'
  | 'nationality'
  | 'birthDate'
  | 'birthPlace'
  | 'idDocType'
  | 'idDocNumber';

export interface PoliceGuestFields {
  readonly lastName: string;
  readonly firstName: string | null;
  readonly birthDate: string | null;
  readonly birthPlace: string | null;
  readonly nationality: string | null;
  readonly idDocType: PoliceIdDocType | null;
  readonly idDocNumber: string | null;
  readonly idIssueDate: string | null;
  readonly idIssuePlace: string | null;
  readonly fatherName: string | null;
  readonly motherName: string | null;
  readonly profession: string | null;
  readonly address: string | null;
  readonly comingFrom: string | null;
  readonly goingTo: string | null;
  readonly phone: string | null;
}

export interface PoliceCompletenessResult {
  readonly isComplete: boolean;
  readonly missingFields: readonly PoliceMandatoryFieldKey[];
  readonly missingLabels: readonly string[];
}

export interface PoliceRecord {
  readonly propertyId: number;
  readonly hotelName: string;
  readonly hotelWilaya: string;
  readonly hotelCity: string;
  readonly hotelAddress: string;
  readonly hotelRc: string;
  readonly reservationId: number;
  readonly confirmationNo: string;
  readonly status: string;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly roomNumber: string | null;
  readonly roomTypeCode: string;
  readonly adults: number;
  readonly children: number;
  readonly profileId: number;
  readonly occupantRole?: string;
  readonly guest: PoliceGuestFields;
  readonly missingFields: readonly PoliceMandatoryFieldKey[];
  readonly missingLabels: readonly string[];
  readonly isComplete: boolean;
}

export const POLICE_MANDATORY_LABELS: Record<PoliceMandatoryFieldKey, string> = {
  lastName: 'Nom',
  firstName: 'Prénom',
  nationality: 'Nationalité',
  birthDate: 'Date de naissance',
  birthPlace: 'Lieu de naissance',
  idDocType: "Type de pièce d'identité",
  idDocNumber: "Numéro de pièce d'identité",
};

const VALID_ID_DOC_TYPES = new Set<string>(['CNI', 'PASSPORT', 'PERMIS']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isNonEmpty(val: string | null | undefined): boolean {
  return typeof val === 'string' && val.trim().length > 0;
}

const MIN_BIRTH_YEAR = 1900;

/**
 * Date de naissance exploitable : format ISO réel (pas 2026-02-30), année
 * plausible et jamais dans le futur. Une fiche de police 24h ne doit pas être
 * déclarée complète avec une date impossible ou future.
 */
export function isValidPastBirthDate(value: string | null | undefined): boolean {
  if (!value || !ISO_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < MIN_BIRTH_YEAR) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return false;
  }
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return utc.getTime() < todayUtc;
}

/**
 * Évalue la complétude réglementaire d'une fiche de police 24h.
 */
export function evaluatePoliceCompleteness(guest: PoliceGuestFields): PoliceCompletenessResult {
  const missingFields: PoliceMandatoryFieldKey[] = [];

  if (!isNonEmpty(guest.lastName)) missingFields.push('lastName');
  if (!isNonEmpty(guest.firstName)) missingFields.push('firstName');
  if (!isNonEmpty(guest.nationality)) missingFields.push('nationality');
  if (!guest.birthDate || !isValidPastBirthDate(guest.birthDate)) missingFields.push('birthDate');
  if (!isNonEmpty(guest.birthPlace)) missingFields.push('birthPlace');
  if (!guest.idDocType || !VALID_ID_DOC_TYPES.has(guest.idDocType)) missingFields.push('idDocType');
  if (!isNonEmpty(guest.idDocNumber)) missingFields.push('idDocNumber');

  return {
    isComplete: missingFields.length === 0,
    missingFields,
    missingLabels: missingFields.map((key) => POLICE_MANDATORY_LABELS[key]),
  };
}

function escapePdfText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapLine(text: string, maxLen = 72): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const out: string[] = [];
  let line = '';
  for (const word of words) {
    if (!line) {
      line = word;
    } else if (line.length + 1 + word.length <= maxLen) {
      line = `${line} ${word}`;
    } else {
      out.push(line);
      line = word;
    }
  }
  if (line) out.push(line);
  return out;
}

function fieldValueOrMissing(value: string | null | undefined, isMissing: boolean): string {
  if (isNonEmpty(value)) return String(value).trim();
  return isMissing ? '[MANQUANT - OBLIGATOIRE]' : '-';
}

/**
 * Génère une fiche de police 24h imprimable au format PDF 1.4 A4.
 */
export function renderPoliceFormPdfBuffer(record: PoliceRecord): Buffer {
  const g = record.guest;
  const missingSet = new Set<PoliceMandatoryFieldKey>(record.missingFields);
  const hotelLocation = [record.hotelCity, record.hotelWilaya].filter(Boolean).join(' / ');

  const lines: string[] = [
    'REPUBLIQUE ALGERIENNE DEMOCRATIQUE ET POPULAIRE',
    'FICHE INDIVIDUELLE DE POLICE - REGISTRE HOTELIER 24H',
    '========================================================================',
    `Etablissement : ${record.hotelName}${hotelLocation ? ` (${hotelLocation})` : ''}`,
    `Adresse       : ${record.hotelAddress || '-'}${record.hotelRc ? ` | RC: ${record.hotelRc}` : ''}`,
    `Dossier       : ${record.confirmationNo} | Statut: ${record.status}`,
    `Chambre       : ${record.roomNumber ?? 'Non assignee'} (${record.roomTypeCode}) | Adultes: ${record.adults} | Enfants: ${record.children}`,
    `Sejour        : Arrivee ${record.arrivalDate} -> Depart ${record.departureDate}`,
    '------------------------------------------------------------------------',
  ];

  if (!record.isComplete) {
    lines.push('ALERTE CONFORMITE : CHAMPS OBLIGATOIRES MANQUANTS');
    lines.push(...wrapLine(`A completer : ${record.missingLabels.join(', ')}.`, 72));
    lines.push('------------------------------------------------------------------------');
  } else {
    lines.push('STATUT CONFORMITE : FICHE COMPLETE (PRETE POUR DECLARATION 24H)');
    lines.push('------------------------------------------------------------------------');
  }

  lines.push(
    `Nom                  : ${fieldValueOrMissing(g.lastName, missingSet.has('lastName'))}`,
    `Prenom               : ${fieldValueOrMissing(g.firstName, missingSet.has('firstName'))}`,
    `Date de naissance    : ${fieldValueOrMissing(g.birthDate, missingSet.has('birthDate'))}`,
    `Lieu de naissance    : ${fieldValueOrMissing(g.birthPlace, missingSet.has('birthPlace'))}`,
    `Nationalite          : ${fieldValueOrMissing(g.nationality, missingSet.has('nationality'))}`,
    `Filiation            : Pere: ${g.fatherName || '-'} | Mere: ${g.motherName || '-'}`,
    '------------------------------------------------------------------------',
    `Type piece identite  : ${fieldValueOrMissing(g.idDocType, missingSet.has('idDocType'))}`,
    `Numero piece         : ${fieldValueOrMissing(g.idDocNumber, missingSet.has('idDocNumber'))}`,
    `Delivree le / a      : ${g.idIssueDate || '-'} / ${g.idIssuePlace || '-'}`,
    '------------------------------------------------------------------------',
    `Profession           : ${g.profession || '-'}`,
    `Domicile habituel    : ${g.address || '-'}`,
    `Provenance           : ${g.comingFrom || '-'}`,
    `Destination          : ${g.goingTo || '-'}`,
    `Telephone            : ${g.phone || '-'}`,
    '------------------------------------------------------------------------',
    'Declaration certifiee exacte.',
    '',
    'Signature du client : ___________________   Visa Reception : ___________'
  );

  if (lines.length > 35) {
    return buildMultipageAsciiPdfBuffer(paginateLines(lines, 34));
  }

  const textOps = [
    'BT',
    '/F2 12 Tf',
    '42 796 Td',
    '(HELYS PMS - REGISTRE DE POLICE 24H) Tj',
    'ET',
    '0.20 0.25 0.33 RG 0.8 w 42 784 m 553 784 l S',
    'BT',
    '/F1 9.5 Tf',
    '42 764 Td',
    '14 TL',
    ...lines.map((line, idx) => `${idx === 0 ? '' : 'T* '}(${escapePdfText(line)}) Tj`),
    'ET',
  ].join('\n');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 6 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(textOps, 'utf8')} >>\nstream\n${textOps}\nendstream\nendobj\n`,
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n;]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

const POLICE_CSV_HEADERS = [
  'Confirmation',
  'Statut',
  'Chambre',
  'Arrivee',
  'Depart',
  'Nom',
  'Prenom',
  'Date_Naissance',
  'Lieu_Naissance',
  'Nationalite',
  'Type_Piece',
  'Numero_Piece',
  'Date_Delivrance',
  'Lieu_Delivrance',
  'Profession',
  'Provenance',
  'Destination',
  'Telephone',
  'Complet_Police',
  'Champs_Manquants',
] as const;

/**
 * Exporte une liste de fiches de police au format CSV UTF-8 (avec BOM pour Excel).
 */
export function renderPoliceRegisterCsv(records: readonly PoliceRecord[]): string {
  const rows: string[] = [POLICE_CSV_HEADERS.join(',')];
  for (const r of records) {
    const g = r.guest;
    rows.push(
      [
        r.confirmationNo,
        r.status,
        r.roomNumber ?? '',
        r.arrivalDate,
        r.departureDate,
        g.lastName,
        g.firstName ?? '',
        g.birthDate ?? '',
        g.birthPlace ?? '',
        g.nationality ?? '',
        g.idDocType ?? '',
        g.idDocNumber ?? '',
        g.idIssueDate ?? '',
        g.idIssuePlace ?? '',
        g.profession ?? '',
        g.comingFrom ?? '',
        g.goingTo ?? '',
        g.phone ?? '',
        r.isComplete ? 'OUI' : 'NON',
        r.missingLabels.join(' | '),
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}
