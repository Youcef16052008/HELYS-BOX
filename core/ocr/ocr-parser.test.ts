import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasArabicText,
  mrzCheckDigit,
  normalizeArabicDigits,
  normalizeOcrDate,
  parseMrzText,
  parseOcrAmount,
  parseStructuredFieldsFromRawText,
} from './ocr-parser.ts';

test('normalizeArabicDigits converts Arabic-Indic and Persian digits', () => {
  assert.equal(normalizeArabicDigits('٢٠٢٦/٠٤/١٥ - ١٤٥٠٠ دج'), '2026/04/15 - 14500 دج');
  assert.equal(normalizeArabicDigits('۰۱۲۳۴۵۶۷۸۹'), '0123456789');
  assert.equal(hasArabicText('شركة صحارى'), true);
  assert.equal(hasArabicText('EURL SAHARA'), false);
});

test('normalizeOcrDate handles ISO, DD/MM/YYYY, French, English, and Arabic month names', () => {
  assert.equal(normalizeOcrDate('2026-03-14'), '2026-03-14');
  assert.equal(normalizeOcrDate('14/03/2026'), '2026-03-14');
  assert.equal(normalizeOcrDate('١٥/٠٨/٢٠٢٦'), '2026-08-15');
  assert.equal(normalizeOcrDate('5 mars 2026'), '2026-03-05');
  assert.equal(normalizeOcrDate('12 جويلية 2025'), '2025-07-12');
  assert.equal(normalizeOcrDate('October 7, 2026'), '2026-10-07');
  assert.equal(normalizeOcrDate('31/02/2026'), '');
  assert.equal(normalizeOcrDate('not a date'), '');
});

test('parseOcrAmount handles French, English, and Arabic currencies and separators', () => {
  assert.equal(parseOcrAmount('45 200,00 DA'), 45200);
  assert.equal(parseOcrAmount('1,250.75 EUR'), 1250.75);
  assert.equal(parseOcrAmount('١٢٥٠٠ دج'), 12500);
  assert.equal(parseOcrAmount('1.234,56'), 1234.56);
  assert.equal(parseOcrAmount(8900), 8900);
  assert.equal(parseOcrAmount(''), 0);
});

test('parseStructuredFieldsFromRawText extracts French facture totals, dates, refs, and items', () => {
  const raw = [
    'IMPRIMERIE NATIONALE SERVICE CRIT-AIR',
    'FACTURE N° FAC-2026-88412',
    'Date: 19/02/2026',
    'Client: HOTEL EL BAHIA',
    'Certificat qualite air   2   3,11   6,22',
    'Total HT : 6,22 EUR',
    'TVA 20% : 1,24 EUR',
    'Total TTC : 7,46 EUR',
    'Mode de reglement: Carte bancaire',
  ].join('\n');

  const parsed = parseStructuredFieldsFromRawText(raw, 'invoice', 'high');
  assert.equal(parsed.documentType, 'invoice');
  assert.equal(parsed.fields.documentNumber, 'FAC-2026-88412');
  assert.equal(parsed.fields.date, '2026-02-19');
  assert.equal(parsed.fields.totalHt, 6.22);
  assert.equal(parsed.fields.vatAmount, 1.24);
  assert.equal(parsed.fields.totalTtc, 7.46);
  assert.equal(parsed.fields.currency, 'EUR');
  assert.equal(parsed.fields.paymentMethod, 'card');
  assert.ok(parsed.detectedLanguages.includes('fr'));
});

test('parseStructuredFieldsFromRawText extracts Arabic/French Algerian bon fiscal IDs and Eastern Arabic digits', () => {
  const raw = [
    'شركة النور للتوريدات الفندقية',
    'فاتورة رقم: ٢٠٢٦-٠٥١',
    'التاريخ: ١٥/٠٤/٢٠٢٦',
    'RC: 16/00-0442211B21',
    'NIF: 002116044221199',
    'NIS: 002116044221100',
    'AI: 16044221188',
    'Tel: +213 551 22 33 44',
    'Email: contact@elnour-hotel.dz',
    'المبلغ الإجمالي TTC: ٣٥٠٠٠ دج',
  ].join('\n');

  const parsed = parseStructuredFieldsFromRawText(raw, 'auto', 'medium');
  assert.ok(parsed.detectedLanguages.includes('ar'));
  assert.equal(parsed.fields.date, '2026-04-15');
  assert.equal(parsed.fields.supplierRc, '16/00-0442211B21');
  assert.equal(parsed.fields.supplierNif, '002116044221199');
  assert.equal(parsed.fields.supplierNis, '002116044221100');
  assert.equal(parsed.fields.supplierAi, '16044221188');
  assert.equal(parsed.fields.supplierEmail, 'contact@elnour-hotel.dz');
  assert.equal(parsed.fields.totalTtc, 35000);
  assert.equal(parsed.fields.currency, 'DZD');
});

test('parseStructuredFieldsFromRawText parses Passport TD3 MRZ lines accurately', () => {
  const raw = [
    'PASSEPORT / PASSPORT',
    'P<DZABENALI<<YASMINE<<<<<<<<<<<<<<<<<<<<<<<<',
    '1234567890DZA9208145F3008142<<<<<<<<<<<<<<04',
  ].join('\n');

  const parsed = parseStructuredFieldsFromRawText(raw, 'identity', 'high');
  assert.equal(parsed.documentType, 'passport');
  assert.equal(parsed.fields.idType, 'passport');
  assert.equal(parsed.fields.lastName, 'Benali');
  assert.equal(parsed.fields.firstName, 'Yasmine');
  assert.equal(parsed.fields.idNumber, '123456789');
  assert.equal(parsed.fields.gender, 'f');
  assert.equal(parsed.fields.birthDate, '1992-08-14');
  assert.equal(parsed.fields.expiryDate, '2030-08-14');
});

test('parseMrzText parses Algerian CNIBE TD1 (3 lines × 30 chars) and validates check digits', () => {
  const docNo = '109880512';
  const dob = '880512';
  const exp = '310610';
  const l1 = `IDDZA${docNo}${mrzCheckDigit(docNo)}<<<<<<<<<<<<<<<`;
  const l2 = `${dob}${mrzCheckDigit(dob)}M${exp}${mrzCheckDigit(exp)}DZA<<<<<<<<<<<0`;
  const l3 = 'BENMANSOUR<<KARIM<<<<<<<<<<<<<';

  const mrz = parseMrzText([l1, l2, l3].join('\n'));
  assert.ok(mrz);
  assert.equal(mrz.format, 'TD1');
  assert.equal(mrz.idType, 'cin');
  assert.equal(mrz.issuingCountry, 'DZA');
  assert.equal(mrz.nationality, 'Algérienne');
  assert.equal(mrz.isForeign, false);
  assert.equal(mrz.lastName, 'Benmansour');
  assert.equal(mrz.firstName, 'Karim');
  assert.equal(mrz.idNumber, '109880512');
  assert.equal(mrz.birthDate, '1988-05-12');
  assert.equal(mrz.expiryDate, '2031-06-10');
  assert.equal(mrz.checksumValid, true);
});

test('parseStructuredFieldsFromRawText accurately parses Crit-Air facture without mistaking share capital or decree date', () => {
  const raw = [
    "Service de délivrance des certificats qualité de l'air",
    "Imprimerie nationale S.A. - Opérateur de services en application du décret n° 2016-858 du 29 juin 2016",
    "Société Anonyme au capital de 213 495 000 € - Siège social : 104 avenue du président KENNEDY 75016 PARIS",
    "SIREN : 352.973.622 RCS PARIS - SIRET : 352.973.622.00181",
    "FACTURE",
    "Facture numéro : 221903",
    "Date : 29/12/2022",
    "N° dossier : 22 3614",
    "Montant de la facture : 4,51 €",
    "Tél. 0 800 97 00 33 (service & appel gratuits) - Courriel : contact@certificat-air.gouv.fr",
  ].join('\n');

  const parsed = parseStructuredFieldsFromRawText(raw, 'invoice', 'high');
  assert.equal(parsed.fields.documentNumber, '221903');
  assert.equal(parsed.fields.date, '2022-12-29');
  assert.equal(parsed.fields.totalTtc, 4.51);
  assert.equal(parsed.fields.currency, 'EUR');
  assert.equal(parsed.fields.supplierPhone, '0 800 97 00 33');
  assert.equal(parsed.fields.supplierEmail, 'contact@certificat-air.gouv.fr');
  assert.ok(!parsed.fields.supplierName.includes('capital'));
  assert.equal(parsed.detectedLanguages.includes('ar'), false);
});
