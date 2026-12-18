import { useState } from 'react';
import { UserPlus, X } from 'lucide-react';
import { apiRequest } from './api';
import type { BootstrapPayload, UserRole } from './api';

interface ProfileEditorModalProps {
  profiles: BootstrapPayload['profiles'];
  userRole: UserRole;
  onClose: () => void;
  onSaved: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function ProfileEditorModal({
  profiles,
  userRole,
  onClose,
  onSaved,
  onNotify,
}: ProfileEditorModalProps) {
  const canEditCredit = userRole === 'ADMIN' || userRole === 'MANAGER';
  const [selectedId, setSelectedId] = useState<number | 'new'>('new');
  const [profileType, setProfileType] = useState<'INDIVIDUAL' | 'COMPANY'>('INDIVIDUAL');
  const [lastName, setLastName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [taxId, setTaxId] = useState('');
  const [nis, setNis] = useState('');
  const [rc, setRc] = useState('');
  const [ai, setAi] = useState('');
  const [directBillEnabled, setDirectBillEnabled] = useState(false);
  const [creditLimitDzd, setCreditLimitDzd] = useState('0');
  const [isRestricted, setIsRestricted] = useState(false);
  const [busy, setBusy] = useState(false);

  function handleSelectProfile(val: string) {
    if (val === 'new') {
      setSelectedId('new');
      setProfileType('INDIVIDUAL');
      setLastName('');
      setFirstName('');
      setPhone('');
      setEmail('');
      setTaxId('');
      setNis('');
      setRc('');
      setAi('');
      setDirectBillEnabled(false);
      setCreditLimitDzd('0');
      setIsRestricted(false);
      return;
    }
    const id = Number(val);
    const found = profiles.find((p) => p.id === id);
    if (!found) return;
    setSelectedId(id);
    setProfileType(found.profileType === 'COMPANY' ? 'COMPANY' : 'INDIVIDUAL');
    setLastName(found.lastName);
    setFirstName(found.firstName ?? '');
    setPhone(found.phone ?? '');
    setEmail('');
    setTaxId('');
    setDirectBillEnabled(found.directBillEnabled);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (selectedId === 'new') {
        const created = await apiRequest<{ id: number }>('/inventory/profiles', {
          method: 'POST',
          body: JSON.stringify({
            profileType,
            lastName: lastName.trim(),
            firstName: firstName.trim() || undefined,
            phone: phone.trim() || undefined,
            email: email.trim() || undefined,
            directBillEnabled,
          }),
        });
        if (taxId.trim() || nis.trim() || rc.trim() || ai.trim() || isRestricted || (canEditCredit && Number(creditLimitDzd) > 0)) {
          await apiRequest(`/inventory/profiles/${created.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              taxId: taxId.trim() || null,
              nis: nis.trim() || null,
              rc: rc.trim() || null,
              ai: ai.trim() || null,
              isRestricted,
              ...(canEditCredit ? { creditLimitMinor: Math.max(0, Math.round(Number(creditLimitDzd) * 100)) } : {}),
            }),
          });
        }
        onNotify('ok', `Profil "${lastName.trim()}" créé.`);
      } else {
        await apiRequest(`/inventory/profiles/${selectedId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            lastName: lastName.trim(),
            firstName: firstName.trim() || null,
            phone: phone.trim() || null,
            email: email.trim() || null,
            taxId: taxId.trim() || null,
            nis: nis.trim() || null,
            rc: rc.trim() || null,
            ai: ai.trim() || null,
            directBillEnabled,
            isRestricted,
            ...(canEditCredit ? { creditLimitMinor: Math.max(0, Math.round(Number(creditLimitDzd) * 100)) } : {}),
          }),
        });
        onNotify('ok', `Profil #${selectedId} mis à jour.`);
      }
      onSaved();
      onClose();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur enregistrement profil.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div
        className="w-full max-w-lg rounded-xl border p-5 space-y-4 shadow-xl"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)', color: 'var(--hc-text-1)' }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-teal-600" />
            <h3 className="text-sm font-semibold">Profils Client & Société</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <select
          value={String(selectedId)}
          onChange={(e) => handleSelectProfile(e.target.value)}
          className="w-full h-9 px-2.5 rounded-lg border text-xs"
          style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
        >
          <option value="new">+ Créer un nouveau profil client / société</option>
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              #{p.id} · {p.profileType} · {p.lastName} {p.firstName ?? ''}
            </option>
          ))}
        </select>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2.5">
            {selectedId === 'new' && (
              <div>
                <label className="block mb-1 opacity-80">Type</label>
                <select
                  value={profileType}
                  onChange={(e) => setProfileType(e.target.value as 'INDIVIDUAL' | 'COMPANY')}
                  className="w-full h-9 px-2 rounded-lg border"
                  style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
                >
                  <option value="INDIVIDUAL">Client individuel</option>
                  <option value="COMPANY">Société / Agence</option>
                </select>
              </div>
            )}
            <div>
              <label className="block mb-1 opacity-80">Nom / Raison sociale *</label>
              <input
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border"
                style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
              />
            </div>
            <div>
              <label className="block mb-1 opacity-80">Prénom</label>
              <input
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border"
                style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
              />
            </div>
            <div>
              <label className="block mb-1 opacity-80">Téléphone</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border font-mono-num"
                style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
              />
            </div>
            <div>
              <label className="block mb-1 opacity-80">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border"
                style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
              />
            </div>
            <div>
              <label className="block mb-1 opacity-80">NIF</label>
              <input
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border font-mono-num"
                style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
              />
            </div>
            <div>
              <label className="block mb-1 opacity-80">NIS / RC / AI</label>
              <div className="grid grid-cols-3 gap-1">
                <input value={nis} onChange={(e) => setNis(e.target.value)} placeholder="NIS" className="h-9 px-1.5 rounded border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
                <input value={rc} onChange={(e) => setRc(e.target.value)} placeholder="RC" className="h-9 px-1.5 rounded border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
                <input value={ai} onChange={(e) => setAi(e.target.value)} placeholder="AI" className="h-9 px-1.5 rounded border font-mono-num" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }} />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-1">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={directBillEnabled} onChange={(e) => setDirectBillEnabled(e.target.checked)} />
              <span>Direct Bill (Fenêtre 2)</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-rose-600">
              <input type="checkbox" checked={isRestricted} onChange={(e) => setIsRestricted(e.target.checked)} />
              <span>Profil restreint</span>
            </label>
            {canEditCredit && (
              <div className="flex items-center gap-1.5">
                <span>Plafond AR (DA) :</span>
                <input
                  type="number"
                  min={0}
                  value={creditLimitDzd}
                  onChange={(e) => setCreditLimitDzd(e.target.value)}
                  className="w-24 h-8 px-2 rounded border font-mono-num"
                  style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
                />
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="h-9 px-3 rounded-lg border" style={{ borderColor: 'var(--hc-border)' }}>
              Fermer
            </button>
            <button type="submit" disabled={busy} className="h-9 px-4 rounded-lg bg-teal-700 text-white font-medium">
              {busy ? 'Enregistrement...' : selectedId === 'new' ? 'Créer le profil' : 'Enregistrer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
