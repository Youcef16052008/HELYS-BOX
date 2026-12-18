import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scryptAsync = promisify(scrypt);
import { formatInvoiceAmountInWordsMention } from '../fiscal/amount-in-words.ts';
import { buildMultipageAsciiPdfBuffer, paginateLines } from '../pdf/multipage-pdf.ts';
import type {
  ChainedLedgerHashInput,
  InvoiceSnapshotPayload,
  RoutingRuleRecord,
  SecurityPolicyRecord,
  UserRole,
} from './types.ts';

const SCRYPT_PREFIX = 'scrypt$';
const SCRYPT_KEY_LEN = 32;

/**
 * Empreinte SHA-256 chaînée déterministe sur le grand livre REA.
 */
export function computeLedgerEntryHash(input: ChainedLedgerHashInput): string {
  if (!Number.isSafeInteger(input.chainSeq) || input.chainSeq < 1) {
    throw new Error('INVALID_CHAIN_SEQ: chainSeq doit etre un entier >= 1.');
  }
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor === 0) {
    throw new Error('INVALID_AMOUNT_MINOR: amountMinor doit etre un entier non nul en centimes.');
  }

  const canonical = JSON.stringify([
    'HELYS_LEDGER_V2',
    input.chainSeq,
    input.prevHash ?? 'GENESIS',
    input.businessDate,
    input.folioWindowId,
    input.transactionCodeId,
    input.agentUserId,
    input.counterpartyProfileId,
    input.entryType,
    input.amountMinor,
    input.quantity ?? 1,
    input.reference ?? null,
    input.reasonCode ?? null,
    input.parentEntryId ?? null,
  ]);

  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Hachage salé scrypt pour le PIN manager (jamais en clair).
 */
export function hashManagerPin(pin: string): string {
  const trimmed = pin.trim();
  if (trimmed.length < 4 || trimmed.length > 64) {
    throw new Error('INVALID_MANAGER_PIN: le secret doit contenir entre 4 et 64 caracteres.');
  }
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(trimmed, salt, SCRYPT_KEY_LEN).toString('hex');
  return `${SCRYPT_PREFIX}${salt}$${derived}`;
}

export function verifyManagerPin(pin: string | undefined | null, storedHash: string | null): boolean {
  if (!pin || !storedHash || !storedHash.startsWith(SCRYPT_PREFIX)) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const actual = scryptSync(pin.trim(), salt, SCRYPT_KEY_LEN);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export async function verifyManagerPinAsync(
  pin: string | undefined | null,
  storedHash: string | null
): Promise<boolean> {
  if (!pin || !storedHash || !storedHash.startsWith(SCRYPT_PREFIX)) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const actual = (await scryptAsync(pin.trim(), salt, SCRYPT_KEY_LEN)) as Buffer;
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

/**
 * Résout la fenêtre folio cible (1 ou 2) selon les règles de routage actives à `businessDate`.
 */
export function resolveTargetWindowNo(params: {
  readonly routingRules: readonly RoutingRuleRecord[];
  readonly transactionCodeId: number;
  readonly businessDate: string;
  readonly hasWindow2: boolean;
  readonly explicitWindowNo?: 1 | 2;
}): 1 | 2 {
  if (params.explicitWindowNo === 2) {
    if (!params.hasWindow2) {
      throw new Error('FOLIO_WINDOW_2_MISSING: fenetre 2 inexistante sur ce folio.');
    }
    return 2;
  }
  if (params.explicitWindowNo === 1) {
    return 1;
  }

  const matched = params.routingRules.find(
    (r) =>
      r.transactionCodeId === params.transactionCodeId &&
      params.businessDate >= r.startDate &&
      params.businessDate <= r.endDate
  );

  if (matched && matched.targetWindowNo === 2 && params.hasWindow2) {
    return 2;
  }
  return 1;
}

export function computeTaxMinor(baseAmountMinor: number, taxBps: number): number {
  if (!Number.isSafeInteger(baseAmountMinor)) {
    throw new Error('INVALID_AMOUNT_MINOR: montant de base invalide.');
  }
  if (!Number.isSafeInteger(taxBps) || taxBps < 0 || taxBps > 10_000) {
    throw new Error('INVALID_TAX_BPS: taux de taxe (bps) invalide.');
  }
  if (taxBps === 0) return 0;
  // Arrondi symétrique : Math.round(-22.5) = -22 en JS, ce qui laissait un
  // résidu d'1 centime entre une facture (+23) et son avoir (-22).
  const rounded = Math.round((Math.abs(baseAmountMinor) * taxBps) / 10_000);
  const result = Math.sign(baseAmountMinor) * rounded;
  return result === 0 ? 0 : result;
}

export function computeBalanceMinor(amounts: readonly number[]): number {
  let total = 0;
  for (const amt of amounts) {
    total += amt;
  }
  return total;
}

/**
 * Vérifie les plafonds anti-vol pour le rôle RECEPTION (remises & sorties de caisse).
 * Si un plafond est dépassé, exige un PIN manager valide et signale qu'une notification
 * direction doit être émise.
 */
export function evaluateReceptionSecurityGate(params: {
  readonly role: UserRole;
  readonly policy: SecurityPolicyRecord;
  readonly discountPct?: number;
  readonly cashoutMinor?: number;
  readonly todayCashoutMinor?: number;
  readonly managerPinVerified: boolean;
}): { readonly requiresOverrideNotification: boolean; readonly overrideReason: string | null } {
  if (params.role === 'ADMIN' || params.role === 'MANAGER') {
    return { requiresOverrideNotification: false, overrideReason: null };
  }
  if (params.role !== 'RECEPTION') {
    throw new Error(`FORBIDDEN_RECEPTION_GATE: rôle ${params.role} non autorisé pour les contrôles réception.`);
  }

  const reasons: string[] = [];

  if (params.discountPct !== undefined) {
    if (
      !Number.isFinite(params.discountPct) ||
      params.discountPct < 0 ||
      params.discountPct > 100
    ) {
      throw new Error('INVALID_DISCOUNT_PCT: la remise doit être un pourcentage fini entre 0 et 100.');
    }
    if (params.discountPct > params.policy.receptionMaxDiscountPct) {
      reasons.push(
        `Remise ${params.discountPct}% au-dessus du plafond reception (${params.policy.receptionMaxDiscountPct}%).`
      );
    }
  }

  if (params.cashoutMinor !== undefined) {
    if (!Number.isFinite(params.cashoutMinor) || params.cashoutMinor < 0) {
      throw new Error('INVALID_CASHOUT_MINOR: la sortie de caisse doit être un montant fini positif.');
    }
    if (params.todayCashoutMinor === undefined) {
      throw new Error('INVALID_TODAY_CASHOUT_MINOR: le caisse du jour est requis pour la limite journalière.');
    }
    if (!Number.isFinite(params.todayCashoutMinor) || params.todayCashoutMinor < 0) {
      throw new Error('INVALID_TODAY_CASHOUT_MINOR: le caisse du jour doit être un montant fini positif.');
    }
    const projectedDaily = params.todayCashoutMinor + params.cashoutMinor;
    const exceedsSingle = params.cashoutMinor > params.policy.receptionMaxCashoutMinor;
    const exceedsDaily = projectedDaily > params.policy.receptionDailyCashoutLimitMinor;
    if (exceedsSingle || exceedsDaily) {
      reasons.push(
        `Sortie caisse ${params.cashoutMinor} centimes (journalier ${projectedDaily}) au-dessus des plafonds reception.`
      );
    }
  }

  if (reasons.length === 0) {
    return { requiresOverrideNotification: false, overrideReason: null };
  }
  if (!params.managerPinVerified) {
    throw new Error(`MANAGER_PIN_REQUIRED: ${reasons.join(' ')}`);
  }
  return { requiresOverrideNotification: true, overrideReason: reasons.join(' ') };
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

function formatMinorDzd(amountMinor: number, currency: string): string {
  const sign = amountMinor < 0 ? '-' : '';
  const abs = Math.abs(amountMinor);
  const major = Math.floor(abs / 100);
  const cents = String(abs % 100).padStart(2, '0');
  return `${sign}${major}.${cents} ${currency}`;
}

function wrapPdfLine(text: string, maxLen = 72): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const out: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxLen) {
      current = `${current} ${word}`;
    } else {
      out.push(current);
      current = word;
    }
  }
  if (current) out.push(current);
  return out;
}

/**
 * Génère les opérateurs vectoriels PDF du logo HELYS (arche + H architectural + cercle central)
 * dans un repère (ox, oy) avec échelle s, fidèle au viewBox 0 0 100 112.
 */
function buildHelysLogoPdfOps(ox: number, oy: number, scale: number): string {
  const tx = (x: number) => (ox + x * scale).toFixed(2);
  const ty = (y: number) => (oy + (112 - y) * scale).toFixed(2);
  const k = 0.55228475;
  const rArch = 34;
  const rDot = 9.5;
  const sw = (8.5 * scale).toFixed(2);

  return [
    'q',
    '0.043 0.071 0.125 RG',
    '0.043 0.071 0.125 rg',
    `${sw} w`,
    '0 J',
    // Outer arch: M16 104 V48 C16 29.2223 31.2223 14 50 14 C68.7777 14 84 29.2223 84 48 V104
    `${tx(16)} ${ty(104)} m`,
    `${tx(16)} ${ty(48)} l`,
    `${tx(16)} ${ty(48 - rArch * k)} ${tx(50 - rArch * k)} ${ty(14)} ${tx(50)} ${ty(14)} c`,
    `${tx(50 + rArch * k)} ${ty(14)} ${tx(84)} ${ty(48 - rArch * k)} ${tx(84)} ${ty(48)} c`,
    `${tx(84)} ${ty(104)} l S`,
    // Left inner leg: M16 50 C29 50 34 57 34 71 V104
    `${tx(16)} ${ty(50)} m`,
    `${tx(29)} ${ty(50)} ${tx(34)} ${ty(57)} ${tx(34)} ${ty(71)} c`,
    `${tx(34)} ${ty(104)} l S`,
    // Right inner leg: M84 50 C71 50 66 57 66 71 V104
    `${tx(84)} ${ty(50)} m`,
    `${tx(71)} ${ty(50)} ${tx(66)} ${ty(57)} ${tx(66)} ${ty(71)} c`,
    `${tx(66)} ${ty(104)} l S`,
    // Crossbar: line (34,76) -> (66,76)
    `${tx(34)} ${ty(76)} m ${tx(66)} ${ty(76)} l S`,
    // Central circle: cx=50, cy=40, r=9.5
    `${tx(50 + rDot)} ${ty(40)} m`,
    `${tx(50 + rDot)} ${ty(40 + rDot * k)} ${tx(50 + rDot * k)} ${ty(40 + rDot)} ${tx(50)} ${ty(40 + rDot)} c`,
    `${tx(50 - rDot * k)} ${ty(40 + rDot)} ${tx(50 - rDot)} ${ty(40 + rDot * k)} ${tx(50 - rDot)} ${ty(40)} c`,
    `${tx(50 - rDot)} ${ty(40 - rDot * k)} ${tx(50 - rDot * k)} ${ty(40 - rDot)} ${tx(50)} ${ty(40 - rDot)} c`,
    `${tx(50 + rDot * k)} ${ty(40 - rDot)} ${tx(50 + rDot)} ${ty(40 - rDot * k)} ${tx(50 + rDot)} ${ty(40)} c f`,
    'Q',
  ].join('\n');
}

/**
 * Génère un document PDF 1.4 valide et déterministe à partir du snapshot immuable de facture,
 * incluant le logo vectoriel HELYS dans l'en-tête.
 */
export function renderInvoicePdfBuffer(snapshot: InvoiceSnapshotPayload): Buffer {
  const copyTag = snapshot.isDuplicate ? ' [DUPLICATA]' : ' [ORIGINAL]';
  const lines: string[] = [
    `${snapshot.hotelName} - ${snapshot.docType === 'CN' ? 'AVOIR' : snapshot.docType === 'REC' ? 'RECU' : 'FACTURE'} ${snapshot.invoiceNo}${copyTag}`,
    `Date comptable: ${snapshot.businessDate} | Reservation: ${snapshot.confirmationNo} | Fenetre: ${snapshot.windowNo}`,
    `Payeur: ${snapshot.payerName}${snapshot.payerTaxId ? ` (NIF/TaxID: ${snapshot.payerTaxId})` : ''}`,
  ];

  if (snapshot.fiscal) {
    const ids = snapshot.fiscal.hotelFiscalIds;
    const idParts = [
      ids.nif ? `NIF:${ids.nif}` : '',
      ids.nis ? `NIS:${ids.nis}` : '',
      ids.rc ? `RC:${ids.rc}` : '',
      ids.ai ? `AI:${ids.ai}` : '',
    ].filter(Boolean);
    if (idParts.length > 0) {
      lines.push(`Identifiants fiscaux hotel: ${idParts.join(' | ')}`);
    }
  }

  lines.push('------------------------------------------------------------------------');
  lines.push('DATE        CODE       DESIGNATION                         QTE   MONTANT');
  lines.push('------------------------------------------------------------------------');

  for (const item of snapshot.lines) {
    const code = item.code.padEnd(10).slice(0, 10);
    const label = item.label.padEnd(32).slice(0, 32);
    const qty = String(item.quantity).padStart(3);
    const amt = formatMinorDzd(item.amountMinor, snapshot.currencyCode).padStart(14);
    lines.push(`${item.date}  ${code} ${label} ${qty} ${amt}`);
  }

  lines.push('------------------------------------------------------------------------');
  if (snapshot.fiscal) {
    lines.push(`Sous-total HT     : ${formatMinorDzd(snapshot.fiscal.subtotalHtMinor, snapshot.currencyCode)}`);
    if (snapshot.fiscal.vat9Minor > 0) {
      lines.push(`TVA 9% Hebergem.  : ${formatMinorDzd(snapshot.fiscal.vat9Minor, snapshot.currencyCode)}`);
    }
    if (snapshot.fiscal.vat19Minor > 0) {
      lines.push(`TVA 19% Prestat.  : ${formatMinorDzd(snapshot.fiscal.vat19Minor, snapshot.currencyCode)}`);
    }
    if (snapshot.fiscal.touristTaxMinor > 0) {
      lines.push(`Taxe de sejour    : ${formatMinorDzd(snapshot.fiscal.touristTaxMinor, snapshot.currencyCode)}`);
    }
    if (snapshot.fiscal.stampDutyMinor > 0) {
      lines.push(`Droit de timbre   : ${formatMinorDzd(snapshot.fiscal.stampDutyMinor, snapshot.currencyCode)}`);
    }
  }
  lines.push(`Total prestations : ${formatMinorDzd(snapshot.totalChargesMinor, snapshot.currencyCode)}`);
  lines.push(`Total reglements  : ${formatMinorDzd(snapshot.totalPaymentsMinor, snapshot.currencyCode)}`);
  lines.push(`Solde fenetre     : ${formatMinorDzd(snapshot.balanceMinor, snapshot.currencyCode)}`);
  const wordsTotalMinor = snapshot.fiscal ? snapshot.fiscal.totalTtcMinor : snapshot.totalChargesMinor;
  const amountMention = formatInvoiceAmountInWordsMention(
    wordsTotalMinor,
    snapshot.docType ?? 'INV',
    snapshot.currencyCode
  );
  lines.push('------------------------------------------------------------------------');
  lines.push(...wrapPdfLine(amountMention, 72));
  if (snapshot.fiscal) {
    lines.push(snapshot.fiscal.legalMention);
  }

  if (lines.length > 35) {
    return buildMultipageAsciiPdfBuffer(paginateLines(lines, 34));
  }

  const logoOps = buildHelysLogoPdfOps(42, 782, 0.28);
  const brandHeaderOps = [
    'BT',
    '/F2 12 Tf',
    '4.2 Tc',
    '78 794 Td',
    '(HELYS) Tj',
    '0 Tc',
    'ET',
    '0.85 0.87 0.90 RG 0.6 w 42 774 m 553 774 l S',
  ].join('\n');

  const textOps = [
    logoOps,
    brandHeaderOps,
    'BT',
    '/F1 10 Tf',
    '42 754 Td',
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
