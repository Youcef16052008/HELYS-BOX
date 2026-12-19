import { useEffect, useState } from 'react';
import { Building2, Save } from 'lucide-react';
import { apiRequest } from '../api';
import { PropertyFlagsPanel } from './PropertyFlagsPanel';

interface RoomTypeRow {
  id: number;
  code: string;
  name: string;
  baseRateMinor: number;
}

interface PropertyFiscalEditorProps {
  propertyId: number;
  onSaved: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function PropertyFiscalEditor({ propertyId, onSaved, onNotify }: PropertyFiscalEditorProps) {
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [nif, setNif] = useState('');
  const [nis, setNis] = useState('');
  const [rc, setRc] = useState('');
  const [ai, setAi] = useState('');
  const [taxRegime, setTaxRegime] = useState<'REEL' | 'IFU'>('REEL');
  const [vatAccommPct, setVatAccommPct] = useState(9);
  const [vatFbPct, setVatFbPct] = useState(19);
  const [touristTaxDa, setTouristTaxDa] = useState(500);
  const [checkinTime, setCheckinTime] = useState('14:00');
  const [checkoutTime, setCheckoutTime] = useState('12:00');
  const [roomTypes, setRoomTypes] = useState<RoomTypeRow[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<{
      property: {
        name: string;
        address: string;
        phone: string;
        email: string;
        nif: string;
        nis: string;
        rc: string;
        ai: string;
        taxRegime: 'REEL' | 'IFU';
        vatAccommodationBps: number;
        vatFbBps: number;
        touristTaxMinor: number;
        checkinTime: string;
        checkoutTime: string;
      };
      roomTypes: RoomTypeRow[];
    }>(`/core/properties/${propertyId}/settings`)
      .then((res) => {
        if (!active) return;
        const p = res.property;
        setName(p.name);
        setAddress(p.address);
        setPhone(p.phone);
        setEmail(p.email);
        setNif(p.nif);
        setNis(p.nis);
        setRc(p.rc);
        setAi(p.ai);
        setTaxRegime(p.taxRegime);
        setVatAccommPct(Math.round(p.vatAccommodationBps / 100));
        setVatFbPct(Math.round(p.vatFbBps / 100));
        setTouristTaxDa(Math.round(p.touristTaxMinor / 100));
        setCheckinTime(p.checkinTime);
        setCheckoutTime(p.checkoutTime);
        setRoomTypes(res.roomTypes);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [propertyId]);

  async function handleSaveProperty(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest(`/core/properties/${propertyId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          address,
          phone,
          email,
          nif,
          nis,
          rc,
          ai,
          taxRegime,
          vatAccommodationBps: Math.round(vatAccommPct * 100),
          vatFbBps: Math.round(vatFbPct * 100),
          touristTaxMinor: Math.max(0, Math.round(touristTaxDa * 100)),
          checkinTime,
          checkoutTime,
        }),
      });
      onNotify('ok', 'Paramètres fiscaux et hôtel enregistrés.');
      onSaved();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur sauvegarde paramètres.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateRoomTypeRate(rt: RoomTypeRow, nextDa: number) {
    try {
      await apiRequest(`/inventory/room-types/${rt.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ baseRateMinor: Math.max(0, Math.round(nextDa * 100)) }),
      });
      onNotify('ok', `Tarif ${rt.code} mis à jour (${nextDa} DA).`);
      onSaved();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur mise à jour tarif.');
    }
  }

  return (
    <section
      className="p-4 rounded-xl border space-y-4"
      style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
    >
      <div className="flex items-center gap-2">
        <Building2 className="w-4 h-4 text-teal-600" />
        <h3 className="text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
          Édition post-onboarding · Identité fiscale & Tarifs catégories
        </h3>
      </div>

      <form onSubmit={handleSaveProperty} className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div>
          <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Nom commercial</label>
          <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full h-9 px-2.5 rounded-lg border" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
        </div>
        <div>
          <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Téléphone</label>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full h-9 px-2.5 rounded-lg border" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
        </div>
        <div>
          <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Email</label>
          <input value={email} onChange={(e) => setEmail(e.target.value)} className="w-full h-9 px-2.5 rounded-lg border" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
        </div>
        <div className="md:col-span-3">
          <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Adresse</label>
          <input value={address} onChange={(e) => setAddress(e.target.value)} className="w-full h-9 px-2.5 rounded-lg border" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
        </div>
        <div>
          <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>NIF</label>
          <input value={nif} onChange={(e) => setNif(e.target.value)} className="w-full h-9 px-2.5 rounded-lg border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
        </div>
        <div>
          <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>NIS</label>
          <input value={nis} onChange={(e) => setNis(e.target.value)} className="w-full h-9 px-2.5 rounded-lg border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
        </div>
        <div>
          <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>RC / AI</label>
          <div className="grid grid-cols-2 gap-1.5">
            <input value={rc} onChange={(e) => setRc(e.target.value)} placeholder="RC" className="h-9 px-2 rounded-lg border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
            <input value={ai} onChange={(e) => setAi(e.target.value)} placeholder="AI" className="h-9 px-2 rounded-lg border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
          </div>
        </div>
        <div>
          <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Régime fiscal</label>
          <select value={taxRegime} onChange={(e) => setTaxRegime(e.target.value as 'REEL' | 'IFU')} className="w-full h-9 px-2 rounded-lg border" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}>
            <option value="REEL">RÉEL (TVA 9% / 19%)</option>
            <option value="IFU">IFU (Exonéré TVA)</option>
          </select>
        </div>
        <div>
          <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>TVA Héberg. / Extras (%)</label>
          <div className="grid grid-cols-2 gap-1.5">
            <input type="number" min={0} max={50} value={vatAccommPct} onChange={(e) => setVatAccommPct(Number(e.target.value))} className="h-9 px-2 rounded-lg border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
            <input type="number" min={0} max={50} value={vatFbPct} onChange={(e) => setVatFbPct(Number(e.target.value))} className="h-9 px-2 rounded-lg border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
          </div>
        </div>
        <div>
          <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Taxe séjour (DA/adulte/nuit)</label>
          <input type="number" min={0} value={touristTaxDa} onChange={(e) => setTouristTaxDa(Number(e.target.value))} className="w-full h-9 px-2.5 rounded-lg border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
        </div>
        <div>
          <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Check-in / Check-out</label>
          <div className="grid grid-cols-2 gap-1.5">
            <input value={checkinTime} onChange={(e) => setCheckinTime(e.target.value)} className="h-9 px-2 rounded-lg border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
            <input value={checkoutTime} onChange={(e) => setCheckoutTime(e.target.value)} className="h-9 px-2 rounded-lg border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
          </div>
        </div>
        <div className="md:col-span-2 flex items-end justify-end">
          <button type="submit" disabled={busy} className="h-9 px-4 rounded-lg bg-teal-700 text-white font-medium inline-flex items-center gap-1.5">
            <Save className="w-3.5 h-3.5" />
            {busy ? 'Enregistrement...' : 'Enregistrer paramètres'}
          </button>
        </div>
      </form>

      {roomTypes.length > 0 && (
        <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--hc-border)' }}>
          <div className="text-xs font-semibold" style={{ color: 'var(--hc-text-1)' }}>Tarifs de base des catégories</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {roomTypes.map((rt) => (
              <div key={rt.id} className="flex items-center justify-between gap-2 p-2 rounded-lg border text-xs" style={{ borderColor: 'var(--hc-border)' }}>
                <span>{rt.code} · {rt.name}</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    defaultValue={Math.round(rt.baseRateMinor / 100)}
                    onBlur={(e) => {
                      const val = Number(e.target.value);
                      if (val !== Math.round(rt.baseRateMinor / 100)) {
                        void handleUpdateRoomTypeRate(rt, val);
                      }
                    }}
                    className="w-24 h-8 px-2 rounded border font-mono-num"
                    style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
                  />
                  <span>DA</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <PropertyFlagsPanel propertyId={propertyId} onNotify={onNotify} />
    </section>
  );
}
