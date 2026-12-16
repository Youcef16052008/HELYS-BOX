import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, LogOut, Moon, Sun } from 'lucide-react';
import { HelysLogo } from '../../components/HelysLogo';
import { apiRequest } from '../api';
import type { AuthUser, PropertyStructureMode } from '../api';
import type { LocaleId } from '../chrome/preferences';
import {
  computeHotelStudioPreview,
  createDefaultHotelDraft,
  toOnboardingApiProperty,
} from './onboardingDraft';
import type { HotelDraft } from './onboardingDraft';
import { ONBOARDING_I18N } from './onboardingI18n';
import { OnboardingStepIdentity } from './OnboardingStepIdentity';
import { OnboardingStepInventory } from './OnboardingStepInventory';
import { OnboardingStudioPanel } from './OnboardingStudioPanel';

interface OnboardingWizardProps {
  user: AuthUser;
  hotelName: string;
  initialStructureMode: PropertyStructureMode;
  initialLocale?: LocaleId;
  onComplete: () => void;
  onLogout: () => void;
}

export function OnboardingWizard({
  user,
  hotelName,
  initialStructureMode,
  initialLocale = 'fr',
  onComplete,
  onLogout,
}: OnboardingWizardProps) {
  const [locale, setLocale] = useState<LocaleId>(initialLocale);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [mode, setMode] = useState<PropertyStructureMode>(initialStructureMode);
  const [organizationName, setOrganizationName] = useState(hotelName || 'Groupe Hôtelier HELYS');
  const [hotels, setHotels] = useState<HotelDraft[]>(() =>
    initialStructureMode === 'MULTI'
      ? [createDefaultHotelDraft(0, hotelName), createDefaultHotelDraft(1)]
      : [createDefaultHotelDraft(0, hotelName)]
  );
  const [activeHotelIndex, setActiveHotelIndex] = useState(0);
  const [occupancyPct, setOccupancyPct] = useState(72);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const copy = ONBOARDING_I18N[locale];
  const isRtl = locale === 'ar';

  useEffect(() => {
    const html = document.documentElement;
    html.setAttribute('data-theme', theme);
    html.setAttribute('lang', locale);
    html.setAttribute('dir', isRtl ? 'rtl' : 'ltr');
  }, [theme, locale, isRtl]);

  function handleChangeMode(nextMode: PropertyStructureMode) {
    setMode(nextMode);
    if (nextMode === 'MULTI' && hotels.length < 2) {
      setHotels((prev) => [...prev, createDefaultHotelDraft(1)]);
    } else if (nextMode === 'SINGLE' && hotels.length > 1) {
      setHotels((prev) => [prev[0]]);
      setActiveHotelIndex(0);
    }
  }

  function handleUpdateHotel(index: number, patch: Partial<HotelDraft>) {
    setHotels((prev) => prev.map((h, i) => (i === index ? { ...h, ...patch } : h)));
  }

  function handleAddHotel() {
    setHotels((prev) => [...prev, createDefaultHotelDraft(prev.length)]);
    setActiveHotelIndex(hotels.length);
  }

  function handleRemoveHotel(index: number) {
    if (hotels.length <= 2) return;
    setHotels((prev) => prev.filter((_, i) => i !== index));
    setActiveHotelIndex((curr) => Math.max(0, curr >= index ? curr - 1 : curr));
  }

  const hasAnyDuplicate = hotels.some((h) => computeHotelStudioPreview(h, occupancyPct).duplicates.length > 0);

  async function handleSubmit() {
    if (hasAnyDuplicate) {
      setErrorMsg(copy.duplicateRoomsError);
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const targetHotels = mode === 'SINGLE' ? [hotels[0]] : hotels;
      await apiRequest('/onboarding/complete', {
        method: 'POST',
        body: JSON.stringify({
          organizationName: organizationName.trim() || targetHotels[0].name,
          mode,
          properties: targetHotels.map(toOnboardingApiProperty),
        }),
      });
      onComplete();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la creation atomique.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      data-testid="onboarding-wizard"
      className="min-h-screen flex flex-col"
      style={{ background: 'var(--hc-bg-app)', color: 'var(--hc-text-1)' }}
    >
      {/* Top Studio Header */}
      <header
        className="px-4 sm:px-6 h-14 flex items-center justify-between gap-3"
        style={{ background: 'var(--hc-bg-sidebar)', borderBottom: '1px solid var(--hc-border)' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <HelysLogo variant="full" size="sm" />
          <span
            className="hidden sm:inline-block text-[11px] font-medium px-2 py-0.5 rounded-md"
            style={{ background: 'var(--hc-copper-soft)', color: 'var(--hc-copper-strong)', border: '1px solid var(--hc-copper-border)' }}
          >
            {user.fullName}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div
            className="inline-flex rounded-lg p-0.5"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
          >
            {(['fr', 'ar', 'en'] as const).map((loc) => (
              <button
                key={loc}
                type="button"
                onClick={() => setLocale(loc)}
                className="px-2 h-7 rounded-md text-[11px] font-semibold uppercase"
                style={{
                  background: locale === loc ? 'var(--hc-copper)' : 'transparent',
                  color: locale === loc ? 'var(--hc-copper-fg)' : 'var(--hc-text-2)',
                }}
              >
                {loc}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-label="Toggle theme"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-2)' }}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="px-2.5 h-8 rounded-lg text-xs inline-flex items-center gap-1.5"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-2)' }}
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{copy.logout}</span>
          </button>
        </div>
      </header>

      {/* Main 2-column Studio Body */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        <div className="space-y-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--hc-text-1)' }}>{copy.title}</h1>
            <p className="text-sm mt-1" style={{ color: 'var(--hc-text-2)' }}>{copy.subtitle}</p>
          </div>

          {/* 4-step indicator */}
          <nav aria-label="Onboarding steps" className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {copy.steps.map((label, idx) => {
              const sNum = (idx + 1) as 1 | 2 | 3 | 4;
              const active = step === sNum;
              const done = step > sNum;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => setStep(sNum)}
                  className="px-3 py-2.5 rounded-xl text-xs font-medium text-start transition-colors"
                  style={{
                    background: active ? 'var(--hc-copper-soft)' : 'var(--hc-bg-surface)',
                    color: active ? 'var(--hc-copper-strong)' : done ? 'var(--hc-emerald-text)' : 'var(--hc-text-3)',
                    border: `1px solid ${active ? 'var(--hc-copper)' : 'var(--hc-border)'}`,
                  }}
                >
                  {label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Left Form Column */}
          <section
            className="lg:col-span-7 rounded-2xl p-5 sm:p-6 space-y-6"
            style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)' }}
          >
            {errorMsg && (
              <div
                className="p-3 rounded-xl text-xs"
                style={{ background: 'var(--hc-rose-soft)', color: 'var(--hc-rose-text)', border: '1px solid var(--hc-rose)' }}
              >
                {errorMsg}
              </div>
            )}

            {step === 1 || step === 2 ? (
              <OnboardingStepIdentity
                step={step}
                mode={mode}
                organizationName={organizationName}
                hotels={hotels}
                activeHotelIndex={activeHotelIndex}
                copy={copy}
                onChangeMode={handleChangeMode}
                onChangeOrgName={setOrganizationName}
                onSelectHotel={setActiveHotelIndex}
                onAddHotel={handleAddHotel}
                onRemoveHotel={handleRemoveHotel}
                onUpdateHotel={handleUpdateHotel}
              />
            ) : (
              <OnboardingStepInventory
                step={step}
                mode={mode}
                organizationName={organizationName}
                hotels={hotels}
                activeHotelIndex={activeHotelIndex}
                copy={copy}
                onSelectHotel={setActiveHotelIndex}
                onAddHotel={handleAddHotel}
                onRemoveHotel={handleRemoveHotel}
                onUpdateHotel={handleUpdateHotel}
              />
            )}

            {/* Footer Controls */}
            <div className="flex items-center justify-between gap-3 pt-4" style={{ borderTop: '1px solid var(--hc-border)' }}>
              <button
                type="button"
                disabled={step === 1 || submitting}
                onClick={() => setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4)}
                className="px-4 h-10 rounded-xl text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-35"
                style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
              >
                <ArrowLeft className={`w-4 h-4 ${isRtl ? 'rotate-180' : ''}`} aria-hidden="true" />
                <span>{copy.back}</span>
              </button>

              {step < 4 ? (
                <button
                  type="button"
                  data-testid="onboarding-next-btn"
                  onClick={() => setStep((s) => Math.min(4, s + 1) as 1 | 2 | 3 | 4)}
                  className="px-5 h-10 rounded-xl text-xs font-semibold inline-flex items-center gap-2"
                  style={{ background: 'var(--hc-copper)', color: 'var(--hc-copper-fg)' }}
                >
                  <span>{copy.next}</span>
                  <ArrowRight className={`w-4 h-4 ${isRtl ? 'rotate-180' : ''}`} aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="onboarding-submit-btn"
                  disabled={submitting || hasAnyDuplicate}
                  onClick={() => void handleSubmit()}
                  className="px-5 h-10 rounded-xl text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                  style={{ background: 'var(--hc-copper)', color: 'var(--hc-copper-fg)' }}
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>{submitting ? copy.submitting : copy.submit}</span>
                </button>
              )}
            </div>
          </section>

          {/* Right Sticky Live Graph Studio */}
          <div className="lg:col-span-5">
            <OnboardingStudioPanel
              mode={mode}
              hotels={hotels}
              activeHotelIndex={activeHotelIndex}
              occupancyPct={occupancyPct}
              onChangeOccupancy={setOccupancyPct}
              copy={copy}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
