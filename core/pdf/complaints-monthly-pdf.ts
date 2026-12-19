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

export interface ComplaintPdfItem {
  readonly complaintNo: string;
  readonly businessDate: string;
  readonly guestName: string;
  readonly roomNumber: string | null;
  readonly category: string;
  readonly severity: string;
  readonly status: string;
  readonly description: string;
  readonly resolutionNote: string | null;
}

export interface ComplaintsMonthlyPdfInput {
  readonly hotelName: string;
  readonly nif: string;
  readonly rc: string;
  readonly month: string;
  readonly issuedAtIso: string;
  readonly complaints: readonly ComplaintPdfItem[];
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

export async function renderComplaintsMonthlyPdf(
  input: ComplaintsMonthlyPdfInput
): Promise<Buffer> {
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
    if (y - need < 52) {
      page = doc.addPage([W, H]);
      y = H - 48;
    }
  };
  const draw = (
    text: string,
    size = 9.5,
    color: [number, number, number] = [0.08, 0.1, 0.14],
    gap?: number
  ) => {
    const step = gap ?? size + 4.5;
    for (const chunk of wrap(text, font, size, MAX_W)) {
      ensure(step);
      page.drawText(shapeArabicForPdf(chunk), { x: MX, y, size, font, color: rgb(...color) });
      y -= step;
    }
  };
  const rule = () => {
    ensure(10);
    page.drawLine({
      start: { x: MX, y: y + 4 },
      end: { x: W - MX, y: y + 4 },
      thickness: 0.7,
      color: rgb(0.75, 0.8, 0.85),
    });
    y -= 9;
  };

  draw(`${input.hotelName} — REGISTRE DES RÉCLAMATIONS (${input.month})`, 12.5, [0.05, 0.36, 0.35], 18);
  draw('سجل الشكاوى والجودة الفندقية — المرسوم 92-101 / القانون 99-01 المادة 67', 9.5, [0.22, 0.28, 0.34], 16);
  draw(`NIF : ${input.nif || '—'} · RC : ${input.rc || '—'} · Édité le : ${input.issuedAtIso}`, 8.5, [0.3, 0.35, 0.42]);
  draw(
    'Suivi qualité numérique — à conserver en complément du registre officiel coté et paraphé art. 67 Loi 99-01.',
    8.5,
    [0.55, 0.32, 0.05],
    14
  );
  rule();

  if (input.complaints.length === 0) {
    draw('Aucune réclamation enregistrée sur la période.', 9.5, [0.35, 0.4, 0.45]);
  } else {
    for (const c of input.complaints) {
      draw(
        `${c.complaintNo} | ${c.businessDate} | ${c.severity} | ${c.category} | ${c.status}${c.roomNumber ? ` | Ch. ${c.roomNumber}` : ''} | ${c.guestName}`,
        8.8,
        c.severity === 'CRITICAL' ? [0.7, 0.12, 0.16] : [0.08, 0.1, 0.14],
        13.5
      );
      draw(`Objet : ${c.description}`, 8.5, [0.2, 0.25, 0.3], 12.5);
      if (c.resolutionNote) {
        draw(`Résolution : ${c.resolutionNote}`, 8.2, [0.05, 0.42, 0.26], 12.5);
      }
      y -= 4;
    }
  }
  rule();
  draw(`Total réclamations sur la période : ${input.complaints.length}`, 9.5, [0.05, 0.36, 0.35]);

  return Buffer.from(await doc.save());
}
