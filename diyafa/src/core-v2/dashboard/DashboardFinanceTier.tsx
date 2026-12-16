import { Building2, Star, TrendingDown, TrendingUp } from 'lucide-react';
import { DashboardCharts } from './DashboardCharts';
import type { DashboardCopy } from './dashboardI18n';
import { formatMoneyDzd } from './dashboardTypes';
import type { FinancePerformanceDto } from './dashboardTypes';

interface DashboardFinanceTierProps {
  finance: FinancePerformanceDto;
  copy: DashboardCopy;
  onSelectPropertyFilter: (propertyId: number) => void;
}

function DeltaBadge({ deltaPct }: { deltaPct: number | null }) {
  if (deltaPct === null) {
    return (
      <span
        className="px-2 py-0.5 rounded-md text-[11px] font-mono-num"
        style={{ background: 'var(--hc-bg-surface-2)', color: 'var(--hc-text-3)' }}
      >
        —
      </span>
    );
  }
  const positive = deltaPct > 0;
  const negative = deltaPct < 0;
  return (
    <span
      className="px-2 py-0.5 rounded-md text-[11px] font-mono-num inline-flex items-center gap-1 font-semibold"
      style={{
        background: positive
          ? 'var(--hc-emerald-soft)'
          : negative
            ? 'var(--hc-rose-soft)'
            : 'var(--hc-bg-surface-2)',
        color: positive
          ? 'var(--hc-emerald-text)'
          : negative
            ? 'var(--hc-rose-text)'
            : 'var(--hc-text-3)',
      }}
    >
      {positive && <TrendingUp className="w-3 h-3" aria-hidden="true" />}
      {negative && <TrendingDown className="w-3 h-3" aria-hidden="true" />}
      <span>{positive ? `+${deltaPct}%` : `${deltaPct}%`}</span>
    </span>
  );
}

export function DashboardFinanceTier({
  finance,
  copy,
  onSelectPropertyFilter,
}: DashboardFinanceTierProps) {
  const cardStyle: React.CSSProperties = {
    background: 'var(--hc-bg-surface)',
    border: '1px solid var(--hc-border)',
  };

  return (
    <section className="space-y-4" data-testid="dashboard-tier-finance">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--hc-copper-strong)' }}>
          {copy.finSectionTitle}
        </h2>
        <span className="text-xs inline-flex items-center gap-1" style={{ color: 'var(--hc-text-3)' }}>
          <span dir="ltr" className="font-mono-num inline-block">
            {finance.soldNightsCurrent} / {finance.availableRoomNightsCurrent}
          </span>
          <span>{copy.roomNightsUnit}</span>
        </span>
      </div>

      {/* 5 Executive KPI Cards */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
        {/* 1. Occupancy % */}
        <article className="rounded-2xl p-4 space-y-2.5" style={cardStyle}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.kpiOccupancy}</span>
            <DeltaBadge deltaPct={finance.occupancyPct.deltaPct} />
          </div>
          <div className="text-2xl font-bold font-mono-num" style={{ color: 'var(--hc-text-1)' }}>
            {finance.occupancyPct.current}%
          </div>
          <div className="text-[11px] flex items-center gap-1" style={{ color: 'var(--hc-text-3)' }}>
            <span>{copy.prevLabel}</span>
            <span dir="ltr" className="font-mono-num inline-block">{finance.occupancyPct.previous}%</span>
          </div>
        </article>

        {/* 2. ADR */}
        <article className="rounded-2xl p-4 space-y-2.5" style={cardStyle}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.kpiAdr}</span>
            <DeltaBadge deltaPct={finance.adrMinor.deltaPct} />
          </div>
          <div dir="ltr" className="text-2xl font-bold font-mono-num text-start" style={{ color: 'var(--hc-text-1)' }}>
            {formatMoneyDzd(finance.adrMinor.current)}
          </div>
          <div className="text-[11px] flex items-center gap-1" style={{ color: 'var(--hc-text-3)' }}>
            <span>{copy.prevLabel}</span>
            <span dir="ltr" className="font-mono-num inline-block">{formatMoneyDzd(finance.adrMinor.previous)}</span>
          </div>
        </article>

        {/* 3. RevPAR */}
        <article className="rounded-2xl p-4 space-y-2.5" style={cardStyle}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.kpiRevpar}</span>
            <DeltaBadge deltaPct={finance.revparMinor.deltaPct} />
          </div>
          <div dir="ltr" className="text-2xl font-bold font-mono-num text-start" style={{ color: 'var(--hc-copper-strong)' }}>
            {formatMoneyDzd(finance.revparMinor.current)}
          </div>
          <div className="text-[11px] flex items-center gap-1" style={{ color: 'var(--hc-text-3)' }}>
            <span>{copy.prevLabel}</span>
            <span dir="ltr" className="font-mono-num inline-block">{formatMoneyDzd(finance.revparMinor.previous)}</span>
          </div>
        </article>

        {/* 4. Total Revenue (Accommodation vs Restaurant & Extras — strictly NO bar) */}
        <article className="rounded-2xl p-4 space-y-2.5" style={cardStyle}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.kpiTotalRev}</span>
            <DeltaBadge deltaPct={finance.totalRevenueMinor.deltaPct} />
          </div>
          <div dir="ltr" className="text-2xl font-bold font-mono-num text-start" style={{ color: 'var(--hc-text-1)' }}>
            {formatMoneyDzd(finance.totalRevenueMinor.current, true)}
          </div>
          <div className="text-[11px] space-y-0.5" style={{ color: 'var(--hc-text-3)' }}>
            <div>
              {copy.kpiAccommodation}:{' '}
              <span dir="ltr" className="font-mono-num inline-block">{formatMoneyDzd(finance.accommodationRevenueMinor, true)}</span>
            </div>
            <div>
              {copy.kpiRestExtras}:{' '}
              <span dir="ltr" className="font-mono-num inline-block">{formatMoneyDzd(finance.restaurantExtrasRevenueMinor, true)}</span>
            </div>
          </div>
        </article>

        {/* 5. Actual Collections vs Outstanding / Direct Bill */}
        <article className="rounded-2xl p-4 space-y-2.5" style={cardStyle}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.kpiCollections}</span>
            <DeltaBadge deltaPct={finance.collectionsMinor.deltaPct} />
          </div>
          <div dir="ltr" className="text-2xl font-bold font-mono-num text-start" style={{ color: 'var(--hc-emerald-text)' }}>
            {formatMoneyDzd(finance.collectionsMinor.current, true)}
          </div>
          <div className="text-[11px] space-y-0.5" style={{ color: 'var(--hc-text-3)' }}>
            <div>
              {copy.kpiOutstanding}:{' '}
              <span dir="ltr" className="font-mono-num inline-block">{formatMoneyDzd(finance.outstandingMinor, true)}</span>
            </div>
            <div>
              {copy.kpiDirectBill}:{' '}
              <span dir="ltr" className="font-mono-num inline-block">{formatMoneyDzd(finance.directBillMinor, true)}</span>
            </div>
          </div>
        </article>
      </div>

      {/* Comparative Charts & Breakdowns */}
      <DashboardCharts finance={finance} copy={copy} />

      {/* Consolidated Multi-Hotel Comparison Table (ONLY when propertyId=all in MULTI mode) */}
      {finance.propertyComparison && finance.propertyComparison.length > 1 && (
        <div
          data-testid="dashboard-multi-hotel-table"
          className="rounded-2xl p-5 space-y-3"
          style={cardStyle}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4" style={{ color: 'var(--hc-copper-strong)' }} aria-hidden="true" />
              <h3 className="text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
                {copy.multiTableTitle}
              </h3>
            </div>
            <span className="text-xs" style={{ color: 'var(--hc-text-3)' }}>{copy.multiTableHint}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr style={{ color: 'var(--hc-text-3)', borderBottom: '1px solid var(--hc-border)' }}>
                  <th className="py-2.5 text-start font-medium">{copy.colHotel}</th>
                  <th className="py-2.5 text-center font-medium">{copy.colStars}</th>
                  <th className="py-2.5 text-end font-medium">{copy.colOcc}</th>
                  <th className="py-2.5 text-end font-medium">{copy.colAdr}</th>
                  <th className="py-2.5 text-end font-medium">{copy.colRevpar}</th>
                  <th className="py-2.5 text-end font-medium">{copy.colRevenue}</th>
                  <th className="py-2.5 text-end font-medium">{copy.colDelta}</th>
                  <th className="py-2.5 text-end font-medium">{copy.colAlerts}</th>
                </tr>
              </thead>
              <tbody>
                {finance.propertyComparison.map((row) => (
                  <tr
                    key={row.propertyId}
                    onClick={() => onSelectPropertyFilter(row.propertyId)}
                    className="cursor-pointer transition-colors hover:opacity-90"
                    style={{ borderBottom: '1px solid var(--hc-border)' }}
                  >
                    <td className="py-2.5">
                      <button
                        type="button"
                        onClick={() => onSelectPropertyFilter(row.propertyId)}
                        className="text-start font-semibold hover:underline"
                        style={{ color: 'var(--hc-text-1)' }}
                      >
                        {row.name}
                      </button>
                      <div className="text-[11px]" style={{ color: 'var(--hc-text-3)' }}>{row.wilaya}</div>
                    </td>
                    <td className="py-2.5 text-center font-mono-num" style={{ color: 'var(--hc-copper-strong)' }}>
                      <span className="inline-flex items-center gap-0.5">
                        {row.starRating}
                        <Star className="w-3 h-3 fill-current" aria-hidden="true" />
                      </span>
                    </td>
                    <td className="py-2.5 text-end font-mono-num font-semibold" style={{ color: 'var(--hc-text-1)' }}>
                      {row.occupancyPct}%
                    </td>
                    <td className="py-2.5 text-end font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
                      {formatMoneyDzd(row.adrMinor)}
                    </td>
                    <td className="py-2.5 text-end font-mono-num" style={{ color: 'var(--hc-copper-strong)' }}>
                      {formatMoneyDzd(row.revparMinor)}
                    </td>
                    <td className="py-2.5 text-end font-mono-num font-semibold" style={{ color: 'var(--hc-text-1)' }}>
                      {formatMoneyDzd(row.revenueMinor, true)}
                    </td>
                    <td className="py-2.5 text-end">
                      <DeltaBadge deltaPct={row.deltaPct} />
                    </td>
                    <td className="py-2.5 text-end font-mono-num">
                      <span
                        className="px-2 py-0.5 rounded-md font-semibold"
                        style={{
                          background: row.activeAlerts > 0 ? 'var(--hc-amber-soft)' : 'var(--hc-emerald-soft)',
                          color: row.activeAlerts > 0 ? 'var(--hc-amber-text)' : 'var(--hc-emerald-text)',
                        }}
                      >
                        {row.activeAlerts}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
