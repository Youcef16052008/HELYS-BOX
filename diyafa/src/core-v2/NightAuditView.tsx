import { useEffect, useState } from 'react';
import { MoonStar, ShieldCheck } from 'lucide-react';
import { apiRequest, formatDzd } from './api';
import type { AuthUser, BootstrapPayload } from './api';
import { FiscalZSealsCard } from './FiscalZSealsCard';

interface PrecheckReport {
  businessDate: string;
  nextBusinessDate: string;
  alreadyCompleted: boolean;
  openCashierSessions: Array<{ id: number; fullName: string; openedAt: string }>;
  pendingArrivals: Array<{ reservationId: number; confirmationNo: string; guestName: string }>;
  overdueDepartures: Array<{
    reservationId: number;
    confirmationNo: string;
    guestName: string;
    totalBalanceMinor: number;
  }>;
  inHouseToPostCount: number;
  fixedChargesDueCount: number;
  blockers: string[];
  warnings: string[];
  canRun: boolean;
}

interface NightAuditRun {
  id: number;
  businessDate: string;
  status: string;
  auditHash: string | null;
  completedAt: string | null;
  summary: {
    roomNightsPostedCount: number;
    roomRevenueMinor: number;
    roomTaxMinor: number;
    touristTaxMinor?: number;
    fixedChargesPostedCount: number;
    noShowsMarkedCount: number;
    autoClosedCashiersCount: number;
    imbalanceCentimes?: number;
    kpis: { occupancyPct: number; adrMinor: number; revParMinor: number; roomRevenueMinor?: number };
  };
}

interface ChainVerification {
  valid: boolean;
  checkedRunsCount: number;
  ledgerChainValid: boolean;
  ledgerCheckedCount: number;
  error: string | null;
}

interface NightAuditViewProps {
  user: AuthUser;
  bootstrap: BootstrapPayload;
  onRefresh: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function NightAuditView({ user, bootstrap, onRefresh, onNotify }: NightAuditViewProps) {
  const canExecute =
    user.role === 'ADMIN' ||
    user.role === 'MANAGER' ||
    user.role === 'RECEPTION' ||
    user.role === 'AUDITOR';
  const cur = bootstrap.hotelState.currencyCode;

  const [precheck, setPrecheck] = useState<PrecheckReport | null>(null);
  const [runs, setRuns] = useState<NightAuditRun[]>([]);
  const [chain, setChain] = useState<ChainVerification | null>(null);
  const [chargeNoShow, setChargeNoShow] = useState(false);
  const [allowOverdue, setAllowOverdue] = useState(false);
  const [managerPin, setManagerPin] = useState('');
  const [running, setRunning] = useState(false);

  async function loadAuditState() {
    try {
      const [pre, hist, verify] = await Promise.all([
        apiRequest<PrecheckReport>(`/night-audit/precheck?allowOverdueDepartures=${allowOverdue}`),
        apiRequest<{ runs: NightAuditRun[] }>('/night-audit/runs'),
        apiRequest<ChainVerification>('/night-audit/chain/verify'),
      ]);
      setPrecheck(pre);
      setRuns(hist.runs);
      setChain(verify);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur chargement Night Audit.');
    }
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<PrecheckReport>(`/night-audit/precheck?allowOverdueDepartures=${allowOverdue}`),
      apiRequest<{ runs: NightAuditRun[] }>('/night-audit/runs'),
      apiRequest<ChainVerification>('/night-audit/chain/verify'),
    ])
      .then(([pre, hist, verify]) => {
        if (!active) return;
        setPrecheck(pre);
        setRuns(hist.runs);
        setChain(verify);
      })
      .catch((err) => {
        if (active) onNotify('err', err instanceof Error ? err.message : 'Erreur chargement Night Audit.');
      });
    return () => {
      active = false;
    };
  }, [bootstrap.hotelState.currentBusinessDate, allowOverdue, bootstrap.organization?.activePropertyId, onNotify]);

  async function handleRunAudit() {
    setRunning(true);
    try {
      const headers: Record<string, string> = {};
      if (managerPin.trim()) {
        headers['X-Manager-PIN'] = managerPin.trim();
      }
      const out = await apiRequest<NightAuditRun>('/night-audit/run', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          allowOverdueDepartures: allowOverdue,
          chargeNoShowFirstNight: chargeNoShow,
        }),
      });
      setManagerPin('');
      onNotify(
        'ok',
        `ClÃ´ture ${out.businessDate} scellÃ©e (SHA-256) Â· ${out.summary.roomNightsPostedCount} nuitÃ©e(s) postÃ©e(s), date basculÃ©e au jour suivant.`
      );
      onRefresh();
      await loadAuditState();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Ã‰chec exÃ©cution Night Audit.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">
                PrÃ©-contrÃ´le de clÃ´ture de nuit
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Bascule atomique :{' '}
                <span className="font-mono-num font-medium text-[var(--hc-text-1)]">
                  {precheck?.businessDate ?? bootstrap.hotelState.currentBusinessDate}
                </span>{' '}
                â†’{' '}
                <span className="font-mono-num font-medium text-[var(--hc-text-1)]">
                  {precheck?.nextBusinessDate ?? 'â€”'}
                </span>
              </p>
            </div>
            {canExecute && (
              <button
                type="button"
                disabled={running || !precheck?.canRun}
                onClick={() => void handleRunAudit()}
                className="h-10 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
              >
                <MoonStar className="w-4 h-4" />
                {running ? 'ClÃ´ture en cours...' : 'ExÃ©cuter le Night Audit'}
              </button>
            )}
          </div>

          {precheck && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <div className="text-xs text-slate-500">NuitÃ©es Ã  poster</div>
                  <div className="font-mono-num text-xl font-semibold text-[var(--hc-text-1)] mt-0.5">
                    {precheck.inHouseToPostCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Charges fixes</div>
                  <div className="font-mono-num text-xl font-semibold text-[var(--hc-text-1)] mt-0.5">
                    {precheck.fixedChargesDueCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Caisses ouvertes</div>
                  <div className="font-mono-num text-xl font-semibold text-amber-700 mt-0.5">
                    {precheck.openCashierSessions.length}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">ArrivÃ©es No-Show</div>
                  <div className="font-mono-num text-xl font-semibold text-amber-700 mt-0.5">
                    {precheck.pendingArrivals.length}
                  </div>
                </div>
              </div>

              {precheck.blockers.length > 0 && (
                <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1">
                  <div className="font-semibold">Blocages avant clÃ´ture</div>
                  {precheck.blockers.map((b) => (
                    <div key={b}>Â· {b}</div>
                  ))}
                </div>
              )}

              {precheck.warnings.length > 0 && (
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold">Actions automatiques lors de la clÃ´ture</div>
                  {precheck.warnings.map((w) => (
                    <div key={w}>Â· {w}</div>
                  ))}
                </div>
              )}

              {canExecute && (
                <div className="flex flex-wrap items-center gap-6 pt-2 border-t border-slate-100 text-xs text-[var(--hc-text-2)]">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={chargeNoShow}
                      onChange={(e) => setChargeNoShow(e.target.checked)}
                      className="rounded border-[var(--hc-border-strong)] text-teal-700"
                    />
                    Facturer la 1Ã¨re nuit en pÃ©nalitÃ© sur les No-Shows
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowOverdue}
                      onChange={(e) => setAllowOverdue(e.target.checked)}
                      className="rounded border-[var(--hc-border-strong)] text-teal-700"
                    />
                    Autoriser clÃ´ture malgrÃ© dÃ©parts en retard (tracÃ© en alerte direction)
                  </label>
                  {allowOverdue && (user.role === 'RECEPTION' || user.role === 'AUDITOR') && (
                    <div className="flex items-center gap-2">
                      <label htmlFor="na-manager-pin" className="text-[11px] font-medium text-[var(--hc-text-2)]">
                        PIN GÃ©rant (dÃ©rogation)
                      </label>
                      <input
                        id="na-manager-pin"
                        type="password"
                        value={managerPin}
                        onChange={(e) => setManagerPin(e.target.value)}
                        placeholder="PIN requis"
                        className="h-8 w-32 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-xs"
                      />
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        <section className="lg:col-span-4 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-teal-700" />
            <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">IntÃ©gritÃ© SHA-256</h2>
          </div>
          {chain ? (
            <div className="space-y-2 text-xs text-[var(--hc-text-2)]">
              <div className="text-sm font-semibold text-emerald-700">
                {chain.valid ? 'ChaÃ®ne comptable et clÃ´tures intÃ¨gres' : `Anomalie : ${chain.error}`}
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-100">
                <span>ClÃ´tures scellÃ©es vÃ©rifiÃ©es</span>
                <span className="font-mono-num font-semibold text-[var(--hc-text-1)]">{chain.checkedRunsCount}</span>
              </div>
              <div className="flex justify-between">
                <span>Ã‰critures grand-livre vÃ©rifiÃ©es</span>
                <span className="font-mono-num font-semibold text-[var(--hc-text-1)]">{chain.ledgerCheckedCount}</span>
              </div>
              <div className="flex justify-between">
                <span>Grand-livre immuable</span>
                <span className="font-medium text-emerald-700">
                  {chain.ledgerChainValid ? 'Valide' : 'Rompu'}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">VÃ©rification en cours...</p>
          )}
        </section>
      </div>

      <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--hc-border)]">
          <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">Historique des clÃ´tures scellÃ©es</h2>
        </div>
        {runs.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">Aucune clÃ´ture exÃ©cutÃ©e pour le moment.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[var(--hc-bg-canvas)] border-b border-[var(--hc-border)] text-xs text-[var(--hc-text-2)]">
                <tr>
                  <th className="text-left font-medium px-5 py-2.5">JournÃ©e</th>
                  <th className="text-right font-medium px-4 py-2.5">OCC%</th>
                  <th className="text-right font-medium px-4 py-2.5">NuitÃ©es</th>
                  <th className="text-right font-medium px-4 py-2.5">CA Chambres</th>
                  <th className="text-right font-medium px-4 py-2.5">Taxe sÃ©jour</th>
                  <th className="text-right font-medium px-4 py-2.5">Ã‰quilibre</th>
                  <th className="text-right font-medium px-4 py-2.5">No-Shows</th>
                  <th className="text-left font-medium px-5 py-2.5">Empreinte SHA-256</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3 font-mono-num font-semibold text-[var(--hc-text-1)]">{r.businessDate}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{r.summary.kpis.occupancyPct}%</td>
                    <td className="px-4 py-3 text-right font-mono-num">{r.summary.roomNightsPostedCount}</td>
                    <td className="px-4 py-3 text-right font-mono-num font-medium text-[var(--hc-text-1)]">
                      {formatDzd(r.summary.kpis.roomRevenueMinor ?? r.summary.roomRevenueMinor, cur)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-[var(--hc-text-2)]">
                      {formatDzd(r.summary.touristTaxMinor ?? 0, cur)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-emerald-700">
                      {formatDzd(r.summary.imbalanceCentimes ?? 0, cur)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num">{r.summary.noShowsMarkedCount}</td>
                    <td className="px-5 py-3 font-mono-num text-slate-500">
                      {r.auditHash ? `${r.auditHash.slice(0, 18)}â€¦` : 'â€”'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <FiscalZSealsCard
        currencyCode={cur}
        businessDate={bootstrap.hotelState.currentBusinessDate}
        activePropertyId={bootstrap.organization?.activePropertyId}
        canDownloadAttestation={user.role === 'ADMIN' || user.role === 'MANAGER' || user.role === 'AUDITOR'}
        onNotify={onNotify}
      />
    </div>
  );
}
