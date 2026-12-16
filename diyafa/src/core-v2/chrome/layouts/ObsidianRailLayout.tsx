import { useState } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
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
 * Disposition 2 : Obsidian Rail (Maquette 01)
 * Sidebar verticale rétractable (236px ouverte / 68px réduite avec icônes centrées),
 * topbar épurée 52px.
 */
export function ObsidianRailLayout(props: ShellLayoutProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const dict = CHROME_I18N[props.locale];
  const opsNav = props.navItems.filter((i) => i.group === 'operations');
  const sysNav = props.navItems.filter((i) => i.group === 'system');

  return (
    <div className="hc-shell" data-shell="obsidian-rail">
      <div className="hc-frame">
        <aside
          className={`hc-sidebar hc-desktop-only ${collapsed ? 'collapsed' : ''}`}
          aria-label={dict.groupOps}
        >
          <div className="hc-sb-head">
            <HelysLogo variant={collapsed ? 'mark' : 'full'} size={collapsed ? 24 : 'sm'} />
            {!collapsed && (
              <button
                type="button"
                className="hc-icon-btn"
                title={dict.topbar.collapseSidebar}
                aria-label={dict.topbar.collapseSidebar}
                onClick={() => setCollapsed(true)}
              >
                <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {collapsed && (
            <div className="flex justify-center">
              <button
                type="button"
                className="hc-icon-btn"
                title={dict.topbar.expandSidebar}
                aria-label={dict.topbar.expandSidebar}
                onClick={() => setCollapsed(false)}
              >
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <nav className="hc-sb-nav">
            {!collapsed && <div className="hc-sb-group">{dict.groupOps}</div>}
            {opsNav.map((item) => {
              const Icon = item.icon;
              const active = item.id === props.activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={collapsed ? dict.nav[item.id] : undefined}
                  aria-label={dict.nav[item.id]}
                  onClick={() => props.onSelectTab(item.id)}
                  className={`hc-nav-item ${active ? 'active' : ''}`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {!collapsed && <span className="truncate">{dict.nav[item.id]}</span>}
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
                  title={collapsed ? dict.nav[item.id] : undefined}
                  aria-label={dict.nav[item.id]}
                  onClick={() => props.onSelectTab(item.id)}
                  className={`hc-nav-item ${active ? 'active' : ''}`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {!collapsed && <span className="truncate">{dict.nav[item.id]}</span>}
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
