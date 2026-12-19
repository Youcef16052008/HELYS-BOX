import { PDFDocument } from 'pdf-lib';
import type { PoliceRecord } from '../operations/police-form.ts';
import { renderPoliceFormPdfBuffer } from '../operations/police-form.ts';
import { renderPoliceFormPdfUnicode } from './unicode-pdf.ts';

/**
 * Génère un PDF unique regroupant une fiche de police par occupant déclaré (ID-041).
 * Pour un occupant unique, retourne directement son PDF sans fusion.
 */
export async function renderMultiOccupantPolicePdf(
  records: readonly PoliceRecord[]
): Promise<Buffer> {
  if (records.length === 0) {
    throw new Error('NO_OCCUPANT_RECORDS: aucune fiche de police a generer.');
  }
  const renderOne = async (rec: PoliceRecord): Promise<Buffer> => {
    const needsUnicode = Array.from(JSON.stringify(rec)).some((ch) => ch.charCodeAt(0) > 255);
    return needsUnicode
      ? renderPoliceFormPdfUnicode(rec).catch(() => renderPoliceFormPdfBuffer(rec))
      : renderPoliceFormPdfBuffer(rec);
  };

  if (records.length === 1) {
    return renderOne(records[0]);
  }

  const merged = await PDFDocument.create();
  for (const rec of records) {
    const oneBytes = await renderOne(rec);
    const src = await PDFDocument.load(oneBytes);
    const pages = await merged.copyPages(src, src.getPageIndices());
    for (const p of pages) merged.addPage(p);
  }
  return Buffer.from(await merged.save());
}
