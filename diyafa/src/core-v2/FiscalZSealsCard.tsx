import { useEffect, useState } from 'react';
import { FileDown, LockKeyhole, ShieldCheck } from 'lucide-react';
import { apiDownloadFile, apiRequest, formatDzd } from './api';

interface FiscalZSeal {
  id: number;
  businessDate: string;
  seqNo: number;
  totalCashMinor: number;
  totalNonCashMinor: number;
  totalVat9Minor: number;
  totalVat19Minor: number;
  totalStampMinor: number;
  grandTotalCumulativeMinor: number;
  sealHash: string;
}

interface FiscalZChain {
  valid: boolean;
  checkedCount: number;
  latestSeqNo: number;
  grandTotalCumulativeMinor: number;
  error: string | null;
}

interface FiscalZSealsCardProps {
  currencyCode: string;
  businessDate: string;
  activePropertyId?: number;
  canDownloadAttestation: boolean;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function FiscalZSealsCard({
  currencyCode,
  businessDate,
  activePropertyId,
  canDownloadAttestation,
  onNotify,
}: FiscalZSealsCardProps) {
  const [seals, setSeals] = useState<FiscalZSeal[]>([]);
  const [chain, setChain] = useState<FiscalZChain | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<{ seals: FiscalZSeal[]; chain: FiscalZChain }>('/night-audit/z-seals')
      .then((res) => {
        if (!active) return;
        setSeals(res.seals);
        setChain(res.chain);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [businessDate, activePropertyId]);

  async function handleDownloadAttestation() {
    setDownloading(true);
    try {
      await apiDownloadFile('/night-audit/attestation-2027/pdf', 'attestation-caisse-helys-2027.pdf');
      onNotify('ok', 'Attestation d’inaltérabilité Caisse 2027 (PDF) téléchargée.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur téléchargement attestation.');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <section
      className="rounded-xl border overflow-hidden"
      style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      data-testid="fiscal-z-seals-card"
    >
      <div
        className="px-5 py-4 border-b flex flex-wrap items-center justify-between gap-3"
        style={{ borderColor: 'var(--hc-border)' }}
      >
        <div className="flex items-center gap-2">
          <LockKeyhole className="w-4 h-4 text-[var(--hc-accent)]" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-semibold" style={{ color: 'var(--hc-text-1)' }}>
              Scellé fiscal Z perpétuel (LF 2026 / 2027)
            </h2>
            {chain && (
              <p className="text-xs mt-0.5 flex items-center gap-1.5" style={{ color: 'var(--hc-text-2)' }}>
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {chain.valid
                    ? `Chaîne SHA-256 valide · Z#${chain.latestSeqNo} · Cumul perpétuel : ${formatDzd(chain.grandTotalCumulativeMinor, currencyCode)}`
                    : `Anomalie chaîne Z : ${chain.error}`}
                </span>
              </p>
            )}
          </div>
        </div>
        {canDownloadAttestation && (
          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleDownloadAttestation()}
            className="h-9 px-3.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            style={{
              background: 'var(--hc-bg-canvas)',
              borderColor: 'var(--hc-border-strong)',
              color: 'var(--hc-text-1)',
            }}
          >
            <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
            {downloading ? 'Génération...' : 'Télécharger Attestation Caisse 2027 (PDF)'}
          </button>
        )}
      </div>

      {seals.length === 0 ? (
        <div className="p-5 text-xs" style={{ color: 'var(--hc-text-2)' }}>
          Aucun scellé fiscal Z émis pour le moment. Le premier Z est créé automatiquement lors du prochain Night Audit.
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
                <th className="text-start font-medium px-4 py-2.5">Z n°</th>
                <th className="text-start font-medium px-3 py-2.5">Journée</th>
                <th className="text-end font-medium px-3 py-2.5">Espèces</th>
                <th className="text-end font-medium px-3 py-2.5">Hors espèces</th>
                <th className="text-end font-medium px-3 py-2.5">TVA 9%</th>
                <th className="text-end font-medium px-3 py-2.5">TVA 19%</th>
                <th className="text-end font-medium px-3 py-2.5">Timbre</th>
                <th className="text-end font-medium px-3 py-2.5">Cumul perpétuel</th>
                <th className="text-start font-medium px-4 py-2.5">Empreinte</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--hc-border)' }}>
              {seals.map((s) => (
                <tr key={s.id} style={{ color: 'var(--hc-text-1)' }}>
                  <td className="px-4 py-2.5 font-mono-num font-semibold">#{s.seqNo}</td>
                  <td className="px-3 py-2.5 font-mono-num">{s.businessDate}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDzd(s.totalCashMinor, currencyCode)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDzd(s.totalNonCashMinor, currencyCode)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDzd(s.totalVat9Minor, currencyCode)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDzd(s.totalVat19Minor, currencyCode)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDzd(s.totalStampMinor, currencyCode)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num font-semibold">
                    {formatDzd(s.grandTotalCumulativeMinor, currencyCode)}
                  </td>
                  <td className="px-4 py-2.5 font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
                    {s.sealHash.slice(0, 14)}…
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
