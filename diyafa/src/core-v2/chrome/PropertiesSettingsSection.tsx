import { useState } from 'react';
import { Building2, Plus, Sparkles, Star } from 'lucide-react';
import { apiRequest } from '../api';
import type { PropertyStructureMode, PropertySummary } from '../api';
import type { LocaleId } from '../chrome/preferences';
import { ALGERIA_WILAYAS_LIST, TOURIST_TAX_DA_BY_STARS } from '../onboarding/onboardingI18n';
import { PropertyFiscalEditor } from './PropertyFiscalEditor';
import { CsvImportModal } from './CsvImportModal';

interface PropertiesSettingsSectionProps {
  locale: LocaleId;
  structureMode: PropertyStructureMode;
  properties: readonly PropertySummary[];
  onPropertyAdded: () => Promise<void>;
  onOpenOnboardingWizard: () => void;
}

const COPY: Record<
  LocaleId,
  {
    heading: string;
    desc: string;
    badgeSingle: string;
    badgeMulti: string;
    addToggle: string;
    wizardBtn: string;
    nameLabel: string;
    wilayaLabel: string;
    starsLabel: string;
    roomsRangeLabel: string;
    rateLabel: string;
    submit: string;
    submitting: string;
    success: string;
  }
> = {
  fr: {
    heading: 'Établissements & Multi-hôtels',
    desc: 'Ajoutez un second établissement pour basculer automatiquement votre organisation en mode Multi-hôtels sans aucune perte de données.',
    badgeSingle: 'Mono-hôtel (sélecteur masqué)',
    badgeMulti: 'Groupe Multi-hôtels actif',
    addToggle: '+ Ajouter un établissement',
    wizardBtn: 'Assistant complet 4 étapes',
    nameLabel: 'Nom commercial du nouvel hôtel',
    wilayaLabel: 'Wilaya',
    starsLabel: 'Classement',
    roomsRangeLabel: 'Chambres Étage 1 (De → À)',
    rateLabel: 'Tarif Standard (DA)',
    submit: 'Créer l’établissement',
    submitting: 'Création atomique...',
    success: 'Nouvel établissement créé et mode Multi-hôtels activé.',
  },
  en: {
    heading: 'Properties & Multi-Hotel Group',
    desc: 'Add a second property to seamlessly promote your organization to Multi-hotel mode with zero data loss.',
    badgeSingle: 'Single hotel (switcher hidden)',
    badgeMulti: 'Multi-hotel group active',
    addToggle: '+ Add property',
    wizardBtn: 'Open 4-step Setup Wizard',
    nameLabel: 'New property commercial name',
    wilayaLabel: 'Wilaya',
    starsLabel: 'Star rating',
    roomsRangeLabel: 'Floor 1 Rooms (Start → End)',
    rateLabel: 'Standard Rate (DZD)',
    submit: 'Create property',
    submitting: 'Creating atomically...',
    success: 'New property added and Multi-hotel mode enabled.',
  },
  ar: {
    heading: 'الفنادق وإدارة المجموعة',
    desc: 'أضف فندقاً ثانياً لترقية مؤسستك تلقائياً إلى وضع متعدد الفنادق دون أي فقدان للبيانات.',
    badgeSingle: 'فندق واحد (المحدد مخفي)',
    badgeMulti: 'مجموعة متعددة الفنادق نشطة',
    addToggle: '+ إضافة فندق جديد',
    wizardBtn: 'معالج الإعداد الكامل',
    nameLabel: 'الاسم التجاري للفندق الجديد',
    wilayaLabel: 'الولاية',
    starsLabel: 'التصنيف',
    roomsRangeLabel: 'غرف الطابق 1 (من ← إلى)',
    rateLabel: 'السعر القياسي (دج)',
    submit: 'إنشاء الفندق',
    submitting: 'جارٍ الإنشاء...',
    success: 'تمت إضافة الفندق وتفعيل وضع تعدد الفنادق بنجاح.',
  },
};

export function PropertiesSettingsSection({
  locale,
  structureMode,
  properties,
  onPropertyAdded,
  onOpenOnboardingWizard,
}: PropertiesSettingsSectionProps) {
  const c = COPY[locale];
  const [showForm, setShowForm] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [name, setName] = useState('');
  const [wilaya, setWilaya] = useState('31 - Oran');
  const [stars, setStars] = useState(4);
  const [startNum, setStartNum] = useState(101);
  const [endNum, setEndNum] = useState(110);
  const [rateDa, setRateDa] = useState(15000);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleAddProperty(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setMsg(null);
    try {
      await apiRequest('/core/properties', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          propertyType: 'URBAN_BUSINESS',
          starRating: stars,
          wilaya,
          city: wilaya.replace(/^\d+\s*-\s*/, ''),
          touristTaxMinor: (TOURIST_TAX_DA_BY_STARS[stars] ?? 500) * 100,
          enabledServices: ['breakfast', 'restaurant'],
          roomTypes: [
            { code: 'DBL', name: 'Double Standard', maxAdults: 2, maxChildren: 1, baseRateMinor: rateDa * 100 },
          ],
          floors: [
            { floor: '1', startNumber: startNum, endNumber: endNum, roomTypeCode: 'DBL' },
          ],
        }),
      });
      setName('');
      setShowForm(false);
      setMsg({ ok: true, text: c.success });
      await onPropertyAdded();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Erreur creation etablissement.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      data-testid="settings-properties-section"
      className="rounded-xl p-5 space-y-4"
      style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)' }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold inline-flex items-center gap-1.5" style={{ color: 'var(--hc-text-1)' }}>
              <Building2 className="w-4 h-4" style={{ color: 'var(--hc-copper-strong)' }} aria-hidden="true" />
              <span>{c.heading}</span>
            </h2>
            <span
              className="px-2 py-0.5 rounded-md text-[11px] font-medium"
              style={{ background: 'var(--hc-copper-soft)', color: 'var(--hc-copper-strong)', border: '1px solid var(--hc-copper-border)' }}
            >
              {structureMode === 'MULTI' && properties.length > 1 ? c.badgeMulti : c.badgeSingle}
            </span>
          </div>
          <p className="text-xs" style={{ color: 'var(--hc-text-2)' }}>{c.desc}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            data-testid="open-csv-import-button"
            className="px-3 h-9 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
          >
            Import CSV (&lt; 48h)
          </button>
          <button
            type="button"
            onClick={onOpenOnboardingWizard}
            className="px-3 h-9 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
          >
            <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--hc-copper-strong)' }} aria-hidden="true" />
            <span>{c.wizardBtn}</span>
          </button>
          <button
            type="button"
            data-testid="settings-add-property-toggle"
            onClick={() => setShowForm((v) => !v)}
            className="px-3 h-9 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
            style={{ background: 'var(--hc-copper)', color: 'var(--hc-copper-fg)' }}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{c.addToggle.replace(/^\+\s*/, '')}</span>
          </button>
        </div>
      </div>

      {msg && (
        <div
          className="p-3 rounded-lg text-xs"
          style={{
            background: msg.ok ? 'var(--hc-emerald-soft)' : 'var(--hc-rose-soft)',
            color: msg.ok ? 'var(--hc-emerald-text)' : 'var(--hc-rose-text)',
          }}
        >
          {msg.text}
        </div>
      )}

      {/* Existing properties list */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {properties.map((p) => (
          <div
            key={p.id}
            className="p-3.5 rounded-xl space-y-1"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold truncate" style={{ color: 'var(--hc-text-1)' }}>{p.name}</span>
              <span className="text-xs font-mono-num inline-flex items-center gap-0.5 shrink-0" style={{ color: 'var(--hc-copper-strong)' }}>
                {p.stars}
                <Star className="w-3 h-3 fill-current" aria-hidden="true" />
              </span>
            </div>
            <div className="text-xs" style={{ color: 'var(--hc-text-3)' }}>
              {p.city} {p.roomsCount !== undefined ? `· ${p.roomsCount} ch.` : ''}
            </div>
          </div>
        ))}
      </div>

      {/* Add Property inline form */}
      {showForm && (
        <form
          onSubmit={(e) => void handleAddProperty(e)}
          className="p-4 rounded-xl grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
          style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-copper-border)' }}
        >
          <div className="space-y-1 sm:col-span-2">
            <label htmlFor="new-prop-name" className="block text-xs" style={{ color: 'var(--hc-text-2)' }}>{c.nameLabel}</label>
            <input
              id="new-prop-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex. Hôtel Royal Corniche Oran"
              className="w-full h-9 px-3 rounded-lg text-xs"
              style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="new-prop-wilaya" className="block text-xs" style={{ color: 'var(--hc-text-2)' }}>{c.wilayaLabel}</label>
            <select
              id="new-prop-wilaya"
              value={wilaya}
              onChange={(e) => setWilaya(e.target.value)}
              className="w-full h-9 px-2 rounded-lg text-xs"
              style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
            >
              {ALGERIA_WILAYAS_LIST.map((w) => (
                <option key={w} value={w}>{w}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="new-prop-stars" className="block text-xs" style={{ color: 'var(--hc-text-2)' }}>{c.starsLabel}</label>
            <select
              id="new-prop-stars"
              value={stars}
              onChange={(e) => setStars(Number(e.target.value))}
              className="w-full h-9 px-2 rounded-lg text-xs"
              style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
            >
              {[0, 1, 2, 3, 4, 5].map((s) => (
                <option key={s} value={s}>{s === 0 ? 'Non classé' : `${s} ★`}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs" style={{ color: 'var(--hc-text-2)' }}>{c.roomsRangeLabel}</label>
            <div className="grid grid-cols-2 gap-1.5">
              <input type="number" aria-label="Start room" value={startNum} onChange={(e) => setStartNum(Number(e.target.value))} className="h-9 px-2 rounded-lg text-xs font-mono-num" style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
              <input type="number" aria-label="End room" value={endNum} onChange={(e) => setEndNum(Number(e.target.value))} className="h-9 px-2 rounded-lg text-xs font-mono-num" style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="new-prop-rate" className="block text-xs" style={{ color: 'var(--hc-text-2)' }}>{c.rateLabel}</label>
            <input id="new-prop-rate" type="number" min={0} step={500} value={rateDa} onChange={(e) => setRateDa(Number(e.target.value))} className="w-full h-9 px-2.5 rounded-lg text-xs font-mono-num" style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
          </div>

          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              data-testid="settings-create-property-submit"
              disabled={saving}
              className="px-4 h-9 rounded-lg text-xs font-semibold"
              style={{ background: 'var(--hc-copper)', color: 'var(--hc-copper-fg)' }}
            >
              {saving ? c.submitting : c.submit}
            </button>
          </div>
        </form>
      )}

      <PropertyFiscalEditor
        propertyId={properties.find((p) => p.isActive)?.id ?? properties[0]?.id ?? 1}
        onSaved={() => void onPropertyAdded()}
        onNotify={(kind, text) => {
          setMsg({ ok: kind === 'ok', text });
        }}
      />
      {importOpen && (
        <CsvImportModal
          onClose={() => setImportOpen(false)}
          onImported={() => void onPropertyAdded()}
          onNotify={(kind, text) => setMsg({ ok: kind === 'ok', text })}
        />
      )}
    </section>
  );
}
