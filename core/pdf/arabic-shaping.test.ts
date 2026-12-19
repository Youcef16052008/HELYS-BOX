import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { shapeArabicForPdf } from './arabic-shaping.ts';
import { renderInvoicePdfUnicode } from './unicode-pdf.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

test('tahoma.ttf proprietary font is removed and DejaVuSans.ttf is present', () => {
  assert.equal(existsSync(join(__dirname, 'fonts', 'tahoma.ttf')), false);
  assert.equal(existsSync(join(__dirname, 'fonts', 'DejaVuSans.ttf')), true);
});

test('shapeArabicForPdf converts Arabic letters to connected Presentation Forms-B and reverses visually', () => {
  const shaped = shapeArabicForPdf('محمد بن علي');
  assert.ok(shaped.length > 0);
  // Presentation Forms-B glyphs must be used instead of raw detached codepoints
  assert.match(shaped, /[\uFE70-\uFEFC]/);
  // Visual reversal puts the last word ("علي") before the first word ("محمد") for LTR drawText
  assert.ok(shaped.indexOf('\uFEF2') < shaped.indexOf('\uFEE3'));
});

test('shapeArabicForPdf keeps French accented text and numbers in natural LTR order', () => {
  const mixed = shapeArabicForPdf('Hôtel Étoile — محمد بن علي — 12345 DA');
  assert.ok(mixed.startsWith('Hôtel Étoile — '));
  assert.ok(mixed.endsWith(' — 12345 DA'));
});

test('renderInvoicePdfUnicode produces a valid multi-page PDF with DejaVuSans.ttf and Arabic + French text', async () => {
  const lines = Array.from({ length: 45 }, (_, i) => ({
    date: '2026-12-19',
    code: 'ROOM',
    label: `Nuitée Chambre ${100 + i} — Hôtel Étoile`,
    quantity: 1,
    amountMinor: 1000000,
  }));

  const pdfBytes = await renderInvoicePdfUnicode({
    hotelName: 'Hôtel Étoile — Réception',
    invoiceNo: 'FAC-2026-0001',
    docType: 'INV',
    businessDate: '2026-12-19',
    confirmationNo: 'RES-001',
    windowNo: 1,
    payerName: 'محمد بن علي',
    payerTaxId: null,
    currencyCode: 'DZD',
    lines,
    totalChargesMinor: 45000000,
    totalPaymentsMinor: 45000000,
    balanceMinor: 0,
  });

  const doc = await PDFDocument.load(pdfBytes);
  assert.ok(doc.getPageCount() >= 2, `expected >= 2 pages, got ${doc.getPageCount()}`);
});
