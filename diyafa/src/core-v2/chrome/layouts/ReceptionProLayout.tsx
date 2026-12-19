import { useEffect, useState } from 'react';
import { HelysLogo } from '../../../components/HelysLogo';
import { CHROME_I18N } from '../chromeI18n';
import { getTabForShortcutDigit } from '../navConfig';
import {
  BusinessDateBadge,
  NetworkCashierStatus,
  PropertySelector,
  QuickSearchTrigger,
  UserAccountMenu,
} from '../ChromeWidgets';
import { MobileChromeNav, MobileMenuTrigger } from './MobileChromeNav';
import type { ShellLayoutProps } from './types';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Disposition 5 : Reception Desk Pro (Maquette 05)
 * Sidebar compacte affichant les badges raccourcis clavier 1..7 (Alt+1..7 ou touche 1..7 hors saisie)
 * + barre d'état opérationnelle fixe de 30px en pied de page.
 */
export function ReceptionProLayout(props: ShellLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [online, setOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const dict = CHROME_I18N[props.locale];
  const opsNav = props.navItems.filter((i) => i.group === 'operations');
  const sysNav = props.navItems.filter((i) => i.group === 'system');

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

  const { onSelectTab, user } = props;
  const userRole = user.role;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      if (!/^[1-7]$/.test(e.key)) return;
      if (!e.altKey && isTypingTarget(e.target)) return;
      const targetTab = getTabForShortcutDigit(userRole, Number(e.key));
      if (targetTab) {
        e.preventDefault();
        onSelectTab(targetTab);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onSelectTab, userRole]);

  const shiftLabel = props.cashierShift
    ? `${dict.topbar.cashierOpen} #${props.cashierShift.id}`
    : dict.topbar.cashierClosed;

  return (
    <div className="hc-shell" data-shell="reception-pro">
      <div className="hc-frame">
        <aside className="hc-sidebar hc-desktop-only" style={{ width: '224px' }} aria-label={dict.groupOps}>
          <div className="hc-sb-head">
            <HelysLogo variant="full" size="sm" />
          </div>

          <nav className="hc-sb-nav">
            <div className="hc-sb-group">{dict.groupOps}</div>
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
                  <span className="truncate">{dict.nav[item.id]}</span>
                  <kbd className="hc-nav-kbd" aria-hidden="true">
                    {item.shortcutNumber}
                  </kbd>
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
                  onClick={() => props.onSelectTab(item.id)}
                  className={`hc-nav-item ${active ? 'active' : ''}`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{dict.nav[item.id]}</span>
                  <kbd className="hc-nav-kbd" aria-hidden="true">
                    {item.shortcutNumber}
                  </kbd>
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

          <footer className="hc-desk-footer" data-testid="reception-pro-statusbar">
            <div className="flex items-center gap-4 min-w-0 truncate">
              <span className="inline-flex items-center gap-1.5">
                <span className={`hc-dot ${online ? 'online' : 'offline'}`} aria-hidden="true" />
                <span>{online ? dict.topbar.onlineLabel : dict.topbar.offlineLabel}</span>
              </span>
              <span className="hidden sm:inline">{shiftLabel}</span>
            </div>
            <div className="flex items-center gap-4 shrink-0">
              <span>
                {dict.topbar.businessDateShort}:{' '}
                <strong style={{ color: 'var(--hc-text-1)' }}>
                  {props.bootstrap?.hotelState.currentBusinessDate ?? '—'}
                </strong>
              </span>
              <button
                type="button"
                onClick={props.onOpenCommandPalette}
                className="hidden md:inline hover:underline"
                style={{ color: 'var(--hc-text-2)' }}
              >
                {dict.topbar.deskShortcutsHelp}
              </button>
            </div>
          </footer>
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
