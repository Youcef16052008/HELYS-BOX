import { useEffect, useState } from 'react';
import { Building2, FileDown } from 'lucide-react';
import { apiDownloadFile, apiRequest, formatDzd } from './api';

interface ArCompanyBucket {
  companyProfileId: number;
  companyName: string;
  creditLimitMinor: number | null;
  bucket0to30Minor: number;
  bucket31to60Minor: number;
  bucket61to90Minor: number;
  bucketOver90Minor: number;
  totalOutstandingMinor: number;
  openInvoicesCount: number;
}

interface ArAgingPayload {
  asOfDate: string;
  companies: ArCompanyBucket[];
  totals: {
    bucket0to30Minor: number;
    bucket31to60Minor: number;
    bucket61to90Minor: number;
    bucketOver90Minor: number;
    totalOutstandingMinor: number;
  };
}

interface ArAgingPanelProps {
  currencyCode: string;
  asOfDate: string;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function ArAgingPanel({ currencyCode, asOfDate, onNotify }: ArAgingPanelProps) {
  const [data, setData] = useState<ArAgingPayload | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<ArAgingPayload>(`/ar/aging?asOfDate=${asOfDate}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) onNotify('err', err instanceof Error ? err.message : 'Erreur chargement balance âgée AR.');
      });
    return () => {
      active = false;
    };
  }, [asOfDate, onNotify]);

  return (
    <section
      className="rounded-xl border overflow-hidden"
      style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      data-testid="ar-aging-panel"
    >
      <div
        className="px-5 py-4 border-b flex flex-wrap items-center justify-between gap-2"
        style={{ borderColor: 'var(--hc-border)' }}
      >
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-[var(--hc-accent)]" aria-hidden="true" />
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
            Balance âgée B2B / AR au {data?.asOfDate ?? asOfDate}
          </h3>
        </div>
        {data && (
          <div className="text-xs font-mono-num font-semibold" style={{ color: 'var(--hc-text-1)' }}>
            Total dû : {formatDzd(data.totals.totalOutstandingMinor, currencyCode)}
          </div>
        )}
      </div>

      {!data || data.companies.length === 0 ? (
        <div className="p-5 text-xs" style={{ color: 'var(--hc-text-2)' }}>
          Aucune créance société ouverte à cette date.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead
              className="border-b"
              style={{
                background: 'var(--hc-bg-canvas)',
                borderColor: 'var(--hc-border)',
                color: 'var(--hc-text-2)',
              }}
            >
              <tr>
                <th className="text-start px-4 py-2.5">Société / Agence</th>
                <th className="text-end px-3 py-2.5">0–30 j</th>
                <th className="text-end px-3 py-2.5">31–60 j</th>
                <th className="text-end px-3 py-2.5">61–90 j</th>
                <th className="text-end px-3 py-2.5">&gt; 90 j</th>
                <th className="text-end px-3 py-2.5">Total dû</th>
                <th className="text-end px-4 py-2.5">Relevé</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--hc-border)' }}>
              {data.companies.map((c) => (
                <tr key={c.companyProfileId} style={{ color: 'var(--hc-text-1)' }}>
                  <td className="px-4 py-2.5 font-medium">
                    {c.companyName}
                    <span className="ms-1.5 text-[10px]" style={{ color: 'var(--hc-text-2)' }}>
                      ({c.openInvoicesCount} fact.)
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDzd(c.bucket0to30Minor, currencyCode)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDzd(c.bucket31to60Minor, currencyCode)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDzd(c.bucket61to90Minor, currencyCode)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num font-semibold text-rose-600">
                    {formatDzd(c.bucketOver90Minor, currencyCode)}
                  </td>
                  <td className="px-3 py-2.5 text-end font-mono-num font-semibold">
                    {formatDzd(c.totalOutstandingMinor, currencyCode)}
                  </td>
                  <td className="px-4 py-2.5 text-end">
                    <button
                      type="button"
                      onClick={() =>
                        void apiDownloadFile(
                          `/ar/companies/${c.companyProfileId}/statement/pdf?asOfDate=${asOfDate}`,
                          `releve-ar-${c.companyProfileId}.pdf`
                        ).catch((err) => onNotify('err', err instanceof Error ? err.message : 'Erreur PDF relevé AR.'))
                      }
                      className="h-7 px-2 rounded border inline-flex items-center gap-1"
                      style={{
                        background: 'var(--hc-bg-canvas)',
                        borderColor: 'var(--hc-border-strong)',
                        color: 'var(--hc-text-1)',
                      }}
                    >
                      <FileDown className="w-3 h-3" aria-hidden="true" /> PDF
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
