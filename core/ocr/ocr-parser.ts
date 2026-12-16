/**
 * Deterministic multilingual structured field parser over raw OCR text (FR / AR / EN).
 * Combines ICAO 9303 MRZ parsing with Algerian fiscal & identity document patterns.
 */

import { parseMrzText } from './mrz-parser.ts';
import {
  cleanText,
  normalizeArabicDigits,
  normalizeExpenseCategory,
  normalizeOcrDate,
  normalizeOcrResult,
  parseOcrAmount,
} from './ocr-normalizer.ts';
import type { NormalizedOcrResult, OcrLineItem } from './ocr-normalizer.ts';

export { parseMrzText, mrzCheckDigit, ICAO_COUNTRY_MAP } from './mrz-parser.ts';
export type { MrzParseResult } from './mrz-parser.ts';
export {
  cleanText,
  hasArabicText,
  normalizeArabicDigits,
  normalizeExpenseCategory,
  normalizeGender,
  normalizeIdType,
  normalizeMealPlan,
  normalizeOcrDate,
  normalizeOcrResult,
  normalizePaymentMethod,
  parseOcrAmount,
} from './ocr-normalizer.ts';
export type { NormalizedOcrFields, NormalizedOcrResult, OcrLineItem } from './ocr-normalizer.ts';

function detectLanguagesFromText(text: string): string[] {
  const s = String(text || '');
  const langs: string[] = [];
  const arChars = s.match(/[\u0600-\u06FF]/g);
  if (arChars && arChars.length >= 3) langs.push('ar');
  if (
    /[éèêëàâäîïôöùûüçœ]/i.test(s) ||
    /\b(facture|montant|tva|ttc|client|adresse|bon de|reçu|république|ministère|date|total|espèce|chèque|virement)\b/i.test(
      s
    )
  ) {
    langs.push('fr');
  }
  if (
    /\b(invoice|receipt|subtotal|amount|due|bill to|voucher|passport|surname|given names|issued|expiry|total|tax)\b/i.test(
      s
    )
  ) {
    langs.push('en');
  }
  return langs.length ? langs : ['fr'];
}

function detectDocumentTypeFromText(text: string, docHint = 'auto'): string {
  const s = String(text || '');
  if (docHint && docHint !== 'auto') {
    if (docHint === 'identity' && /P<[A-Z]{3}|passeport|passport|جواز\s*سفر/i.test(s)) {
      return 'passport';
    }
    const map: Record<string, string> = {
      invoice: 'invoice',
      identity: 'id_card',
      company: 'company_doc',
      reservation: 'reservation_voucher',
      compliance: 'compliance_cert',
      stock: 'delivery_note',
      maintenance: 'maintenance_quote',
      hotel: 'company_doc',
    };
    if (map[docHint]) return map[docHint];
  }
  if (/P<[A-Z]{3}|passeport|passport|جواز\s*سفر/i.test(s)) return 'passport';
  if (/carte\s+nationale|identit[ée]|IDDZA|بطاقة\s+التعريف/i.test(s)) return 'id_card';
  if (/bon\s+de\s+livraison|\bBL\b|delivery\s+note|وصل\s+تسليم/i.test(s)) return 'delivery_note';
  if (/bon\s+de\s+commande|\bBC\b|purchase\s+order|سند\s+طلب/i.test(s)) return 'purchase_order';
  if (/r[ée]servation|voucher|check[- ]?in|check[- ]?out|حجز/i.test(s)) return 'reservation_voucher';
  if (/arr[êe]t[ée]|agr[ée]ment|protection\s+civile|d[ée]cret|شهادة\s+مطابقة/i.test(s))
    return 'compliance_cert';
  if (
    /registre\s+de\s+commerce|extrait\s+rc|السجل\s+التجاري/i.test(s) &&
    !/facture|invoice|total\s+ttc/i.test(s)
  ) {
    return 'company_doc';
  }
  if (/devis|r[ée]paration|maintenance|plomberie|صيانة/i.test(s)) return 'maintenance_quote';
  if (/facture|invoice|فاتورة|montant\s+ttc|total\s+ttc|tva|net\s+[àa]\s+payer/i.test(s))
    return 'invoice';
  if (/re[çc]u|ticket|receipt|وصل/i.test(s)) return 'receipt';
  return 'general';
}

function extractRegex(text: string, patterns: readonly RegExp[]): string {
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) return cleanText(m[1]);
  }
  return '';
}

function extractMoneyByLabels(normalizedText: string, labelPatterns: readonly string[]): number {
  for (const label of labelPatterns) {
    const re = new RegExp(
      `(?:${label})\\s*[:\\-–]?\\s*([\\d\\s.,\\u00A0]+)(?:\\s*(?:da|dzd|eur|usd|€|\\$|دج|د\\.ج))?`,
      'i'
    );
    const m = normalizedText.match(re);
    if (m && m[1]) {
      const val = parseOcrAmount(m[1]);
      if (val > 0) return val;
    }
  }
  return 0;
}

export function parseStructuredFieldsFromRawText(
  rawText: string,
  docHint = 'auto',
  confidence: 'high' | 'medium' | 'low' = 'medium'
): NormalizedOcrResult {
  const original = String(rawText || '').trim();
  const norm = normalizeArabicDigits(original);
  const lines = original
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const documentType = detectDocumentTypeFromText(norm, docHint);
  const detectedLanguages = detectLanguagesFromText(original);

  const currency = /€|\beur\b|euros?/i.test(norm)
    ? 'EUR'
    : /\$|\busd\b|dollars?/i.test(norm)
      ? 'USD'
      : 'DZD';

  const documentNumber = extractRegex(norm, [
    /(?:facture\s*(?:num[ée]ro|n[°o])|invoice\s*(?:no\.?|number|#)|bon\s+de\s+(?:commande|livraison)\s*(?:n[°o])?|فاتورة\s*رقم|وصل\s*رقم)[ \t]*[:.-]?[ \t]*((?=[A-Z0-9/_-]*\d)[A-Z0-9][A-Z0-9/_-]{2,28})/i,
    /(?:facture|invoice|re[çc]u|receipt|devis|فاتورة|وصل|سند)[ \t]*(?:n[°o]|num[ée]ro|#|رقم)[ \t]*[:.-]?[ \t]*((?=[A-Z0-9/_-]*\d)[A-Z0-9][A-Z0-9/_-]{2,28})/i,
    /(?:n[°o][ \t]*(?:de[ \t]*)?(?:facture|bon|commande|dossier|r[ée]f[ée]rence|arr[êe]t[ée]|certificat)|ref\.?|r[ée]f\.?)[ \t]*[:.-]?[ \t]*((?=[A-Z0-9/_-]*\d)[A-Z0-9][A-Z0-9/_-]{2,28})/i,
    /(?:رقم[ \t]*(?:الفاتورة|الوصل|الطلب|الشهادة|القرار))[ \t]*[:.-]?[ \t]*((?=[A-Z0-9/_-]*\d)[A-Z0-9][A-Z0-9/_-]{2,28})/i,
  ]);

  const normNoDecree = norm.replace(/d[ée]cret[^\n]{0,60}/gi, '');
  let date = '';
  const labeledDate = extractRegex(normNoDecree, [
    /(?:date[ \t]*(?:de[ \t]*facturation|d['’]émission|facture|document|du[ \t]*document)?|[ée]mis[ \t]*le|fait[ \t]*le|تاريخ(?:[ \t]*الفاتورة|[ \t]*الإصدار)?)[ \t]*[:.-]?[ \t]*(\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[ \t]+[\p{L}]+\.?[ \t]+\d{4})/iu,
  ]);
  if (labeledDate) date = normalizeOcrDate(labeledDate);
  if (!date) {
    const anyDate = normNoDecree.match(
      /\b(\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\b/
    );
    if (anyDate) date = normalizeOcrDate(anyDate[1]);
  }

  const expiryDateRaw = extractRegex(norm, [
    /(?:expir[ey]|valable[ \t]*jusqu['’]au|date[ \t]*d['’]expiration|تاريخ[ \t]*الانتهاء)[ \t]*[:.-]?[ \t]*(\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/i,
  ]);
  const expiryDate = normalizeOcrDate(expiryDateRaw);

  const normNoCapital = norm
    .split(/\r?\n/)
    .filter((line) => !/\bcapital\s*(?:social|de)\b/i.test(line))
    .join('\n');

  let totalTtc = extractMoneyByLabels(normNoCapital, [
    'montant\\s*de\\s*la\\s*facture',
    'montant\\s*facture',
    'net\\s*[àa]\\s*payer',
    'total\\s*t\\.?t\\.?c\\.?',
    'montant\\s*t\\.?t\\.?c\\.?',
    'total\\s*[àa]\\s*payer',
    'montant\\s*total\\s*(?:ttc)?',
    'grand\\s*total',
    'amount\\s*due',
    'total\\s*g[ée]n[ée]ral',
    'المبلغ\\s*الإجمالي',
    'الصافي\\s*للدفع',
    'المجموع\\s*الكل[يي]',
    'total\\s*(?:eur|da|dzd|€)?',
  ]);
  const totalHt = extractMoneyByLabels(normNoCapital, [
    'total\\s*h\\.?t\\.?',
    'montant\\s*h\\.?t\\.?',
    'sous[- ]?total',
    'subtotal',
    'المبلغ\\s*خارج\\s*الرسم',
  ]);
  const vatAmount = extractMoneyByLabels(normNoCapital, [
    'total\\s*tva',
    'montant\\s*tva',
    'tva\\s*(?:\\d+\\s*%)?',
    'vat\\s*(?:\\d+\\s*%)?',
    'الرسم\\s*على\\s*القيمة\\s*المضافة',
  ]);
  const stampDuty = extractMoneyByLabels(normNoCapital, [
    'timbre\\s*fiscal',
    'droit\\s*de\\s*timbre',
    'timbre',
    'حق\\s*الطابع',
  ]);

  if (
    !totalTtc &&
    ['invoice', 'receipt', 'purchase_order', 'delivery_note', 'maintenance_quote'].includes(
      documentType
    )
  ) {
    const matches = [
      ...normNoCapital.matchAll(
        /(\d{1,3}(?:[\s.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:da|dzd|eur|usd|€|\$|دج|د\.ج)/gi
      ),
    ];
    let best = 0;
    for (const m of matches) {
      const v = parseOcrAmount(m[1]);
      if (v > best) best = v;
    }
    if (best > 0) totalTtc = best;
  }
  if (!totalTtc && totalHt > 0) {
    totalTtc = Math.round((totalHt + vatAmount + stampDuty) * 100) / 100;
  }

  const email = extractRegex(norm, [/([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i]);
  const phone = extractRegex(norm, [
    /(?:t[ée]l(?:[ée]phone)?|phone|mob(?:ile)?|gsm|هاتف|نقال)[ \t]*[:.-]?[ \t]*(\+?[\d \t.-]{8,20})/i,
    /((?:\+213|00213|0[567234])[ \t]*(?:[\d \t.-]{7,14}))/,
  ])
    .replace(/[^\d+]+$/, '')
    .trim();
  const supplierNif = extractRegex(norm, [
    /(?:n\.?i\.?f\.?|num[ée]ro\s*d['’]identification\s*fiscale|الرقم\s*الجبائي|siret)[ \t]*[:.-]?[ \t]*([0-9][0-9A-Z \t.-]{7,23})/i,
  ]).replace(/[\s.]+/g, '');
  const supplierRc = extractRegex(norm, [
    /(?:\br\.?c\.?\b|registre\s*(?:du|de)\s*commerce|السجل\s*التجاري)[ \t]*[:.-]?[ \t]*((?=[A-Z0-9/ \t-]*\d{4})[A-Z0-9/ \t-]{6,26})/i,
  ]);
  const supplierNis = extractRegex(norm, [
    /(?:\bn\.?i\.?s\.?\b|الرقم\s*الإحصائي)[ \t]*[:.-]?[ \t]*([0-9 \t-]{8,22})/i,
  ]).replace(/\s+/g, '');
  const supplierAi = extractRegex(norm, [
    /(?:\ba\.?i\.?\b|art(?:icle)?\.?\s*d['’]imposition|المادة\s*الضريبية)[ \t]*[:.-]?[ \t]*([0-9 \t-]{6,20})/i,
  ]).replace(/\s+/g, '');

  const skipHeaderRe =
    /^(facture|invoice|re[çc]u|receipt|bon\s+de|devis|date|page|n[°o]|client|فاتورة|وصل|الجمهورية)$/i;
  let supplierName = extractRegex(original, [
    /(?:fournisseur|vendeur|[ée]metteur|raison\s*sociale|المورد|الشركة)[ \t]*[:.-]?[ \t]*([^\n]{3,80})/i,
  ]);
  if (!supplierName || /\bau\s+capital\s+de\b/i.test(supplierName)) {
    const candidate = lines.find(
      (l) =>
        l.length >= 4 &&
        l.length <= 75 &&
        !skipHeaderRe.test(l) &&
        !/^\d+$/.test(l) &&
        !/\bau\s+capital\s+de\b/i.test(l)
    );
    if (candidate) supplierName = candidate;
  }

  const clientName = extractRegex(original, [
    /(?:client|factur[ée]\s*[àa]|destinataire|bill\s*to|customer|الزبون|السيد)[ \t]*[:.-]?[ \t]*([^\n]{3,70})/i,
  ]);
  const address = extractRegex(original, [
    /(?:si[èe]ge\s*social|adresse|address|العنوان)[ \t]*[:.-]?[ \t]*([^\n]{5,110})/i,
  ]);

  const mrz = parseMrzText(norm);
  const lastName =
    mrz?.lastName ||
    extractRegex(original, [
      /(?:nom(?:\s*de\s*famille)?|surname|last\s*name|اللقب)\s*[:.-]?\s*([^\n]{2,45})/i,
    ]);
  const firstName =
    mrz?.firstName ||
    extractRegex(original, [
      /(?:pr[ée]nom|given\s*names?|first\s*name|الاسم)\s*[:.-]?\s*([^\n]{2,45})/i,
    ]);
  const fatherName = extractRegex(original, [
    /(?:p[èe]re|fils\s*de|ابن|اسم\s*الأب)\s*[:.-]?\s*([^\n]{2,40})/i,
  ]);
  const motherName = extractRegex(original, [
    /(?:m[èe]re|et\s*de|بنت|اسم\s*الأم)\s*[:.-]?\s*([^\n]{2,50})/i,
  ]);
  const birthDateRaw = extractRegex(norm, [
    /(?:n[ée](?:e)?\s*le|date\s*(?:de\s*)?naissance|date\s*of\s*birth|تاريخ\s*الميلاد)\s*[:.-]?\s*(\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/i,
  ]);
  const birthDate = mrz?.birthDate || normalizeOcrDate(birthDateRaw);
  const birthPlace = extractRegex(original, [
    /(?:lieu\s*de\s*naissance|place\s*of\s*birth|مكان\s*الميلاد)\s*[:.-]?\s*([^\n]{2,50})/i,
  ]);
  const nationality =
    mrz?.nationality ||
    extractRegex(original, [/(?:nationalit[ée]|nationality|الجنسية)\s*[:.-]?\s*([^\n]{2,40})/i]);
  const idNumber =
    mrz?.idNumber ||
    extractRegex(norm, [
      /(?:n[°o]\s*(?:cni|cin|passeport|pi[èe]ce|carte)|passport\s*no\.?|رقم\s*(?:البطاقة|الجواز))\s*[:.-]?\s*([A-Z0-9-]{5,24})/i,
    ]);

  const items: OcrLineItem[] = [];
  const skipLineRe =
    /(total|sous[- ]?total|subtotal|tva|vat|timbre|net\s*[àa]\s*payer|remise|acompte|solde|المجموع|الإجمالي|الرسم)/i;
  for (const line of lines) {
    if (skipLineRe.test(line)) continue;
    const lineNorm = normalizeArabicDigits(line);
    const m = lineNorm.match(
      /^(.{4,75}?)\s+(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:x|\*|kg|l|u|pcs|unit[ée]s?)?\s+(\d{1,3}(?:[\s.,]\d{3})*(?:[.,]\d{1,2})?)\s*(?:da|dzd|eur|usd|€|\$|دج)?$/i
    );
    if (m) {
      const desc = cleanText(m[1]);
      const qty = parseOcrAmount(m[2]) || 1;
      const total = parseOcrAmount(m[3]);
      if (desc && total > 0 && total <= (totalTtc || Infinity) * 1.1) {
        items.push({
          description: desc,
          qty,
          unit: '',
          unitPrice: qty > 0 ? Math.round((total / qty) * 100) / 100 : total,
          total,
        });
      }
    }
  }

  const paymentMethod = /carte|cib|edahabia|cb|visa|mastercard|tpe|بطاقة/i.test(norm)
    ? 'card'
    : /virement|rib|iban|ccp|transfer|تحويل/i.test(norm)
      ? 'transfer'
      : /ch[èe]que|cheque|شيك/i.test(norm)
        ? 'cheque'
        : 'cash';

  const expenseCategory = normalizeExpenseCategory('', norm);
  const summaryParts = [
    supplierName || (documentType === 'invoice' ? 'Facture' : 'Document'),
    documentNumber ? `N° ${documentNumber}` : '',
    totalTtc > 0 ? `${totalTtc} ${currency}` : '',
  ].filter(Boolean);

  return normalizeOcrResult({
    documentType,
    detectedLanguages,
    confidence,
    summary: summaryParts.join(' · ') || lines[0] || '',
    rawText: original,
    fields: {
      documentNumber,
      date,
      supplierName,
      supplierAddress: address,
      supplierPhone: phone,
      supplierEmail: email,
      supplierNif,
      supplierRc,
      supplierNis,
      supplierAi,
      clientName,
      totalTtc,
      totalHt,
      vatAmount,
      stampDuty,
      currency,
      paymentMethod,
      expenseCategory,
      items: items.slice(0, 20),
      lastName,
      firstName,
      fatherName,
      motherName,
      gender: mrz?.gender || '',
      birthDate,
      birthPlace,
      nationality,
      idType:
        mrz?.idType ||
        (documentType === 'passport' ? 'passport' : documentType === 'id_card' ? 'cin' : ''),
      idNumber,
      address,
      phone,
      email,
      companyName: ['company_doc', 'invoice'].includes(documentType) ? supplierName : '',
      expiryDate: mrz?.expiryDate || expiryDate,
      notes: '',
    },
  });
}
