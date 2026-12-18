import { useState } from 'react';
import { AlertTriangle, Lock, Receipt } from 'lucide-react';
import { apiRequest, formatDzd, makeIdempotencyKey } from './api';
import type { UserRole } from './api';

export interface CashierSession {
  id: number;
  businessDate: string;
  status: string;
  openingFloatMinor: number;
  expectedDropMinor?: number;
  expected_cash_centimes?: number;
  actualDropMinor: number | null;
  declared_cash_centimes?: number | null;
  varianceMinor?: number | null;
  variance_centimes?: number | null;
  blindMode?: boolean;
}

export interface RecentPayment {
  id: number;
  businessDate: string;
  entryType: string;
  amountMinor: number;
  reference: string | null;
  paymentLabel: string;
}

interface CashierPanelProps {
  userRole: UserRole;
  canWrite: boolean;
  currencyCode: string;
  cashier: CashierSession | null;
  recentPayments: RecentPayment[];
  recentShifts?: CashierSession[];
  onUpdated: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function CashierPanel({
  userRole,
  canWrite,
  currencyCode,
  cashier,
  recentPayments,
  recentShifts = [],
  onUpdated,
  onNotify,
}: CashierPanelProps) {
  const [floatDzd, setFloatDzd] = useState('50000');
  const [actualDropDzd, setActualDropDzd] = useState('');
  const [operatorPin, setOperatorPin] = useState('');

  const isBlind = userRole === 'RECEPTION' || Boolean(cashier?.blindMode);

  async function handleOpenCashier(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/shifts/open', {
        method: 'POST',
        body: JSON.stringify({ openingFloatMinor: Math.round(Number(floatDzd) * 100) }),
      });
      onNotify('ok', 'Session de caisse ouverte.');
      onUpdated();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur ouverture caisse.');
    }
  }

  async function handleCloseCashier(e: React.FormEvent) {
    e.preventDefault();
    if (!cashier) return;
    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': makeIdempotencyKey(`close-shift-${cashier.id}`),
      };
      if (operatorPin.trim()) {
        headers['X-Operator-PIN'] = operatorPin.trim();
      }
      const closed = await apiRequest<CashierSession>('/shifts/close', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionId: cashier.id,
          declared_cash_centimes: Math.round(Number(actualDropDzd) * 100),
          operatorPin: operatorPin.trim() || undefined,
        }),
      });
      setActualDropDzd('');
      setOperatorPin('');
      const msg =
        closed.blindMode || closed.varianceMinor === undefined || closed.varianceMinor === null
          ? 'Caisse clÃ´turÃ©e en mode aveugle Â· Ã‰cart transmis Ã  la direction.'
          : `Caisse clÃ´turÃ©e Â· Ã‰cart : ${formatDzd(closed.varianceMinor, currencyCode)}`;
      onNotify('ok', msg);
      onUpdated();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur clÃ´ture caisse.');
    }
  }

  return (
    <aside className="xl:col-span-4 space-y-4">
      <section className="p-5 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)] flex items-center gap-2">
            <Receipt className="w-4 h-4 text-teal-700" />
            Session de caisse
          </h3>
          <span className="text-xs font-medium text-slate-500">
            {cashier ? `Poste #${cashier.id}` : 'FermÃ©e'}
          </span>
        </div>

        {!cashier ? (
          canWrite ? (
            <form onSubmit={handleOpenCashier} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Fond de caisse (DZD)</label>
                <input
                  type="number"
                  min={0}
                  value={floatDzd}
                  onChange={(e) => setFloatDzd(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num"
                />
              </div>
              <button
                type="submit"
                className="w-full h-9 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium"
              >
                Ouvrir ma caisse
              </button>
            </form>
          ) : (
            <p className="text-xs text-slate-500">Aucune session ouverte.</p>
          )
        ) : (
          <div className="space-y-3">
            <div className="text-xs text-[var(--hc-text-2)] space-y-1.5">
              <div className="flex justify-between">
                <span>Fond initial</span>
                <span className="font-mono-num font-medium text-[var(--hc-text-1)]">
                  {formatDzd(cashier.openingFloatMinor, currencyCode)}
                </span>
              </div>
              {isBlind ? (
                <div className="flex items-center justify-between text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Lock className="w-3.5 h-3.5" />
                    ClÃ´ture aveugle active
                  </span>
                  <span className="text-[11px]">ThÃ©orique masquÃ©</span>
                </div>
              ) : (
                <div className="flex justify-between">
                  <span>Attendu thÃ©orique</span>
                  <span className="font-mono-num font-semibold text-[var(--hc-text-1)]">
                    {formatDzd(cashier.expectedDropMinor ?? 0, currencyCode)}
                  </span>
                </div>
              )}
            </div>

            {canWrite && (
              <form onSubmit={handleCloseCashier} className="pt-3 border-t border-slate-100 space-y-2.5">
                <label className="block text-xs font-medium text-[var(--hc-text-2)]">
                  EspÃ¨ces comptÃ©es physiquement (DZD)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={actualDropDzd}
                  onChange={(e) => setActualDropDzd(e.target.value)}
                  placeholder="Comptage tiroir espÃ¨ces"
                  className="w-full h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num"
                />
                {userRole === 'RECEPTION' && (
                  <div>
                    <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
                      PIN opÃ©rateur (4 chiffres)
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      required
                      value={operatorPin}
                      onChange={(e) => setOperatorPin(e.target.value)}
                      placeholder="â€¢â€¢â€¢â€¢"
                      className="w-full h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num tracking-widest"
                    />
                  </div>
                )}
                <button
                  type="submit"
                  className="w-full h-9 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-medium"
                >
                  ClÃ´turer la caisse
                </button>
              </form>
            )}
          </div>
        )}
      </section>

      {!isBlind && recentShifts.filter((s) => s.status === 'CLOSED').length > 0 && (
        <section className="p-5 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl space-y-3">
          <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)]">
            ContrÃ´le des clÃ´tures (Direction)
          </h3>
          <div className="divide-y divide-slate-100 text-xs">
            {recentShifts
              .filter((s) => s.status === 'CLOSED')
              .slice(0, 4)
              .map((s) => {
                const variance = s.varianceMinor ?? 0;
                const hasAlert = Math.abs(variance) >= 100;
                return (
                  <div key={s.id} className="py-2 space-y-0.5">
                    <div className="flex items-center justify-between font-medium text-[var(--hc-text-1)]">
                      <span>Poste #{s.id} Â· {s.businessDate}</span>
                      <span
                        className={`font-mono-num inline-flex items-center gap-1 ${
                          hasAlert ? 'text-rose-700 font-semibold' : 'text-emerald-700'
                        }`}
                      >
                        {hasAlert && <AlertTriangle className="w-3 h-3" />}
                        {formatDzd(variance, currencyCode)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-500 font-mono-num">
                      <span>Attendu {formatDzd(s.expectedDropMinor ?? 0, currencyCode)}</span>
                      <span>DÃ©clarÃ© {formatDzd(s.actualDropMinor ?? 0, currencyCode)}</span>
                    </div>
                  </div>
                );
              })}
          </div>
        </section>
      )}

      <section className="p-5 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl space-y-3">
        <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)]">
          {userRole === 'RECEPTION' ? 'Encaissements de mon poste actif' : 'Derniers encaissements du jour'}
        </h3>
        {recentPayments.length === 0 ? (
          <p className="text-xs text-slate-500">Aucun encaissement enregistrÃ© sur la session.</p>
        ) : (
          <div className="divide-y divide-slate-100 text-xs">
            {recentPayments.map((p) => (
              <div key={p.id} className="py-2 flex items-center justify-between">
                <div>
                  <div className="font-medium text-[var(--hc-text-1)]">{p.paymentLabel}</div>
                  <div className="text-slate-500">
                    {p.entryType}
                    {p.reference ? ` Â· ${p.reference}` : ''}
                  </div>
                </div>
                <div className="font-mono-num font-semibold text-emerald-700">
                  {formatDzd(Math.abs(p.amountMinor), currencyCode)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </aside>
  );
}
