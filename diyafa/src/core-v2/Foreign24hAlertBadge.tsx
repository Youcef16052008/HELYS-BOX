import { useState } from 'react';
import { CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
import { apiRequest } from './api';

interface Foreign24hAlertBadgeProps {
  reservationId: number;
  status: string;
  nationality?: string | null;
  checkedInAt?: string | null;
  policeDeclaredAt?: string | null;
  canWrite?: boolean;
  onDeclared?: () => void;
  onNotify?: (kind: 'ok' | 'err', text: string) => void;
}

function getAlertState(
  status: string,
  nationality?: string | null,
  checkedInAt?: string | null,
  policeDeclaredAt?: string | null
): 'NONE' | 'DECLARED' | 'OK' | 'WARNING_6H' | 'OVERDUE_24H' {
  if (status !== 'CHECKED_IN') return 'NONE';
  const nat = (nationality ?? '').trim().toUpperCase();
  if (!nat || nat === 'DZ' || nat === 'DZA' || nat === 'ALGERIENNE' || nat === 'ALGÉRIENNE') return 'NONE';
  if (policeDeclaredAt) return 'DECLARED';
  if (!checkedInAt) return 'OK';
  const ms = Date.parse(checkedInAt);
  if (!Number.isFinite(ms)) return 'OK';
  const hours = (Date.now() - ms) / 3_600_000;
  if (hours > 24) return 'OVERDUE_24H';
  if (hours >= 18) return 'WARNING_6H';
  return 'OK';
}

export function Foreign24hAlertBadge({
  reservationId,
  status,
  nationality,
  checkedInAt,
  policeDeclaredAt,
  canWrite,
  onDeclared,
  onNotify,
}: Foreign24hAlertBadgeProps) {
  const [busy, setBusy] = useState(false);
  const state = getAlertState(status, nationality, checkedInAt, policeDeclaredAt);
  if (state === 'NONE') return null;

  async function handleMarkDeclared() {
    setBusy(true);
    try {
      await apiRequest(`/police/reservations/${reservationId}/declare`, { method: 'POST' });
      onNotify?.('ok', 'Déclaration police 24h horodatée.');
      onDeclared?.();
    } catch (err) {
      onNotify?.('err', err instanceof Error ? err.message : 'Erreur déclaration police.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      {state === 'DECLARED' && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-600">
          <CheckCircle2 className="w-3 h-3" />
          Déclaration déposée
        </span>
      )}
      {state === 'OK' && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-500/15 text-sky-600">
          <Clock className="w-3 h-3" />
          Étranger · OK (&lt;18h)
        </span>
      )}
      {state === 'WARNING_6H' && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/20 text-amber-600">
          <Clock className="w-3 h-3" />
          Police ≤ 6h
        </span>
      )}
      {state === 'OVERDUE_24H' && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/20 text-rose-600">
          <ShieldAlert className="w-3 h-3" />
          RETARD &gt; 24h
        </span>
      )}
      {canWrite && state !== 'DECLARED' && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleMarkDeclared()}
          className="px-2 py-0.5 rounded border text-[11px] font-medium hover:opacity-80"
          style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
        >
          {busy ? '...' : 'Déclaration déposée'}
        </button>
      )}
    </span>
  );
}
