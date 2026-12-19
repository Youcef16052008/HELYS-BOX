import { useCallback, useEffect, useState } from 'react';
import { Building2, CalendarDays, RefreshCw } from 'lucide-react';
import { apiRequest } from '../api';
import type { PropertyStructureMode, PropertySummary, UserRole } from '../api';
import type { NavTabId } from '../chrome/navConfig';
import type { LocaleId } from '../chrome/preferences';
import { DashboardFinanceTier } from './DashboardFinanceTier';
import { DASHBOARD_I18N } from './dashboardI18n';
import { DashboardOperationsTier } from './DashboardOperationsTier';
import { MorningBriefPanel } from './MorningBriefPanel';
import type { DashboardPeriod, DashboardSummaryDto } from './dashboardTypes';

interface DashboardViewProps {
  userRole: UserRole;
  locale: LocaleId;
  structureMode: PropertyStructureMode;
  properties: readonly PropertySummary[];
  activePropertyId: number;
  onNavigateTab: (tab: NavTabId) => void;
}

const PERIODS: readonly DashboardPeriod[] = ['day', 'week', 'month', 'year'];

function formatWindowRange(start: string, end: string): string {
  return start === end ? start : `${start} → ${end}`;
}

export function DashboardView({
  userRole,
  locale,
  structureMode,
  properties,
  activePropertyId,
  onNavigateTab,
}: DashboardViewProps) {
  const isMulti = structureMode === 'MULTI' && properties.length > 1;
  const canViewMorningBrief =
    userRole === 'ADMIN' || userRole === 'MANAGER' || userRole === 'AUDITOR';
  const [period, setPeriod] = useState<DashboardPeriod>('day');
  const [selectedScope, setSelectedScope] = useState<'all' | number>(() =>
    isMulti ? 'all' : activePropertyId
  );
  const effectiveScope: 'all' | number = isMulti ? selectedScope : activePropertyId;
  const morningBriefPropertyId =
    effectiveScope === 'all' ? activePropertyId : effectiveScope;
  const [summary, setSummary] = useState<DashboardSummaryDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const copy = DASHBOARD_I18N[locale];

  // Housekeeping redirects straight to its dedicated view
  useEffect(() => {
    if (userRole === 'HOUSEKEEPING') {
      onNavigateTab('housekeeping');
    }
  }, [userRole, onNavigateTab]);

  const fetchSummary = useCallback(async () => {
    if (userRole === 'HOUSEKEEPING') return;
    setLoading(true);
    setError(null);
    try {
      const propParam = isMulti ? String(effectiveScope) : String(activePropertyId);
      const data = await apiRequest<DashboardSummaryDto>(
        `/dashboard/summary?propertyId=${encodeURIComponent(propParam)}&period=${period}`
      );
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement tableau de bord.');
    } finally {
      setLoading(false);
    }
  }, [userRole, isMulti, effectiveScope, activePropertyId, period]);

  useEffect(() => {
    if (userRole === 'HOUSEKEEPING') return;
    let active = true;
    const propParam = isMulti ? String(effectiveScope) : String(activePropertyId);
    apiRequest<DashboardSummaryDto>(
      `/dashboard/summary?propertyId=${encodeURIComponent(propParam)}&period=${period}`
    )
      .then((data) => {
        if (!active) return;
        setSummary(data);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Erreur chargement tableau de bord.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userRole, isMulti, effectiveScope, activePropertyId, period]);

  return (
    <div className="space-y-6" data-testid="dashboard-view">
      {/* Top Control Bar */}
      <div
        className="rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)' }}
      >
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl font-bold tracking-tight" style={{ color: 'var(--hc-text-1)' }}>
            {copy.title}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: 'var(--hc-text-3)' }}>
            <span>{copy.subtitle}</span>
            {summary && (
              <span
                data-testid="dashboard-date-comparison"
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md"
                style={{ background: 'var(--hc-copper-soft)', color: 'var(--hc-copper-strong)', border: '1px solid var(--hc-copper-border)' }}
              >
                <CalendarDays className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                  <span dir="ltr" className="font-mono-num inline-block">
                    {formatWindowRange(summary.scope.currentWindow.start, summary.scope.currentWindow.end)}
                  </span>
                  <span>{copy.comparedTo}</span>
                  <span dir="ltr" className="font-mono-num inline-block">
                    {formatWindowRange(summary.scope.previousWindow.start, summary.scope.previousWindow.end)}
                  </span>
                </span>
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Period Selector */}
          <div
            role="group"
            aria-label="Period selector"
            className="inline-flex p-1 rounded-xl gap-1"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
          >
            {PERIODS.map((p) => {
              const active = period === p;
              return (
                <button
                  key={p}
                  type="button"
                  data-testid={`dash-period-${p}`}
                  aria-pressed={active}
                  onClick={() => setPeriod(p)}
                  className="px-3 h-8 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap"
                  style={{
                    background: active ? 'var(--hc-copper)' : 'transparent',
                    color: active ? 'var(--hc-copper-fg)' : 'var(--hc-text-2)',
                  }}
                >
                  {copy.periods[p]}
                </button>
              );
            })}
          </div>

          {/* Conditional Property Selector (STRICTLY hidden in SINGLE mode!) */}
          {isMulti && (
            <div className="relative inline-flex items-center">
              <Building2
                className="w-3.5 h-3.5 absolute start-3 pointer-events-none"
                style={{ color: 'var(--hc-copper-strong)' }}
                aria-hidden="true"
              />
              <select
                data-testid="dash-property-select"
                aria-label="Property filter"
                value={String(selectedScope)}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedScope(val === 'all' ? 'all' : Number(val));
                }}
                className="h-10 ps-8 pe-3 rounded-xl text-xs font-medium outline-none"
                style={{
                  background: 'var(--hc-bg-surface-2)',
                  border: '1px solid var(--hc-copper-border)',
                  color: 'var(--hc-text-1)',
                }}
              >
                <option value="all">{copy.allHotels}</option>
                {properties.map((prop) => (
                  <option key={prop.id} value={String(prop.id)}>
                    {prop.name} ({prop.stars}★)
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={() => void fetchSummary()}
            aria-label={copy.refresh}
            className="h-10 px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5"
            style={{
              background: 'var(--hc-bg-surface-2)',
              border: '1px solid var(--hc-border)',
              color: 'var(--hc-text-2)',
            }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span className="hidden sm:inline">{copy.refresh}</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          className="p-4 rounded-xl text-xs"
          style={{ background: 'var(--hc-rose-soft)', color: 'var(--hc-rose-text)', border: '1px solid var(--hc-rose)' }}
        >
          {error}
        </div>
      )}

      {loading && !summary ? (
        <div
          className="rounded-2xl p-8 text-sm text-center"
          style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-3)' }}
        >
          {copy.loading}
        </div>
      ) : summary ? (
        <>
          {/* Étage A — Opérations en direct (RECEPTION, MANAGER, ADMIN, AUDITOR) */}
          <DashboardOperationsTier
            ops={summary.operationsLive}
            copy={copy}
            onNavigate={onNavigateTab}
          />

          {/* Brief du Matin (R1-R7) — STRICTEMENT Direction : ADMIN / MANAGER / AUDITOR */}
          {canViewMorningBrief && (
            <MorningBriefPanel propertyId={morningBriefPropertyId} />
          )}

          {/* Étage B — Performance & Finance (STRICTEMENT présent seulement si autorisé par le backend) */}
          {summary.financePerformance && (
            <DashboardFinanceTier
              finance={summary.financePerformance}
              copy={copy}
              onSelectPropertyFilter={(propId) => setSelectedScope(propId)}
            />
          )}
        </>
      ) : null}
    </div>
  );
}
