import { AlertTriangle, BedDouble, LogIn, LogOut } from 'lucide-react';
import type { NavTabId } from '../chrome/navConfig';
import type { DashboardCopy } from './dashboardI18n';
import { formatMoneyDzd } from './dashboardTypes';
import type { OperationsLiveDto } from './dashboardTypes';

interface DashboardOperationsTierProps {
  ops: OperationsLiveDto;
  copy: DashboardCopy;
  onNavigate: (tab: NavTabId) => void;
}

export function DashboardOperationsTier({
  ops,
  copy,
  onNavigate,
}: DashboardOperationsTierProps) {
  const cardStyle: React.CSSProperties = {
    background: 'var(--hc-bg-surface)',
    border: '1px solid var(--hc-border)',
  };

  return (
    <section className="space-y-3" data-testid="dashboard-tier-operations">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--hc-copper-strong)' }}>
          {copy.opsSectionTitle}
        </h2>
        <span className="text-xs font-mono-num" style={{ color: 'var(--hc-text-3)' }}>
          {ops.businessDate}
        </span>
      </div>

      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* 1. Arrivals Today */}
        <button
          type="button"
          data-testid="ops-card-arrivals"
          onClick={() => onNavigate('frontdesk')}
          className="rounded-2xl p-4 text-start transition-all hover:translate-y-[-1px] space-y-3"
          style={cardStyle}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.opsArrivals}</span>
            <LogIn className="w-4 h-4" style={{ color: 'var(--hc-copper-strong)' }} aria-hidden="true" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono-num" style={{ color: 'var(--hc-text-1)' }}>
              {ops.arrivals.checkedIn} / {ops.arrivals.expected}
            </span>
            <span className="text-xs" style={{ color: 'var(--hc-text-3)' }}>{copy.opsArrivalsSub}</span>
          </div>
          <div className="space-y-1">
            <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--hc-bg-surface-2)' }}>
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${ops.arrivals.progressPct}%`, background: 'var(--hc-copper)' }}
              />
            </div>
            <div className="text-[11px] font-mono-num text-end" style={{ color: 'var(--hc-text-3)' }}>
              {ops.arrivals.progressPct}%
            </div>
          </div>
        </button>

        {/* 2. Departures Today */}
        <button
          type="button"
          data-testid="ops-card-departures"
          onClick={() => onNavigate(ops.departures.unpaidCount > 0 ? 'folio' : 'frontdesk')}
          className="rounded-2xl p-4 text-start transition-all hover:translate-y-[-1px] space-y-3"
          style={cardStyle}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.opsDepartures}</span>
            <LogOut className="w-4 h-4" style={{ color: 'var(--hc-copper-strong)' }} aria-hidden="true" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono-num" style={{ color: 'var(--hc-text-1)' }}>
              {ops.departures.checkedOut} / {ops.departures.expected}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            {ops.departures.unpaidCount > 0 ? (
              <span
                className="px-2 py-0.5 rounded-md font-medium inline-flex items-center gap-1 flex-wrap"
                style={{ background: 'var(--hc-rose-soft)', color: 'var(--hc-rose-text)' }}
              >
                <span className="font-mono-num">{ops.departures.unpaidCount}</span>
                <span>{copy.opsDeparturesUnpaid}</span>
                <span>·</span>
                <span dir="ltr" className="font-mono-num inline-block">
                  {formatMoneyDzd(ops.departures.unpaidBalanceMinor)}
                </span>
              </span>
            ) : (
              <span
                className="px-2 py-0.5 rounded-md font-medium"
                style={{ background: 'var(--hc-emerald-soft)', color: 'var(--hc-emerald-text)' }}
              >
                {copy.opsDeparturesSettled}
              </span>
            )}
          </div>
        </button>

        {/* 3. Live Occupancy */}
        <button
          type="button"
          data-testid="ops-card-occupancy"
          onClick={() => onNavigate('housekeeping')}
          className="rounded-2xl p-4 text-start transition-all hover:translate-y-[-1px] space-y-3"
          style={cardStyle}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.opsOccupancy}</span>
            <BedDouble className="w-4 h-4" style={{ color: 'var(--hc-copper-strong)' }} aria-hidden="true" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono-num" style={{ color: 'var(--hc-text-1)' }}>
              {ops.occupancyNow.occupied} / {ops.occupancyNow.sellableRooms}
            </span>
            <span className="text-sm font-semibold font-mono-num" style={{ color: 'var(--hc-copper-strong)' }}>
              {ops.occupancyNow.occupancyPct}%
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span style={{ color: 'var(--hc-emerald-text)' }}>
              {copy.opsClean}: <span className="font-mono-num">{ops.occupancyNow.vacantCleanInspected}</span>
            </span>
            <span style={{ color: 'var(--hc-amber-text)' }}>
              {copy.opsDirty}: <span className="font-mono-num">{ops.occupancyNow.vacantDirtyPickup}</span>
            </span>
            <span style={{ color: 'var(--hc-rose-text)' }}>
              {copy.opsOoo}: <span className="font-mono-num">{ops.occupancyNow.ooo}</span>
            </span>
          </div>
        </button>

        {/* 4. Active Alerts */}
        <button
          type="button"
          data-testid="ops-card-alerts"
          onClick={() =>
            onNavigate(
              ops.alerts.unsettledDepartures > 0 || ops.alerts.openCashierSessions > 0
                ? 'folio'
                : 'frontdesk'
            )
          }
          className="rounded-2xl p-4 text-start transition-all hover:translate-y-[-1px] space-y-2.5"
          style={{
            ...cardStyle,
            borderColor: ops.alerts.total > 0 ? 'var(--hc-copper-border)' : 'var(--hc-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.opsAlerts}</span>
            <AlertTriangle
              className="w-4 h-4"
              style={{ color: ops.alerts.total > 0 ? 'var(--hc-amber-text)' : 'var(--hc-emerald-text)' }}
              aria-hidden="true"
            />
          </div>
          <div className="text-2xl font-bold font-mono-num" style={{ color: 'var(--hc-text-1)' }}>
            {ops.alerts.total}
          </div>
          {ops.alerts.total === 0 ? (
            <div className="text-[11px]" style={{ color: 'var(--hc-emerald-text)' }}>{copy.opsNoAlerts}</div>
          ) : (
            <div className="flex flex-wrap gap-1.5 text-[10px]">
              {ops.alerts.queueGuests > 0 && (
                <span className="px-1.5 py-0.5 rounded" style={{ background: 'var(--hc-amber-soft)', color: 'var(--hc-amber-text)' }}>
                  {copy.alertQueue}: <span className="font-mono-num">{ops.alerts.queueGuests}</span>
                </span>
              )}
              {ops.alerts.unsettledDepartures > 0 && (
                <span className="px-1.5 py-0.5 rounded" style={{ background: 'var(--hc-rose-soft)', color: 'var(--hc-rose-text)' }}>
                  {copy.alertUnpaidDep}: <span className="font-mono-num">{ops.alerts.unsettledDepartures}</span>
                </span>
              )}
              {ops.alerts.openCashierSessions > 0 && (
                <span className="px-1.5 py-0.5 rounded" style={{ background: 'var(--hc-copper-soft)', color: 'var(--hc-copper-strong)' }}>
                  {copy.alertOpenCashier}: <span className="font-mono-num">{ops.alerts.openCashierSessions}</span>
                </span>
              )}
              {ops.alerts.unresolvedTracesToday > 0 && (
                <span className="px-1.5 py-0.5 rounded" style={{ background: 'var(--hc-bg-surface-2)', color: 'var(--hc-text-2)' }}>
                  {copy.alertTraces}: <span className="font-mono-num">{ops.alerts.unresolvedTracesToday}</span>
                </span>
              )}
              {ops.alerts.skipSleepDiscrepancies > 0 && (
                <span className="px-1.5 py-0.5 rounded" style={{ background: 'var(--hc-rose-soft)', color: 'var(--hc-rose-text)' }}>
                  {copy.alertSkipSleep}: <span className="font-mono-num">{ops.alerts.skipSleepDiscrepancies}</span>
                </span>
              )}
            </div>
          )}
        </button>
      </div>
    </section>
  );
}
