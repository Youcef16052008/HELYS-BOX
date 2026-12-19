import { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { apiDownloadFile, apiRequest, formatDzd } from './api';

interface ScfG50Response {
  readonly g50: {
    readonly hotelName: string;
    readonly periodStart: string;
    readonly periodEnd: string;
    readonly ht9Minor: number;
    readonly ht19Minor: number;
    readonly vat9Minor: number;
    readonly vat19Minor: number;
    readonly totalVatMinor: number;
    readonly touristTaxMinor: number;
    readonly stampDutyMinor: number;
    readonly totalTtcMinor: number;
  };
  readonly totalDebitsMinor: number;
  readonly totalCreditsMinor: number;
}

interface ReportsScfTabProps {
  reportDate: string;
  currencyCode: string;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function ReportsScfTab({ reportDate, currencyCode, onNotify }: ReportsScfTabProps) {
  const [startDate, setStartDate] = useState(`${reportDate.slice(0, 7)}-01`);
  const [endDate, setEndDate] = useState(reportDate);
  const [data, setData] = useState<ScfG50Response | null>(null);

  const [prevReportDate, setPrevReportDate] = useState(reportDate);
  if (reportDate !== prevReportDate) {
    setPrevReportDate(reportDate);
    setStartDate(`${reportDate.slice(0, 7)}-01`);
    setEndDate(reportDate);
  }

  useEffect(() => {
    let active = true;
    apiRequest<ScfG50Response>(`/reports/scf-g50?startDate=${startDate}&endDate=${endDate}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) onNotify('err', err instanceof Error ? err.message : 'Erreur chargement G50 / SCF.');
      });
    return () => {
      active = false;
    };
  }, [startDate, endDate, onNotify]);

  return (
    <section
      className="p-5 rounded-xl border space-y-4"
      style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
            Synthèse G50 & Export Comptable SCF (PC Compta / Sage)
          </h3>
          <p className="text-xs" style={{ color: 'var(--hc-text-2)' }}>
            Comptes 411000 · 706000 · 445700 · 447000 · 445800 · 512000 · 530000
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="h-8 px-2 rounded-lg border font-mono-num"
            style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
          />
          <span>→</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="h-8 px-2 rounded-lg border font-mono-num"
            style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
          />
          <button
            type="button"
            onClick={() =>
              void apiDownloadFile(
                `/reports/scf-g50?startDate=${startDate}&endDate=${endDate}&format=csv`,
                `helys-scf-${startDate}-${endDate}.csv`
              ).catch((err) => onNotify('err', err instanceof Error ? err.message : 'Erreur export SCF.'))
            }
            className="h-8 px-3 rounded-lg bg-teal-700 text-white font-medium inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV SCF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="h-8 px-3 rounded-lg border font-medium inline-flex items-center gap-1.5"
            style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimer / PDF
          </button>
        </div>
      </div>

      {data && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-lg border" style={{ borderColor: 'var(--hc-border)' }}>
            <div style={{ color: 'var(--hc-text-2)' }}>Base HT 9 %</div>
            <div className="font-mono-num font-semibold text-sm">{formatDzd(data.g50.ht9Minor, currencyCode)}</div>
          </div>
          <div className="p-3 rounded-lg border" style={{ borderColor: 'var(--hc-border)' }}>
            <div style={{ color: 'var(--hc-text-2)' }}>Base HT 19 %</div>
            <div className="font-mono-num font-semibold text-sm">{formatDzd(data.g50.ht19Minor, currencyCode)}</div>
          </div>
          <div className="p-3 rounded-lg border" style={{ borderColor: 'var(--hc-border)' }}>
            <div style={{ color: 'var(--hc-text-2)' }}>TVA Collectée (9% + 19%)</div>
            <div className="font-mono-num font-semibold text-sm">{formatDzd(data.g50.totalVatMinor, currencyCode)}</div>
          </div>
          <div className="p-3 rounded-lg border" style={{ borderColor: 'var(--hc-border)' }}>
            <div style={{ color: 'var(--hc-text-2)' }}>Taxe séjour + Timbre</div>
            <div className="font-mono-num font-semibold text-sm">
              {formatDzd(data.g50.touristTaxMinor + data.g50.stampDutyMinor, currencyCode)}
            </div>
          </div>
          <div className="p-3 rounded-lg border md:col-span-2" style={{ borderColor: 'var(--hc-border)' }}>
            <div style={{ color: 'var(--hc-text-2)' }}>Total TTC G50</div>
            <div className="font-mono-num font-bold text-base">{formatDzd(data.g50.totalTtcMinor, currencyCode)}</div>
          </div>
          <div className="p-3 rounded-lg border md:col-span-2" style={{ borderColor: 'var(--hc-border)' }}>
            <div style={{ color: 'var(--hc-text-2)' }}>Équilibre SCF (Débits = Crédits)</div>
            <div className="font-mono-num font-semibold text-sm text-emerald-600">
              {formatDzd(data.totalDebitsMinor, currencyCode)} = {formatDzd(data.totalCreditsMinor, currencyCode)}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
