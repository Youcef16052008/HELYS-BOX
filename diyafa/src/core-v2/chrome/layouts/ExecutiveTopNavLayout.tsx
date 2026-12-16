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
 * Disposition 3 : Executive Top-Nav (Maquette 02)
 * Zéro sidebar, barre de navigation horizontale unique 56px offrant 100 %
 * de la largeur utile au contenu (Room Diary, grands tableaux).
 */
export function ExecutiveTopNavLayout(props: ShellLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const dict = CHROME_I18N[props.locale];
  const opsNav = props.navItems.filter((i) => i.group === 'operations');
  const settingsItem = props.navItems.find((i) => i.id === 'settings');

  return (
    <div className="hc-shell" data-shell="executive-topnav">
      <div className="hc-frame">
        <div className="hc-main-col">
          <header className="hc-topbar topnav-bar">
            <div className="hc-tb-group min-w-0">
              <MobileMenuTrigger locale={props.locale} onOpen={() => setMobileOpen(true)} />
              <div className="shrink-0">
                <HelysLogo variant="full" size="sm" />
              </div>
              <nav className="hc-topnav-links hc-desktop-only ms-2" aria-label={dict.groupOps}>
                {opsNav.map((item) => {
                  const active = item.id === props.activeTab;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => props.onSelectTab(item.id)}
                      className={`hc-nav-item ${active ? 'active' : ''}`}
                    >
                      <span>{dict.nav[item.id]}</span>
                    </button>
                  );
                })}
                {settingsItem && (
                  <button
                    type="button"
                    onClick={() => props.onSelectTab('settings')}
                    className={`hc-nav-item ${props.activeTab === 'settings' ? 'active' : ''}`}
                    aria-label={dict.nav.settings}
                    title={dict.nav.settings}
                  >
                    <settingsItem.icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                )}
              </nav>
            </div>

            <div className="hc-tb-group shrink-0">
              <PropertySelector
                properties={props.properties}
                activePropertyId={props.activePropertyId}
                locale={props.locale}
                onSelectProperty={props.onSelectProperty}
              />
              <BusinessDateBadge
                businessDate={props.bootstrap?.hotelState.currentBusinessDate}
                locale={props.locale}
                compact
              />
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
            <div className="hc-workspace-inner full-width">{props.children}</div>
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
