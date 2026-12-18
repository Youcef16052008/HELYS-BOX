import { useEffect, useState } from 'react';
import { FileCheck2, Printer, RotateCcw } from 'lucide-react';
import { apiDownloadFile, apiRequest, formatDzd, makeIdempotencyKey } from './api';
import { printInvoiceHtml } from './print/documentPrint';

export interface PersistedInvoiceSummary {
  readonly id: number;
  readonly invoiceNo: string;
  readonly docType: 'INV' | 'CN' | 'REC';
  readonly folioWindowId: number;
  readonly windowNo: 1 | 2;
  readonly businessDate: string;
  readonly totalMinor: number;
  readonly docHash: string | null;
  readonly originInvoiceId: number | null;
  readonly issuedAt: string;
}

interface FolioInvoicesPanelProps {
  reservationId: number;
  currencyCode: string;
  canWrite: boolean;
  managerPin: string;
  refreshToken: number;
  onIssuedCreditNote: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function FolioInvoicesPanel({
  reservationId,
  currencyCode,
  canWrite,
  managerPin,
  refreshToken,
  onIssuedCreditNote,
  onNotify,
}: FolioInvoicesPanelProps) {
  const [invoices, setInvoices] = useState<PersistedInvoiceSummary[]>([]);
  const [printedIds, setPrintedIds] = useState<Record<number, boolean>>({});
  const [cnReason, setCnReason] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ invoices: PersistedInvoiceSummary[] }>(`/folios/${reservationId}/invoices`)
      .then((res) => {
        if (active) setInvoices(res.invoices);
      })
      .catch(() => {
        if (active) setInvoices([]);
      });
    return () => {
      active = false;
    };
  }, [reservationId, refreshToken]);

  async function handleDownloadPdf(inv: PersistedInvoiceSummary) {
    const isDup = Boolean(printedIds[inv.id]);
    const suffix = isDup ? '?duplicate=1' : '';
    try {
      await apiDownloadFile(
        `/invoices/${inv.id}/pdf${suffix}`,
        `${inv.invoiceNo}${isDup ? '-DUPLICATA' : ''}.pdf`
      );
      setPrintedIds((prev) => ({ ...prev, [inv.id]: true }));
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur tÃ©lÃ©chargement PDF.');
    }
  }

  async function handleIssueCreditNote(origin: PersistedInvoiceSummary) {
    setBusyId(origin.id);
    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': makeIdempotencyKey(`cn-${origin.id}`),
      };
      if (managerPin.trim()) headers['X-Manager-PIN'] = managerPin.trim();
      const cn = await apiRequest<{ invoiceNo: string }>('/invoices', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          folioWindowId: origin.folioWindowId,
          docType: 'CN',
          originInvoiceId: origin.id,
          reasonCode: cnReason.trim() || `Avoir sur ${origin.invoiceNo}`,
        }),
      });
      setCnReason('');
      onNotify('ok', `Avoir ${cn.invoiceNo} Ã©mis contre ${origin.invoiceNo}.`);
      onIssuedCreditNote();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur Ã©mission avoir (CN).');
    } finally {
      setBusyId(null);
    }
  }

  if (invoices.length === 0) return null;

  return (
    <section className="p-4 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileCheck2 className="w-4 h-4 text-teal-700" />
          <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)]">
            Historique persistant des factures & avoirs ({invoices.length})
          </h3>
        </div>
        {canWrite && (
          <input
            type="text"
            value={cnReason}
            onChange={(e) => setCnReason(e.target.value)}
            placeholder="Motif avoir (CN) si Ã©mission"
            className="h-8 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-xs w-56"
          />
        )}
      </div>

      <div className="divide-y divide-slate-100 border border-[var(--hc-border)] rounded-lg overflow-hidden">
        {invoices.map((inv) => {
          const isDup = Boolean(printedIds[inv.id]);
          return (
            <div
              key={inv.id}
              className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="space-y-0.5">
                <div className="font-mono-num font-semibold text-[var(--hc-text-1)]">
                  {inv.invoiceNo} Â· {inv.docType} Â· F{inv.windowNo}
                  {inv.originInvoiceId ? (
                    <span className="ml-2 text-rose-700 font-normal">
                      (Avoir sur #{inv.originInvoiceId})
                    </span>
                  ) : null}
                </div>
                <div className="text-[11px] text-slate-500 font-mono-num">
                  {inv.businessDate} Â· Total {formatDzd(inv.totalMinor, currencyCode)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadPdf(inv)}
                  className="h-8 px-2.5 rounded-md border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-[var(--hc-text-1)] font-medium inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {isDup ? 'RÃ©imprimer (DUPLICATA)' : 'PDF / RÃ©imprimer'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    printInvoiceHtml({ ...inv, isDuplicate: isDup }, currencyCode, 'fr');
                    setPrintedIds((prev) => ({ ...prev, [inv.id]: true }));
                  }}
                  className="h-8 px-2.5 rounded-md border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-[var(--hc-text-2)] font-medium"
                >
                  Imprimer FR/AR
                </button>
                {canWrite && inv.docType === 'INV' && (
                  <button
                    type="button"
                    disabled={busyId === inv.id}
                    onClick={() => void handleIssueCreditNote(inv)}
                    className="h-8 px-2.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 font-medium inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Avoir (CN)
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
