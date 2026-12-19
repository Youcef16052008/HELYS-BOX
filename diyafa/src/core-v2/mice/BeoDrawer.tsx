import { FileText, X } from 'lucide-react';
import { apiDownloadFile } from '../api';

export interface MiceEventSummary {
  readonly id: number;
  readonly event_code: string;
  readonly title: string;
  readonly event_type: string;
  readonly pipeline_stage: string;
  readonly guaranteed_pax: number;
  readonly no_alcohol_enforced: number;
}

export function BeoDrawer({
  event,
  onClose,
}: {
  event: MiceEventSummary;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex justify-end" role="dialog" aria-modal="true">
      <div
        className="w-full max-w-md h-full border-s p-5 space-y-4 overflow-y-auto"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--hc-border)' }}>
          <div>
            <h2 className="font-semibold text-sm">{event.title}</h2>
            <p className="text-xs font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
              {event.event_code} · {event.event_type} · {event.guaranteed_pax} pax
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg border" style={{ borderColor: 'var(--hc-border)' }}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs p-3 rounded-lg border border-emerald-300 text-emerald-900 bg-emerald-50">
          Verrou établissement : {event.no_alcohol_enforced === 1 ? 'Zéro alcool strict' : 'Standard'}
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => void apiDownloadFile(`/mice/events/${event.id}/proforma.pdf`, `proforma-${event.event_code}.pdf`)}
            className="w-full h-10 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-2"
            style={{ borderColor: 'var(--hc-border-strong)' }}
          >
            <FileText className="w-4 h-4 text-teal-700" />
            Facture Pro-Forma (PDF)
          </button>
          <button
            type="button"
            onClick={() => void apiDownloadFile(`/mice/events/${event.id}/beo.pdf`, `beo-${event.event_code}.pdf`)}
            className="w-full h-10 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-2"
            style={{ borderColor: 'var(--hc-border-strong)' }}
          >
            <FileText className="w-4 h-4 text-teal-700" />
            Banquet Event Order — BEO (PDF)
          </button>
          <button
            type="button"
            onClick={() => void apiDownloadFile(`/mice/events/${event.id}/pv.pdf`, `pv-${event.event_code}.pdf`)}
            className="w-full h-10 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-2"
            style={{ borderColor: 'var(--hc-border-strong)' }}
          >
            <FileText className="w-4 h-4 text-teal-700" />
            PV d&apos;état des lieux &amp; Caution (PDF)
          </button>
        </div>
      </div>
    </div>
  );
}
