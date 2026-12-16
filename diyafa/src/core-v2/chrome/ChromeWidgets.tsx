import { useEffect, useRef, useState } from 'react';
import {
  Building2,
  Check,
  ChevronDown,
  LogOut,
  Search,
  SlidersHorizontal,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { AuthUser, CashierShiftSummary, PropertySummary } from '../api';
import { CHROME_I18N } from './chromeI18n';
import type { LocaleId } from './preferences';

function useOutsideClose(ref: React.RefObject<HTMLDivElement | null>, open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, ref]);
}

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'HY';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export interface PropertySelectorProps {
  properties: readonly PropertySummary[];
  activePropertyId: number;
  locale: LocaleId;
  onSelectProperty: (propertyId: number) => void;
}

/**
 * Affiché uniquement si l'organisation possède plus d'un hôtel.
 * Totalement masqué (retourne null) en mode mono-hôtel.
 */
export function PropertySelector({
  properties,
  activePropertyId,
  locale,
  onSelectProperty,
}: PropertySelectorProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  useOutsideClose(anchorRef, open, () => setOpen(false));

  if (properties.length <= 1) {
    return null;
  }

  const dict = CHROME_I18N[locale].topbar;
  const active = properties.find((p) => p.id === activePropertyId) ?? properties[0];

  return (
    <div ref={anchorRef} className="hc-pop-anchor" data-testid="property-selector">
      <button
        type="button"
        className="hc-pill"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
      >
        <Building2 className="w-3.5 h-3.5 shrink-0 opacity-80" aria-hidden="true" />
        <span className="hc-prop-name truncate max-w-[160px]">{active.name}</span>
        <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" aria-hidden="true" />
      </button>

      {open && (
        <div className="hc-popover align-start" role="listbox" aria-label={dict.groupHotelsTitle}>
          <div className="hc-pop-head">
            <div className="text-xs font-semibold">{dict.groupHotelsTitle}</div>
            <div className="text-[11px] opacity-70">{dict.multiHotelTag}</div>
          </div>
          {properties.map((prop) => {
            const isSelected = prop.id === active.id;
            return (
              <button
                key={prop.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                className="hc-pop-item"
                onClick={() => {
                  setOpen(false);
                  if (!isSelected) onSelectProperty(prop.id);
                }}
              >
                <span className="truncate">{prop.name}</span>
                <span className="inline-flex items-center gap-1.5 shrink-0 text-[11px] opacity-75">
                  {prop.stars}★
                  {isSelected && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface BusinessDateBadgeProps {
  businessDate: string | undefined;
  locale: LocaleId;
  compact?: boolean;
}

export function BusinessDateBadge({ businessDate, locale, compact = false }: BusinessDateBadgeProps) {
  const dict = CHROME_I18N[locale].topbar;
  return (
    <div className="hc-pill hc-bdate" data-testid="business-date-badge">
      <span className="hc-bdate-prefix">
        {compact ? dict.businessDateShort : dict.businessDateLabel}
      </span>
      <strong className="font-mono-num">{businessDate ?? '—'}</strong>
    </div>
  );
}

export interface QuickSearchTriggerProps {
  locale: LocaleId;
  onOpen: () => void;
}

export function QuickSearchTrigger({ locale, onOpen }: QuickSearchTriggerProps) {
  const dict = CHROME_I18N[locale].topbar;
  return (
    <button
      type="button"
      className="hc-pill hc-search-pill"
      aria-label={dict.searchAria}
      data-testid="quick-search-trigger"
      onClick={onOpen}
    >
      <span className="inline-flex items-center gap-1.5">
        <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="hc-search-label">{dict.searchPlaceholder}</span>
      </span>
      <kbd className="hc-kbd">{dict.shortcutHint}</kbd>
    </button>
  );
}

export interface NetworkCashierStatusProps {
  cashierShift: CashierShiftSummary | null | undefined;
  locale: LocaleId;
}

export function NetworkCashierStatus({ cashierShift, locale }: NetworkCashierStatusProps) {
  const [open, setOpen] = useState(false);
  const [online, setOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const anchorRef = useRef<HTMLDivElement | null>(null);
  useOutsideClose(anchorRef, open, () => setOpen(false));

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const dict = CHROME_I18N[locale].topbar;
  const shiftLabel = cashierShift ? `${dict.cashierOpen} #${cashierShift.id}` : dict.cashierClosed;

  return (
    <div ref={anchorRef} className="hc-pop-anchor" data-testid="network-cashier-status">
      <button
        type="button"
        className="hc-pill"
        aria-expanded={open}
        aria-label={dict.statusPopoverTitle}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`hc-dot ${online ? 'online' : 'offline'}`} aria-hidden="true" />
        <span className="hc-status-label text-xs">
          {shiftLabel} · {online ? dict.onlineLabel : dict.offlineLabel}
        </span>
      </button>

      {open && (
        <div className="hc-popover" role="region" aria-label={dict.statusPopoverTitle}>
          <div className="hc-pop-head">
            <div className="text-xs font-semibold">{dict.statusPopoverTitle}</div>
          </div>
          <div className="hc-pop-item">
            <span className="inline-flex items-center gap-1.5 text-xs">
              {online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {dict.statusNetworkLabel}
            </span>
            <span className="text-xs font-medium" style={{ color: online ? 'var(--hc-emerald-text)' : 'var(--hc-amber-text)' }}>
              {online ? dict.onlineLabel : dict.offlineLabel}
            </span>
          </div>
          <div className="hc-pop-item">
            <span className="text-xs">{dict.statusCashierLabel}</span>
            <span className="text-xs font-medium" style={{ color: cashierShift ? 'var(--hc-emerald-text)' : 'var(--hc-text-3)' }}>
              {shiftLabel}
            </span>
          </div>
          <div className="hc-pop-item">
            <span className="text-xs">{dict.statusSyncLabel}</span>
            <span className="text-xs font-mono-num opacity-80">{dict.statusSyncReady}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export interface UserAccountMenuProps {
  user: AuthUser;
  locale: LocaleId;
  onOpenSettings: () => void;
  onLogout: () => void;
}

export function UserAccountMenu({ user, locale, onOpenSettings, onLogout }: UserAccountMenuProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  useOutsideClose(anchorRef, open, () => setOpen(false));

  const dict = CHROME_I18N[locale];
  const roleLabel = dict.roles[user.role] ?? user.role;

  return (
    <div ref={anchorRef} className="hc-pop-anchor" data-testid="user-account-menu">
      <button
        type="button"
        className="hc-pill"
        style={{ paddingInlineStart: '6px' }}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="hc-avatar" aria-hidden="true">
          {getInitials(user.fullName)}
        </span>
        <span className="hc-profile-meta inline-flex items-center gap-1.5 text-xs">
          <span className="font-semibold max-w-[115px] truncate">{user.fullName}</span>
          <span style={{ color: 'var(--hc-text-3)' }}>· {roleLabel}</span>
        </span>
      </button>

      {open && (
        <div className="hc-popover" role="menu">
          <div className="hc-pop-head">
            <div className="text-xs font-semibold truncate">{user.fullName}</div>
            <div className="text-[11px]" style={{ color: 'var(--hc-text-3)' }}>
              {roleLabel} · @{user.username}
            </div>
          </div>
          <button
            type="button"
            role="menuitem"
            className="hc-pop-item"
            onClick={() => {
              setOpen(false);
              onOpenSettings();
            }}
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{dict.topbar.menuAppearance}</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="hc-pop-item danger"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
          >
            <span className="inline-flex items-center gap-2">
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{dict.topbar.menuLogout}</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
