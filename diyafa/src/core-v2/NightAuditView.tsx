import { useEffect, useState } from 'react';
import { MoonStar, ShieldCheck } from 'lucide-react';
import { apiRequest, formatDzd } from './api';
import type { AuthUser, BootstrapPayload } from './api';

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
    void loadAuditState();
  }, [bootstrap.hotelState.currentBusinessDate, allowOverdue, bootstrap.organization?.activePropertyId]);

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
        `Clôture ${out.businessDate} scellée (SHA-256) · ${out.summary.roomNightsPostedCount} nuitée(s) postée(s), date basculée au jour suivant.`
      );
      onRefresh();
      await loadAuditState();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Échec exécution Night Audit.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Pré-contrôle de clôture de nuit
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Bascule atomique :{' '}
                <span className="font-mono-num font-medium text-slate-800">
                  {precheck?.businessDate ?? bootstrap.hotelState.currentBusinessDate}
                </span>{' '}
                →{' '}
                <span className="font-mono-num font-medium text-slate-800">
                  {precheck?.nextBusinessDate ?? '—'}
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
                {running ? 'Clôture en cours...' : 'Exécuter le Night Audit'}
              </button>
            )}
          </div>

          {precheck && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <div className="text-xs text-slate-500">Nuitées à poster</div>
                  <div className="font-mono-num text-xl font-semibold text-slate-900 mt-0.5">
                    {precheck.inHouseToPostCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Charges fixes</div>
                  <div className="font-mono-num text-xl font-semibold text-slate-900 mt-0.5">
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
                  <div className="text-xs text-slate-500">Arrivées No-Show</div>
                  <div className="font-mono-num text-xl font-semibold text-amber-700 mt-0.5">
                    {precheck.pendingArrivals.length}
                  </div>
                </div>
              </div>

              {precheck.blockers.length > 0 && (
                <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1">
                  <div className="font-semibold">Blocages avant clôture</div>
                  {precheck.blockers.map((b) => (
                    <div key={b}>· {b}</div>
                  ))}
                </div>
              )}

              {precheck.warnings.length > 0 && (
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold">Actions automatiques lors de la clôture</div>
                  {precheck.warnings.map((w) => (
                    <div key={w}>· {w}</div>
                  ))}
                </div>
              )}

              {canExecute && (
                <div className="flex flex-wrap items-center gap-6 pt-2 border-t border-slate-100 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={chargeNoShow}
                      onChange={(e) => setChargeNoShow(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    Facturer la 1ère nuit en pénalité sur les No-Shows
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowOverdue}
                      onChange={(e) => setAllowOverdue(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    Autoriser clôture malgré départs en retard (tracé en alerte direction)
                  </label>
                  {allowOverdue && (user.role === 'RECEPTION' || user.role === 'AUDITOR') && (
                    <div className="flex items-center gap-2">
                      <label htmlFor="na-manager-pin" className="text-[11px] font-medium text-slate-600">
                        PIN Gérant (dérogation)
                      </label>
                      <input
                        id="na-manager-pin"
                        type="password"
                        value={managerPin}
                        onChange={(e) => setManagerPin(e.target.value)}
                        placeholder="PIN requis"
                        className="h-8 w-32 px-2.5 rounded-lg border border-slate-300 text-xs"
                      />
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-teal-700" />
            <h2 className="font-display text-base font-semibold text-slate-900">Intégrité SHA-256</h2>
          </div>
          {chain ? (
            <div className="space-y-2 text-xs text-slate-600">
              <div className="text-sm font-semibold text-emerald-700">
                {chain.valid ? 'Chaîne comptable et clôtures intègres' : `Anomalie : ${chain.error}`}
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-100">
                <span>Clôtures scellées vérifiées</span>
                <span className="font-mono-num font-semibold text-slate-900">{chain.checkedRunsCount}</span>
              </div>
              <div className="flex justify-between">
                <span>Écritures grand-livre vérifiées</span>
                <span className="font-mono-num font-semibold text-slate-900">{chain.ledgerCheckedCount}</span>
              </div>
              <div className="flex justify-between">
                <span>Grand-livre immuable</span>
                <span className="font-medium text-emerald-700">
                  {chain.ledgerChainValid ? 'Valide' : 'Rompu'}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Vérification en cours...</p>
          )}
        </section>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-slate-900">Historique des clôtures scellées</h2>
        </div>
        {runs.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">Aucune clôture exécutée pour le moment.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-2.5">Journée</th>
                  <th className="text-right font-medium px-4 py-2.5">OCC%</th>
                  <th className="text-right font-medium px-4 py-2.5">Nuitées</th>
                  <th className="text-right font-medium px-4 py-2.5">CA Chambres</th>
                  <th className="text-right font-medium px-4 py-2.5">Taxe séjour</th>
                  <th className="text-right font-medium px-4 py-2.5">Équilibre</th>
                  <th className="text-right font-medium px-4 py-2.5">No-Shows</th>
                  <th className="text-left font-medium px-5 py-2.5">Empreinte SHA-256</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3 font-mono-num font-semibold text-slate-900">{r.businessDate}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{r.summary.kpis.occupancyPct}%</td>
                    <td className="px-4 py-3 text-right font-mono-num">{r.summary.roomNightsPostedCount}</td>
                    <td className="px-4 py-3 text-right font-mono-num font-medium text-slate-900">
                      {formatDzd(r.summary.kpis.roomRevenueMinor ?? r.summary.roomRevenueMinor, cur)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-slate-700">
                      {formatDzd(r.summary.touristTaxMinor ?? 0, cur)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-emerald-700">
                      {formatDzd(r.summary.imbalanceCentimes ?? 0, cur)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num">{r.summary.noShowsMarkedCount}</td>
                    <td className="px-5 py-3 font-mono-num text-slate-500">
                      {r.auditHash ? `${r.auditHash.slice(0, 18)}…` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
