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

async function renderSimpleUnicodePdf(
  title: string,
  subtitle: string,
  lines: readonly string[]
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(loadFontBytes(), { subset: false });
  const page = doc.addPage([595.28, 841.89]);
  let y = 795;

  const draw = (text: string, size = 10, color: [number, number, number] = [0.08, 0.1, 0.14], gap?: number) => {
    page.drawText(shapeArabicForPdf(text), {
      x: 42,
      y,
      size,
      font,
      color: rgb(...color),
    });
    y -= gap ?? size + 6;
  };

  draw(title, 15, [0.06, 0.46, 0.43], 22);
  draw(subtitle, 10, [0.3, 0.36, 0.42], 18);
  page.drawLine({
    start: { x: 42, y: y + 4 },
    end: { x: 553, y: y + 4 },
    thickness: 0.75,
    color: rgb(0.75, 0.8, 0.85),
  });
  y -= 10;

  for (const line of lines) {
    if (y < 52) break;
    draw(line, 10);
  }

  return Buffer.from(await doc.save());
}

function fmtDzd(minor: number): string {
  return `${(minor / 100).toFixed(2)} DZD`;
}

export async function renderMiceProFormaPdf(input: {
  readonly hotelName: string;
  readonly eventCode: string;
  readonly title: string;
  readonly version: number;
  readonly validUntil: string;
  readonly totalHtMinor: number;
  readonly vatMinor: number;
  readonly totalTtcMinor: number;
  readonly noAlcoholEnforced: boolean;
  readonly installments: readonly { readonly label: string; readonly amountMinor: number; readonly dueDate: string }[];
}): Promise<Buffer> {
  const lines = [
    `Événement / الحدث : ${input.title} (${input.eventCode})`,
    `Version : v${input.version} | Validité : ${input.validUntil}`,
    `Total HT : ${fmtDzd(input.totalHtMinor)}`,
    `TVA : ${fmtDzd(input.vatMinor)}`,
    `Total TTC : ${fmtDzd(input.totalTtcMinor)}`,
    `Clause alcool : ${input.noAlcoholEnforced ? 'ZÉRO ALCOOL STRICT (verrou établissement)' : 'Standard'}`,
    '--- Échéancier des acomptes ---',
    ...input.installments.map((it) => `• ${it.label} — ${fmtDzd(it.amountMinor)} (échéance ${it.dueDate})`),
  ];
  return renderSimpleUnicodePdf(
    `${input.hotelName} — Facture Pro-Forma`,
    `Document officiel versionné / فاتورة أولية`,
    lines
  );
}

export async function renderMiceBeoPdf(input: {
  readonly hotelName: string;
  readonly eventCode: string;
  readonly title: string;
  readonly startDatetime: string;
  readonly endDatetime: string;
  readonly guaranteedPax: number;
  readonly parkingVehiclesExpected: number;
  readonly noAlcoholEnforced: boolean;
  readonly kitchenNotes?: string;
  readonly avNotes?: string;
  readonly securityNotes?: string;
}): Promise<Buffer> {
  const lines = [
    `Événement : ${input.title} (${input.eventCode})`,
    `Horaires : ${input.startDatetime} -> ${input.endDatetime}`,
    `Pax garantis : ${input.guaranteedPax} | Véhicules parking prévus : ${input.parkingVehiclesExpected}`,
    `Consigne zéro alcool : ${input.noAlcoholEnforced ? 'OUI — STRICT' : 'NON'}`,
    `Cuisine : ${input.kitchenNotes ?? 'Pauses café / buffet selon contrat'}`,
    `Technique / AV : ${input.avNotes ?? 'Sonorisation + vidéoprojecteur'}`,
    `Sécurité : ${input.securityNotes ?? 'Contrôle accès parking & badges'}`,
  ];
  return renderSimpleUnicodePdf(
    `${input.hotelName} — BEO (Banquet Event Order)`,
    `Ordre de service / أمر تنظيم فعالية`,
    lines
  );
}

export async function renderMicePostEventPvPdf(input: {
  readonly hotelName: string;
  readonly eventCode: string;
  readonly title: string;
  readonly securityDepositMinor: number;
  readonly damageMinor: number;
  readonly depositAction: 'RELEASE' | 'PARTIAL_RETAIN' | 'FULL_RETAIN';
  readonly signedByOrganizerName: string;
  readonly inspectedAt: string;
}): Promise<Buffer> {
  const refunded = Math.max(0, input.securityDepositMinor - input.damageMinor);
  const lines = [
    `Événement : ${input.title} (${input.eventCode})`,
    `Date inspection : ${input.inspectedAt}`,
    `Caution initiale : ${fmtDzd(input.securityDepositMinor)}`,
    `Dégâts constatés : ${fmtDzd(input.damageMinor)}`,
    `Décision caution : ${input.depositAction} (à restituer : ${fmtDzd(refunded)})`,
    `Signature organisateur : ${input.signedByOrganizerName}`,
  ];
  return renderSimpleUnicodePdf(
    `${input.hotelName} — PV d'État des Lieux Post-Événement`,
    `محضر معاينة ما بعد الفعالية / Deposit Release Report`,
    lines
  );
}
