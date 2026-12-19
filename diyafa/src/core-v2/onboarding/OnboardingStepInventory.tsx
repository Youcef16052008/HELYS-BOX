import { AlertTriangle, Check, Plus, Trash2 } from 'lucide-react';
import { computeHotelStudioPreview } from './onboardingDraft';
import type { HotelDraft, OnboardingServiceKey } from './onboardingDraft';
import type { OnboardingCopy } from './onboardingI18n';
import { MultiHotelTabs } from './OnboardingStepIdentity';
import { ONB_INPUT_CLASS, onbFieldStyle } from './onboardingStyles';

const SERVICE_KEYS: readonly OnboardingServiceKey[] = [
  'breakfast',
  'restaurant',
  'conference',
  'laundry',
];

interface OnboardingStepInventoryProps {
  step: 3 | 4;
  mode: 'SINGLE' | 'MULTI';
  organizationName: string;
  hotels: HotelDraft[];
  activeHotelIndex: number;
  copy: OnboardingCopy;
  onSelectHotel: (index: number) => void;
  onAddHotel: () => void;
  onRemoveHotel: (index: number) => void;
  onUpdateHotel: (index: number, patch: Partial<HotelDraft>) => void;
}

export function OnboardingStepInventory({
  step,
  mode,
  organizationName,
  hotels,
  activeHotelIndex,
  copy,
  onSelectHotel,
  onAddHotel,
  onRemoveHotel,
  onUpdateHotel,
}: OnboardingStepInventoryProps) {
  const hotel = hotels[activeHotelIndex] ?? hotels[0];
  const preview = computeHotelStudioPreview(hotel, 75);

  if (step === 3) {
    return (
      <div className="space-y-5" data-testid="onboarding-step-3">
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
          <h2 className="text-lg font-semibold" style={{ color: 'var(--hc-text-1)' }}>{copy.step3Heading}</h2>
          <p className="text-sm mt-1" style={{ color: 'var(--hc-text-2)' }}>{copy.step3Desc}</p>
        </div>

        {/* Room Types */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--hc-text-2)' }}>{copy.roomTypesHeading}</h3>
            <button
              type="button"
              onClick={() =>
                onUpdateHotel(activeHotelIndex, {
                  roomTypes: [
                    ...hotel.roomTypes,
                    { id: `rt-${Date.now()}`, code: `CAT${hotel.roomTypes.length + 1}`, name: 'Nouvelle Catégorie', maxAdults: 2, maxChildren: 1, baseRateDa: 15000 },
                  ],
                })
              }
              className="px-2.5 h-7 rounded-lg text-xs font-medium inline-flex items-center gap-1"
              style={{ background: 'var(--hc-copper-soft)', color: 'var(--hc-copper-strong)', border: '1px solid var(--hc-copper-border)' }}
            >
              <Plus className="w-3 h-3" />
              <span>{copy.addRoomTypeBtn.replace(/^\+\s*/, '')}</span>
            </button>
          </div>
          <div className="space-y-2">
            <div className="grid grid-cols-12 gap-2 text-[10px] uppercase tracking-wider px-0.5" style={{ color: 'var(--hc-text-3)' }}>
              <span className="col-span-2">{copy.colCode}</span>
              <span className="col-span-5">{copy.colCategoryName}</span>
              <span className="col-span-4">{copy.colRateDa}</span>
            </div>
            {hotel.roomTypes.map((rt, idx) => (
              <div key={rt.id} className="grid grid-cols-12 gap-2 items-center">
                <input
                  aria-label="Code"
                  value={rt.code}
                  onChange={(e) => {
                    const next = [...hotel.roomTypes];
                    next[idx] = { ...rt, code: e.target.value.toUpperCase() };
                    onUpdateHotel(activeHotelIndex, { roomTypes: next });
                  }}
                  className="col-span-2 h-9 px-2 rounded-lg text-xs font-mono-num uppercase"
                  style={onbFieldStyle()}
                />
                <input
                  aria-label="Nom"
                  value={rt.name}
                  onChange={(e) => {
                    const next = [...hotel.roomTypes];
                    next[idx] = { ...rt, name: e.target.value };
                    onUpdateHotel(activeHotelIndex, { roomTypes: next });
                  }}
                  className="col-span-5 h-9 px-2.5 rounded-lg text-xs"
                  style={onbFieldStyle()}
                />
                <input
                  aria-label="Tarif DA"
                  type="number"
                  min={0}
                  step={500}
                  value={rt.baseRateDa}
                  onChange={(e) => {
                    const next = [...hotel.roomTypes];
                    next[idx] = { ...rt, baseRateDa: Number(e.target.value) };
                    onUpdateHotel(activeHotelIndex, { roomTypes: next });
                  }}
                  className="col-span-4 h-9 px-2.5 rounded-lg text-xs font-mono-num"
                  style={onbFieldStyle()}
                />
                <button
                  type="button"
                  disabled={hotel.roomTypes.length <= 1}
                  aria-label={`Supprimer ${rt.code}`}
                  onClick={() =>
                    onUpdateHotel(activeHotelIndex, {
                      roomTypes: hotel.roomTypes.filter((_, i) => i !== idx),
                    })
                  }
                  className="col-span-1 h-9 inline-flex items-center justify-center rounded-lg disabled:opacity-30"
                  style={{ color: 'var(--hc-rose-text)' }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Floor Batch Generator */}
        <div className="space-y-2.5 pt-3" style={{ borderTop: '1px solid var(--hc-border)' }}>
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--hc-text-2)' }}>{copy.floorsHeading}</h3>
            <button
              type="button"
              onClick={() => {
                const nextFloorNum = hotel.floors.length + 1;
                onUpdateHotel(activeHotelIndex, {
                  floors: [
                    ...hotel.floors,
                    {
                      id: `fl-${Date.now()}`,
                      floor: String(nextFloorNum),
                      startNumber: nextFloorNum * 100 + 1,
                      endNumber: nextFloorNum * 100 + 6,
                      roomTypeCode: hotel.roomTypes[0]?.code ?? 'DBL',
                    },
                  ],
                });
              }}
              className="px-2.5 h-7 rounded-lg text-xs font-medium inline-flex items-center gap-1"
              style={{ background: 'var(--hc-copper-soft)', color: 'var(--hc-copper-strong)', border: '1px solid var(--hc-copper-border)' }}
            >
              <Plus className="w-3 h-3" />
              <span>{copy.addFloorBtn.replace(/^\+\s*/, '')}</span>
            </button>
          </div>

          {preview.duplicates.length > 0 && (
            <div
              className="p-3 rounded-lg text-xs flex items-center gap-2"
              style={{ background: 'var(--hc-rose-soft)', color: 'var(--hc-rose-text)', border: '1px solid var(--hc-rose)' }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{copy.duplicateRoomsError} {preview.duplicates.join(', ')}</span>
            </div>
          )}

          <div className="space-y-2">
            <div className="grid grid-cols-12 gap-2 text-[10px] uppercase tracking-wider px-0.5" style={{ color: 'var(--hc-text-3)' }}>
              <span className="col-span-2">{copy.colFloor}</span>
              <span className="col-span-3">{copy.colFrom}</span>
              <span className="col-span-3">{copy.colTo}</span>
              <span className="col-span-3">{copy.colCategory}</span>
            </div>
            {hotel.floors.map((fl, idx) => (
              <div key={fl.id} className="grid grid-cols-12 gap-2 items-center">
                <input
                  aria-label="Étage"
                  value={fl.floor}
                  onChange={(e) => {
                    const next = [...hotel.floors];
                    next[idx] = { ...fl, floor: e.target.value };
                    onUpdateHotel(activeHotelIndex, { floors: next });
                  }}
                  className="col-span-2 h-9 px-2 rounded-lg text-xs font-mono-num"
                  style={onbFieldStyle()}
                />
                <input
                  aria-label="De"
                  type="number"
                  value={fl.startNumber}
                  onChange={(e) => {
                    const next = [...hotel.floors];
                    next[idx] = { ...fl, startNumber: Number(e.target.value) };
                    onUpdateHotel(activeHotelIndex, { floors: next });
                  }}
                  className="col-span-3 h-9 px-2 rounded-lg text-xs font-mono-num"
                  style={onbFieldStyle()}
                />
                <input
                  aria-label="À"
                  type="number"
                  value={fl.endNumber}
                  onChange={(e) => {
                    const next = [...hotel.floors];
                    next[idx] = { ...fl, endNumber: Number(e.target.value) };
                    onUpdateHotel(activeHotelIndex, { floors: next });
                  }}
                  className="col-span-3 h-9 px-2 rounded-lg text-xs font-mono-num"
                  style={onbFieldStyle()}
                />
                <select
                  aria-label="Catégorie"
                  value={fl.roomTypeCode}
                  onChange={(e) => {
                    const next = [...hotel.floors];
                    next[idx] = { ...fl, roomTypeCode: e.target.value };
                    onUpdateHotel(activeHotelIndex, { floors: next });
                  }}
                  className="col-span-3 h-9 px-2 rounded-lg text-xs"
                  style={onbFieldStyle()}
                >
                  {hotel.roomTypes.map((rt) => (
                    <option key={rt.id} value={rt.code}>{rt.code}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={hotel.floors.length <= 1}
                  aria-label={`Supprimer étage ${fl.floor}`}
                  onClick={() =>
                    onUpdateHotel(activeHotelIndex, {
                      floors: hotel.floors.filter((_, i) => i !== idx),
                    })
                  }
                  className="col-span-1 h-9 inline-flex items-center justify-center rounded-lg disabled:opacity-30"
                  style={{ color: 'var(--hc-rose-text)' }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Operational Services (Strictly NO bar) */}
        <div className="space-y-2.5 pt-3" style={{ borderTop: '1px solid var(--hc-border)' }}>
          <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--hc-text-2)' }}>{copy.servicesHeading}</h3>
          <div className="grid sm:grid-cols-2 gap-2.5">
            {SERVICE_KEYS.map((svcKey) => {
              const active = hotel.enabledServices.includes(svcKey);
              const meta = copy.services[svcKey];
              return (
                <button
                  key={svcKey}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    const next = active
                      ? hotel.enabledServices.filter((s) => s !== svcKey)
                      : [...hotel.enabledServices, svcKey];
                    onUpdateHotel(activeHotelIndex, { enabledServices: next });
                  }}
                  className="p-3 rounded-xl text-start transition-colors flex items-start justify-between gap-2"
                  style={{
                    background: active ? 'var(--hc-copper-soft)' : 'var(--hc-bg-surface-2)',
                    border: `1px solid ${active ? 'var(--hc-copper)' : 'var(--hc-border)'}`,
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold" style={{ color: 'var(--hc-text-1)' }}>{meta.label}</div>
                    <div className="text-[11px] mt-0.5" style={{ color: 'var(--hc-text-3)' }}>{meta.desc}</div>
                  </div>
                  <span
                    className="w-4 h-4 rounded shrink-0 mt-0.5 inline-flex items-center justify-center"
                    style={{
                      background: active ? 'var(--hc-copper)' : 'transparent',
                      border: `1px solid ${active ? 'var(--hc-copper)' : 'var(--hc-border-strong)'}`,
                      color: 'var(--hc-copper-fg)',
                    }}
                  >
                    {active && <Check className="w-3 h-3" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="onboarding-step-4">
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
        <h2 className="text-lg font-semibold" style={{ color: 'var(--hc-text-1)' }}>{copy.step4Heading}</h2>
        <p className="text-sm mt-1" style={{ color: 'var(--hc-text-2)' }}>{copy.step4Desc}</p>
      </div>

      <div className="grid sm:grid-cols-3 gap-3">
        <div className="space-y-1">
          <label htmlFor="onb-checkin" className="block text-xs" style={{ color: 'var(--hc-text-2)' }}>{copy.checkinLabel}</label>
          <input id="onb-checkin" type="time" value={hotel.checkinTime} onChange={(e) => onUpdateHotel(activeHotelIndex, { checkinTime: e.target.value })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} />
        </div>
        <div className="space-y-1">
          <label htmlFor="onb-checkout" className="block text-xs" style={{ color: 'var(--hc-text-2)' }}>{copy.checkoutLabel}</label>
          <input id="onb-checkout" type="time" value={hotel.checkoutTime} onChange={(e) => onUpdateHotel(activeHotelIndex, { checkoutTime: e.target.value })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} />
        </div>
        <div className="space-y-1">
          <label htmlFor="onb-audit" className="block text-xs" style={{ color: 'var(--hc-text-2)' }}>{copy.nightAuditLabel}</label>
          <input id="onb-audit" type="time" value={hotel.nightAuditHour} onChange={(e) => onUpdateHotel(activeHotelIndex, { nightAuditHour: e.target.value })} className={ONB_INPUT_CLASS} style={onbFieldStyle()} />
        </div>
      </div>

      <label
        className="flex items-start justify-between gap-4 p-3.5 rounded-xl cursor-pointer"
        style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
      >
        <div>
          <div className="text-xs font-semibold" style={{ color: 'var(--hc-text-1)' }}>{copy.noPostLabel}</div>
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--hc-text-3)' }}>{copy.noPostDesc}</div>
        </div>
        <input
          type="checkbox"
          checked={hotel.noPostCashWithoutDeposit}
          onChange={(e) => onUpdateHotel(activeHotelIndex, { noPostCashWithoutDeposit: e.target.checked })}
          className="mt-1 accent-[#c98a5b] w-4 h-4"
        />
      </label>

      <div className="rounded-xl p-4 space-y-3" style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-copper-border)' }}>
        <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--hc-copper-strong)' }}>
          {copy.summaryHeading} · {organizationName} ({mode})
        </h3>
        <div className="space-y-2">
          {hotels.map((h) => {
            const snap = computeHotelStudioPreview(h, 75);
            return (
              <div
                key={h.id}
                className="flex flex-wrap items-center justify-between gap-2 text-xs py-2"
                style={{ borderTop: '1px solid var(--hc-border)' }}
              >
                <div>
                  <span className="font-semibold" style={{ color: 'var(--hc-text-1)' }}>{h.name}</span>
                  <span className="ms-2" style={{ color: 'var(--hc-text-3)' }}>
                    {h.wilaya} · {h.starRating}★ · Taxe {h.touristTaxDa} DA
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 font-semibold" style={{ color: 'var(--hc-copper-strong)' }}>
                  <span className="font-mono-num">{snap.totalRooms}</span>
                  <span>{copy.roomsShort}</span>
                  <span>·</span>
                  <span className="font-mono-num">{h.roomTypes.length}</span>
                  <span>{copy.catsShort}</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
