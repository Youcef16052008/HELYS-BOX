import { Check } from 'lucide-react';
import type { ColorPaletteId, LocaleId } from './preferences';

interface PaletteCardMeta {
  readonly id: ColorPaletteId;
  readonly labels: Record<LocaleId, { name: string; tag?: string }>;
  readonly lightSwatches: readonly [string, string, string];
  readonly darkSwatches: readonly [string, string, string];
}

const PALETTE_ITEMS: readonly PaletteCardMeta[] = [
  {
    id: 'petrol-signature',
    labels: {
      fr: { name: 'Pétrole & Or', tag: 'Défaut' },
      en: { name: 'Petrol & Gold', tag: 'Default' },
      ar: { name: 'بترولي وذهبي', tag: 'افتراضي' },
    },
    lightSwatches: ['#0D343E', '#F3F5F6', '#0F6270'],
    darkSwatches: ['#0C0D0F', '#111214', '#D4AF6A'],
  },
  {
    id: 'emerald-alabaster',
    labels: {
      fr: { name: 'Émeraude & Albâtre' },
      en: { name: 'Emerald & Alabaster' },
      ar: { name: 'زمردي وعاجي' },
    },
    lightSwatches: ['#0F2E24', '#F7F5F0', '#B8924A'],
    darkSwatches: ['#091C16', '#0D241C', '#D4AF6A'],
  },
  {
    id: 'slate-mint',
    labels: {
      fr: { name: 'Ardoise & Menthe' },
      en: { name: 'Slate & Mint' },
      ar: { name: 'أردواز ونعناع' },
    },
    lightSwatches: ['#152028', '#F2F6F7', '#2A8B78'],
    darkSwatches: ['#0C1116', '#11161B', '#6EC5B0'],
  },
  {
    id: 'graphite-sage',
    labels: {
      fr: { name: 'Graphite & Sauge' },
      en: { name: 'Graphite & Sage' },
      ar: { name: 'جرافيت وميرمية' },
    },
    lightSwatches: ['#FFFFFF', '#F3F3F1', '#5F7A6A'],
    darkSwatches: ['#141618', '#181A1C', '#84A592'],
  },
  {
    id: 'pulse-lime',
    labels: {
      fr: { name: 'Obsidienne & Lime' },
      en: { name: 'Obsidian & Lime' },
      ar: { name: 'أوبسيديان ولايم' },
    },
    lightSwatches: ['#111418', '#F5F7F4', '#163B2B'],
    darkSwatches: ['#0B0D10', '#0F1115', '#B9F33B'],
  },
  {
    id: 'monochrome',
    labels: {
      fr: { name: 'Monochrome Pur' },
      en: { name: 'Pure Monochrome' },
      ar: { name: 'أحادي اللون' },
    },
    lightSwatches: ['#FFFFFF', '#FAFAFA', '#111111'],
    darkSwatches: ['#0A0A0A', '#0F0F0F', '#FFFFFF'],
  },
];

export function PalettePreviewCards({
  selected,
  locale,
  onSelect,
}: {
  selected: ColorPaletteId;
  locale: LocaleId;
  onSelect: (palette: ColorPaletteId) => void;
}) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
      {PALETTE_ITEMS.map((item) => {
        const isActive = item.id === selected;
        const copy = item.labels[locale];
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={isActive}
            data-testid={`palette-opt-${item.id}`}
            onClick={() => onSelect(item.id)}
            className="text-start rounded-xl p-2.5 transition-all flex flex-col gap-2"
            style={{
              background: isActive ? 'var(--hc-bg-surface-2)' : 'transparent',
              border: isActive ? '1.5px solid var(--hc-accent)' : '1px solid var(--hc-border)',
            }}
          >
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center -space-x-1 rtl:space-x-reverse">
                {item.darkSwatches.map((hex, idx) => (
                  <span
                    key={`d-${idx}`}
                    className="w-4 h-4 rounded-full border"
                    style={{ background: hex, borderColor: 'var(--hc-border-strong)' }}
                  />
                ))}
              </div>
              {isActive && (
                <span
                  className="w-4 h-4 rounded-full inline-flex items-center justify-center shrink-0"
                  style={{ background: 'var(--hc-accent)', color: 'var(--hc-on-accent)' }}
                >
                  <Check className="w-2.5 h-2.5" aria-hidden="true" />
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              {item.lightSwatches.map((hex, idx) => (
                <span
                  key={`l-${idx}`}
                  className="h-1.5 flex-1 rounded-full border"
                  style={{ background: hex, borderColor: 'var(--hc-border)' }}
                />
              ))}
            </div>

            <div className="min-w-0">
              <div className="text-xs font-semibold truncate" style={{ color: 'var(--hc-text-1)' }}>
                {copy.name}
              </div>
              {copy.tag && (
                <div className="text-[10px] font-mono-num" style={{ color: 'var(--hc-text-3)' }}>
                  {copy.tag}
                </div>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
