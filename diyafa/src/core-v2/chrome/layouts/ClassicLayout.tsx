import { useState } from 'react';
import { HelysLogo } from '../../../components/HelysLogo';
import { CHROME_I18N } from '../chromeI18n';
import {
  BusinessDateBadge,
  NetworkCashierStatus,
  PropertySelector,
  QuickSearchTrigger,
  UserAccountMenu,
} from '../ChromeWidgets';
import { MobileChromeNav, MobileMenuTrigger } from './MobileChromeNav';
import type { ShellLayoutProps } from './types';

/**
 * Disposition 1 : Classique HELYS (conservée et épurée)
 * Barre latérale fixe historique harmonisée Dark/Light + RTL logique,
 * topbar strictement opérationnelle sans aucun bouton cosmétique.
 */
export function ClassicLayout(props: ShellLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const dict = CHROME_I18N[props.locale];
  const opsNav = props.navItems.filter((i) => i.group === 'operations');
  const sysNav = props.navItems.filter((i) => i.group === 'system');
  const activeLabel = dict.nav[props.activeTab];

  return (
    <div className="hc-shell" data-shell="classic">
      <div className="hc-frame">
        <aside className="hc-sidebar classic hc-desktop-only" aria-label={dict.groupOps}>
          <div className="px-6 py-5" style={{ borderBottom: '1px solid var(--hc-classic-sb-border)' }}>
            <HelysLogo variant="full" size="sm" className="text-white" />
          </div>

          <nav className="hc-sb-nav p-3">
            {opsNav.map((item) => {
              const Icon = item.icon;
              const active = item.id === props.activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => props.onSelectTab(item.id)}
                  className={`hc-nav-item ${active ? 'active' : ''}`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{dict.nav[item.id]}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-3" style={{ borderTop: '1px solid var(--hc-classic-sb-border)' }}>
            {sysNav.map((item) => {
              const Icon = item.icon;
              const active = item.id === props.activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => props.onSelectTab(item.id)}
                  className={`hc-nav-item ${active ? 'active' : ''}`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{dict.nav[item.id]}</span>
                </button>
              );
            })}
          </div>
        </aside>

        <div className="hc-main-col">
          <header className="hc-topbar">
            <div className="hc-tb-group">
              <MobileMenuTrigger locale={props.locale} onOpen={() => setMobileOpen(true)} />
              <div className="hc-mobile-only">
                <HelysLogo variant="mark" size={22} />
              </div>
              <PropertySelector
                properties={props.properties}
                activePropertyId={props.activePropertyId}
                locale={props.locale}
                onSelectProperty={props.onSelectProperty}
              />
              {props.properties.length <= 1 && (
                <div className="hidden sm:flex items-center gap-2 text-sm min-w-0">
                  <span className="font-semibold truncate max-w-[200px]">
                    {props.bootstrap?.hotelState.hotelName ?? 'HELYS'}
                  </span>
                  <span style={{ color: 'var(--hc-text-3)' }}>/</span>
                  <span className="truncate" style={{ color: 'var(--hc-text-2)' }}>
                    {activeLabel}
                  </span>
                </div>
              )}
              <BusinessDateBadge
                businessDate={props.bootstrap?.hotelState.currentBusinessDate}
                locale={props.locale}
              />
            </div>

            <div className="hc-tb-group">
              <QuickSearchTrigger locale={props.locale} onOpen={props.onOpenCommandPalette} />
              <NetworkCashierStatus cashierShift={props.cashierShift} locale={props.locale} />
              <UserAccountMenu
                user={props.user}
                locale={props.locale}
                onOpenSettings={props.onOpenSettings}
                onLogout={props.onLogout}
              />
            </div>
          </header>

          <main className="hc-workspace helys-workspace">
            <div className="hc-workspace-inner">{props.children}</div>
          </main>
        </div>
      </div>

      <MobileChromeNav
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        navItems={props.navItems}
        activeTab={props.activeTab}
        onSelectTab={props.onSelectTab}
        user={props.user}
        locale={props.locale}
        onLogout={props.onLogout}
      />
    </div>
  );
}
