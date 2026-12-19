import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../api';
import type {
  MorningBriefAlertDto,
  MorningBriefDto,
  MorningBriefRuleDto,
  MorningBriefSeverity,
} from './dashboardTypes';

interface MorningBriefPanelProps {
  propertyId: number;
}

const SEVERITY_RANK: Record<MorningBriefAlertDto['severity'], number> = {
  CRITICAL: 0,
  WARNING: 1,
};

function ruleChipStyle(status: MorningBriefSeverity): React.CSSProperties {
  if (status === 'CRITICAL') {
    return { background: 'var(--hc-rose-soft)', color: 'var(--hc-rose-text)', border: '1px solid var(--hc-rose)' };
  }
  if (status === 'WARNING') {
    return { background: 'var(--hc-amber-soft)', color: 'var(--hc-amber-text)', border: '1px solid var(--hc-copper-border)' };
  }
  return { background: 'var(--hc-emerald-soft)', color: 'var(--hc-emerald-text)', border: '1px solid var(--hc-border)' };
}

function alertCardStyle(severity: MorningBriefAlertDto['severity']): React.CSSProperties {
  if (severity === 'CRITICAL') {
    return { background: 'var(--hc-rose-soft)', border: '1px solid var(--hc-rose)' };
  }
  return { background: 'var(--hc-amber-soft)', border: '1px solid var(--hc-copper-border)' };
}

/**
 * Brief du Matin (R1-R7) - reserve a la Direction (ADMIN / MANAGER / AUDITOR).
 * Les montants affiches proviennent du serveur, deja convertis depuis les centimes.
 */
export function MorningBriefPanel({ propertyId }: MorningBriefPanelProps) {
  const [brief, setBrief] = useState<MorningBriefDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchBrief = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<MorningBriefDto>(
        `/morning-brief?propertyId=${encodeURIComponent(String(propertyId))}`
      );
      setBrief(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement Brief du Matin.');
    } finally {
      setLoading(false);
    }
  }, [propertyId]);

  useEffect(() => {
    let active = true;
    apiRequest<MorningBriefDto>(
      `/morning-brief?propertyId=${encodeURIComponent(String(propertyId))}`
    )
      .then((data) => {
        if (!active) return;
        setBrief(data);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Erreur chargement Brief du Matin.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [propertyId]);

  const sortedAlerts = useMemo(() => {
    if (!brief) return [] as MorningBriefAlertDto[];
    return [...brief.alerts].sort((a, b) => {
      const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
      if (bySeverity !== 0) return bySeverity;
      return String(a.roomNumber ?? '').localeCompare(String(b.roomNumber ?? ''), undefined, {
        numeric: true,
      });
    });
  }, [brief]);

  const rulesById = useMemo(() => {
    const map = new Map<string, MorningBriefRuleDto>();
    for (const rule of brief?.rules ?? []) map.set(rule.id, rule);
    return map;
  }, [brief]);

  const hasAnomaly =
    sortedAlerts.length > 0 ||
    (brief?.summary.alertsCritical ?? 0) + (brief?.summary.alertsWarning ?? 0) > 0;

  return (
    <section
      data-testid="morning-brief-panel"
      className="rounded-2xl p-4 sm:p-5 space-y-4"
      style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {hasAnomaly ? (
            <ShieldAlert className="w-4 h-4 shrink-0" style={{ color: 'var(--hc-rose-text)' }} aria-hidden="true" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--hc-emerald-text)' }} aria-hidden="true" />
          )}
          <h2 className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--hc-copper-strong)' }}>
            Brief du Matin (R1–R7)
          </h2>
          {brief && (
            <span className="text-xs font-mono-num truncate" style={{ color: 'var(--hc-text-3)' }}>
              {brief.property.name} · {brief.businessDate}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void fetchBrief()}
          aria-label="Rafraichir le Brief du Matin"
          className="h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
          style={{
            background: 'var(--hc-bg-surface-2)',
            border: '1px solid var(--hc-border)',
            color: 'var(--hc-text-2)',
          }}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Rafraîchir</span>
        </button>
      </div>

      {error && (
        <div
          className="p-3 rounded-xl text-xs"
          style={{ background: 'var(--hc-rose-soft)', color: 'var(--hc-rose-text)', border: '1px solid var(--hc-rose)' }}
        >
          {error}
        </div>
      )}

      {!brief && loading && !error && (
        <div className="text-xs" style={{ color: 'var(--hc-text-3)' }}>
          Chargement du Brief du Matin…
        </div>
      )}

      {brief && (
        <>
          {/* Etat des 7 regles deterministes */}
          <div className="flex flex-wrap gap-1.5" data-testid="morning-brief-rules">
            {(['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'] as const).map((ruleId) => {
              const rule = rulesById.get(ruleId);
              if (!rule) return null;
              return (
                <span
                  key={rule.id}
                  title={`${rule.id} · ${rule.title} — ${rule.message}`}
                  data-testid={`morning-brief-rule-${rule.id}`}
                  data-status={rule.status}
                  className="px-2 py-0.5 rounded-md text-[11px] font-semibold font-mono-num"
                  style={ruleChipStyle(rule.status)}
                >
                  {rule.id}
                </span>
              );
            })}
          </div>

          {/* Etat vert silencieux : aucune anomalie critique ou warning */}
          {!hasAnomaly ? (
            <div
              data-testid="morning-brief-clear"
              className="flex items-center gap-2 text-xs"
              style={{ color: 'var(--hc-emerald-text)' }}
            >
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Aucune anomalie critique ou warning sur les 7 règles et le contre-contrôle Étages.</span>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-3 text-[11px]" style={{ color: 'var(--hc-text-3)' }}>
                <span>
                  <span className="font-mono-num font-semibold" style={{ color: 'var(--hc-rose-text)' }}>
                    {brief.summary.alertsCritical}
                  </span>{' '}
                  critique(s)
                </span>
                <span>
                  <span className="font-mono-num font-semibold" style={{ color: 'var(--hc-amber-text)' }}>
                    {brief.summary.alertsWarning}
                  </span>{' '}
                  warning(s)
                </span>
                <span>
                  Impact total :{' '}
                  <span dir="ltr" className="font-mono-num font-semibold inline-block" style={{ color: 'var(--hc-text-1)' }}>
                    {brief.summary.totalExposureDa}
                  </span>
                </span>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2" data-testid="morning-brief-alerts">
                {sortedAlerts.map((alert, idx) => {
                  const isCritical = alert.severity === 'CRITICAL';
                  return (
                    <article
                      key={`${alert.code}-${alert.roomId ?? 'rule'}-${idx}`}
                      data-testid={`morning-brief-alert-${alert.code}`}
                      data-severity={alert.severity}
                      className="rounded-xl p-3 space-y-1.5"
                      style={alertCardStyle(alert.severity)}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <AlertTriangle
                            className="w-4 h-4 shrink-0"
                            style={{ color: isCritical ? 'var(--hc-rose-text)' : 'var(--hc-amber-text)' }}
                            aria-hidden="true"
                          />
                          <span
                            className="text-xs font-bold"
                            style={{ color: isCritical ? 'var(--hc-rose-text)' : 'var(--hc-amber-text)' }}
                          >
                            {isCritical ? 'CRITIQUE' : 'WARNING'} · {alert.title}
                          </span>
                        </div>
                        <span
                          dir="ltr"
                          className="text-xs font-bold font-mono-num whitespace-nowrap"
                          style={{ color: isCritical ? 'var(--hc-rose-text)' : 'var(--hc-amber-text)' }}
                        >
                          {alert.exposureDa}
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--hc-text-2)' }}>
                        {alert.message}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-[10px]" style={{ color: 'var(--hc-text-3)' }}>
                        {alert.roomNumber && (
                          <span className="px-1.5 py-0.5 rounded font-semibold" style={{ background: 'var(--hc-bg-surface)' }}>
                            Chambre {alert.roomNumber}
                          </span>
                        )}
                        <span className="font-mono-num">{alert.ruleId}</span>
                        <span>Impact : {alert.exposureDa}</span>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
