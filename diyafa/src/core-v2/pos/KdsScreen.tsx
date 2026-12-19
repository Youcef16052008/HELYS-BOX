import { useEffect, useState } from 'react';
import { ChefHat, Clock } from 'lucide-react';
import { apiRequest } from '../api';

interface KdsLine {
  readonly id: number;
  readonly order_no: string;
  readonly table_no: string | null;
  readonly service_slot: string;
  readonly item_name: string;
  readonly qty: number;
  readonly kds_status: string;
}

export function KdsScreen({ propertyId = 1, station = 'HOT' }: { propertyId?: number; station?: string }) {
  const [lines, setLines] = useState<KdsLine[]>([]);

  useEffect(() => {
    let active = true;
    const poll = () => {
      apiRequest<{ lines: KdsLine[] }>(`/pos/kds?propertyId=${propertyId}&station=${station}`)
        .then((res) => {
          if (active) setLines(res.lines);
        })
        .catch(() => {});
    };
    poll();
    const id = window.setInterval(poll, 10_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [propertyId, station]);

  return (
    <div
      className="min-h-screen p-5 space-y-4"
      style={{ background: 'var(--hc-bg-canvas)', color: 'var(--hc-text-1)' }}
      data-testid="kds-screen"
    >
      <header className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--hc-border)' }}>
        <div className="flex items-center gap-2 font-semibold text-lg">
          <ChefHat className="w-5 h-5 text-teal-700" />
          KDS Cuisine — Poste {station}
        </div>
        <span className="text-xs font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
          {lines.length} ligne(s) active(s)
        </span>
      </header>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {lines.map((l) => (
          <div
            key={l.id}
            className="p-4 rounded-xl border space-y-2"
            style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border-strong)' }}
          >
            <div className="flex items-center justify-between text-xs font-mono-num">
              <span>{l.order_no} {l.table_no ? `· T${l.table_no}` : ''}</span>
              <span className="inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> {l.service_slot}</span>
            </div>
            <div className="text-base font-semibold">
              {l.qty}× {l.item_name}
            </div>
            <div className="text-xs font-medium text-teal-700">{l.kds_status}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
