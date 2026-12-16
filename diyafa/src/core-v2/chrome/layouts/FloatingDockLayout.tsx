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
 * Disposition 4 : Floating Dock (Maquette 03)
 * Rail vertical fin 68px avec icônes et infobulles au survol +
 * zone de travail flottante aux coins arrondis (16px) détachée sur le fond de scène.
 */
export function FloatingDockLayout(props: ShellLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const dict = CHROME_I18N[props.locale];
  const opsNav = props.navItems.filter((i) => i.group === 'operations');
  const sysNav = props.navItems.filter((i) => i.group === 'system');

  return (
    <div className="hc-shell" data-shell="floating-dock">
      <div className="hc-frame dock-frame">
        <aside className="hc-sidebar dock hc-desktop-only" aria-label={dict.groupOps}>
          <div className="hc-sb-head">
            <HelysLogo variant="mark" size={24} />
          </div>

          <nav className="hc-sb-nav">
            {opsNav.map((item) => {
              const Icon = item.icon;
              const active = item.id === props.activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-tooltip={dict.nav[item.id]}
                  aria-label={dict.nav[item.id]}
                  onClick={() => props.onSelectTab(item.id)}
                  className={`hc-nav-item ${active ? 'active' : ''}`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                </button>
              );
            })}
          </nav>

          <div className="hc-sb-footer">
            {sysNav.map((item) => {
              const Icon = item.icon;
              const active = item.id === props.activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-tooltip={dict.nav[item.id]}
                  aria-label={dict.nav[item.id]}
                  onClick={() => props.onSelectTab(item.id)}
                  className={`hc-nav-item ${active ? 'active' : ''}`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </aside>

        <div className="hc-main-col dock-canvas">
          <header className="hc-topbar" style={{ background: 'transparent' }}>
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
