import type { Dispatch, SetStateAction } from 'react';
import type { PoliceFormState, PoliceIdDocType, PoliceMandatoryKey } from './policeTypes';

interface PoliceIdentityFieldsProps {
  form: PoliceFormState;
  setForm: Dispatch<SetStateAction<PoliceFormState>>;
  missingSet: ReadonlySet<PoliceMandatoryKey>;
  canWrite: boolean;
}

export function PoliceIdentityFields({
  form,
  setForm,
  missingSet,
  canWrite,
}: PoliceIdentityFieldsProps) {
  function fieldClass(mandatoryKey?: PoliceMandatoryKey): string {
    const isMissing = mandatoryKey ? missingSet.has(mandatoryKey) : false;
    return `w-full h-9 px-2.5 rounded-lg border text-sm bg-[var(--hc-bg-surface)] focus:outline-none focus:ring-2 ${
      isMissing
        ? 'border-amber-400 bg-amber-50/40 focus:border-amber-600 focus:ring-amber-500/20'
        : 'border-[var(--hc-border-strong)] focus:border-teal-700 focus:ring-teal-600/20'
    }`;
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      <div>
        <label htmlFor="pf-lastName" className="flex items-center justify-between text-xs font-medium text-[var(--hc-text-2)] mb-1">
          <span>Nom *</span>
          {missingSet.has('lastName') && <span className="text-amber-700 font-semibold">Requis</span>}
        </label>
        <input
          id="pf-lastName"
          type="text"
          required
          disabled={!canWrite}
          value={form.lastName}
          onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))}
          className={fieldClass('lastName')}
        />
      </div>

      <div>
        <label htmlFor="pf-firstName" className="flex items-center justify-between text-xs font-medium text-[var(--hc-text-2)] mb-1">
          <span>Prénom *</span>
          {missingSet.has('firstName') && <span className="text-amber-700 font-semibold">Requis</span>}
        </label>
        <input
          id="pf-firstName"
          type="text"
          disabled={!canWrite}
          value={form.firstName}
          onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))}
          className={fieldClass('firstName')}
        />
      </div>

      <div>
        <label htmlFor="pf-birthDate" className="flex items-center justify-between text-xs font-medium text-[var(--hc-text-2)] mb-1">
          <span>Date de naissance *</span>
          {missingSet.has('birthDate') && <span className="text-amber-700 font-semibold">Requis</span>}
        </label>
        <input
          id="pf-birthDate"
          type="date"
          disabled={!canWrite}
          value={form.birthDate}
          onChange={(e) => setForm((f) => ({ ...f, birthDate: e.target.value }))}
          className={`${fieldClass('birthDate')} font-mono-num`}
        />
      </div>

      <div>
        <label htmlFor="pf-birthPlace" className="flex items-center justify-between text-xs font-medium text-[var(--hc-text-2)] mb-1">
          <span>Lieu de naissance *</span>
          {missingSet.has('birthPlace') && <span className="text-amber-700 font-semibold">Requis</span>}
        </label>
        <input
          id="pf-birthPlace"
          type="text"
          disabled={!canWrite}
          placeholder="Ex. Alger Centre"
          value={form.birthPlace}
          onChange={(e) => setForm((f) => ({ ...f, birthPlace: e.target.value }))}
          className={fieldClass('birthPlace')}
        />
      </div>

      <div>
        <label htmlFor="pf-nationality" className="flex items-center justify-between text-xs font-medium text-[var(--hc-text-2)] mb-1">
          <span>Nationalité *</span>
          {missingSet.has('nationality') && <span className="text-amber-700 font-semibold">Requis</span>}
        </label>
        <input
          id="pf-nationality"
          type="text"
          disabled={!canWrite}
          placeholder="Ex. Algérienne"
          value={form.nationality}
          onChange={(e) => setForm((f) => ({ ...f, nationality: e.target.value }))}
          className={fieldClass('nationality')}
        />
      </div>

      <div>
        <label htmlFor="pf-phone" className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
          Téléphone
        </label>
        <input
          id="pf-phone"
          type="text"
          disabled={!canWrite}
          value={form.phone}
          onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
          className={fieldClass()}
        />
      </div>

      <div>
        <label htmlFor="pf-idDocType" className="flex items-center justify-between text-xs font-medium text-[var(--hc-text-2)] mb-1">
          <span>Type de pièce d&apos;identité *</span>
          {missingSet.has('idDocType') && <span className="text-amber-700 font-semibold">Requis</span>}
        </label>
        <select
          id="pf-idDocType"
          disabled={!canWrite}
          value={form.idDocType}
          onChange={(e) => setForm((f) => ({ ...f, idDocType: e.target.value as '' | PoliceIdDocType }))}
          className={fieldClass('idDocType')}
        >
          <option value="">Sélectionner...</option>
          <option value="CNI">Carte Nationale (CNI / CNIBE)</option>
          <option value="PASSPORT">Passeport</option>
          <option value="PERMIS">Permis de conduire</option>
        </select>
      </div>

      <div>
        <label htmlFor="pf-idDocNumber" className="flex items-center justify-between text-xs font-medium text-[var(--hc-text-2)] mb-1">
          <span>Numéro de pièce *</span>
          {missingSet.has('idDocNumber') && <span className="text-amber-700 font-semibold">Requis</span>}
        </label>
        <input
          id="pf-idDocNumber"
          type="text"
          disabled={!canWrite}
          placeholder="Ex. 109876543210"
          value={form.idDocNumber}
          onChange={(e) => setForm((f) => ({ ...f, idDocNumber: e.target.value }))}
          className={`${fieldClass('idDocNumber')} font-mono-num`}
        />
      </div>

      <div>
        <label htmlFor="pf-idIssueDate" className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
          Délivrée le
        </label>
        <input
          id="pf-idIssueDate"
          type="date"
          disabled={!canWrite}
          value={form.idIssueDate}
          onChange={(e) => setForm((f) => ({ ...f, idIssueDate: e.target.value }))}
          className={`${fieldClass()} font-mono-num`}
        />
      </div>

      <div>
        <label htmlFor="pf-idIssuePlace" className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
          Délivrée à (Daïra / Wilaya)
        </label>
        <input
          id="pf-idIssuePlace"
          type="text"
          disabled={!canWrite}
          value={form.idIssuePlace}
          onChange={(e) => setForm((f) => ({ ...f, idIssuePlace: e.target.value }))}
          className={fieldClass()}
        />
      </div>

      <div>
        <label htmlFor="pf-fatherName" className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
          Prénom du père
        </label>
        <input
          id="pf-fatherName"
          type="text"
          disabled={!canWrite}
          value={form.fatherName}
          onChange={(e) => setForm((f) => ({ ...f, fatherName: e.target.value }))}
          className={fieldClass()}
        />
      </div>

      <div>
        <label htmlFor="pf-motherName" className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
          Nom &amp; prénom de la mère
        </label>
        <input
          id="pf-motherName"
          type="text"
          disabled={!canWrite}
          value={form.motherName}
          onChange={(e) => setForm((f) => ({ ...f, motherName: e.target.value }))}
          className={fieldClass()}
        />
      </div>

      <div>
        <label htmlFor="pf-profession" className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
          Profession
        </label>
        <input
          id="pf-profession"
          type="text"
          disabled={!canWrite}
          value={form.profession}
          onChange={(e) => setForm((f) => ({ ...f, profession: e.target.value }))}
          className={fieldClass()}
        />
      </div>

      <div>
        <label htmlFor="pf-address" className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
          Domicile habituel
        </label>
        <input
          id="pf-address"
          type="text"
          disabled={!canWrite}
          value={form.address}
          onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
          className={fieldClass()}
        />
      </div>

      <div>
        <label htmlFor="pf-comingFrom" className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
          Provenance
        </label>
        <input
          id="pf-comingFrom"
          type="text"
          disabled={!canWrite}
          value={form.comingFrom}
          onChange={(e) => setForm((f) => ({ ...f, comingFrom: e.target.value }))}
          className={fieldClass()}
        />
      </div>

      <div>
        <label htmlFor="pf-goingTo" className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
          Destination
        </label>
        <input
          id="pf-goingTo"
          type="text"
          disabled={!canWrite}
          value={form.goingTo}
          onChange={(e) => setForm((f) => ({ ...f, goingTo: e.target.value }))}
          className={fieldClass()}
        />
      </div>
    </div>
  );
}
