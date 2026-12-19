import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { apiRequest } from '../api';

interface SpaOverviewDto {
  readonly facilities: Array<{ id: number; name: string; kind: string; max_capacity: number }>;
  readonly slots: Array<{
    id: number;
    facility_id: number;
    start_time: string;
    end_time: string;
    allowed_audience: 'WOMEN_ONLY' | 'MEN_ONLY' | 'FAMILIES' | 'PRIVATE';
  }>;
  readonly kpis: {
    readonly bookingsCount: number;
    readonly womenPax: number;
    readonly menPax: number;
    readonly revPashMinor: number;
  };
}

export function SpaView({ propertyId = 1 }: { propertyId?: number }) {
  const [data, setData] = useState<SpaOverviewDto | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<SpaOverviewDto>(`/spa/overview?propertyId=${propertyId}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [propertyId]);

  if (!data) {
    return <div className="p-6 text-sm" style={{ color: 'var(--hc-text-2)' }}>Chargement Spa &amp; Piscine…</div>;
  }

  return (
    <div className="space-y-5" data-testid="spa-view">
      <div
        className="p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Sparkles className="w-4 h-4 text-teal-700" />
          Spa &amp; Piscine — Plages Horaires Genrées
        </div>
        <div className="text-xs font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
          RevPASH {(data.kpis.revPashMinor / 100).toFixed(2)} DA/h · F: {data.kpis.womenPax} · M: {data.kpis.menPax}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        {data.slots.map((s) => {
          const isWomen = s.allowed_audience === 'WOMEN_ONLY';
          const isMen = s.allowed_audience === 'MEN_ONLY';
          return (
            <div
              key={s.id}
              className={`p-3 rounded-xl border ${
                isWomen
                  ? 'border-fuchsia-300 bg-fuchsia-50 text-fuchsia-950'
                  : isMen
                    ? 'border-sky-300 bg-sky-50 text-sky-950'
                    : 'border-emerald-300 bg-emerald-50 text-emerald-950'
              }`}
            >
              <div className="font-semibold">
                {isWomen ? 'Femmes uniquement' : isMen ? 'Hommes uniquement' : s.allowed_audience}
              </div>
              <div className="font-mono-num mt-0.5">
                {s.start_time} → {s.end_time}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
