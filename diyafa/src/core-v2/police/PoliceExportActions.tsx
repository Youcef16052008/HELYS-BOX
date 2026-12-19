import { Download, FileSpreadsheet, FileText, Save } from 'lucide-react';

export type PoliceExportKind = 'pdf' | 'csv' | 'register';

interface PoliceExportActionsProps {
  exporting: PoliceExportKind | null;
  saving: boolean;
  canWrite: boolean;
  onExport: (kind: PoliceExportKind) => void;
  onClose: () => void;
}

export function PoliceExportActions({
  exporting,
  saving,
  canWrite,
  onExport,
  onClose,
}: PoliceExportActionsProps) {
  return (
    <footer className="px-5 py-3.5 border-t border-[var(--hc-border)] bg-[var(--hc-bg-canvas)] flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={exporting !== null}
          onClick={() => onExport('pdf')}
          className="h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-slate-100 text-[var(--hc-text-1)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <FileText className="w-3.5 h-3.5 text-teal-700" />
          {exporting === 'pdf' ? 'Export...' : 'Fiche PDF'}
        </button>
        <button
          type="button"
          disabled={exporting !== null}
          onClick={() => onExport('csv')}
          className="h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-slate-100 text-[var(--hc-text-1)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--hc-text-2)]" />
          {exporting === 'csv' ? 'Export...' : 'CSV séjour'}
        </button>
        <button
          type="button"
          disabled={exporting !== null}
          onClick={() => onExport('register')}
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
  );
}
