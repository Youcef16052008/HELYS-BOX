import { useEffect, useState } from 'react';
import { Flag, Save } from 'lucide-react';
import { apiRequest } from '../api';

interface FlagItem {
  key: string;
  labelFr: string;
  labelEn: string;
  labelAr: string;
  descriptionFr: string;
  enabled: boolean;
  effectiveFrom: string | null;
}

interface PropertyFlagsPanelProps {
  propertyId: number;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function PropertyFlagsPanel({ propertyId, onNotify }: PropertyFlagsPanelProps) {
  const [flags, setFlags] = useState<FlagItem[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<{ flags: FlagItem[] }>(`/core/properties/${propertyId}/flags`)
      .then((res) => {
        if (!active) return;
        setFlags(res.flags);
        setUnavailable(false);
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [propertyId]);

  async function saveFlag(flag: FlagItem) {
    setBusyKey(flag.key);
    try {
      const res = await apiRequest<{ flags: FlagItem[] }>(`/core/properties/${propertyId}/flags`, {
        method: 'PATCH',
        body: JSON.stringify({
          updates: [
            {
              key: flag.key,
              enabled: flag.enabled,
              effectiveFrom: flag.effectiveFrom || null,
            },
          ],
        }),
      });
      setFlags(res.flags);
      onNotify('ok', `Flag réglementaire « ${flag.key} » mis à jour.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur mise à jour flag (ADMIN requis).');
    } finally {
      setBusyKey(null);
    }
  }

  if (unavailable || flags.length === 0) return null;

  return (
    <div
      className="pt-4 mt-4 border-t space-y-3"
      style={{ borderColor: 'var(--hc-border)' }}
      data-testid="property-flags-panel"
    >
      <div className="flex items-center gap-2">
        <Flag className="w-4 h-4 text-[var(--hc-accent)]" aria-hidden="true" />
        <h4 className="text-xs font-semibold" style={{ color: 'var(--hc-text-1)' }}>
          Feature flags réglementaires (PLF 2027 / Police 24h)
        </h4>
      </div>
      <div className="space-y-2">
        {flags.map((flag, idx) => (
          <div
            key={flag.key}
            className="flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-lg border text-xs"
            style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border)' }}
          >
            <div className="min-w-0 flex-1">
              <label className="inline-flex items-center gap-2 font-medium cursor-pointer" style={{ color: 'var(--hc-text-1)' }}>
                <input
                  type="checkbox"
                  checked={flag.enabled}
                  onChange={(e) => {
                    const next = [...flags];
                    next[idx] = { ...flag, enabled: e.target.checked };
                    setFlags(next);
                  }}
                />
                <span>{flag.labelFr}</span>
              </label>
              <p className="text-[11px] mt-0.5 ps-5" style={{ color: 'var(--hc-text-2)' }}>
                {flag.descriptionFr}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                type="date"
                aria-label={`Date effet ${flag.key}`}
                value={flag.effectiveFrom ?? ''}
                onChange={(e) => {
                  const next = [...flags];
                  next[idx] = { ...flag, effectiveFrom: e.target.value || null };
                  setFlags(next);
                }}
                className="h-8 px-2 rounded border font-mono-num text-[11px]"
                style={{
                  background: 'var(--hc-bg-surface)',
                  borderColor: 'var(--hc-border-strong)',
                  color: 'var(--hc-text-1)',
                }}
              />
              <button
                type="button"
                disabled={busyKey === flag.key}
                onClick={() => void saveFlag(flag)}
                className="h-8 px-2.5 rounded border text-[11px] font-medium inline-flex items-center gap-1"
                style={{
                  background: 'var(--hc-bg-surface)',
                  borderColor: 'var(--hc-border-strong)',
                  color: 'var(--hc-text-1)',
                }}
              >
                <Save className="w-3 h-3" aria-hidden="true" />
                {busyKey === flag.key ? '...' : 'Sauver'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
