import { Building2, Check, Plus, Star, Trash2 } from 'lucide-react';
import type { HotelDraft, PropertyTypeKey } from './onboardingDraft';
import { ALGERIA_WILAYAS_LIST, TOURIST_TAX_DA_BY_STARS } from './onboardingI18n';
import type { OnboardingCopy } from './onboardingI18n';

const PROPERTY_TYPE_KEYS: readonly PropertyTypeKey[] = [
  'URBAN_BUSINESS',
  'RESORT',
  'BOUTIQUE',
  'APARTHOTEL',
  'RESIDENCE',
];

export const ONB_INPUT_CLASS = 'w-full h-10 px-3 rounded-lg text-sm outline-none transition-colors';

export function onbFieldStyle(): React.CSSProperties {
  return {
    background: 'var(--hc-bg-surface-2)',
    border: '1px solid var(--hc-border-strong)',
    color: 'var(--hc-text-1)',
  };
}

export function MultiHotelTabs({
  mode,
  hotels,
  activeHotelIndex,
  copy,
  onSelectHotel,
  onAddHotel,
  onRemoveHotel,
}: {
  mode: 'SINGLE' | 'MULTI';
  hotels: HotelDraft[];
  activeHotelIndex: number;
  copy: OnboardingCopy;
  onSelectHotel: (index: number) => void;
  onAddHotel: () => void;
  onRemoveHotel: (index: number) => void;
}) {
  if (mode !== 'MULTI') return null;
  return (
    <div className="flex flex-wrap items-center gap-2 pb-3" style={{ borderBottom: '1px solid var(--hc-border)' }}>
      {hotels.map((h, idx) => {
        const active = idx === activeHotelIndex;
        return (
          <div key={h.id} className="inline-flex items-center">
            <button
              type="button"
              onClick={() => onSelectHotel(idx)}
              className="px-3 h-8 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
              style={{
                background: active ? 'var(--hc-copper)' : 'var(--hc-bg-surface-2)',
                color: active ? 'var(--hc-copper-fg)' : 'var(--hc-text-2)',
                border: `1px solid ${active ? 'var(--hc-copper)' : 'var(--hc-border)'}`,
              }}
            >
              <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{h.name || `Hôtel #${idx + 1}`}</span>
            </button>
            {hotels.length > 2 && (
              <button
                type="button"
                aria-label={`${copy.removeHotelBtn} ${h.name}`}
                onClick={() => onRemoveHotel(idx)}
                className="ms-1 p-1 rounded hover:opacity-80"
                style={{ color: 'var(--hc-rose-text)' }}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        );
      })}
      <button
        type="button"
        onClick={onAddHotel}
        className="px-3 h-8 rounded-lg text-xs font-medium inline-flex items-center gap-1"
        style={{
          background: 'transparent',
          color: 'var(--hc-copper-strong)',
          border: '1px dashed var(--hc-copper-border)',
        }}
      >
        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        <span>{copy.addHotelBtn.replace(/^\+\s*/, '')}</span>
      </button>
    </div>
  );
}

interface OnboardingStepIdentityProps {
  step: 1 | 2;
  mode: 'SINGLE' | 'MULTI';
  organizationName: string;
  hotels: HotelDraft[];
  activeHotelIndex: number;
  copy: OnboardingCopy;
  onChangeMode: (mode: 'SINGLE' | 'MULTI') => void;
  onChangeOrgName: (name: string) => void;
  onSelectHotel: (index: number) => void;
  onAddHotel: () => void;
  onRemoveHotel: (index: number) => void;
  onUpdateHotel: (index: number, patch: Partial<HotelDraft>) => void;
}

export function OnboardingStepIdentity({
  step,
  mode,
  organizationName,
  hotels,
  activeHotelIndex,
  copy,
  onChangeMode,
  onChangeOrgName,
  onSelectHotel,
  onAddHotel,
  onRemoveHotel,
  onUpdateHotel,
}: OnboardingStepIdentityProps) {
  const hotel = hotels[activeHotelIndex] ?? hotels[0];

  if (step === 1) {
    return (
      <div className="space-y-5" data-testid="onboarding-step-1">
        <div>
          <h2 className="text-lg font-semibold" style={{ color: 'var(--hc-text-1)' }}>{copy.step1Heading}</h2>
          <p className="text-sm mt-1" style={{ color: 'var(--hc-text-2)' }}>{copy.step1Desc}</p>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          {(
            [
              { id: 'SINGLE', title: copy.singleTitle, desc: copy.singleDesc },
              { id: 'MULTI', title: copy.multiTitle, desc: copy.multiDesc },
            ] as const
          ).map((opt) => {
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`onboarding-mode-${opt.id.toLowerCase()}`}
                aria-pressed={active}
                onClick={() => onChangeMode(opt.id)}
                className="p-4 rounded-xl text-start transition-all space-y-1.5"
                style={{
                  background: active ? 'var(--hc-copper-soft)' : 'var(--hc-bg-surface-2)',
                  border: `1.5px solid ${active ? 'var(--hc-copper)' : 'var(--hc-border)'}`,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>{opt.title}</span>
                  {active && (
                    <span className="w-5 h-5 rounded-full inline-flex items-center justify-center" style={{ background: 'var(--hc-copper)', color: 'var(--hc-copper-fg)' }}>
                      <Check className="w-3 h-3" />
                    </span>
                  )}
                </div>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--hc-text-2)' }}>{opt.desc}</p>
              </button>
            );
          })}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="onb-org-name" className="block text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>
            {copy.orgNameLabel}
          </label>
          <input
            id="onb-org-name"
            type="text"
            value={organizationName}
            onChange={(e) => onChangeOrgName(e.target.value)}
            className={ONB_INPUT_CLASS}
            style={onbFieldStyle()}
            placeholder="Ex. Groupe Hôtelier El Bahia"
          />
        </div>

        {mode === 'MULTI' && (
          <div className="space-y-3 pt-2">
            <MultiHotelTabs
              mode={mode}
              hotels={hotels}
              activeHotelIndex={activeHotelIndex}
              copy={copy}
              onSelectHotel={onSelectHotel}
              onAddHotel={onAddHotel}
              onRemoveHotel={onRemoveHotel}
            />
            <div className="grid sm:grid-cols-2 gap-3">
              {hotels.map((h, idx) => (
                <div
                  key={h.id}
                  className="p-3 rounded-xl space-y-2"
                  style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
                >
                  <label htmlFor={`multi-name-${idx}`} className="block text-[11px] font-medium" style={{ color: 'var(--hc-text-3)' }}>
                    {copy.hotelNameLabel} #{idx + 1}
                  </label>
                  <input
                    id={`multi-name-${idx}`}
                    type="text"
                    value={h.name}
                    onChange={(e) => onUpdateHotel(idx, { name: e.target.value })}
                    className={ONB_INPUT_CLASS}
                    style={onbFieldStyle()}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="onboarding-step-2">
      <MultiHotelTabs
        mode={mode}
        hotels={hotels}
        activeHotelIndex={activeHotelIndex}
        copy={copy}
        onSelectHotel={onSelectHotel}
        onAddHotel={onAddHotel}
        onRemoveHotel={onRemoveHotel}
      />
      <div>
        <h2 className="text-lg font-semibold" style={{ color: 'var(--hc-text-1)' }}>{copy.step2Heading}</h2>
        <p className="text-sm mt-1" style={{ color: 'var(--hc-text-2)' }}>{copy.step2Desc}</p>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label htmlFor="onb-hotel-name" className="block text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.hotelNameLabel}</label>
          <input id="onb-hotel-name" type="text" value={hotel.name} onChange={(e) => onUpdateHotel(activeHotelIndex, { name: e.target.value })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="onb-prop-type" className="block text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.propertyTypeLabel}</label>
          <select id="onb-prop-type" value={hotel.propertyType} onChange={(e) => onUpdateHotel(activeHotelIndex, { propertyType: e.target.value as PropertyTypeKey })} className={ONB_INPUT_CLASS} style={onbFieldStyle()}>
            {PROPERTY_TYPE_KEYS.map((k) => (
              <option key={k} value={k}>{copy.propertyTypes[k]}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="space-y-2">
        <span className="block text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.starsLabel}</span>
        <div className="flex flex-wrap gap-2">
          {[0, 1, 2, 3, 4, 5].map((stars) => {
            const active = hotel.starRating === stars;
            return (
              <button
                key={stars}
                type="button"
                data-testid={`star-opt-${stars}`}
                aria-pressed={active}
                onClick={() => onUpdateHotel(activeHotelIndex, { starRating: stars, touristTaxDa: TOURIST_TAX_DA_BY_STARS[stars] ?? 0 })}
                className="px-3 h-9 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors"
                style={{
                  background: active ? 'var(--hc-copper)' : 'var(--hc-bg-surface-2)',
                  color: active ? 'var(--hc-copper-fg)' : 'var(--hc-text-2)',
                  border: `1px solid ${active ? 'var(--hc-copper)' : 'var(--hc-border)'}`,
                }}
              >
                {stars === 0 ? <span>{copy.unratedLabel}</span> : <><span>{stars}</span><Star className="w-3 h-3 fill-current" aria-hidden="true" /></>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label htmlFor="onb-wilaya" className="block text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.wilayaLabel}</label>
          <select id="onb-wilaya" value={hotel.wilaya} onChange={(e) => { const w = e.target.value; onUpdateHotel(activeHotelIndex, { wilaya: w, city: w.replace(/^\d+\s*-\s*/, '') }); }} className={ONB_INPUT_CLASS} style={onbFieldStyle()}>
            {ALGERIA_WILAYAS_LIST.map((w) => (<option key={w} value={w}>{w}</option>))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="onb-city" className="block text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.cityLabel}</label>
          <input id="onb-city" type="text" value={hotel.city} onChange={(e) => onUpdateHotel(activeHotelIndex, { city: e.target.value })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <label htmlFor="onb-addr" className="block text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.addressLabel}</label>
          <input id="onb-addr" type="text" value={hotel.address} onChange={(e) => onUpdateHotel(activeHotelIndex, { address: e.target.value })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="onb-phone" className="block text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.phoneLabel}</label>
          <input id="onb-phone" type="tel" value={hotel.phone} onChange={(e) => onUpdateHotel(activeHotelIndex, { phone: e.target.value })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} placeholder="+213 21 ..." />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="onb-email" className="block text-xs font-medium" style={{ color: 'var(--hc-text-2)' }}>{copy.emailLabel}</label>
          <input id="onb-email" type="email" value={hotel.email} onChange={(e) => onUpdateHotel(activeHotelIndex, { email: e.target.value })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} placeholder="contact@hotel.dz" />
        </div>
      </div>

      <div className="pt-4 space-y-3" style={{ borderTop: '1px solid var(--hc-border)' }}>
        <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--hc-copper-strong)' }}>{copy.fiscalHeading}</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {(['nif', 'nis', 'rc', 'ai'] as const).map((field) => (
            <div key={field} className="space-y-1">
              <label htmlFor={`onb-${field}`} className="block text-[11px] font-mono-num uppercase" style={{ color: 'var(--hc-text-3)' }}>{field.toUpperCase()}</label>
              <input id={`onb-${field}`} type="text" value={hotel[field]} onChange={(e) => onUpdateHotel(activeHotelIndex, { [field]: e.target.value })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} />
            </div>
          ))}
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label htmlFor="onb-vat-acc" className="block text-xs" style={{ color: 'var(--hc-text-2)' }}>{copy.vatAccLabel}</label>
            <input id="onb-vat-acc" type="number" min={0} max={50} step={0.5} value={hotel.vatAccommodationPct} onChange={(e) => onUpdateHotel(activeHotelIndex, { vatAccommodationPct: Number(e.target.value) })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} />
          </div>
          <div className="space-y-1">
            <label htmlFor="onb-vat-fb" className="block text-xs" style={{ color: 'var(--hc-text-2)' }}>{copy.vatFbLabel}</label>
            <input id="onb-vat-fb" type="number" min={0} max={50} step={0.5} value={hotel.vatFbPct} onChange={(e) => onUpdateHotel(activeHotelIndex, { vatFbPct: Number(e.target.value) })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} />
          </div>
          <div className="space-y-1">
            <label htmlFor="onb-tax" className="block text-xs" style={{ color: 'var(--hc-text-2)' }}>{copy.touristTaxLabel}</label>
            <input id="onb-tax" data-testid="onb-tourist-tax-input" type="number" min={0} step={50} value={hotel.touristTaxDa} onChange={(e) => onUpdateHotel(activeHotelIndex, { touristTaxDa: Number(e.target.value) })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} />
          </div>
        </div>
      </div>
    </div>
  );
}
