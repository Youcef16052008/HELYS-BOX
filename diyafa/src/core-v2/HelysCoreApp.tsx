import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { HelysLogo } from '../components/HelysLogo';
import { apiRequest, setInMemoryAuthToken, setInMemoryPropertyId } from './api';
import type {
  AuthSessionResponse,
  AuthUser,
  BootstrapPayload,
  HotelState,
  OrganizationProperties,
  PropertyStructureMode,
} from './api';
const LoginScreen = lazy(() => import('./LoginScreen').then((m) => ({ default: m.LoginScreen })));
const OnboardingWizard = lazy(() => import('./onboarding/OnboardingWizard').then((m) => ({ default: m.OnboardingWizard })));
const DashboardView = lazy(() => import('./dashboard/DashboardView').then((m) => ({ default: m.DashboardView })));
const FrontDeskView = lazy(() => import('./FrontDeskView').then((m) => ({ default: m.FrontDeskView })));
const ReservationsView = lazy(() => import('./ReservationsView').then((m) => ({ default: m.ReservationsView })));
const FolioCashierView = lazy(() => import('./FolioCashierView').then((m) => ({ default: m.FolioCashierView })));
const HousekeepingView = lazy(() => import('./HousekeepingView').then((m) => ({ default: m.HousekeepingView })));
const NightAuditView = lazy(() => import('./NightAuditView').then((m) => ({ default: m.NightAuditView })));
const ReportsView = lazy(() => import('./ReportsView').then((m) => ({ default: m.ReportsView })));
import './chrome/chrome-layouts.css';
import './chrome/chrome-responsive.css';
import { CHROME_I18N } from './chrome/chromeI18n';
import { CommandPalette } from './chrome/CommandPalette';
import { getNavForRole, resolveAllowedTab } from './chrome/navConfig';
import type { NavTabId } from './chrome/navConfig';
import {
  applyPreferencesToDocument,
  clearActivePreferencesMirror,
  DEFAULT_UI_PREFERENCES,
  loadUserPreferencesMirror,
  normalizeUiPreferences,
  resetDocumentForAuth,
  saveUserPreferencesMirror,
} from './chrome/preferences';
import type { UiPreferences } from './chrome/preferences';
const SettingsAppearanceView = lazy(() =>
  import('./chrome/SettingsAppearanceView').then((m) => ({ default: m.SettingsAppearanceView }))
);
import { ShellDispatcher } from './chrome/layouts/ShellDispatcher';

export function HelysCoreApp() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);
  const [onboarding, setOnboarding] = useState<{
    pending: boolean;
    structureMode: PropertyStructureMode;
    hotelName: string;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<NavTabId>('dashboard');
  const [focusedFolioResId, setFocusedFolioResId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [prefs, setPrefs] = useState<UiPreferences>(DEFAULT_UI_PREFERENCES);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const notify = useCallback((kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
  }, []);

  const loadBootstrap = useCallback(async () => {
    const data = await apiRequest<BootstrapPayload>('/core/bootstrap');
    if (data.organization?.activePropertyId) {
      setInMemoryPropertyId(data.organization.activePropertyId);
    }
    setBootstrap(data);
    return data;
  }, []);

  const loadUserPreferences = useCallback(async (u: AuthUser, hotelName: string) => {
    const localMirror = loadUserPreferencesMirror(u.id, hotelName);
    if (localMirror) {
      setPrefs(localMirror);
      applyPreferencesToDocument(localMirror);
    }
    try {
      const res = await apiRequest<{ preferences: UiPreferences }>('/auth/preferences');
      const normalized = normalizeUiPreferences(res.preferences);
      setPrefs(normalized);
      applyPreferencesToDocument(normalized);
      saveUserPreferencesMirror(u.id, hotelName, normalized);
    } catch {
      const fallback = localMirror ?? DEFAULT_UI_PREFERENCES;
      setPrefs(fallback);
      applyPreferencesToDocument(fallback);
    }
  }, []);

  // Restore session on mount
  useEffect(() => {
    async function restoreSession() {
      try {
        const me = await apiRequest<{ user: AuthUser | null; hotelState?: HotelState }>('/auth/session');
        if (me.user) {
          setUser(me.user);
          if (me.hotelState?.onboardingPending) {
            setOnboarding({
              pending: true,
              structureMode: me.hotelState.structureMode === 'MULTI' ? 'MULTI' : 'SINGLE',
              hotelName: me.hotelState.hotelName,
            });
          }
          const allowed = getNavForRole(me.user.role);
          if (allowed[0]) setActiveTab(allowed[0].id);
          await loadUserPreferences(me.user, me.hotelState?.hotelName ?? 'default');
        } else {
          resetDocumentForAuth();
        }
      } catch {
        setUser(null);
        resetDocumentForAuth();
      } finally {
        setCheckingAuth(false);
      }
    }
    void restoreSession();
  }, [loadUserPreferences]);

  // Keep system theme preference reactive to OS dark/light changes
  useEffect(() => {
    if (!user || onboarding?.pending) return;
    applyPreferencesToDocument(prefs);
    if (prefs.theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyPreferencesToDocument(prefs);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [prefs, user, onboarding?.pending]);

  // Global Ctrl+K / Cmd+K Command Palette shortcut
  useEffect(() => {
    if (!user || onboarding?.pending) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, onboarding?.pending]);

  const authedReady = Boolean(user && !onboarding?.pending);
  const [prevAuthedReady, setPrevAuthedReady] = useState(authedReady);
  if (authedReady !== prevAuthedReady) {
    setPrevAuthedReady(authedReady);
    if (!authedReady) {
      setBootstrap(null);
    } else if (user) {
      setActiveTab((curr) => resolveAllowedTab(user.role, curr));
    }
  }

  // Load operational bootstrap when authenticated
  useEffect(() => {
    if (!authedReady) return;
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadBootstrap();
    });
    return () => {
      active = false;
    };
  }, [authedReady, loadBootstrap]);

  const handleUpdatePreferences = useCallback(
    async (patch: Partial<UiPreferences>) => {
      if (!user) return;
      const next = normalizeUiPreferences({ ...prefs, ...patch });
      const hotelName = bootstrap?.hotelState.hotelName ?? 'default';
      setPrefs(next);
      applyPreferencesToDocument(next);
      saveUserPreferencesMirror(user.id, hotelName, next);
      setSavingPrefs(true);
      try {
        const res = await apiRequest<{ preferences: UiPreferences }>('/auth/preferences', {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        const confirmed = normalizeUiPreferences(res.preferences);
        setPrefs(confirmed);
        applyPreferencesToDocument(confirmed);
        saveUserPreferencesMirror(user.id, hotelName, confirmed);
      } catch (err) {
        notify('err', err instanceof Error ? err.message : 'Erreur sauvegarde preferences.');
      } finally {
        setSavingPrefs(false);
      }
    },
    [bootstrap?.hotelState.hotelName, notify, prefs, user]
  );

  const handleSelectProperty = useCallback(
    async (propertyId: number) => {
      try {
        setInMemoryPropertyId(propertyId);
        const res = await apiRequest<OrganizationProperties & { hotelState: HotelState }>(
          '/core/properties/select',
          {
            method: 'POST',
            body: JSON.stringify({ propertyId }),
          }
        );
        await loadBootstrap();
        const dict = CHROME_I18N[prefs.locale].common;
        notify('ok', `${dict.hotelSwitched} ${res.hotelState.hotelName}`);
      } catch (err) {
        notify('err', err instanceof Error ? err.message : 'Erreur changement etablissement.');
      }
    },
    [loadBootstrap, notify, prefs.locale]
  );

  const handleChangeOrgMode = useCallback(
    async (structureMode: PropertyStructureMode) => {
      try {
        await apiRequest('/core/organization-mode', {
          method: 'PATCH',
          body: JSON.stringify({ structureMode }),
        });
        await loadBootstrap();
        notify('ok', CHROME_I18N[prefs.locale].settings.savedToast);
      } catch (err) {
        notify('err', err instanceof Error ? err.message : 'Erreur mise a jour mode organisation.');
      }
    },
    [loadBootstrap, notify, prefs.locale]
  );

  async function handleLogout() {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Always clean local session even if server cookie already expired
    }
    setInMemoryAuthToken(null);
    setInMemoryPropertyId(null);
    clearActivePreferencesMirror();
    resetDocumentForAuth();
    setPaletteOpen(false);
    setUser(null);
    setOnboarding(null);
    setBootstrap(null);
    setBanner(null);
    setPrefs(DEFAULT_UI_PREFERENCES);
  }

  function handleAuthenticated(result: AuthSessionResponse) {
    setUser(result.user);
    if (result.onboarding?.pending) {
      setOnboarding(result.onboarding);
    } else if (result.hotelState?.onboardingPending) {
      setOnboarding({
        pending: true,
        structureMode: result.hotelState.structureMode === 'MULTI' ? 'MULTI' : 'SINGLE',
        hotelName: result.hotelState.hotelName,
      });
    } else {
      setOnboarding(null);
    }
    const allowed = getNavForRole(result.user.role);
    if (allowed[0]) setActiveTab(allowed[0].id);
    void loadUserPreferences(result.user, result.hotelState?.hotelName ?? 'default');
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#07090D] flex flex-col items-center justify-center gap-4 text-sm text-slate-300">
        <HelysLogo variant="full" size="lg" className="text-slate-50" />
        <span>{CHROME_I18N[prefs.locale].common.loadingWorkspace}</span>
      </div>
    );
  }

  if (!user) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#07090D]" />}>
        <LoginScreen onAuthenticated={handleAuthenticated} />
      </Suspense>
    );
  }

  if (onboarding?.pending) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#07090D]" />}>
        <OnboardingWizard
          user={user}
          hotelName={onboarding.hotelName}
          initialStructureMode={onboarding.structureMode}
          initialLocale={prefs.locale}
          onComplete={() => {
            setOnboarding(null);
            setActiveTab(resolveAllowedTab(user.role, 'dashboard'));
          }}
          onLogout={() => void handleLogout()}
        />
      </Suspense>
    );
  }

  const allowedNav = getNavForRole(user.role);
  const currentTab = resolveAllowedTab(user.role, activeTab);
  const properties = bootstrap?.organization?.properties ?? [];
  const activePropertyId = bootstrap?.organization?.activePropertyId ?? 1;
  const structureMode: PropertyStructureMode =
    bootstrap?.organization?.structureMode ?? bootstrap?.hotelState.structureMode ?? 'SINGLE';
  const commonDict = CHROME_I18N[prefs.locale].common;

  return (
    <>
      <ShellDispatcher
        layout={prefs.layout}
        navItems={allowedNav}
        activeTab={currentTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          setBanner(null);
        }}
        user={user}
        bootstrap={bootstrap}
        properties={properties}
        activePropertyId={activePropertyId}
        onSelectProperty={(id) => void handleSelectProperty(id)}
        cashierShift={bootstrap?.activeCashierShift}
        locale={prefs.locale}
        onOpenCommandPalette={() => setPaletteOpen(true)}
        onOpenSettings={() => {
          setActiveTab('settings');
          setBanner(null);
        }}
        onLogout={() => void handleLogout()}
      >
        {bootstrap?.sandboxMode && (
          <div
            data-testid="sandbox-banner"
            className="px-4 py-1.5 rounded-lg border text-xs font-semibold text-center bg-amber-500/20 border-amber-500/40 text-amber-600"
          >
            MODE FORMATION / SANDBOX — DONNÉES FICTIVES
          </div>
        )}
        {banner && (
          <div
            className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between gap-4 ${
              banner.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-medium underline shrink-0"
            >
              {commonDict.close}
            </button>
          </div>
        )}

        {currentTab === 'settings' ? (
          <SettingsAppearanceView
            preferences={prefs}
            saving={savingPrefs}
            userRole={user.role}
            structureMode={structureMode}
            properties={properties}
            currentUserId={user.id}
            onUpdatePreferences={(patch) => void handleUpdatePreferences(patch)}
            onChangeOrganizationMode={(mode) => void handleChangeOrgMode(mode)}
            onPropertyAdded={async () => {
              await loadBootstrap();
            }}
            onOpenOnboardingWizard={() => {
              setOnboarding({
                pending: true,
                structureMode,
                hotelName: bootstrap?.hotelState.hotelName ?? 'HÃ´tel HELYS',
              });
            }}
          />
        ) : !bootstrap ? (
          <div className="p-8 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl text-sm text-slate-500">
            {commonDict.syncingServer}
          </div>
        ) : (
          <Suspense fallback={<div className="p-8 text-sm opacity-70">{commonDict.syncingServer}</div>}>
            {currentTab === 'dashboard' && (
              <DashboardView
                userRole={user.role}
                locale={prefs.locale}
                structureMode={structureMode}
                properties={properties}
                activePropertyId={activePropertyId}
                onNavigateTab={(tab) => {
                  setActiveTab(resolveAllowedTab(user.role, tab));
                  setBanner(null);
                }}
              />
            )}
            {currentTab === 'frontdesk' && (
              <FrontDeskView
                user={user}
                bootstrap={bootstrap}
                onRefresh={() => void loadBootstrap()}
                onOpenFolio={(resId) => {
                  setFocusedFolioResId(resId);
                  setActiveTab('folio');
                }}
                onNotify={notify}
              />
            )}
            {currentTab === 'reservations' && (
              <ReservationsView
                user={user}
                bootstrap={bootstrap}
                onRefresh={() => void loadBootstrap()}
                onOpenFolio={(resId) => {
                  setFocusedFolioResId(resId);
                  setActiveTab('folio');
                }}
                onNotify={notify}
              />
            )}
            {currentTab === 'folio' && (
              <FolioCashierView
                user={user}
                bootstrap={bootstrap}
                initialReservationId={focusedFolioResId}
                onRefresh={() => void loadBootstrap()}
                onNotify={notify}
              />
            )}
            {currentTab === 'housekeeping' && (
              <HousekeepingView
                user={user}
                bootstrap={bootstrap}
                locale={prefs.locale}
                onRefresh={() => void loadBootstrap()}
                onNotify={notify}
              />
            )}
            {currentTab === 'nightaudit' && (
              <NightAuditView
                user={user}
                bootstrap={bootstrap}
                onRefresh={() => void loadBootstrap()}
                onNotify={notify}
              />
            )}
            {currentTab === 'reports' && (
              <ReportsView bootstrap={bootstrap} onNotify={notify} />
            )}
          </Suspense>
        )}
      </ShellDispatcher>

      <CommandPalette
        open={paletteOpen}
        locale={prefs.locale}
        navItems={allowedNav}
        bootstrap={bootstrap}
        onClose={() => setPaletteOpen(false)}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          setBanner(null);
        }}
        onToggleThemeQuick={() => {
          const nextTheme = prefs.theme === 'light' ? 'dark' : 'light';
          void handleUpdatePreferences({ theme: nextTheme });
        }}
      />
    </>
  );
}
