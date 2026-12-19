import { useEffect, useState } from 'react';
import { CalendarDays, FileText } from 'lucide-react';
import { apiRequest } from '../api';
import { BeoDrawer } from './BeoDrawer';
import type { MiceEventSummary } from './BeoDrawer';

interface MiceOverviewDto {
  readonly spaces: Array<{ id: number; code: string; name: string; capacity_theater: number }>;
  readonly events: MiceEventSummary[];
}

export function MiceView({ propertyId = 1 }: { propertyId?: number }) {
  const [data, setData] = useState<MiceOverviewDto | null>(null);
  const [selected, setSelected] = useState<MiceEventSummary | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<MiceOverviewDto>(`/mice/overview?propertyId=${propertyId}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [propertyId]);

  if (!data) {
    return <div className="p-6 text-sm" style={{ color: 'var(--hc-text-2)' }}>Chargement MICE…</div>;
  }

  return (
    <div className="space-y-5" data-testid="mice-view">
      <div
        className="p-4 rounded-2xl border flex items-center justify-between"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <div className="flex items-center gap-2 font-semibold text-sm">
          <CalendarDays className="w-4 h-4 text-teal-700" />
          MICE, Congrès &amp; Mariages (Zéro Alcool)
        </div>
        <span className="text-xs font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
          {data.spaces.length} salles · {data.events.length} événements
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {data.events.map((ev) => (
          <div
            key={ev.id}
            className="p-4 rounded-xl border space-y-2 text-xs"
            style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-sm">{ev.title}</span>
              <span className="px-2 py-0.5 rounded-full border font-medium" style={{ borderColor: 'var(--hc-border-strong)' }}>
                {ev.pipeline_stage}
              </span>
            </div>
            <div style={{ color: 'var(--hc-text-2)' }}>
              {ev.event_code} · {ev.event_type} · {ev.guaranteed_pax} pax
            </div>
            <button
              type="button"
              onClick={() => setSelected(ev)}
              className="px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5"
              style={{ borderColor: 'var(--hc-border-strong)' }}
            >
              <FileText className="w-3.5 h-3.5 text-teal-700" />
              Pro-Forma / BEO / PV Caution
            </button>
          </div>
        ))}
      </div>

      {selected && <BeoDrawer event={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
