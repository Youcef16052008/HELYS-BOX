import { Building2, Globe, Monitor, Moon, SlidersHorizontal, Sun, Type } from 'lucide-react';
import type { PropertyStructureMode, PropertySummary, UserRole } from '../api';
import { CHROME_I18N } from './chromeI18n';
import { LayoutPreviewCards } from './LayoutPreviewCards';
import { PalettePreviewCards } from './PalettePreviewCards';
import { PropertiesSettingsSection } from './PropertiesSettingsSection';
import { StaffAccountsPanel } from './StaffAccountsPanel';
import { MyPasswordPanel } from './MyPasswordPanel';
import { BackupHostingPanel } from './BackupHostingPanel';
import type {
  DensityId,
  LocaleId,
  TextSizeId,
  ThemePreference,
  UiPreferences,
} from './preferences';

export interface SettingsAppearanceViewProps {
  preferences: UiPreferences;
  saving: boolean;
  userRole: UserRole;
  structureMode: PropertyStructureMode;
  properties: readonly PropertySummary[];
  onUpdatePreferences: (patch: Partial<UiPreferences>) => void;
  onChangeOrganizationMode: (mode: PropertyStructureMode) => void;
  onPropertyAdded: () => Promise<void>;
  onOpenOnboardingWizard: () => void;
  /** Identifiant du compte connecte (auto-desactivation interdite). */
  currentUserId?: number;
}

function SegButton({
  active,
  onClick,
  testId,
  children,
}: {
  active: boolean;
  onClick: () => void;
  testId?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      className="px-3 h-9 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
      style={{
        background: active ? 'var(--hc-accent-bg)' : 'transparent',
        color: active ? 'var(--hc-accent-fg)' : 'var(--hc-text-2)',
      }}
    >
      {children}
    </button>
  );
}

export function SettingsAppearanceView({
  preferences,
  saving,
  userRole,
  structureMode,
  properties,
  onUpdatePreferences,
  onChangeOrganizationMode,
  onPropertyAdded,
  onOpenOnboardingWizard,
  currentUserId,
}: SettingsAppearanceViewProps) {
  const dict = CHROME_I18N[preferences.locale].settings;
  const canManageOrg = userRole === 'ADMIN' || userRole === 'MANAGER';

  return (
    <div className="space-y-5" data-testid="settings-appearance-view">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--hc-text-1)' }}>
            {dict.title} · {dict.navAppearance}
          </h1>
          <p className="text-sm mt-1" style={{ color: 'var(--hc-text-2)' }}>
            {dict.subtitle}
          </p>
        </div>
        {saving && (
          <span className="text-xs font-mono-num" style={{ color: 'var(--hc-text-3)' }}>
            {dict.savingLabel}
          </span>
        )}
      </div>

      {/* 1. 5 Interface Layouts with SVG miniature wireframes */}
      <section
        className="rounded-xl p-5 space-y-4"
        style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)' }}
      >
        <div className="flex items-start gap-2.5">
          <SlidersHorizontal className="w-4 h-4 mt-1 shrink-0" style={{ color: 'var(--hc-text-2)' }} aria-hidden="true" />
          <div>
            <h2 className="text-base font-semibold" style={{ color: 'var(--hc-text-1)' }}>
              {dict.layoutHeading}
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--hc-text-2)' }}>
              {dict.layoutDesc}
            </p>
          </div>
        </div>

        <LayoutPreviewCards
          selected={preferences.layout}
          locale={preferences.locale}
          onSelect={(layout) => onUpdatePreferences({ layout })}
        />
      </section>

      {/* 2. Theme, Language/RTL, Text Size, Density */}
      <section
        className="rounded-xl p-5 divide-y"
        style={{
          background: 'var(--hc-bg-surface)',
          border: '1px solid var(--hc-border)',
          borderColor: 'var(--hc-border)',
        }}
      >
        {/* Visual Theme */}
        <div className="pb-4 flex flex-wrap items-center justify-between gap-4" style={{ borderColor: 'var(--hc-border)' }}>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
              {dict.themeHeading}
            </h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--hc-text-2)' }}>
              {dict.themeDesc}
            </p>
          </div>
          <div
            className="inline-flex flex-wrap p-1 rounded-xl gap-1"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
          >
            {(
              [
                { id: 'dark', label: dict.themeDark, Icon: Moon },
                { id: 'light', label: dict.themeLight, Icon: Sun },
                { id: 'system', label: dict.themeSystem, Icon: Monitor },
              ] as const
            ).map(({ id, label, Icon }) => (
              <SegButton
                key={id}
                active={preferences.theme === id}
                testId={`theme-opt-${id}`}
                onClick={() => onUpdatePreferences({ theme: id as ThemePreference })}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{label}</span>
              </SegButton>
            ))}
          </div>
        </div>

        {/* Brand Color Palette (6 palettes) */}
        <div className="py-4 space-y-3" style={{ borderColor: 'var(--hc-border)' }}>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
              {dict.paletteHeading}
            </h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--hc-text-2)' }}>
              {dict.paletteDesc}
            </p>
          </div>
          <PalettePreviewCards
            selected={preferences.colorPalette}
            locale={preferences.locale}
            onSelect={(colorPalette) => onUpdatePreferences({ colorPalette })}
          />
        </div>

        {/* Language & Direction */}
        <div className="py-4 flex flex-wrap items-center justify-between gap-4" style={{ borderColor: 'var(--hc-border)' }}>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold inline-flex items-center gap-1.5" style={{ color: 'var(--hc-text-1)' }}>
              <Globe className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{dict.localeHeading}</span>
            </h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--hc-text-2)' }}>
              {dict.localeDesc}
            </p>
          </div>
          <div
            className="inline-flex flex-wrap p-1 rounded-xl gap-1"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
          >
            {(
              [
                { id: 'fr', label: 'Français (FR)' },
                { id: 'ar', label: 'العربية (AR · RTL)' },
                { id: 'en', label: 'English (EN)' },
              ] as const
            ).map(({ id, label }) => (
              <SegButton
                key={id}
                active={preferences.locale === id}
                testId={`locale-opt-${id}`}
                onClick={() => onUpdatePreferences({ locale: id as LocaleId })}
              >
                <span>{label}</span>
              </SegButton>
            ))}
          </div>
        </div>

        {/* Text Size */}
        <div className="py-4 flex flex-wrap items-center justify-between gap-4" style={{ borderColor: 'var(--hc-border)' }}>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold inline-flex items-center gap-1.5" style={{ color: 'var(--hc-text-1)' }}>
              <Type className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{dict.textSizeHeading}</span>
            </h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--hc-text-2)' }}>
              {dict.textSizeDesc}
            </p>
          </div>
          <div
            className="inline-flex flex-wrap p-1 rounded-xl gap-1"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
          >
            {(
              [
                { id: 'standard', label: dict.textStandard },
                { id: 'comfort', label: dict.textComfort },
                { id: 'large', label: dict.textLarge },
              ] as const
            ).map(({ id, label }) => (
              <SegButton
                key={id}
                active={preferences.textSize === id}
                testId={`textsize-opt-${id}`}
                onClick={() => onUpdatePreferences({ textSize: id as TextSizeId })}
              >
                <span>{label}</span>
              </SegButton>
            ))}
          </div>
        </div>

        {/* Display Density */}
        <div className="pt-4 flex flex-wrap items-center justify-between gap-4" style={{ borderColor: 'var(--hc-border)' }}>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
              {dict.densityHeading}
            </h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--hc-text-2)' }}>
              {dict.densityDesc}
            </p>
          </div>
          <div
            className="inline-flex flex-wrap p-1 rounded-xl gap-1"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
          >
            {(
              [
                { id: 'standard', label: dict.densityStandard },
                { id: 'compact', label: dict.densityCompact },
              ] as const
            ).map(({ id, label }) => (
              <SegButton
                key={id}
                active={preferences.density === id}
                testId={`density-opt-${id}`}
                onClick={() => onUpdatePreferences({ density: id as DensityId })}
              >
                <span>{label}</span>
              </SegButton>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Mot de passe personnel : accessible a TOUS les roles, hors-ligne. */}
      <MyPasswordPanel locale={preferences.locale} />

      {/* 4. Properties & Organization Management (ADMIN / MANAGER) */}
      {canManageOrg && (
        <>
          <StaffAccountsPanel
            locale={preferences.locale}
            userRole={userRole}
            currentUserId={currentUserId}
          />
          <PropertiesSettingsSection
            locale={preferences.locale}
            structureMode={structureMode}
            properties={properties}
            onPropertyAdded={onPropertyAdded}
            onOpenOnboardingWizard={onOpenOnboardingWizard}
          />
          <BackupHostingPanel />
          <section
            className="rounded-xl p-5 flex flex-wrap items-center justify-between gap-4"
            style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)' }}
          >
            <div className="min-w-0">
              <h3 className="text-sm font-semibold inline-flex items-center gap-1.5" style={{ color: 'var(--hc-text-1)' }}>
                <Building2 className="w-4 h-4" aria-hidden="true" />
                <span>{dict.orgHeading}</span>
              </h3>
              <p className="text-xs mt-0.5" style={{ color: 'var(--hc-text-2)' }}>
                {dict.orgDesc}
              </p>
            </div>
            <div
              className="inline-flex p-1 rounded-xl gap-1"
              style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
            >
              <SegButton
                active={structureMode === 'SINGLE'}
                testId="org-mode-single"
                onClick={() => onChangeOrganizationMode('SINGLE')}
              >
                <span>{dict.orgSingle}</span>
              </SegButton>
              <SegButton
                active={structureMode === 'MULTI'}
                testId="org-mode-multi"
                onClick={() => onChangeOrganizationMode('MULTI')}
              >
                <span>{dict.orgMulti}</span>
              </SegButton>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
