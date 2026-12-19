import { useEffect, useMemo, useRef, useState } from 'react';
import { BedDouble, Compass, Search, SlidersHorizontal, SunMoon, User } from 'lucide-react';
import type { BootstrapPayload } from '../api';
import { CHROME_I18N } from './chromeI18n';
import type { NavItemConfig, NavTabId } from './navConfig';
import type { LocaleId } from './preferences';

export interface CommandPaletteProps {
  open: boolean;
  locale: LocaleId;
  navItems: readonly NavItemConfig[];
  bootstrap: BootstrapPayload | null;
  onClose: () => void;
  onSelectTab: (tab: NavTabId) => void;
  onToggleThemeQuick: () => void;
}

interface PaletteEntry {
  readonly id: string;
  readonly group: 'nav' | 'rooms' | 'guests' | 'actions';
  readonly label: string;
  readonly sub?: string;
  readonly tag: string;
  readonly keywords: string;
  readonly run: () => void;
}

export function CommandPalette({
  open,
  locale,
  navItems,
  bootstrap,
  onClose,
  onSelectTab,
  onToggleThemeQuick,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dict = CHROME_I18N[locale];

  const entries = useMemo<PaletteEntry[]>(() => {
    const list: PaletteEntry[] = [];

    for (const item of navItems) {
      const label = dict.nav[item.id];
      list.push({
        id: `nav-${item.id}`,
        group: 'nav',
        label,
        tag: dict.palette.tagNav,
        keywords: `${label} ${item.id} ${item.shortcutNumber}`,
        run: () => onSelectTab(item.id),
      });
    }

    const canFrontDesk = navItems.some((n) => n.id === 'frontdesk');
    const canHk = navItems.some((n) => n.id === 'housekeeping');
    const canRes = navItems.some((n) => n.id === 'reservations');

    if (bootstrap?.rooms && (canFrontDesk || canHk)) {
      for (const room of bootstrap.rooms.slice(0, 12)) {
        list.push({
          id: `room-${room.id}`,
          group: 'rooms',
          label: `${dict.palette.tagRoom} ${room.roomNumber} · ${room.roomTypeCode}`,
          sub: `${room.foStatus} · ${room.hkStatus}`,
          tag: dict.palette.tagRoom,
          keywords: `${room.roomNumber} ${room.roomTypeCode} ${room.hkStatus} ${room.foStatus}`,
          run: () => onSelectTab(canHk && !canFrontDesk ? 'housekeeping' : 'frontdesk'),
        });
      }
    }

    if (bootstrap?.profiles && (canFrontDesk || canRes)) {
      for (const profile of bootstrap.profiles.slice(0, 10)) {
        const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim();
        list.push({
          id: `guest-${profile.id}`,
          group: 'guests',
          label: fullName || profile.lastName,
          sub: profile.phone ?? profile.arAccountNo ?? profile.profileType,
          tag: dict.palette.tagGuest,
          keywords: `${fullName} ${profile.phone ?? ''} ${profile.profileType}`,
          run: () => onSelectTab(canRes ? 'reservations' : 'frontdesk'),
        });
      }
    }

    list.push({
      id: 'act-appearance',
      group: 'actions',
      label: dict.palette.actionOpenAppearance,
      tag: dict.palette.tagAction,
      keywords: 'settings parametres apparence theme langue rtl layout disposition',
      run: () => onSelectTab('settings'),
    });

    list.push({
      id: 'act-theme',
      group: 'actions',
      label: dict.palette.actionSwitchTheme,
      tag: dict.palette.tagAction,
      keywords: 'theme dark light sombre clair mode',
      run: onToggleThemeQuick,
    });

    return list;
  }, [bootstrap, dict, navItems, onSelectTab, onToggleThemeQuick]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries.slice(0, 12);
    return entries.filter(
      (e) => e.label.toLowerCase().includes(q) || e.keywords.toLowerCase().includes(q)
    );
  }, [entries, query]);

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setQuery('');
      setActiveIdx(0);
    }
  }

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, [open]);

  if (!open) return null;

  const safeIdx = Math.min(activeIdx, Math.max(0, filtered.length - 1));

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((prev) => (filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[safeIdx]) {
      e.preventDefault();
      filtered[safeIdx].run();
      onClose();
    }
  }

  return (
    <div
      className="hc-palette-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={dict.topbar.searchAria}
      data-testid="command-palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={handleKeyDown}
    >
      <div className="hc-palette-box">
        <div
          className="flex items-center gap-2.5 px-4 py-3"
          style={{ borderBottom: '1px solid var(--hc-border)' }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--hc-text-3)' }} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            placeholder={dict.palette.placeholder}
            className="flex-1 bg-transparent border-0 outline-none text-sm"
            style={{ color: 'var(--hc-text-1)' }}
          />
          <kbd className="hc-kbd">ESC</kbd>
        </div>

        <div className="max-h-[320px] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: 'var(--hc-text-3)' }}>
              {dict.palette.empty}
            </div>
          ) : (
            filtered.map((entry, idx) => {
              const isSelected = idx === safeIdx;
              const Icon =
                entry.group === 'nav'
                  ? Compass
                  : entry.group === 'rooms'
                    ? BedDouble
                    : entry.group === 'guests'
                      ? User
                      : entry.id === 'act-theme'
                        ? SunMoon
                        : SlidersHorizontal;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    entry.run();
                    onClose();
                  }}
                  className="w-full px-3 py-2.5 rounded-lg flex items-center justify-between gap-3 text-start transition-colors"
                  style={{
                    background: isSelected ? 'var(--hc-bg-active)' : 'transparent',
                    color: 'var(--hc-text-1)',
                  }}
                >
                  <span className="inline-flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0 opacity-80" aria-hidden="true" />
                    <span className="truncate text-sm font-medium">{entry.label}</span>
                    {entry.sub && (
                      <span className="text-xs truncate" style={{ color: 'var(--hc-text-3)' }}>
                        {entry.sub}
                      </span>
                    )}
                  </span>
                  <span className="hc-kbd shrink-0">{entry.tag}</span>
                </button>
              );
            })
          )}
        </div>

        <div
          className="px-4 py-2 text-[11px] flex items-center justify-between"
          style={{
            borderTop: '1px solid var(--hc-border)',
            color: 'var(--hc-text-3)',
            background: 'var(--hc-bg-surface-2)',
          }}
        >
          <span>{dict.palette.hintNav}</span>
          <span className="font-mono-num">HELYS</span>
        </div>
      </div>
    </div>
  );
}
