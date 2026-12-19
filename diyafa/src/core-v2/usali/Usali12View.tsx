import { useEffect, useState } from 'react';
import { Download, Scale } from 'lucide-react';
import { apiDownloadFile, apiRequest } from '../api';

interface Usali12StatementDto {
  readonly period: { readonly from: string; readonly to: string };
  readonly bridge: {
    readonly totalOriginMinor: number;
    readonly totalMappedMinor: number;
    readonly unmappedMinor: number;
    readonly invariantBalanced: boolean;
    readonly gopUsali12Minor: number;
    readonly bySchedule: Readonly<Record<string, number>>;
  };
}

export function Usali12View({ propertyId = 1, periodMonth }: { propertyId?: number; periodMonth?: string }) {
  const [defaultMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const month = periodMonth ?? defaultMonth;
  const [data, setData] = useState<Usali12StatementDto | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<Usali12StatementDto>(`/usali12/statement?propertyId=${propertyId}&from=${month}&to=${month}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [propertyId, month]);

  if (!data) {
    return <div className="p-6 text-sm" style={{ color: 'var(--hc-text-2)' }}>Chargement USALI 12…</div>;
  }

  return (
    <div className="space-y-4" data-testid="usali12-view">
      <div
        className="p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Scale className="w-4 h-4 text-teal-700" />
          Double Grand Livre SCF ↔ USALI 12e Édition ({data.period.from})
        </div>
        <button
          type="button"
          onClick={() => void apiDownloadFile(`/usali12/export/csv?propertyId=${propertyId}&from=${month}&to=${month}`, `usali12-${month}.csv`)}
          className="px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5"
          style={{ borderColor: 'var(--hc-border-strong)' }}
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="p-4 rounded-xl border" style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}>
          <div style={{ color: 'var(--hc-text-2)' }}>Total Origine SCF</div>
          <div className="font-mono-num text-base font-semibold mt-1">{(data.bridge.totalOriginMinor / 100).toFixed(2)} DA</div>
        </div>
        <div className="p-4 rounded-xl border" style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}>
          <div style={{ color: 'var(--hc-text-2)' }}>GOP USALI 12</div>
          <div className="font-mono-num text-base font-semibold mt-1">{(data.bridge.gopUsali12Minor / 100).toFixed(2)} DA</div>
        </div>
        <div className="p-4 rounded-xl border" style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}>
          <div style={{ color: 'var(--hc-text-2)' }}>Invariant de réconciliation</div>
          <div className={`text-base font-semibold mt-1 ${data.bridge.invariantBalanced ? 'text-emerald-700' : 'text-rose-700'}`}>
            {data.bridge.invariantBalanced ? 'ÉQUILIBRÉ' : 'ÉCART'}
          </div>
        </div>
      </div>
    </div>
  );
}
