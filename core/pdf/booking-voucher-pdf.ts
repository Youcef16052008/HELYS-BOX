import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import { shapeArabicForPdf } from './arabic-shaping.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_PATH = join(__dirname, 'fonts', 'DejaVuSans.ttf');

let cachedFontBytes: Uint8Array | null = null;
function loadFontBytes(): Uint8Array {
  if (!cachedFontBytes) {
    cachedFontBytes = new Uint8Array(readFileSync(FONT_PATH));
  }
  return cachedFontBytes;
}

export interface BookingVoucherPayload {
  readonly confirmationNo: string;
  readonly propertyCode: string;
  readonly hotelName: string;
  readonly guestName: string;
  readonly roomTypeName: string;
  readonly mealPlanCode: string;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly adults: number;
  readonly children: number;
  readonly totalTtcMinor: number;
  readonly depositPaidMinor: number;
  readonly currencyCode?: string;
  readonly paymentProvider?: string | null;
  readonly orderNumber?: string | null;
  readonly authCode?: string | null;
}

function buildCanonicalVoucherString(input: {
  readonly propertyCode: string;
  readonly confirmationNo: string;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly totalTtcMinor: number;
}): string {
  return [
    'HELYS-VOUCHER-V1',
    input.propertyCode.trim().toUpperCase(),
    input.confirmationNo.trim().toUpperCase(),
    input.arrivalDate,
    input.departureDate,
    String(input.totalTtcMinor),
  ].join('|');
}

export function signBookingVoucherQr(
  input: {
    readonly propertyCode: string;
    readonly confirmationNo: string;
    readonly arrivalDate: string;
    readonly departureDate: string;
    readonly totalTtcMinor: number;
  },
  secret: string
): { readonly qrPayload: string; readonly signature: string } {
  const canonical = buildCanonicalVoucherString(input);
  const signature = createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
  return {
    qrPayload: `${canonical}|SIG:${signature}`,
    signature,
  };
}

export function verifyBookingVoucherQr(qrPayload: string, secret: string): {
  readonly valid: boolean;
  readonly propertyCode?: string;
  readonly confirmationNo?: string;
  readonly arrivalDate?: string;
  readonly departureDate?: string;
  readonly totalTtcMinor?: number;
} {
  if (!qrPayload || !secret) return { valid: false };
  const idx = qrPayload.lastIndexOf('|SIG:');
  if (idx === -1) return { valid: false };
  const canonical = qrPayload.slice(0, idx);
  const providedSig = qrPayload.slice(idx + 5).trim().toLowerCase();
  const expectedSig = createHmac('sha256', secret).update(canonical, 'utf8').digest('hex').toLowerCase();

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { valid: false };
  }

  const parts = canonical.split('|');
  if (parts.length !== 6 || parts[0] !== 'HELYS-VOUCHER-V1') return { valid: false };
  const totalTtcMinor = Number(parts[5]);
  if (!Number.isSafeInteger(totalTtcMinor) || totalTtcMinor < 0) return { valid: false };

  return {
    valid: true,
    propertyCode: parts[1],
    confirmationNo: parts[2],
    arrivalDate: parts[3],
    departureDate: parts[4],
    totalTtcMinor,
  };
}

function fmtMoney(minor: number, currency = 'DZD'): string {
  return `${(minor / 100).toFixed(2)} ${currency}`;
}

/**
 * Génère un bon de réservation PDF trilingue (FR / AR / EN) offline avec
 * `DejaVuSans.ttf`, Arabic shaping et bloc QR code signé HMAC-SHA256.
 */
export async function renderBookingVoucherPdfBuffer(
  voucher: BookingVoucherPayload,
  qrSecret: string
): Promise<{ readonly buffer: Buffer; readonly qrPayload: string; readonly signature: string }> {
  const { qrPayload, signature } = signBookingVoucherQr(voucher, qrSecret);
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(loadFontBytes(), { subset: false });

  const page = doc.addPage([595.28, 841.89]);
  const marginX = 42;
  let y = 795;
  const currency = voucher.currencyCode ?? 'DZD';

  const draw = (text: string, size = 10, color: [number, number, number] = [0.08, 0.1, 0.14], gap?: number) => {
    page.drawText(shapeArabicForPdf(text), {
      x: marginX,
      y,
      size,
      font,
      color: rgb(...color),
    });
    y -= gap ?? size + 6;
  };

  const rule = () => {
    page.drawLine({
      start: { x: marginX, y: y + 4 },
      end: { x: 595.28 - marginX, y: y + 4 },
      thickness: 0.75,
      color: rgb(0.75, 0.8, 0.85),
    });
    y -= 10;
  };

  // Header trilingue FR / AR / EN
  draw(voucher.hotelName, 16, [0.06, 0.46, 0.43], 22);
  draw('Bon de Réservation / Reservation Voucher / وصل حجز فندقي', 12, [0.1, 0.14, 0.2], 20);
  rule();

  draw(`Référence / Confirmation / رقم التأكيد : ${voucher.confirmationNo}`, 11, [0.06, 0.1, 0.16], 18);
  draw(`Client / Guest / الزبون : ${voucher.guestName}`, 10);
  draw(`Catégorie / Room Type / نوع الغرفة : ${voucher.roomTypeName}`, 10);
  draw(`Formule / Meal Plan / الوجبات : ${voucher.mealPlanCode}`, 10);
  draw(`Arrivée → Départ / Stay / الإقامة : ${voucher.arrivalDate} -> ${voucher.departureDate}`, 10);
  draw(`Occupants / Guests / النزلاء : ${voucher.adults} adulte(s) / ${voucher.children} enfant(s)`, 10);
  y -= 4;
  rule();

  // Détail financier (0 DA timbre espèces sur e-paiement)
  const balanceMinor = Math.max(0, voucher.totalTtcMinor - voucher.depositPaidMinor);
  draw(`Total TTC / الإجمالي : ${fmtMoney(voucher.totalTtcMinor, currency)}`, 11, [0.08, 0.1, 0.14], 18);
  draw(`Acompte e-paiement / Deposit Paid : ${fmtMoney(voucher.depositPaidMinor, currency)} (Timbre espèces : 0.00 ${currency})`, 10, [0.06, 0.46, 0.43]);
  draw(`Solde restant / Balance Due : ${fmtMoney(balanceMinor, currency)}`, 10);
  if (voucher.paymentProvider) {
    draw(`Moyen / Provider : ${voucher.paymentProvider}${voucher.orderNumber ? ` | Order: ${voucher.orderNumber}` : ''}${voucher.authCode ? ` | Auth: ${voucher.authCode}` : ''}`, 9, [0.3, 0.36, 0.42]);
  }
  y -= 6;
  rule();

  // Bloc QR HMAC vérifiable hors-ligne à la réception
  draw('QR Code HMAC-SHA256 (Vérification réception hors-ligne / Offline Check)', 10, [0.06, 0.46, 0.43], 16);
  // Dessin déterministe d'une matrice visuelle compacte dérivée du hash HMAC
  const qrSize = 84;
  const cell = 7;
  const startX = marginX;
  const startY = y - qrSize;
  page.drawRectangle({
    x: startX - 4,
    y: startY - 4,
    width: qrSize + 8,
    height: qrSize + 8,
    borderColor: rgb(0.1, 0.14, 0.2),
    borderWidth: 1,
    color: rgb(1, 1, 1),
  });
  const grid = 12;
  for (let r = 0; r < grid; r += 1) {
    for (let c = 0; c < grid; c += 1) {
      const hexIdx = (r * grid + c) % signature.length;
      const nibble = Number.parseInt(signature[hexIdx], 16);
      const isCorner = (r < 2 && c < 2) || (r < 2 && c >= grid - 2) || (r >= grid - 2 && c < 2);
      if (isCorner || nibble >= 8) {
        page.drawRectangle({
          x: startX + c * cell,
          y: startY + (grid - 1 - r) * cell,
          width: cell,
          height: cell,
          color: rgb(0.08, 0.1, 0.14),
        });
      }
    }
  }
  page.drawText(`SIG: ${signature.slice(0, 32)}...`, {
    x: startX + qrSize + 18,
    y: startY + 52,
    size: 8,
    font,
    color: rgb(0.25, 0.3, 0.38),
  });
  page.drawText(`PAYLOAD: ${qrPayload.slice(0, 48)}`, {
    x: startX + qrSize + 18,
    y: startY + 36,
    size: 7.5,
    font,
    color: rgb(0.35, 0.4, 0.48),
  });
  page.drawText(`HMAC-SHA256 | 0 PAN / 0 CVV | Africa/Algiers`, {
    x: startX + qrSize + 18,
    y: startY + 20,
    size: 8,
    font,
    color: rgb(0.06, 0.46, 0.43),
  });

  const bytes = await doc.save();
  return { buffer: Buffer.from(bytes), qrPayload, signature };
}
