import { formatDzd } from '../api';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface PrintableInvoiceData {
  readonly invoiceNo: string;
  readonly docType: 'INV' | 'CN' | 'REC';
  readonly businessDate: string;
  readonly windowNo: 1 | 2;
  readonly totalMinor: number;
  readonly docHash?: string | null;
  readonly hotelName?: string;
  readonly guestName?: string;
  readonly isDuplicate?: boolean;
}

export function printInvoiceHtml(
  invoice: PrintableInvoiceData,
  currencyCode: string,
  locale: 'fr' | 'en' | 'ar' = 'fr'
): void {
  if (typeof window === 'undefined') return;
  const win = window.open('', '_blank', 'width=820,height=900');
  if (!win) return;

  const isAr = locale === 'ar';
  const dir = isAr ? 'rtl' : 'ltr';
  const badge = invoice.isDuplicate
    ? isAr
      ? 'نسخة طبق الأصل — DUPLICATA'
      : 'DUPLICATA'
    : isAr
      ? 'الأصل — ORIGINAL'
      : 'ORIGINAL';
  const title =
    invoice.docType === 'CN'
      ? isAr
        ? 'إشعار دائن / Avoir'
        : 'AVOIR (CREDIT NOTE)'
      : isAr
        ? 'فاتورة / Facture'
        : 'FACTURE';

  const html = `<!DOCTYPE html>
<html lang="${locale}" dir="${dir}">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(invoice.invoiceNo)}</title>
  <style>
    body { font-family: system-ui, -apple-system, 'Tahoma', 'Arial', sans-serif; color: #0f172a; margin: 32px; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 20px; }
    .badge { display: inline-block; padding: 3px 10px; border: 1px solid #0f172a; font-size: 11px; font-weight: 700; }
    .meta { font-size: 13px; line-height: 1.7; margin-bottom: 18px; }
    .total { font-size: 18px; font-weight: 700; padding: 12px 0; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; }
    .hash { margin-top: 18px; font-family: monospace; font-size: 11px; color: #475569; word-break: break-all; }
    @media print { body { margin: 14mm; } }
  </style>
</head>
<body>
  <div class="head">
    <div>
      <h1 style="margin:0;font-size:20px;">${escapeHtml(invoice.hotelName ?? 'HELYS PMS')}</h1>
      <div style="font-size:13px;color:#475569;">${escapeHtml(title)} · ${escapeHtml(invoice.invoiceNo)}</div>
    </div>
    <span class="badge">${escapeHtml(badge)}</span>
  </div>
  <div class="meta">
    <div><strong>Date / التاريخ :</strong> ${escapeHtml(invoice.businessDate)}</div>
    <div><strong>Fenêtre / النافذة :</strong> F${invoice.windowNo}</div>
    ${invoice.guestName ? `<div><strong>Client / النزيل :</strong> ${escapeHtml(invoice.guestName)}</div>` : ''}
  </div>
  <div class="total">
    Total / المجموع : ${escapeHtml(formatDzd(invoice.totalMinor, currencyCode))}
  </div>
  ${invoice.docHash ? `<div class="hash">SHA-256 : ${escapeHtml(invoice.docHash)}</div>` : ''}
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}
