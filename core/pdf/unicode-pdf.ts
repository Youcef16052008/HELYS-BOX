import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';
import { formatInvoiceAmountInWordsMention } from '../fiscal/amount-in-words.ts';
import type { InvoiceSnapshotPayload } from '../ledger/types.ts';
import type { PoliceRecord } from '../operations/police-form.ts';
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

function createA4Writer(doc: PDFDocument, font: PDFFont) {
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN_X = 42;
  const TOP_Y = PAGE_H - 46;
  const BOTTOM_Y = 48;
  const MAX_W = PAGE_W - MARGIN_X * 2;

  let page: PDFPage = doc.addPage([PAGE_W, PAGE_H]);
  let y = TOP_Y;

  const ensureSpace = (needed: number) => {
    if (y - needed < BOTTOM_Y) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      y = TOP_Y;
    }
  };

  const drawLine = (text: string, opts?: { size?: number; color?: [number, number, number]; gap?: number }) => {
    const size = opts?.size ?? 10;
    const gap = opts?.gap ?? size + 4;
    const color = opts?.color ? rgb(...opts.color) : rgb(0.08, 0.1, 0.14);
    for (const chunk of wrapText(text, font, size, MAX_W)) {
      ensureSpace(gap);
      page.drawText(shapeArabicForPdf(chunk), { x: MARGIN_X, y, size, font, color });
      y -= gap;
    }
  };

  const drawRule = () => {
    ensureSpace(10);
    page.drawLine({
      start: { x: MARGIN_X, y: y + 4 },
      end: { x: PAGE_W - MARGIN_X, y: y + 4 },
      thickness: 0.7,
      color: rgb(0.8, 0.84, 0.88),
    });
    y -= 8;
  };

  return { drawLine, drawRule };
}

export async function renderInvoicePdfUnicode(
  snapshot: InvoiceSnapshotPayload,
  options?: { readonly isDuplicate?: boolean; readonly docHash?: string | null }
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(loadUnicodeFontBytes(), { subset: false });
  const { drawLine, drawRule } = createA4Writer(doc, font);

  const isDup = Boolean(options?.isDuplicate || snapshot.isDuplicate);
  const docLabel =
    snapshot.docType === 'CN' ? 'AVOIR (CREDIT NOTE)' : snapshot.docType === 'REC' ? 'REÇU' : 'FACTURE';
  const copyBadge = isDup ? 'DUPLICATA' : 'ORIGINAL';

  drawLine(`${snapshot.hotelName} — ${docLabel} [${copyBadge}]`, { size: 13, gap: 18 });
  drawLine(
    `N° Document : ${snapshot.invoiceNo} · Date métier : ${snapshot.businessDate} · Dossier : ${snapshot.confirmationNo} (Fenêtre ${snapshot.windowNo})`,
    { size: 9.5 }
  );
  drawLine(
    `Client / Payeur : ${snapshot.payerName}${snapshot.payerTaxId ? ` · NIF/ID : ${snapshot.payerTaxId}` : ''}`,
    { size: 9.5 }
  );
  if (snapshot.fiscal) {
    const ids = snapshot.fiscal.hotelFiscalIds;
    drawLine(
      `Émetteur : Régime ${snapshot.fiscal.taxRegime}${ids.nif ? ` · NIF ${ids.nif}` : ''}${ids.nis ? ` · NIS ${ids.nis}` : ''}${ids.rc ? ` · RC ${ids.rc}` : ''}${ids.ai ? ` · AI ${ids.ai}` : ''}`,
      { size: 8.5, color: [0.3, 0.35, 0.42] }
    );
  }
  drawRule();

  for (const line of snapshot.lines) {
    const amountStr = `${(line.amountMinor / 100).toFixed(2)} ${snapshot.currencyCode}`;
    drawLine(`${line.date} | ${line.code} | ${line.label} (x${line.quantity}) — ${amountStr}`, {
      size: 9.5,
      gap: 15,
    });
  }

  drawRule();
  drawLine(
    `Total Prestations : ${(snapshot.totalChargesMinor / 100).toFixed(2)} ${snapshot.currencyCode} · Total Règlements : ${(snapshot.totalPaymentsMinor / 100).toFixed(2)} ${snapshot.currencyCode}`,
    { size: 10 }
  );
  drawLine(`Solde Net : ${(snapshot.balanceMinor / 100).toFixed(2)} ${snapshot.currencyCode}`, {
    size: 11,
    gap: 16,
  });

  const wordsTotalMinor = snapshot.fiscal ? snapshot.fiscal.totalTtcMinor : snapshot.totalChargesMinor;
  const mention = formatInvoiceAmountInWordsMention(
    wordsTotalMinor,
    snapshot.docType ?? 'INV',
    snapshot.currencyCode
  );
  drawLine(mention, { size: 9.5 });
  if (snapshot.fiscal?.legalMention) {
    drawLine(snapshot.fiscal.legalMention, { size: 8.5, color: [0.3, 0.35, 0.42] });
  }
  if (options?.docHash) {
    drawLine(`Empreinte SHA-256 : ${options.docHash}`, { size: 8, color: [0.35, 0.4, 0.45] });
  }

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

export async function renderPoliceFormPdfUnicode(record: PoliceRecord): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(loadUnicodeFontBytes(), { subset: false });
  const { drawLine, drawRule } = createA4Writer(doc, font);

  const g = record.guest;
  const fullName = `${g.lastName ?? ''} ${g.firstName ?? ''}`.trim();
  const statusBanner = record.isComplete
    ? 'STATUT CONFORMITÉ : FICHE COMPLÈTE (PRÊTE POUR DÉCLARATION 24H)'
    : `ALERTE CONFORMITÉ : CHAMPS OBLIGATOIRES MANQUANTS (${record.missingLabels.join(', ')})`;

  drawLine('FICHE INDIVIDUELLE DE POLICE — RÉGLEMENTATION ALGÉRIENNE (24H)', { size: 12, gap: 18 });
  drawLine(`Établissement : ${record.hotelName}${record.hotelCity ? ` (${record.hotelCity})` : ''}`, { size: 10 });
  drawLine(statusBanner, {
    size: 9.5,
    color: record.isComplete ? [0.05, 0.45, 0.3] : [0.7, 0.12, 0.18],
  });
  drawRule();

  const val = (v?: string | null) => (v && v.trim() ? v.trim() : '[MANQUANT - OBLIGATOIRE]');
  const rows = [
    `Dossier : ${record.confirmationNo} | Chambre : ${record.roomNumber ?? 'Non assignée'} (${record.roomTypeCode}) | Adultes: ${record.adults} | Enfants: ${record.children}`,
    `Arrivée : ${record.arrivalDate} | Départ : ${record.departureDate}`,
    `Nom & Prénom : ${fullName || '[MANQUANT - OBLIGATOIRE]'}`,
    `Date de naissance : ${val(g.birthDate)} | Lieu : ${val(g.birthPlace)}`,
    `Nationalité : ${val(g.nationality)} | Filiation : Père ${val(g.fatherName)} / Mère ${val(g.motherName)}`,
    `Pièce d'identité : ${val(g.idDocType)} N° ${val(g.idDocNumber)}`,
    `Délivrée le : ${val(g.idIssueDate)} | À : ${val(g.idIssuePlace)}`,
    `Profession : ${val(g.profession)} | Téléphone : ${val(g.phone)}`,
    `Domicile habituel : ${val(g.address)}`,
    `Provenance : ${val(g.comingFrom)} | Destination : ${val(g.goingTo)}`,
  ];

  for (const r of rows) {
    drawLine(r, { size: 10, gap: 16 });
  }
  drawRule();
  drawLine('Signature du client : ______________________     Visa réception : ______________________', {
    size: 9.5,
  });

  const bytes = await doc.save();
  return Buffer.from(bytes);
}
