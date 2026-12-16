import { Check } from 'lucide-react';
import { CHROME_I18N } from './chromeI18n';
import type { LayoutId, LocaleId } from './preferences';

const LAYOUT_ORDER: readonly LayoutId[] = [
  'classic',
  'obsidian-rail',
  'executive-topnav',
  'floating-dock',
  'reception-pro',
];

function LayoutWireframe({ id }: { id: LayoutId }) {
  if (id === 'executive-topnav') {
    return (
      <svg viewBox="0 0 180 100" className="w-full h-24 rounded-lg" aria-hidden="true">
        <rect width="180" height="100" rx="8" fill="var(--hc-bg-app)" stroke="var(--hc-border)" />
        <rect x="1" y="1" width="178" height="18" rx="7" fill="var(--hc-bg-surface)" />
        <line x1="1" y1="19" x2="179" y2="19" stroke="var(--hc-border)" />
        <rect x="10" y="7" width="18" height="6" rx="2" fill="var(--hc-accent-bg)" />
        <rect x="36" y="7" width="18" height="6" rx="2" fill="var(--hc-text-3)" opacity="0.45" />
        <rect x="58" y="7" width="18" height="6" rx="2" fill="var(--hc-text-3)" opacity="0.3" />
        <rect x="80" y="7" width="18" height="6" rx="2" fill="var(--hc-text-3)" opacity="0.3" />
        <rect x="142" y="6" width="28" height="8" rx="3" fill="var(--hc-bg-active)" />
        <rect x="10" y="28" width="160" height="22" rx="5" fill="var(--hc-bg-surface)" stroke="var(--hc-border)" />
        <rect x="10" y="56" width="160" height="34" rx="5" fill="var(--hc-bg-surface)" stroke="var(--hc-border)" />
      </svg>
    );
  }

  if (id === 'floating-dock') {
    return (
      <svg viewBox="0 0 180 100" className="w-full h-24 rounded-lg" aria-hidden="true">
        <rect width="180" height="100" rx="8" fill="var(--hc-bg-sidebar)" stroke="var(--hc-border)" />
        <rect x="7" y="7" width="20" height="86" rx="6" fill="var(--hc-bg-surface)" stroke="var(--hc-border-strong)" />
        <circle cx="17" cy="18" r="3.5" fill="var(--hc-accent-bg)" />
        <rect x="12" y="28" width="10" height="8" rx="2.5" fill="var(--hc-bg-active)" />
        <rect x="12" y="40" width="10" height="8" rx="2.5" fill="var(--hc-text-3)" opacity="0.3" />
        <rect x="12" y="52" width="10" height="8" rx="2.5" fill="var(--hc-text-3)" opacity="0.3" />
        <rect x="33" y="7" width="140" height="86" rx="8" fill="var(--hc-bg-surface)" stroke="var(--hc-border-strong)" />
        <line x1="33" y1="22" x2="173" y2="22" stroke="var(--hc-border)" />
        <rect x="42" y="30" width="122" height="20" rx="4" fill="var(--hc-bg-surface-2)" />
        <rect x="42" y="56" width="122" height="28" rx="4" fill="var(--hc-bg-surface-2)" />
      </svg>
    );
  }

  if (id === 'reception-pro') {
    return (
      <svg viewBox="0 0 180 100" className="w-full h-24 rounded-lg" aria-hidden="true">
        <rect width="180" height="100" rx="8" fill="var(--hc-bg-app)" stroke="var(--hc-border)" />
        <rect x="1" y="1" width="44" height="98" rx="6" fill="var(--hc-bg-sidebar)" />
        <line x1="45" y1="1" x2="45" y2="99" stroke="var(--hc-border)" />
        <rect x="8" y="10" width="22" height="5" rx="2" fill="var(--hc-accent-bg)" />
        {[24, 36, 48, 60].map((y, idx) => (
          <g key={y}>
            <rect x="7" y={y} width="32" height="8" rx="2.5" fill={idx === 0 ? 'var(--hc-bg-active)' : 'transparent'} />
            <rect x="10" y={y + 2.5} width="16" height="3" rx="1.5" fill="var(--hc-text-2)" opacity="0.7" />
            <rect x="31" y={y + 1.5} width="6" height="5" rx="1.5" fill="var(--hc-border-strong)" />
          </g>
        ))}
        <line x1="45" y1="18" x2="179" y2="18" stroke="var(--hc-border)" />
        <rect x="53" y="26" width="118" height="20" rx="4" fill="var(--hc-bg-surface)" stroke="var(--hc-border)" />
        <rect x="53" y="52" width="118" height="26" rx="4" fill="var(--hc-bg-surface)" stroke="var(--hc-border)" />
        <rect x="45" y="86" width="134" height="13" fill="var(--hc-bg-sidebar)" />
        <line x1="45" y1="86" x2="179" y2="86" stroke="var(--hc-border)" />
        <circle cx="54" cy="92.5" r="2.2" fill="var(--hc-emerald)" />
        <rect x="60" y="91" width="38" height="3" rx="1.5" fill="var(--hc-text-3)" opacity="0.6" />
        <rect x="136" y="91" width="34" height="3" rx="1.5" fill="var(--hc-text-3)" opacity="0.6" />
      </svg>
    );
  }

  if (id === 'obsidian-rail') {
    return (
      <svg viewBox="0 0 180 100" className="w-full h-24 rounded-lg" aria-hidden="true">
        <rect width="180" height="100" rx="8" fill="var(--hc-bg-app)" stroke="var(--hc-border)" />
        <rect x="1" y="1" width="42" height="98" rx="6" fill="var(--hc-bg-sidebar)" />
        <line x1="43" y1="1" x2="43" y2="99" stroke="var(--hc-border)" />
        <rect x="8" y="10" width="16" height="5" rx="2" fill="var(--hc-accent-bg)" />
        <rect x="30" y="9" width="7" height="7" rx="2" fill="var(--hc-bg-active)" />
        <rect x="7" y="25" width="30" height="8" rx="3" fill="var(--hc-bg-active)" />
        <rect x="7" y="37" width="24" height="6" rx="2" fill="var(--hc-text-3)" opacity="0.35" />
        <rect x="7" y="47" width="26" height="6" rx="2" fill="var(--hc-text-3)" opacity="0.35" />
        <rect x="43" y="1" width="136" height="17" fill="var(--hc-bg-surface)" />
        <line x1="43" y1="18" x2="179" y2="18" stroke="var(--hc-border)" />
        <rect x="52" y="26" width="118" height="22" rx="5" fill="var(--hc-bg-surface)" stroke="var(--hc-border)" />
        <rect x="52" y="54" width="118" height="36" rx="5" fill="var(--hc-bg-surface)" stroke="var(--hc-border)" />
      </svg>
    );
  }

  // classic
  return (
    <svg viewBox="0 0 180 100" className="w-full h-24 rounded-lg" aria-hidden="true">
      <rect width="180" height="100" rx="8" fill="var(--hc-bg-app)" stroke="var(--hc-border)" />
      <rect x="1" y="1" width="46" height="98" rx="6" fill="#0f172a" />
      <rect x="10" y="10" width="22" height="5" rx="2" fill="#ffffff" />
      <rect x="8" y="26" width="32" height="9" rx="3" fill="#0f766e" />
      <rect x="8" y="40" width="26" height="6" rx="2" fill="#475569" />
      <rect x="8" y="50" width="28" height="6" rx="2" fill="#475569" />
      <rect x="47" y="1" width="132" height="18" fill="var(--hc-bg-surface)" />
      <line x1="47" y1="19" x2="179" y2="19" stroke="var(--hc-border)" />
      <rect x="55" y="27" width="116" height="22" rx="5" fill="var(--hc-bg-surface)" stroke="var(--hc-border)" />
      <rect x="55" y="55" width="116" height="35" rx="5" fill="var(--hc-bg-surface)" stroke="var(--hc-border)" />
    </svg>
  );
}

export interface LayoutPreviewCardsProps {
  selected: LayoutId;
  locale: LocaleId;
  onSelect: (layout: LayoutId) => void;
}

export function LayoutPreviewCards({ selected, locale, onSelect }: LayoutPreviewCardsProps) {
  const layoutsDict = CHROME_I18N[locale].settings.layouts;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5" role="radiogroup">
      {LAYOUT_ORDER.map((id) => {
        const meta = layoutsDict[id];
        const isActive = selected === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={isActive}
            data-testid={`layout-card-${id}`}
            onClick={() => onSelect(id)}
            className="text-start rounded-xl p-3 flex flex-col gap-2.5 transition-all"
            style={{
              background: isActive ? 'var(--hc-bg-active)' : 'var(--hc-bg-surface-2)',
              border: isActive ? '2px solid var(--hc-accent-bg)' : '1px solid var(--hc-border)',
            }}
          >
            <LayoutWireframe id={id} />

            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate" style={{ color: 'var(--hc-text-1)' }}>
                  {meta.name}
                </div>
                <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--hc-text-3)' }}>
                  {meta.tag}
                </div>
              </div>
              {isActive && (
                <span
                  className="w-5 h-5 rounded-full grid place-items-center shrink-0"
                  style={{ background: 'var(--hc-accent-bg)', color: 'var(--hc-accent-fg)' }}
                >
                  <Check className="w-3 h-3" aria-hidden="true" />
                </span>
              )}
            </div>

            <p className="text-xs leading-relaxed" style={{ color: 'var(--hc-text-2)' }}>
              {meta.desc}
            </p>
          </button>
        );
      })}
    </div>
  );
}
