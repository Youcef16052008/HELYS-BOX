import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, FileText, Save, ShieldCheck, X } from 'lucide-react';
import { apiDownloadFile, apiRequest } from './api';
import { MrzScanButton } from './MrzScanButton';
import type { MrzPrefillFields } from './MrzScanButton';
import { PoliceOccupantsSection } from './PoliceOccupantsSection';

type PoliceIdDocType = 'CNI' | 'PASSPORT' | 'PERMIS';

type PoliceMandatoryKey =
  | 'lastName'
  | 'firstName'
  | 'nationality'
  | 'birthDate'
  | 'birthPlace'
  | 'idDocType'
  | 'idDocNumber';

interface PoliceGuestFields {
  lastName: string;
  firstName: string | null;
  birthDate: string | null;
  birthPlace: string | null;
  nationality: string | null;
  idDocType: PoliceIdDocType | null;
  idDocNumber: string | null;
  idIssueDate: string | null;
  idIssuePlace: string | null;
  fatherName: string | null;
  motherName: string | null;
  profession: string | null;
  address: string | null;
  comingFrom: string | null;
  goingTo: string | null;
  phone: string | null;
}

interface PoliceRecordPayload {
  reservationId: number;
  confirmationNo: string;
  status: string;
  arrivalDate: string;
  departureDate: string;
  roomNumber: string | null;
  roomTypeCode: string;
  adults: number;
  children: number;
  hotelName: string;
  guest: PoliceGuestFields;
  missingFields: PoliceMandatoryKey[];
  missingLabels: string[];
  isComplete: boolean;
}

export interface PoliceFormModalProps {
  reservationId: number;
  canWrite: boolean;
  onClose: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function PoliceFormModal({
  reservationId,
  canWrite,
  onClose,
  onNotify,
}: PoliceFormModalProps) {
  const [record, setRecord] = useState<PoliceRecordPayload | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState<'pdf' | 'csv' | 'register' | null>(null);
  const [mrzPrefilled, setMrzPrefilled] = useState(false);
  const loading = record === null || record.reservationId !== reservationId;

  const [form, setForm] = useState({
    lastName: '',
    firstName: '',
    birthDate: '',
    birthPlace: '',
    nationality: '',
    idDocType: '' as '' | PoliceIdDocType,
    idDocNumber: '',
    idIssueDate: '',
    idIssuePlace: '',
    fatherName: '',
    motherName: '',
    profession: '',
    address: '',
    comingFrom: '',
    goingTo: '',
    phone: '',
  });

  const hydrateFromRecord = useCallback((rec: PoliceRecordPayload) => {
    setRecord(rec);
    const g = rec.guest;
    setForm({
      lastName: g.lastName ?? '',
      firstName: g.firstName ?? '',
      birthDate: g.birthDate ?? '',
      birthPlace: g.birthPlace ?? '',
      nationality: g.nationality ?? '',
      idDocType: g.idDocType ?? '',
      idDocNumber: g.idDocNumber ?? '',
      idIssueDate: g.idIssueDate ?? '',
      idIssuePlace: g.idIssuePlace ?? '',
      fatherName: g.fatherName ?? '',
      motherName: g.motherName ?? '',
      profession: g.profession ?? '',
      address: g.address ?? '',
      comingFrom: g.comingFrom ?? '',
      goingTo: g.goingTo ?? '',
      phone: g.phone ?? '',
    });
  }, []);

  useEffect(() => {
    let active = true;
    apiRequest<{ record: PoliceRecordPayload }>(`/police/reservations/${reservationId}`)
      .then((res) => {
        if (active) hydrateFromRecord(res.record);
      })
      .catch((err) => {
        if (active) {
          onNotify('err', err instanceof Error ? err.message : 'Erreur chargement fiche de police.');
          onClose();
        }
      });
    return () => {
      active = false;
    };
  }, [hydrateFromRecord, onClose, onNotify, reservationId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const missingSet = new Set<PoliceMandatoryKey>(record?.missingFields ?? []);

  function fieldClass(mandatoryKey?: PoliceMandatoryKey): string {
    const isMissing = mandatoryKey ? missingSet.has(mandatoryKey) : false;
    return `w-full h-9 px-2.5 rounded-lg border text-sm bg-[var(--hc-bg-surface)] focus:outline-none focus:ring-2 ${
      isMissing
        ? 'border-amber-400 bg-amber-50/40 focus:border-amber-600 focus:ring-amber-500/20'
        : 'border-[var(--hc-border-strong)] focus:border-teal-700 focus:ring-teal-600/20'
    }`;
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canWrite) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ record: PoliceRecordPayload }>(
        `/police/reservations/${reservationId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            ...form,
            idDocType: form.idDocType || null,
          }),
        }
      );
      hydrateFromRecord(res.record);
      onNotify(
        'ok',
        res.record.isComplete
          ? `Fiche de police 24h enregistrÃ©e et complÃ¨te (${res.record.confirmationNo}).`
          : `Fiche enregistrÃ©e Â· ${res.record.missingLabels.length} champ(s) obligatoire(s) encore manquant(s).`
      );
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur sauvegarde fiche de police.');
    } finally {
      setSaving(false);
    }
  }

  function handleMrzScanned(fields: MrzPrefillFields) {
    setForm((prev) => ({
      ...prev,
      lastName: fields.lastName || prev.lastName,
      firstName: fields.firstName || prev.firstName,
      idDocNumber: fields.idDocNumber || prev.idDocNumber,
      idDocType: fields.idDocType || prev.idDocType,
      nationality: fields.nationality || prev.nationality,
      birthDate: fields.birthDate || prev.birthDate,
    }));
    setMrzPrefilled(true);
  }

  async function handleExport(kind: 'pdf' | 'csv' | 'register') {
    if (!record) return;
    setExporting(kind);
    try {
      if (kind === 'pdf') {
        await apiDownloadFile(
          `/police/reservations/${reservationId}/pdf`,
          `fiche-police-${record.confirmationNo}.pdf`
        );
      } else if (kind === 'csv') {
        await apiDownloadFile(
          `/police/reservations/${reservationId}/csv`,
          `fiche-police-${record.confirmationNo}.csv`
        );
      } else {
        await apiDownloadFile('/police/register.csv', 'registre-police-24h.csv');
      }
      onNotify('ok', `Export ${kind === 'pdf' ? 'PDF' : 'CSV'} tÃ©lÃ©chargÃ©.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur export document police.');
    } finally {
      setExporting(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="police-modal-title"
      data-testid="police-form-modal"
    >
      <div className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <header className="px-5 py-4 border-b border-[var(--hc-border)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="w-5 h-5 text-teal-700 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 id="police-modal-title" className="font-display text-base font-semibold text-[var(--hc-text-1)] truncate">
                Fiche individuelle de police 24h
              </h2>
              {record && (
                <p className="text-xs text-slate-500 font-mono-num">
                  {record.confirmationNo}
                  {record.roomNumber ? ` Â· Ch. ${record.roomNumber}` : ''}
                  {` Â· ${record.arrivalDate} â†’ ${record.departureDate}`}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canWrite && !loading && (
              <MrzScanButton
                compact
                disabled={saving}
                onScanned={handleMrzScanned}
                onNotify={onNotify}
              />
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer la fiche de police"
              className="h-8 w-8 rounded-lg border border-[var(--hc-border)] hover:bg-slate-100 text-[var(--hc-text-2)] inline-flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {loading || !record ? (
          <div className="p-8 text-sm text-slate-500 text-center">Chargement de la fiche de police...</div>
        ) : (
          <form
            onSubmit={(e) => {
              setMrzPrefilled(false);
              void handleSave(e);
            }}
            className="flex flex-col flex-1 min-h-0"
          >
            <div className="p-5 overflow-y-auto space-y-4">
              {mrzPrefilled && (
                <div
                  data-testid="mrz-review-banner"
                  className="p-3 rounded-xl border border-teal-300 bg-teal-50 text-teal-900 text-xs font-medium"
                >
                  Champs prÃ©-remplis par scan MRZ (bÃªta). Relisez attentivement puis cliquez sur Â« Enregistrer la fiche Â» pour valider.
                </div>
              )}
              {!record.isComplete ? (
                <div
                  role="alert"
                  data-testid="police-missing-alert"
                  className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs space-y-1"
                >
                  <div className="font-semibold inline-flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      {record.missingLabels.length} champ(s) obligatoire(s) manquant(s) pour la dÃ©claration 24h :
                    </span>
                  </div>
                  <p className="text-amber-900">{record.missingLabels.join(' Â· ')}</p>
                </div>
              ) : (
                <div
                  data-testid="police-complete-banner"
                  className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-xs font-medium inline-flex items-center gap-2 w-full"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Fiche complÃ¨te â€” tous les champs rÃ©glementaires algÃ©riens (24h) sont renseignÃ©s.</span>
                </div>
              )}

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
                    <span>PrÃ©nom *</span>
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
                    <span>NationalitÃ© *</span>
                    {missingSet.has('nationality') && <span className="text-amber-700 font-semibold">Requis</span>}
                  </label>
                  <input
                    id="pf-nationality"
                    type="text"
                    disabled={!canWrite}
                    placeholder="Ex. AlgÃ©rienne"
                    value={form.nationality}
                    onChange={(e) => setForm((f) => ({ ...f, nationality: e.target.value }))}
                    className={fieldClass('nationality')}
                  />
                </div>

                <div>
                  <label htmlFor="pf-phone" className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
                    TÃ©lÃ©phone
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
                    <span>Type de piÃ¨ce d&apos;identitÃ© *</span>
                    {missingSet.has('idDocType') && <span className="text-amber-700 font-semibold">Requis</span>}
                  </label>
                  <select
                    id="pf-idDocType"
                    disabled={!canWrite}
                    value={form.idDocType}
                    onChange={(e) => setForm((f) => ({ ...f, idDocType: e.target.value as '' | PoliceIdDocType }))}
                    className={fieldClass('idDocType')}
                  >
                    <option value="">SÃ©lectionner...</option>
                    <option value="CNI">Carte Nationale (CNI / CNIBE)</option>
                    <option value="PASSPORT">Passeport</option>
                    <option value="PERMIS">Permis de conduire</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="pf-idDocNumber" className="flex items-center justify-between text-xs font-medium text-[var(--hc-text-2)] mb-1">
                    <span>NumÃ©ro de piÃ¨ce *</span>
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
                    DÃ©livrÃ©e le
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
                    DÃ©livrÃ©e Ã  (DaÃ¯ra / Wilaya)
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
                    PrÃ©nom du pÃ¨re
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
                    Nom &amp; prÃ©nom de la mÃ¨re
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

              <PoliceOccupantsSection
                reservationId={record.reservationId}
                adults={record.adults}
                canWrite={canWrite}
                onNotify={onNotify}
              />
            </div>

            <footer className="px-5 py-3.5 border-t border-[var(--hc-border)] bg-[var(--hc-bg-canvas)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => void handleExport('pdf')}
                  className="h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-slate-100 text-[var(--hc-text-1)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5 text-teal-700" />
                  {exporting === 'pdf' ? 'Export...' : 'Fiche PDF'}
                </button>
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => void handleExport('csv')}
                  className="h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-slate-100 text-[var(--hc-text-1)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--hc-text-2)]" />
                  {exporting === 'csv' ? 'Export...' : 'CSV sÃ©jour'}
                </button>
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => void handleExport('register')}
                  className="h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-slate-100 text-[var(--hc-text-1)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[var(--hc-text-2)]" />
                  {exporting === 'register' ? 'Export...' : 'Registre 24h (CSV)'}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-3.5 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-slate-100 text-[var(--hc-text-2)] text-xs font-medium"
                >
                  Fermer
                </button>
                {canWrite && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="h-9 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Enregistrement...' : 'Enregistrer la fiche'}
                  </button>
                )}
              </div>
            </footer>
          </form>
        )}
      </div>
    </div>
  );
}
