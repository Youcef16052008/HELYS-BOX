import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Globe2, RefreshCw } from 'lucide-react';
import { apiRequest } from '../api';

interface ChannelOverviewDto {
  readonly policy: {
    readonly checkinTime: string;
    readonly checkoutTime: string;
    readonly numberOfRooms: number;
    readonly starRating: { readonly ratingValue: number };
  };
  readonly queue: Array<{
    readonly id: number;
    readonly channel_code: string;
    readonly direction: string;
    readonly external_ref: string | null;
    readonly status: string;
  }>;
  readonly unmapped: Array<{
    readonly id: number;
    readonly channel_code: string;
    readonly external_ref: string;
    readonly external_rate_id: string | null;
  }>;
  readonly cancellationAcks: Array<{
    readonly id: number;
    readonly channel_code: string;
    readonly external_ref: string | null;
    readonly status: string;
  }>;
}

export function ChannelManagerView({ propertyId = 1 }: { propertyId?: number }) {
  const [data, setData] = useState<ChannelOverviewDto | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<ChannelOverviewDto>(`/channels/overview?propertyId=${propertyId}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {
        // Silencieux
      });
    return () => {
      active = false;
    };
  }, [propertyId]);

  if (!data) {
    return (
      <div className="p-6 text-sm" style={{ color: 'var(--hc-text-2)' }}>
        Chargement du Channel Manager OTA…
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="channel-manager-view">
      <div
        className="p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Globe2 className="w-4 h-4 text-teal-700" />
          Channel Manager Bidirectionnel &amp; PolicyMaster
        </div>
        <div className="text-xs font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
          CI {data.policy.checkinTime} · CO {data.policy.checkoutTime} · {data.policy.starRating.ratingValue}★ · {data.policy.numberOfRooms} clés
        </div>
      </div>

      {data.unmapped.length > 0 && (
        <div className="p-4 rounded-xl border border-amber-400 bg-amber-50 text-amber-950 text-xs space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-700" />
            UnmappedRateQueue ({data.unmapped.length})
          </div>
          {data.unmapped.map((u) => (
            <div key={u.id}>
              {u.channel_code} · {u.external_ref} · tarif non mappé : <code>{u.external_rate_id}</code>
            </div>
          ))}
        </div>
      )}

      {data.cancellationAcks.filter((c) => c.status !== 'ACKED').length > 0 && (
        <div className="p-4 rounded-xl border border-rose-300 bg-rose-50 text-rose-950 text-xs space-y-1">
          <div className="font-semibold">OTA_CANCELLATION_ACK_REQUIRED</div>
          {data.cancellationAcks
            .filter((c) => c.status !== 'ACKED')
            .map((c) => (
              <div key={c.id}>
                {c.channel_code} · {c.external_ref ?? `#${c.id}`} — confirmation extranet requise
              </div>
            ))}
        </div>
      )}

      <div
        className="rounded-xl border overflow-hidden text-xs"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <div className="px-4 py-2.5 border-b font-semibold flex items-center gap-2" style={{ borderColor: 'var(--hc-border)' }}>
          <RefreshCw className="w-3.5 h-3.5 text-teal-700" />
          File de synchronisation ARI &amp; Réservations ({data.queue.length})
        </div>
        {data.queue.map((q) => (
          <div
            key={q.id}
            className="px-4 py-2 border-b last:border-b-0 flex items-center justify-between"
            style={{ borderColor: 'var(--hc-border)' }}
          >
            <span className="font-mono-num">
              {q.channel_code} · {q.direction} {q.external_ref ? `· ${q.external_ref}` : ''}
            </span>
            <span className="inline-flex items-center gap-1 font-medium">
              {q.status === 'ACK' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />}
              {q.status}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
