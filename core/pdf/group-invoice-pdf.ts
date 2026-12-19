import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';
import { shapeArabicForPdf } from './arabic-shaping.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_PATH = join(__dirname, 'fonts', 'DejaVuSans.ttf');
let cachedFontBytes: Uint8Array | null = null;
function loadFont(): Uint8Array {
  if (!cachedFontBytes) cachedFontBytes = new Uint8Array(readFileSync(FONT_PATH));
  return cachedFontBytes;
}

export interface GroupInvoiceLineItem {
  readonly confirmationNo: string;
  readonly guestName: string;
  readonly roomLabel: string;
  readonly mealPlanCode: string;
  readonly stayLabel: string;
  readonly balanceMinor: number;
  readonly estimatedTotalMinor: number;
}

export interface GroupConsolidatedPdfInput {
  readonly hotelName: string;
  readonly nif: string;
  readonly nis: string;
  readonly rc: string;
  readonly ai: string;
  readonly currencyCode: string;
  readonly groupCode: string;
  readonly groupName: string;
  readonly groupType: string;
  readonly payerName: string;
  readonly issuedAtIso: string;
  readonly lines: readonly GroupInvoiceLineItem[];
  readonly totalEstimatedMinor: number;
  readonly totalBalanceMinor: number;
}

function wrap(text: string, font: PDFFont, size: number, maxW: number): string[] {
  const words = text.replace(/\r?\n/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    const cand = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(cand, size) <= maxW) line = cand;
    else {
      if (line) out.push(line);
      line = w;
    }
  }
  if (line) out.push(line);
  return out;
}

export async function renderGroupConsolidatedPdf(input: GroupConsolidatedPdfInput): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(loadFont(), { subset: false });

  const W = 595.28;
  const H = 841.89;
  const MX = 42;
  const MAX_W = W - MX * 2;
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - 48;

  const ensure = (need: number) => {
    if (y - need < 48) {
      page = doc.addPage([W, H]);
      y = H - 48;
    }
  };
  const draw = (text: string, size = 9.5, color: [number, number, number] = [0.08, 0.1, 0.14], gap?: number) => {
    const step = gap ?? size + 5;
    for (const chunk of wrap(text, font, size, MAX_W)) {
      ensure(step);
      page.drawText(shapeArabicForPdf(chunk), { x: MX, y, size, font, color: rgb(...color) });
      y -= step;
    }
  };
  const rule = () => {
    ensure(10);
    page.drawLine({ start: { x: MX, y: y + 4 }, end: { x: W - MX, y: y + 4 }, thickness: 0.7, color: rgb(0.75, 0.8, 0.85) });
    y -= 9;
  };

  draw(`${input.hotelName} — FACTURE / RELEVÉ CONSOLIDÉ DE GROUPE`, 12.5, [0.05, 0.36, 0.35], 19);
  draw(`NIF ${input.nif || '—'} · NIS ${input.nis || '—'} · RC ${input.rc || '—'} · AI ${input.ai || '—'}`, 8.5, [0.3, 0.35, 0.42]);
  draw(`Groupe : ${input.groupCode} — ${input.groupName} (${input.groupType})`, 10);
  draw(`Payeur : ${input.payerName} · Émis le : ${input.issuedAtIso}`, 9.5);
  rule();

  for (const l of input.lines) {
    draw(
      `${l.confirmationNo} | ${l.roomLabel} | ${l.guestName} | ${l.mealPlanCode} | ${l.stayLabel} | Estimé ${(l.estimatedTotalMinor / 100).toFixed(2)} ${input.currencyCode} | Solde ${(l.balanceMinor / 100).toFixed(2)} ${input.currencyCode}`,
      8.5,
      [0.1, 0.12, 0.16],
      14
    );
  }
  rule();
  draw(`Total estimé bloc chambres : ${(input.totalEstimatedMinor / 100).toFixed(2)} ${input.currencyCode}`, 10.5);
  draw(`Solde consolidé grand-livre : ${(input.totalBalanceMinor / 100).toFixed(2)} ${input.currencyCode}`, 11, [0.05, 0.36, 0.35], 18);
  draw('Document consolidé à titre récapitulatif, rattaché aux folios individuels immuables.', 8.5, [0.35, 0.4, 0.45]);

  return Buffer.from(await doc.save());
}
