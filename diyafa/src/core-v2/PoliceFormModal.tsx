import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck, X } from 'lucide-react';
import { apiDownloadFile, apiRequest } from './api';
import { MrzScanButton } from './MrzScanButton';
import type { MrzPrefillFields } from './MrzScanButton';
import { PoliceOccupantsSection } from './PoliceOccupantsSection';
import { PoliceExportActions } from './police/PoliceExportActions';
import type { PoliceExportKind } from './police/PoliceExportActions';
import { PoliceIdentityFields } from './police/PoliceIdentityFields';
import { EMPTY_POLICE_FORM } from './police/policeTypes';
import type {
  PoliceFormState,
  PoliceMandatoryKey,
  PoliceRecordPayload,
} from './police/policeTypes';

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
  const [exporting, setExporting] = useState<PoliceExportKind | null>(null);
  const [mrzPrefilled, setMrzPrefilled] = useState(false);
  const [form, setForm] = useState<PoliceFormState>(EMPTY_POLICE_FORM);
  const loading = record === null || record.reservationId !== reservationId;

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
          ? `Fiche de police 24h enregistrée et complète (${res.record.confirmationNo}).`
          : `Fiche enregistrée · ${res.record.missingLabels.length} champ(s) obligatoire(s) encore manquant(s).`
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

  async function handleExport(kind: PoliceExportKind) {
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
      onNotify('ok', `Export ${kind === 'pdf' ? 'PDF' : 'CSV'} téléchargé.`);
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
                  {record.roomNumber ? ` · Ch. ${record.roomNumber}` : ''}
                  {` · ${record.arrivalDate} → ${record.departureDate}`}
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
                  Champs pré-remplis par scan MRZ (bêta). Relisez attentivement puis cliquez sur « Enregistrer la fiche » pour valider.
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
                      {record.missingLabels.length} champ(s) obligatoire(s) manquant(s) pour la déclaration 24h :
                    </span>
                  </div>
                  <p className="text-amber-900">{record.missingLabels.join(' · ')}</p>
                </div>
              ) : (
                <div
                  data-testid="police-complete-banner"
                  className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-xs font-medium inline-flex items-center gap-2 w-full"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Fiche complète — tous les champs réglementaires algériens (24h) sont renseignés.</span>
                </div>
              )}

              <PoliceIdentityFields
                form={form}
                setForm={setForm}
                missingSet={missingSet}
                canWrite={canWrite}
              />

              <PoliceOccupantsSection
                reservationId={record.reservationId}
                adults={record.adults}
                canWrite={canWrite}
                onNotify={onNotify}
              />
            </div>

            <PoliceExportActions
              exporting={exporting}
              saving={saving}
              canWrite={canWrite}
              onExport={(kind) => void handleExport(kind)}
              onClose={onClose}
            />
          </form>
        )}
      </div>
    </div>
  );
}
