import { useState } from 'react';
import { CheckCircle2, FileDown, Upload, X } from 'lucide-react';
import { apiDownloadFile, apiRequest } from '../api';

interface PreviewResult {
  type: string;
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  errors: Array<{ line: number; reason: string }>;
}

interface CsvImportModalProps {
  onClose: () => void;
  onImported: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function CsvImportModal({ onClose, onImported, onNotify }: CsvImportModalProps) {
  const [type, setType] = useState<'rooms' | 'profiles' | 'reservations'>('rooms');
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function handlePreview() {
    setBusy(true);
    try {
      const res = await apiRequest<PreviewResult>('/onboarding/import-preview', {
        method: 'POST',
        body: JSON.stringify({ type, csv }),
      });
      setPreview(res);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur prévisualisation CSV.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCommit() {
    setBusy(true);
    try {
      const res = await apiRequest<{ insertedCount: number; skippedDuplicates: number }>(
        '/onboarding/import-commit',
        {
          method: 'POST',
          body: JSON.stringify({ type, csv }),
        }
      );
      onNotify('ok', `Import réussi : ${res.insertedCount} insérée(s), ${res.skippedDuplicates} doublon(s) ignoré(s).`);
      onImported();
      onClose();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur commit import CSV.');
    } finally {
      setBusy(false);
    }
  }

  const inputStyle = {
    background: 'var(--hc-bg-canvas)',
    borderColor: 'var(--hc-border-strong)',
    color: 'var(--hc-text-1)',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
      role="dialog"
      aria-modal="true"
      data-testid="csv-import-modal"
    >
      <div
        className="w-full max-w-xl rounded-2xl border shadow-2xl overflow-hidden"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <header
          className="px-5 py-4 border-b flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--hc-border)' }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
            <Upload className="w-4 h-4 text-[var(--hc-accent)]" aria-hidden="true" />
            Importateur rapide Excel / CSV (&lt; 48h)
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="h-8 w-8 rounded-lg border inline-flex items-center justify-center"
            style={{ borderColor: 'var(--hc-border)', color: 'var(--hc-text-2)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              value={type}
              onChange={(e) => {
                setType(e.target.value as 'rooms' | 'profiles' | 'reservations');
                setPreview(null);
              }}
              className="h-9 px-2.5 rounded-lg border"
              style={inputStyle}
            >
              <option value="rooms">Chambres</option>
              <option value="profiles">Profils Clients / Sociétés</option>
              <option value="reservations">Réservations</option>
            </select>
            <button
              type="button"
              onClick={() =>
                void apiDownloadFile(
                  `/onboarding/import-templates/${type}`,
                  `modele-import-${type}.csv`
                ).catch((err) => onNotify('err', err instanceof Error ? err.message : 'Erreur modèle CSV.'))
              }
              className="h-9 px-3 rounded-lg border inline-flex items-center gap-1.5"
              style={inputStyle}
            >
              <FileDown className="w-3.5 h-3.5" aria-hidden="true" /> Télécharger modèle CSV
            </button>
          </div>

          <textarea
            rows={7}
            value={csv}
            onChange={(e) => {
              setCsv(e.target.value);
              setPreview(null);
            }}
            placeholder="Collez votre CSV (séparateur , ou ;) ici..."
            className="w-full p-2.5 rounded-lg border font-mono-num text-[11px]"
            style={inputStyle}
          />

          {preview && (
            <div className="p-3 rounded-lg border space-y-1" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border)' }}>
              <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--hc-text-1)' }}>
                <CheckCircle2 className="w-3.5 h-3.5 text-[var(--hc-accent)]" aria-hidden="true" />
                {preview.validCount} valide(s) · {preview.duplicateCount} doublon(s) · {preview.errors.length} erreur(s)
              </div>
              {preview.errors.map((err) => (
                <div key={`${err.line}-${err.reason}`} className="text-[11px] text-rose-600">
                  Ligne {err.line} : {err.reason}
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy || !csv.trim()}
              onClick={() => void handlePreview()}
              className="h-9 px-3.5 rounded-lg border font-medium"
              style={inputStyle}
            >
              Prévisualiser (dry-run)
            </button>
            <button
              type="button"
              disabled={busy || !preview || preview.errors.length > 0 || preview.validCount === 0}
              onClick={() => void handleCommit()}
              className="h-9 px-4 rounded-lg bg-teal-700 disabled:opacity-50 text-white font-medium"
            >
              Valider &amp; Importer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
