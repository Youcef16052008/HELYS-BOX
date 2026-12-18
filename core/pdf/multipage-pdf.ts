export function escapeAsciiPdfText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export function paginateLines(lines: readonly string[], linesPerPage = 32): string[][] {
  if (lines.length === 0) return [['']];
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }
  return pages;
}

/**
 * Construit un PDF 1.4 multipage valide (sync) avec /Kids et /Count exacts.
 */
export function buildMultipageAsciiPdfBuffer(pagesLines: readonly (readonly string[])[]): Buffer {
  const safePages = pagesLines.length > 0 ? pagesLines : [['']];
  const fontObjId = 3 + safePages.length * 2;
  const pageIds: number[] = [];

  const objects: string[] = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  const kidsRefs = safePages.map((_, idx) => `${3 + idx * 2} 0 R`).join(' ');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${kidsRefs}] /Count ${safePages.length} >>\nendobj\n`);

  safePages.forEach((lines, idx) => {
    const pageObjId = 3 + idx * 2;
    const contentObjId = pageObjId + 1;
    pageIds.push(pageObjId);

    const stream = [
      'BT',
      '/F1 10 Tf',
      '14 TL',
      '42 795 Td',
      ...lines.map((line, lineIdx) => `${lineIdx === 0 ? '' : 'T* '}(${escapeAsciiPdfText(line)}) Tj`),
      'ET',
    ].join('\n');

    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  });

  objects.push(`${fontObjId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n`);

  const chunks: string[] = ['%PDF-1.4\n'];
  const offsets: number[] = [0];
  let cursor = Buffer.byteLength(chunks[0], 'utf8');
  for (const obj of objects) {
    offsets.push(cursor);
    chunks.push(obj);
    cursor += Buffer.byteLength(obj, 'utf8');
  }

  const xrefOffset = cursor;
  const xrefLines = [
    `xref\n0 ${offsets.length}\n`,
    '0000000000 65535 f \n',
    ...offsets.slice(1).map((off) => `${String(off).padStart(10, '0')} 00000 n \n`),
  ];
  const trailer = `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(chunks.join('') + xrefLines.join('') + trailer, 'utf8');
}
