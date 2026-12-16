import { useState } from 'react';
import type { DashboardCopy } from './dashboardI18n';
import { formatMoneyDzd } from './dashboardTypes';
import type { FinancePerformanceDto } from './dashboardTypes';

interface DashboardChartsProps {
  finance: FinancePerformanceDto;
  copy: DashboardCopy;
}

export function DashboardCharts({ finance, copy }: DashboardChartsProps) {
  const [mode, setMode] = useState<'revenue' | 'occupancy'>('revenue');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const series = finance.series;
  const chartW = 560;
  const chartH = 210;
  const padL = 44;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const currentVals = series.map((pt) =>
    mode === 'revenue' ? pt.currentRevenueMinor : pt.currentOccupancyPct
  );
  const prevVals = series.map((pt) =>
    mode === 'revenue' ? pt.previousRevenueMinor : pt.previousOccupancyPct
  );
  const maxVal = Math.max(
    mode === 'occupancy' ? 100 : 100_000,
    ...currentVals,
    ...prevVals
  );

  const points = series.map((pt, idx) => {
    const x =
      series.length <= 1
        ? padL + plotW / 2
        : padL + (idx / (series.length - 1)) * plotW;
    const curVal = mode === 'revenue' ? pt.currentRevenueMinor : pt.currentOccupancyPct;
    const prevVal = mode === 'revenue' ? pt.previousRevenueMinor : pt.previousOccupancyPct;
    const yCur = padT + plotH - (curVal / maxVal) * plotH;
    const yPrev = padT + plotH - (prevVal / maxVal) * plotH;
    return { x, yCur, yPrev, curVal, prevVal, label: pt.label, key: pt.key };
  });

  const curLine = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.yCur.toFixed(1)}`)
    .join(' ');
  const prevLine = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.yPrev.toFixed(1)}`)
    .join(' ');
  const curArea =
    points.length > 0
      ? `${curLine} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

  const activePoint = hoveredIdx !== null ? points[hoveredIdx] ?? null : null;

  return (
    <div className="grid xl:grid-cols-12 gap-4">
      {/* Block 1: Comparative Revenue / Occupancy SVG Chart */}
      <div
        className="xl:col-span-7 rounded-2xl p-5 space-y-4"
        style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
              {copy.chartTitle}
            </h3>
            <div className="flex flex-wrap items-center gap-4 mt-1 text-[11px]" style={{ color: 'var(--hc-text-3)' }}>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 rounded-full inline-block" style={{ background: 'var(--hc-copper)' }} />
                <span>{copy.chartCurrentLegend}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0 inline-block border-t border-dashed" style={{ borderColor: 'var(--hc-chart-prev)' }} />
                <span>{copy.chartPrevLegend}</span>
              </span>
              {finance.nMinusOneMonthMarker && (
                <span className="inline-flex items-center gap-1" style={{ color: 'var(--hc-copper-strong)' }}>
                  <span>{copy.chartN1Marker}:</span>
                  <span dir="ltr" className="font-mono-num inline-block">
                    {finance.nMinusOneMonthMarker.occupancyPct}% · {formatMoneyDzd(finance.nMinusOneMonthMarker.revenueMinor, true)}
                  </span>
                </span>
              )}
            </div>
          </div>

          <div
            className="inline-flex p-0.5 rounded-lg gap-0.5"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
          >
            {(
              [
                { id: 'revenue', label: copy.chartModeRev },
                { id: 'occupancy', label: copy.chartModeOcc },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                aria-pressed={mode === btn.id}
                onClick={() => setMode(btn.id)}
                className="px-2.5 h-7 rounded-md text-[11px] font-medium transition-colors"
                style={{
                  background: mode === btn.id ? 'var(--hc-copper)' : 'transparent',
                  color: mode === btn.id ? 'var(--hc-copper-fg)' : 'var(--hc-text-2)',
                }}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="w-full h-52 overflow-visible"
            role="img"
            aria-label={copy.chartTitle}
          >
            <defs>
              <linearGradient id="dashCopperFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--hc-copper)" stopOpacity="0.28" />
                <stop offset="100%" stopColor="var(--hc-copper)" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Horizontal gridlines */}
            {[0, 0.25, 0.5, 0.75, 1].map((step) => {
              const y = padT + plotH - step * plotH;
              const tickVal = maxVal * step;
              const tickText =
                mode === 'occupancy'
                  ? `${Math.round(tickVal)}%`
                  : `${Math.round(tickVal / 100_000)}k`;
              return (
                <g key={step}>
                  <line x1={padL} y1={y} x2={chartW - padR} y2={y} stroke="var(--hc-chart-grid)" strokeWidth="1" />
                  <text x={padL - 8} y={y + 3} textAnchor="end" fontSize="9.5" fill="var(--hc-text-3)">
                    {tickText}
                  </text>
                </g>
              );
            })}

            {curArea && <path d={curArea} fill="url(#dashCopperFill)" />}
            {prevLine && (
              <path
                d={prevLine}
                fill="none"
                stroke="var(--hc-chart-prev)"
                strokeWidth="1.7"
                strokeDasharray="4 4"
              />
            )}
            {curLine && (
              <path
                d={curLine}
                fill="none"
                stroke="var(--hc-copper)"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {/* Interactive data points & x labels */}
            {points.map((pt, idx) => (
              <g
                key={pt.key}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={pt.x - 16}
                  y={padT}
                  width={32}
                  height={plotH + padB}
                  fill="transparent"
                />
                {hoveredIdx === idx && (
                  <line
                    x1={pt.x}
                    y1={padT}
                    x2={pt.x}
                    y2={padT + plotH}
                    stroke="var(--hc-copper-border)"
                    strokeDasharray="3 3"
                  />
                )}
                <circle
                  cx={pt.x}
                  cy={pt.yPrev}
                  r={hoveredIdx === idx ? 3.5 : 2.2}
                  fill="var(--hc-chart-prev)"
                />
                <circle
                  cx={pt.x}
                  cy={pt.yCur}
                  r={hoveredIdx === idx ? 5 : 3.4}
                  fill="var(--hc-copper-strong)"
                  stroke="var(--hc-bg-surface)"
                  strokeWidth="1.6"
                />
                <text
                  x={pt.x}
                  y={chartH - 8}
                  textAnchor="middle"
                  fontSize="9.5"
                  fill="var(--hc-text-3)"
                >
                  {pt.label}
                </text>
              </g>
            ))}
          </svg>

          {activePoint && (
            <div
              className="mt-2 px-3 py-2 rounded-xl text-xs flex flex-wrap items-center justify-between gap-3"
              style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-copper-border)' }}
            >
              <span dir="ltr" className="font-semibold font-mono-num" style={{ color: 'var(--hc-text-1)' }}>{activePoint.key}</span>
              <span style={{ color: 'var(--hc-copper-strong)' }}>
                {copy.chartCurrentLegend}:{' '}
                <span dir="ltr" className="font-mono-num inline-block">
                  {mode === 'revenue' ? formatMoneyDzd(activePoint.curVal) : `${activePoint.curVal}%`}
                </span>
              </span>
              <span style={{ color: 'var(--hc-text-3)' }}>
                {copy.chartPrevLegend}:{' '}
                <span dir="ltr" className="font-mono-num inline-block">
                  {mode === 'revenue' ? formatMoneyDzd(activePoint.prevVal) : `${activePoint.prevVal}%`}
                </span>
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Block 2: Dual Breakdown (Payment Methods & Booking Sources) */}
      <div
        className="xl:col-span-5 rounded-2xl p-5 space-y-5"
        style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)' }}
      >
        {/* Payment Methods */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--hc-text-2)' }}>
            {copy.payMethodsTitle}
          </h3>
          <div className="space-y-2">
            {finance.paymentMethods.map((pm) => (
              <div key={pm.key} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span style={{ color: 'var(--hc-text-1)' }}>{copy.paymentLabels[pm.key]}</span>
                  <span className="font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
                    {formatMoneyDzd(pm.amountMinor, true)} · {pm.sharePct}%
                  </span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--hc-bg-surface-2)' }}>
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.max(pm.sharePct > 0 ? 4 : 0, pm.sharePct)}%`, background: 'var(--hc-copper)' }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Booking Sources */}
        <div className="space-y-2.5 pt-4" style={{ borderTop: '1px solid var(--hc-border)' }}>
          <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--hc-text-2)' }}>
            {copy.bookingSourcesTitle}
          </h3>
          <div className="space-y-2">
            {finance.bookingSources.map((src) => (
              <div key={src.key} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span style={{ color: 'var(--hc-text-1)' }}>{copy.sourceLabels[src.key]}</span>
                  <span className="inline-flex items-center gap-1" style={{ color: 'var(--hc-text-2)' }}>
                    <span className="font-mono-num">{src.count}</span>
                    <span>{copy.resShort}</span>
                    <span>·</span>
                    <span className="font-mono-num">{src.sharePct}%</span>
                  </span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--hc-bg-surface-2)' }}>
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.max(src.sharePct > 0 ? 4 : 0, src.sharePct)}%`, background: 'var(--hc-emerald)' }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
