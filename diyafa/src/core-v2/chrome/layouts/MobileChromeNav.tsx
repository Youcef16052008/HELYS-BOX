import { LogOut, Menu, X } from 'lucide-react';
import { HelysLogo } from '../../../components/HelysLogo';
import type { AuthUser } from '../../api';
import { CHROME_I18N } from '../chromeI18n';
import type { NavItemConfig, NavTabId } from '../navConfig';
import type { LocaleId } from '../preferences';

export interface MobileMenuTriggerProps {
  locale: LocaleId;
  onOpen: () => void;
}

export function MobileMenuTrigger({ locale, onOpen }: MobileMenuTriggerProps) {
  const dict = CHROME_I18N[locale].topbar;
  return (
    <button
      type="button"
      className="hc-icon-btn hc-mobile-only"
      aria-label={dict.openMobileMenu}
      onClick={onOpen}
    >
      <Menu className="w-4 h-4" aria-hidden="true" />
    </button>
  );
}

export interface MobileChromeNavProps {
  open: boolean;
  onClose: () => void;
  navItems: readonly NavItemConfig[];
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  user: AuthUser;
  locale: LocaleId;
  onLogout: () => void;
}

/**
 * Navigation responsive partagée pour mobile/tablette :
 * tiroir latéral logique (RTL/LTR) + barre tactile inférieure (4 accès principaux).
 */
export function MobileChromeNav({
  open,
  onClose,
  navItems,
  activeTab,
  onSelectTab,
  user,
  locale,
  onLogout,
}: MobileChromeNavProps) {
  const dict = CHROME_I18N[locale];
  const quickTabs = navItems.slice(0, 4);

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-50 flex"
          style={{ background: 'var(--hc-backdrop)' }}
          role="dialog"
          aria-modal="true"
          aria-label={dict.topbar.openMobileMenu}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <aside
            className="w-[268px] max-w-[82vw] h-full flex flex-col p-3 gap-3"
            style={{
              background: 'var(--hc-bg-sidebar)',
              borderInlineEnd: '1px solid var(--hc-border-strong)',
              color: 'var(--hc-text-1)',
            }}
          >
            <div className="flex items-center justify-between px-2 py-1">
              <HelysLogo variant="full" size="sm" />
              <button
                type="button"
                className="hc-icon-btn"
                aria-label={dict.topbar.closeMobileMenu}
                onClick={onClose}
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <nav className="flex-1 flex flex-col gap-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = item.id === activeTab;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`hc-nav-item ${active ? 'active' : ''}`}
                    onClick={() => {
                      onSelectTab(item.id);
                      onClose();
                    }}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{dict.nav[item.id]}</span>
                  </button>
                );
              })}
            </nav>

            <div className="pt-3" style={{ borderTop: '1px solid var(--hc-border)' }}>
              <div className="px-2 mb-2 text-xs">
                <div className="font-semibold truncate">{user.fullName}</div>
                <div style={{ color: 'var(--hc-text-3)' }}>{dict.roles[user.role]}</div>
              </div>
              <button
                type="button"
                className="hc-pop-item danger"
                onClick={() => {
                  onClose();
                  onLogout();
                }}
              >
                <span className="inline-flex items-center gap-2">
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{dict.topbar.menuLogout}</span>
                </span>
              </button>
            </div>
          </aside>
        </div>
      )}

      <nav className="hc-mobile-bottom-nav" aria-label={dict.groupOps}>
        {quickTabs.map((item) => {
          const Icon = item.icon;
          const active = item.id === activeTab;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className="flex flex-col items-center justify-center gap-1 px-2 py-1 rounded-lg min-w-0 flex-1"
              style={{
                color: active ? 'var(--hc-text-1)' : 'var(--hc-text-3)',
                background: active ? 'var(--hc-bg-active)' : 'transparent',
              }}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="text-[11px] font-medium truncate max-w-full">{dict.nav[item.id]}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
