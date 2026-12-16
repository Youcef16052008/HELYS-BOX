/**
 * Pure multilingual OCR normalization utilities (FR / AR / EN).
 * Handles Arabic-Indic & Persian digits, date formats, currencies, and normalized result payloads.
 */

export interface OcrLineItem {
  description: string;
  qty: number;
  unit: string;
  unitPrice: number;
  total: number;
}

export interface NormalizedOcrFields {
  documentNumber: string;
  date: string;
  dueDate: string;
  supplierName: string;
  supplierAddress: string;
  supplierPhone: string;
  supplierEmail: string;
  supplierNif: string;
  supplierRc: string;
  supplierNis: string;
  supplierAi: string;
  clientName: string;
  totalTtc: number;
  totalHt: number;
  vatAmount: number;
  stampDuty: number;
  currency: string;
  paymentMethod: string;
  expenseCategory: string;
  items: OcrLineItem[];
  lastName: string;
  firstName: string;
  fatherName: string;
  motherName: string;
  gender: string;
  birthDate: string;
  birthPlace: string;
  nationality: string;
  idType: string;
  idNumber: string;
  idIssueDate: string;
  idIssuePlace: string;
  profession: string;
  address: string;
  city: string;
  country: string;
  phone: string;
  email: string;
  companyName: string;
  companyNameAr: string;
  addressAr: string;
  contactName: string;
  paymentTerms: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  rate: number;
  mealPlan: string;
  bookingSource: string;
  authority: string;
  expiryDate: string;
  roomNumber: string;
  maintenanceCategory: string;
  maintenancePriority: string;
  notes: string;
}

export interface NormalizedOcrResult {
  documentType: string;
  detectedLanguages: string[];
  confidence: 'high' | 'medium' | 'low';
  summary: string;
  rawText: string;
  fields: NormalizedOcrFields;
}

const ARABIC_INDIC_MAP: Readonly<Record<string, string>> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

const MONTH_NAME_MAP: Readonly<Record<string, number>> = {
  janvier: 1,
  janv: 1,
  jan: 1,
  fevrier: 2,
  février: 2,
  fev: 2,
  fév: 2,
  feb: 2,
  mars: 3,
  mar: 3,
  avril: 4,
  avr: 4,
  apr: 4,
  april: 4,
  mai: 5,
  may: 5,
  juin: 6,
  jun: 6,
  june: 6,
  juillet: 7,
  juil: 7,
  jul: 7,
  july: 7,
  aout: 8,
  août: 8,
  aug: 8,
  august: 8,
  septembre: 9,
  sept: 9,
  sep: 9,
  september: 9,
  octobre: 10,
  oct: 10,
  october: 10,
  novembre: 11,
  nov: 11,
  november: 11,
  decembre: 12,
  décembre: 12,
  dec: 12,
  déc: 12,
  december: 12,
  january: 1,
  february: 2,
  march: 3,
  جانفي: 1,
  يناير: 1,
  فيفري: 2,
  فبراير: 2,
  مارس: 3,
  آذار: 3,
  أفريل: 4,
  افريل: 4,
  أبريل: 4,
  ابريل: 4,
  نيسان: 4,
  ماي: 5,
  مايو: 5,
  أيار: 5,
  جوان: 6,
  يونيو: 6,
  حزيران: 6,
  جويلية: 7,
  يوليو: 7,
  تموز: 7,
  أوت: 8,
  اوت: 8,
  أغسطس: 8,
  اغسطس: 8,
  آب: 8,
  سبتمبر: 9,
  أيلول: 9,
  أكتوبر: 10,
  اكتوبر: 10,
  تشرين1: 10,
  نوفمبر: 11,
  ديسمبر: 12,
};

export function normalizeArabicDigits(value: unknown): string {
  if (value == null) return '';
  return String(value).replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_MAP[ch] || ch);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidIsoDateParts(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

export function normalizeOcrDate(raw: unknown): string {
  const s = normalizeArabicDigits(raw).trim();
  if (!s) return '';

  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (isValidIsoDateParts(y, mo, d)) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);
    if (isValidIsoDateParts(y, mo, d)) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  m = s.match(/(\d{1,2})\s+([\p{L}]+)\.?\s+(\d{4})/u);
  if (m) {
    const d = Number(m[1]);
    const mo = MONTH_NAME_MAP[m[2].toLowerCase()];
    const y = Number(m[3]);
    if (mo && isValidIsoDateParts(y, mo, d)) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  m = s.match(/([\p{L}]+)\.?\s+(\d{1,2}),?\s+(\d{4})/u);
  if (m) {
    const mo = MONTH_NAME_MAP[m[1].toLowerCase()];
    const d = Number(m[2]);
    const y = Number(m[3]);
    if (mo && isValidIsoDateParts(y, mo, d)) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  return '';
}

export function parseOcrAmount(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : 0;
  }
  const s = normalizeArabicDigits(value)
    .replace(/[\u00A0\u202F\s]/g, '')
    .replace(/(dzd|da|eur|usd|€|\$|دج|د\.ج)/gi, '')
    .replace(/[^\d.,-]/g, '');
  if (!s) return 0;

  let normalized = s;
  const hasComma = normalized.includes(',');
  const hasDot = normalized.includes('.');

  if (hasComma && hasDot) {
    if (normalized.lastIndexOf(',') > normalized.lastIndexOf('.')) {
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = normalized.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = normalized.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      normalized = `${parts[0]}.${parts[1]}`;
    } else {
      normalized = normalized.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = normalized.split('.');
    if (parts.length > 2) {
      normalized = normalized.replace(/\./g, '');
    }
  }

  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

export function cleanText(v: unknown): string {
  return String(v ?? '').trim();
}

export function normalizePaymentMethod(raw: unknown): 'cash' | 'card' | 'transfer' | 'cheque' {
  const s = cleanText(raw).toLowerCase();
  if (/esp[èe]ce|cash|نقد|liquide/.test(s)) return 'cash';
  if (/carte|card|cib|edahabia|tpe|بطاقة/.test(s)) return 'card';
  if (/virement|transfer|ccp|rip|rib|تحويل/.test(s)) return 'transfer';
  if (/ch[èe]que|cheque|check|شيك|صك/.test(s)) return 'cheque';
  return 'cash';
}

export function normalizeExpenseCategory(raw: unknown, rawText = ''): string {
  const s = `${cleanText(raw)} ${cleanText(rawText)}`.toLowerCase();
  if (/food|aliment|boucher|boulanger|caf[ée]|restaurant|légume|viande|boisson|غذاء|مطبخ|مواد غذائية|مطعم/.test(s))
    return 'food';
  if (/maint|répar|plomb|électr|clim|peintur|quincaill|صيانة|إصلاح|سباكة/.test(s)) return 'maint';
  if (/util|sonelgaz|seaal|ade|internet|alg[ée]rie t[ée]l[ée]com|eau|gaz|[ée]lectricit|ماء|كهرباء|غاز|إنترنت/.test(s))
    return 'util';
  if (/salair|paie|salary|أجر|راتب/.test(s)) return 'salary';
  if (/supply|fournitur|linge|savon|papier|nettoyage|produit|مستلزمات|تنظيف|مكتبية/.test(s)) return 'supply';
  return 'other';
}

export function normalizeIdType(raw: unknown): 'passport' | 'cin' | 'other' {
  const s = cleanText(raw).toLowerCase();
  if (/pass|جواز/.test(s)) return 'passport';
  if (/cin|cni|identit|وطنية|تعريف/.test(s)) return 'cin';
  return 'other';
}

export function normalizeGender(raw: unknown): 'm' | 'f' | '' {
  const s = cleanText(raw).toLowerCase();
  if (/^(m|h|male|homme|masculin|ذكر)$/.test(s)) return 'm';
  if (/^(f|female|femme|f[ée]minin|أنثى)$/.test(s)) return 'f';
  return '';
}

export function normalizeMealPlan(raw: unknown): string {
  const s = cleanText(raw).toLowerCase();
  if (/fb|pension compl[èe]te|full board|إقامة كاملة/.test(s)) return 'fb';
  if (/hb|demi[- ]?pension|half board|نصف إقامة/.test(s)) return 'hb';
  if (/bb|petit[- ]?d[ée]j|breakfast|فطور/.test(s)) return 'bb';
  if (/ro|chambre seule|room only|غرفة فقط/.test(s)) return 'ro';
  return '';
}

export function hasArabicText(text: unknown): boolean {
  return /[\u0600-\u06FF]/.test(String(text || ''));
}

export function normalizeOcrResult(payload: Record<string, unknown>): NormalizedOcrResult {
  const src = ((payload?.result as Record<string, unknown> | undefined) || payload || {}) as Record<string, unknown>;
  const f = ((src.fields as Record<string, unknown> | undefined) || {}) as Record<string, unknown>;
  const rawItems = Array.isArray(f.items) ? f.items : [];
  const items: OcrLineItem[] = rawItems
    .map((it) => {
      const item = (it || {}) as Record<string, unknown>;
      return {
        description: cleanText(item.description),
        qty: parseOcrAmount(item.qty) || 1,
        unit: cleanText(item.unit),
        unitPrice: parseOcrAmount(item.unitPrice),
        total: parseOcrAmount(item.total),
      };
    })
    .filter((it) => it.description || it.total > 0);

  const totalTtc = parseOcrAmount(f.totalTtc);
  const totalHt = parseOcrAmount(f.totalHt);
  const vatAmount = parseOcrAmount(f.vatAmount);
  const stampDuty = parseOcrAmount(f.stampDuty);
  const computedTotal =
    totalTtc || (totalHt > 0 ? Math.round((totalHt + vatAmount + stampDuty) * 100) / 100 : 0);

  const rawConf = cleanText(src.confidence);
  const confidence: 'high' | 'medium' | 'low' =
    rawConf === 'high' || rawConf === 'medium' || rawConf === 'low' ? rawConf : 'medium';

  const detectedLanguages =
    Array.isArray(src.detectedLanguages) && src.detectedLanguages.length
      ? src.detectedLanguages.map((l) => cleanText(l).toLowerCase()).filter(Boolean)
      : ['fr'];

  return {
    documentType: cleanText(src.documentType) || 'general',
    detectedLanguages,
    confidence,
    summary: cleanText(src.summary),
    rawText: String(src.rawText || '').trim(),
    fields: {
      documentNumber: cleanText(f.documentNumber),
      date: normalizeOcrDate(f.date),
      dueDate: normalizeOcrDate(f.dueDate),
      supplierName: cleanText(f.supplierName),
      supplierAddress: cleanText(f.supplierAddress),
      supplierPhone: cleanText(f.supplierPhone),
      supplierEmail: cleanText(f.supplierEmail),
      supplierNif: normalizeArabicDigits(cleanText(f.supplierNif)),
      supplierRc: normalizeArabicDigits(cleanText(f.supplierRc)),
      supplierNis: normalizeArabicDigits(cleanText(f.supplierNis)),
      supplierAi: normalizeArabicDigits(cleanText(f.supplierAi)),
      clientName: cleanText(f.clientName),
      totalTtc: computedTotal,
      totalHt,
      vatAmount,
      stampDuty,
      currency: cleanText(f.currency) || 'DZD',
      paymentMethod: cleanText(f.paymentMethod),
      expenseCategory: cleanText(f.expenseCategory),
      items,
      lastName: cleanText(f.lastName),
      firstName: cleanText(f.firstName),
      fatherName: cleanText(f.fatherName),
      motherName: cleanText(f.motherName),
      gender: normalizeGender(f.gender),
      birthDate: normalizeOcrDate(f.birthDate),
      birthPlace: cleanText(f.birthPlace),
      nationality: cleanText(f.nationality),
      idType: cleanText(f.idType) ? normalizeIdType(f.idType) : '',
      idNumber: normalizeArabicDigits(cleanText(f.idNumber)),
      idIssueDate: normalizeOcrDate(f.idIssueDate),
      idIssuePlace: cleanText(f.idIssuePlace),
      profession: cleanText(f.profession),
      address: cleanText(f.address),
      city: cleanText(f.city),
      country: cleanText(f.country),
      phone: normalizeArabicDigits(cleanText(f.phone)),
      email: cleanText(f.email),
      companyName: cleanText(f.companyName),
      companyNameAr: cleanText(f.companyNameAr),
      addressAr: cleanText(f.addressAr),
      contactName: cleanText(f.contactName),
      paymentTerms: cleanText(f.paymentTerms),
      checkIn: normalizeOcrDate(f.checkIn),
      checkOut: normalizeOcrDate(f.checkOut),
      adults: parseOcrAmount(f.adults),
      children: parseOcrAmount(f.children),
      rate: parseOcrAmount(f.rate),
      mealPlan: normalizeMealPlan(f.mealPlan),
      bookingSource: cleanText(f.bookingSource),
      authority: cleanText(f.authority),
      expiryDate: normalizeOcrDate(f.expiryDate),
      roomNumber: normalizeArabicDigits(cleanText(f.roomNumber)),
      maintenanceCategory: cleanText(f.maintenanceCategory),
      maintenancePriority: cleanText(f.maintenancePriority),
      notes: cleanText(f.notes),
    },
  };
}
