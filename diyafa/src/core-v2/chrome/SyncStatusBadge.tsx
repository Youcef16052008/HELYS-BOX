import { useEffect, useState } from 'react';
import { AlertTriangle, Cloud, CloudOff } from 'lucide-react';
import { apiRequest } from '../api';

interface SyncStatusDto {
  readonly state: 'ONLINE_OK' | 'OFFLINE_QUEUED' | 'CONFLICT';
  readonly pendingEvents: number;
  readonly openConflicts: number;
}

export function SyncStatusBadge({ propertyId = 1 }: { propertyId?: number }) {
  const [status, setStatus] = useState<SyncStatusDto>({
    state: 'ONLINE_OK',
    pendingEvents: 0,
    openConflicts: 0,
  });

  useEffect(() => {
    let active = true;
    const poll = () => {
      apiRequest<SyncStatusDto>(`/sync/status?propertyId=${propertyId}`)
        .then((res) => {
          if (active) setStatus(res);
        })
        .catch(() => {
          if (active) {
            setStatus((prev) => ({ ...prev, state: 'OFFLINE_QUEUED' }));
          }
        });
    };
    poll();
    const id = window.setInterval(poll, 30_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [propertyId]);

  if (status.state === 'CONFLICT') {
    return (
      <span
        data-testid="sync-status-badge"
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border border-amber-400 bg-amber-50 text-amber-900"
      >
        <AlertTriangle className="w-3.5 h-3.5" />
        Conflit à arbitrer ({status.openConflicts})
      </span>
    );
  }

  if (status.state === 'OFFLINE_QUEUED') {
    return (
      <span
        data-testid="sync-status-badge"
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border"
        style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-2)' }}
      >
        <CloudOff className="w-3.5 h-3.5" />
        Hors-ligne Edge ({status.pendingEvents} en file)
      </span>
    );
  }

  return (
    <span
      data-testid="sync-status-badge"
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border border-emerald-300 text-emerald-800"
    >
      <Cloud className="w-3.5 h-3.5" />
      En ligne (Synchro OK)
    </span>
  );
}
