import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import type { PDFFont } from 'pdf-lib';
import { shapeArabicForPdf } from './arabic-shaping.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_PATH = join(__dirname, 'fonts', 'DejaVuSans.ttf');

let cachedFontBytes: Uint8Array | null = null;
function loadUnicodeFontBytes(): Uint8Array {
  if (!cachedFontBytes) {
    cachedFontBytes = new Uint8Array(readFileSync(FONT_PATH));
  }
  return cachedFontBytes;
}

export interface AttestationCaisse2027Input {
  readonly hotelName: string;
  readonly address?: string;
  readonly nif: string;
  readonly nis: string;
  readonly rc: string;
  readonly ai: string;
  readonly softwareVersion: string;
  readonly currencyCode: string;
  readonly issuedAtIso: string;
  readonly latestSeqNo: number;
  readonly grandTotalCumulativeMinor: number;
  readonly latestSealHash: string | null;
  readonly checkedCount: number;
  readonly chainValid: boolean;
  readonly chainError: string | null;
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const clean = text.replace(/\r?\n/g, ' ').trim();
  if (!clean) return [''];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Génère le PDF officiel « Attestation d'inaltérabilité éditeur HELYS (LF 2026 / 2027) »
 * avec DejaVuSans.ttf et shaping arabe natif (100 % hors-ligne).
 */
export async function renderAttestationCaisse2027Pdf(
  input: AttestationCaisse2027Input
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(loadUnicodeFontBytes(), { subset: false });

  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN_X = 44;
  const MAX_W = PAGE_W - MARGIN_X * 2;
  const page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - 52;

  const draw = (text: string, size = 10, color: [number, number, number] = [0.08, 0.1, 0.14], gap?: number) => {
    const step = gap ?? size + 5;
    for (const line of wrapText(text, font, size, MAX_W)) {
      page.drawText(shapeArabicForPdf(line), {
        x: MARGIN_X,
        y,
        size,
        font,
        color: rgb(...color),
      });
      y -= step;
    }
  };

  const rule = () => {
    page.drawLine({
      start: { x: MARGIN_X, y: y + 4 },
      end: { x: PAGE_W - MARGIN_X, y: y + 4 },
      thickness: 0.8,
      color: rgb(0.75, 0.8, 0.85),
    });
    y -= 10;
  };

  draw("ATTESTATION D'INALTÉRABILITÉ ÉDITEUR HELYS (LF 2026 / 2027)", 13, [0.05, 0.36, 0.35], 20);
  draw('شهادة عدم القابلية للتغيير - برنامج الصندوق HELYS', 10.5, [0.22, 0.28, 0.34], 18);
  rule();

  draw('1. IDENTITÉ DE L’ÉTABLISSEMENT EXPLOITANT', 10.5, [0.05, 0.36, 0.35], 17);
  draw(`Raison sociale : ${input.hotelName}`);
  if (input.address) draw(`Adresse : ${input.address}`);
  draw(`NIF : ${input.nif || 'Non renseigné'}    ·    NIS : ${input.nis || 'Non renseigné'}`);
  draw(`RC  : ${input.rc || 'Non renseigné'}    ·    AI  : ${input.ai || 'Non renseigné'}`);
  y -= 6;
  rule();

  draw('2. IDENTIFICATION DU LOGICIEL DE CAISSE / PMS', 10.5, [0.05, 0.36, 0.35], 17);
  draw('Éditeur : HELYS Hospitality Systems');
  draw(`Version logicielle : ${input.softwareVersion}`);
  draw(`Date d’émission de l’attestation : ${input.issuedAtIso} (Africa/Algiers)`);
  draw('Mécanismes techniques : Journal d’événements immuable, triggers SQL anti-UPDATE/DELETE,');
  draw('chaînage cryptographique SHA-256 et grand total perpétuel non réinitialisable.');
  y -= 6;
  rule();

  draw('3. ÉTAT DU REGISTRE DES CLÔTURES Z SCELLÉES', 10.5, [0.05, 0.36, 0.35], 17);
  draw(`Dernier numéro séquentiel Z (seq_no) : ${input.latestSeqNo}`);
  draw(`Nombre de clôtures Z vérifiées : ${input.checkedCount}`);
  draw(
    `Grand total perpétuel cumulé : ${(input.grandTotalCumulativeMinor / 100).toFixed(2)} ${input.currencyCode}`
  );
  draw(
    `Statut de la chaîne SHA-256 : ${input.chainValid ? 'INTEGRE / VALIDE' : `ANOMALIE (${input.chainError ?? 'inconnue'})`}`,
    10,
    input.chainValid ? [0.04, 0.45, 0.28] : [0.72, 0.12, 0.16]
  );
  if (input.latestSealHash) {
    draw(`Dernière empreinte SHA-256 : ${input.latestSealHash}`, 8, [0.3, 0.35, 0.42], 14);
  }
  y -= 8;
  rule();

  draw('4. ENGAGEMENT DE CONFORMITÉ', 10.5, [0.05, 0.36, 0.35], 17);
  draw(
    'L’éditeur atteste que les données de recettes et clôtures Z enregistrées dans HELYS respectent ' +
      'les conditions d’inaltérabilité, de sécurisation, de conservation et d’archivage requises par ' +
      'les dispositions fiscales algériennes applicables (LF 2026 / préparation PLF 2027).',
    9.5
  );
  y -= 28;
  draw('Cachet et signature de l’établissement : _______________________    Référence éditeur : HELYS-2027', 9);

  const bytes = await doc.save();
  return Buffer.from(bytes);
}
