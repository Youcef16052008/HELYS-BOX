import { Building2, Layers, Sparkles } from 'lucide-react';
import { computeHotelStudioPreview } from './onboardingDraft';
import type { HotelDraft } from './onboardingDraft';
import type { OnboardingCopy } from './onboardingI18n';

interface OnboardingStudioPanelProps {
  mode: 'SINGLE' | 'MULTI';
  hotels: HotelDraft[];
  activeHotelIndex: number;
  occupancyPct: number;
  onChangeOccupancy: (pct: number) => void;
  copy: OnboardingCopy;
}

const DONUT_PALETTE = [
  'var(--hc-copper)',
  '#10b981',
  '#38bdf8',
  '#a78bfa',
  '#f59e0b',
];

function formatCompactDa(da: number): string {
  if (da >= 1_000_000) return `${(da / 1_000_000).toFixed(2)} M DA`;
  return `${Math.round(da).toLocaleString('fr-DZ')} DA`;
}

export function OnboardingStudioPanel({
  mode,
  hotels,
  activeHotelIndex,
  occupancyPct,
  onChangeOccupancy,
  copy,
}: OnboardingStudioPanelProps) {
  const activeHotel = hotels[activeHotelIndex] ?? hotels[0];
  const preview = computeHotelStudioPreview(activeHotel, occupancyPct);
  const maxFloorRev = Math.max(1, ...preview.byFloor.map((f) => f.dailyPotentialDa));

  // SVG Donut calculation (circumference r=44 => 2*pi*44 = 276.46)
  const radius = 44;
  const circ = 2 * Math.PI * radius;
  const activeCategories = preview.byCategory.filter((c) => c.count > 0);
  const donutSegments = activeCategories.reduce<
    Array<(typeof activeCategories)[number] & { color: string; dash: number; offset: number }>
  >((acc, c, idx) => {
    const ratio = preview.totalRooms > 0 ? c.count / preview.totalRooms : 0;
    const dash = ratio * circ;
    const prev = acc[acc.length - 1];
    const offset = prev ? prev.offset - prev.dash : 0;
    acc.push({
      ...c,
      color: DONUT_PALETTE[idx % DONUT_PALETTE.length],
      dash,
      offset,
    });
    return acc;
  }, []);

  // Projection curve across 40%..95% occupancy (6 anchor points)
  const curveAnchors = [40, 50, 60, 70, 80, 95];
  const maxMonthlyAt95 = Math.max(1, preview.dailyPotentialDa * 0.95 * 30);
  const chartW = 280;
  const chartH = 74;
  const padX = 10;
  const padY = 8;
  const curveCoords = curveAnchors.map((occ, idx) => {
    const x = padX + (idx / (curveAnchors.length - 1)) * (chartW - padX * 2);
    const rev = preview.dailyPotentialDa * (occ / 100) * 30;
    const y = chartH - padY - (rev / maxMonthlyAt95) * (chartH - padY * 2);
    return { x, y, occ, rev };
  });
  const linePath = curveCoords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${(chartW - padX).toFixed(1)} ${(chartH - padY).toFixed(1)} L ${padX.toFixed(1)} ${(chartH - padY).toFixed(1)} Z`;

  const markerX = padX + ((occupancyPct - 40) / 55) * (chartW - padX * 2);
  const markerY = chartH - padY - (preview.monthlyProjectedDa / maxMonthlyAt95) * (chartH - padY * 2);

  return (
    <aside
      data-testid="onboarding-studio-panel"
      className="rounded-2xl p-5 space-y-5 lg:sticky lg:top-6"
      style={{
        background: 'var(--hc-bg-surface)',
        border: '1px solid var(--hc-border)',
        boxShadow: 'var(--hc-shadow-float)',
      }}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 pb-3" style={{ borderBottom: '1px solid var(--hc-border)' }}>
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest" style={{ color: 'var(--hc-copper-strong)' }}>
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{copy.studioTitle}</span>
          </div>
          <p className="text-xs mt-1" style={{ color: 'var(--hc-text-3)' }}>
            {activeHotel.name || copy.studioSubtitle}
          </p>
        </div>
        <span
          className="px-2.5 py-1 rounded-md text-[11px] font-mono-num shrink-0"
          style={{ background: 'var(--hc-copper-soft)', color: 'var(--hc-copper-strong)', border: '1px solid var(--hc-copper-border)' }}
        >
          {activeHotel.starRating > 0 ? `${activeHotel.starRating}★` : '—'}
        </span>
      </div>

      {/* Top 3 live counters */}
      <div className="grid grid-cols-3 gap-2.5">
        {[
          { label: copy.studioRooms, val: String(preview.totalRooms) },
          { label: copy.studioFloors, val: String(preview.floorCount) },
          { label: copy.studioAvgRate, val: `${preview.avgRateDa.toLocaleString('fr-DZ')} DA` },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl p-2.5"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
          >
            <div className="text-[11px]" style={{ color: 'var(--hc-text-3)' }}>{item.label}</div>
            <div className="text-sm font-semibold font-mono-num mt-0.5 truncate" style={{ color: 'var(--hc-text-1)' }}>
              {item.val}
            </div>
          </div>
        ))}
      </div>

      {/* 1. Category Distribution Donut */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--hc-text-2)' }}>
          {copy.studioDonutTitle}
        </h3>
        <div className="flex items-center gap-4">
          <svg viewBox="0 0 112 112" className="w-24 h-24 shrink-0" role="img" aria-label={copy.studioDonutTitle}>
            <circle cx="56" cy="56" r={radius} fill="none" stroke="var(--hc-border)" strokeWidth="12" />
            <g transform="rotate(-90 56 56)">
              {donutSegments.map((seg) => (
                <circle
                  key={seg.code}
                  cx="56"
                  cy="56"
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth="12"
                  strokeDasharray={`${seg.dash} ${circ - seg.dash}`}
                  strokeDashoffset={seg.offset}
                />
              ))}
            </g>
            <text x="56" y="53" textAnchor="middle" fill="var(--hc-text-1)" fontSize="16" fontWeight="700">
              {preview.totalRooms}
            </text>
            <text x="56" y="67" textAnchor="middle" fill="var(--hc-text-3)" fontSize="9">
              {copy.studioRooms}
            </text>
          </svg>
          <div className="flex-1 min-w-0 space-y-1.5">
            {preview.byCategory.map((cat, idx) => (
              <div key={cat.code} className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ background: DONUT_PALETTE[idx % DONUT_PALETTE.length] }}
                  />
                  <span className="truncate font-medium" style={{ color: 'var(--hc-text-1)' }}>
                    {cat.code} · {cat.name}
                  </span>
                </div>
                <span className="font-mono-num shrink-0" style={{ color: 'var(--hc-text-2)' }}>
                  {cat.count} ({cat.sharePct}%)
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 2. Floor Capacity & Daily Potential Revenue Horizontal Bars */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--hc-text-2)' }}>
          <Layers className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{copy.studioFloorBarsTitle}</span>
        </h3>
        <div className="space-y-2">
          {preview.byFloor.map((fl) => {
            const pct = Math.max(6, Math.round((fl.dailyPotentialDa / maxFloorRev) * 100));
            return (
              <div key={fl.floor} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium inline-flex items-center gap-1" style={{ color: 'var(--hc-text-2)' }}>
                    <span>{copy.floorPrefix}</span>
                    <span className="font-mono-num">{fl.floor}</span>
                    <span>·</span>
                    <span className="font-mono-num">{fl.count}</span>
                    <span>{copy.roomsShort}</span>
                  </span>
                  <span className="inline-flex items-center gap-0.5" style={{ color: 'var(--hc-copper-strong)' }}>
                    <span dir="ltr" className="font-mono-num inline-block">{formatCompactDa(fl.dailyPotentialDa)}</span>
                    <span>{copy.perDayUnit}</span>
                  </span>
                </div>
                <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--hc-bg-surface-2)' }}>
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${pct}%`, background: 'var(--hc-copper)' }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Interactive Occupancy Simulator Slider (40% -> 95%) */}
      <div
        className="rounded-xl p-3.5 space-y-3"
        style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-copper-border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="studio-occ-slider" className="text-xs font-semibold" style={{ color: 'var(--hc-text-1)' }}>
            {copy.studioSimTitle}
          </label>
          <span
            data-testid="studio-occ-value"
            className="text-xs font-mono-num font-bold px-2 py-0.5 rounded"
            style={{ background: 'var(--hc-copper)', color: 'var(--hc-copper-fg)' }}
          >
            {occupancyPct}%
          </span>
        </div>

        <input
          id="studio-occ-slider"
          type="range"
          min={40}
          max={95}
          step={1}
          value={occupancyPct}
          onChange={(e) => onChangeOccupancy(Number(e.target.value))}
          className="w-full accent-[#c98a5b] cursor-pointer"
        />

        <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full h-16 overflow-visible" aria-hidden="true">
          <defs>
            <linearGradient id="helysCopperArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--hc-copper)" stopOpacity="0.34" />
              <stop offset="100%" stopColor="var(--hc-copper)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <path d={areaPath} fill="url(#helysCopperArea)" />
          <path d={linePath} fill="none" stroke="var(--hc-copper)" strokeWidth="2.2" strokeLinecap="round" />
          <line x1={markerX} y1={padY} x2={markerX} y2={chartH - padY} stroke="var(--hc-copper-border)" strokeDasharray="3 3" />
          <circle cx={markerX} cy={markerY} r="4.5" fill="var(--hc-copper-strong)" stroke="var(--hc-bg-surface)" strokeWidth="2" />
        </svg>

        <div className="grid grid-cols-2 gap-2 pt-1" style={{ borderTop: '1px solid var(--hc-border)' }}>
          <div>
            <div className="text-[11px]" style={{ color: 'var(--hc-text-3)' }}>{copy.studioProjectedCa}</div>
            <div data-testid="studio-projected-ca" className="text-sm font-bold font-mono-num" style={{ color: 'var(--hc-copper-strong)' }}>
              {formatCompactDa(preview.monthlyProjectedDa)}
            </div>
          </div>
          <div>
            <div className="text-[11px]" style={{ color: 'var(--hc-text-3)' }}>{copy.studioEstRevpar}</div>
            <div data-testid="studio-est-revpar" className="text-sm font-bold font-mono-num" style={{ color: 'var(--hc-text-1)' }}>
              {preview.estRevparDa.toLocaleString('fr-DZ')} DA
            </div>
          </div>
        </div>
      </div>

      {/* 4. Architectural Floor-by-Floor Room Grid */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--hc-text-2)' }}>
          {copy.studioGridTitle}
        </h3>
        <div className="space-y-2 max-h-40 overflow-y-auto pe-1">
          {preview.byFloor.map((fl) => (
            <div key={fl.floor} className="flex items-start gap-2">
              <span
                className="text-[10px] font-mono-num px-1.5 py-0.5 rounded shrink-0 mt-0.5"
                style={{ background: 'var(--hc-bg-surface-2)', color: 'var(--hc-text-3)', border: '1px solid var(--hc-border)' }}
              >
                F{fl.floor}
              </span>
              <div className="flex flex-wrap gap-1">
                {fl.rooms.slice(0, 24).map((rm, idx) => (
                  <span
                    key={`${fl.floor}-${rm.num}-${idx}`}
                    className="px-1.5 py-0.5 rounded text-[10px] font-mono-num"
                    style={{
                      background: rm.isDup ? 'var(--hc-rose-soft)' : 'var(--hc-bg-surface-2)',
                      color: rm.isDup ? 'var(--hc-rose-text)' : 'var(--hc-text-2)',
                      border: `1px solid ${rm.isDup ? 'var(--hc-rose)' : 'var(--hc-border)'}`,
                    }}
                  >
                    {rm.num}
                  </span>
                ))}
                {fl.rooms.length > 24 && (
                  <span className="text-[10px] font-mono-num px-1" style={{ color: 'var(--hc-text-3)' }}>
                    +{fl.rooms.length - 24}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 5. Multi-Hotel Instant Comparison Table */}
      {mode === 'MULTI' && hotels.length > 1 && (
        <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--hc-border)' }}>
          <h3 className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--hc-copper-strong)' }}>
            <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{copy.studioMultiTitle}</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr style={{ color: 'var(--hc-text-3)', borderBottom: '1px solid var(--hc-border)' }}>
                  <th className="py-1.5 text-start font-medium">{copy.colHotelShort}</th>
                  <th className="py-1.5 text-end font-medium">{copy.roomsShort}</th>
                  <th className="py-1.5 text-end font-medium">
                    {copy.colRevMonth} (<span className="font-mono-num">{occupancyPct}%</span>)
                  </th>
                </tr>
              </thead>
              <tbody>
                {hotels.map((h, idx) => {
                  const snap = computeHotelStudioPreview(h, occupancyPct);
                  return (
                    <tr
                      key={h.id}
                      style={{
                        borderBottom: '1px solid var(--hc-border)',
                        background: idx === activeHotelIndex ? 'var(--hc-copper-soft)' : 'transparent',
                      }}
                    >
                      <td className="py-1.5 font-medium truncate max-w-[130px]" style={{ color: 'var(--hc-text-1)' }}>
                        {h.name || `#${idx + 1}`}
                      </td>
                      <td className="py-1.5 text-end font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
                        {snap.totalRooms}
                      </td>
                      <td className="py-1.5 text-end font-mono-num font-semibold" style={{ color: 'var(--hc-copper-strong)' }}>
                        {formatCompactDa(snap.monthlyProjectedDa)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </aside>
  );
}
