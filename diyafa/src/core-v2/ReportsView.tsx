import { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { apiRequest, formatDzd } from './api';
import type { BootstrapPayload } from './api';
import { ReportsScfTab } from './ReportsScfTab';
import { ArAgingPanel } from './ArAgingPanel';
import { ComplaintsPanel } from './ComplaintsPanel';

interface FlashReport {
  businessDate: string;
  kpis: {
    totalActiveRooms: number;
    oooRooms: number;
    sellableRooms: number;
    occupiedRooms: number;
    occupancyPct: number;
    roomRevenueMinor: number;
    otherRevenueMinor: number;
    totalRevenueMinor: number;
    adrMinor: number;
    revParMinor: number;
    trevParMinor: number;
    alosNights: number;
    paymentsCollectedMinor: number;
  };
  arrivalsCount: number;
  departuresCount: number;
  inHouseCount: number;
  noShowsCount: number;
  directBillOutstandingMinor: number;
}

interface TrialBalance {
  businessDate: string;
  rows: Array<{
    transactionCodeId: number;
    code: string;
    label: string;
    category: string;
    entryCount: number;
    debitMinor: number;
    creditMinor: number;
    netMinor: number;
  }>;
  totalDebitMinor: number;
  totalCreditMinor: number;
  netBalanceMinor: number;
}

interface StatutoryReport {
  businessDate: string;
  f12PaidInvoices: {
    rows: Array<{ invoiceId: number; invoiceNo: string; confirmationNo: string; payerName: string; totalMinor: number }>;
    totalMinor: number;
  };
  f7DebtorReceivables: {
    rows: Array<{ reservationId: number; confirmationNo: string; companyName: string; arAccountNo: string | null; outstandingMinor: number }>;
    totalOutstandingMinor: number;
  };
  f31CashierReceipts: {
    rows: Array<{ cashierSessionId: number | null; cashierName: string; paymentCode: string; paymentLabel: string; count: number; collectedMinor: number }>;
    totalCollectedMinor: number;
  };
  f36RoomOccupancyRevenue: {
    rows: Array<{
      roomTypeId: number;
      roomTypeCode: string;
      roomTypeName: string;
      sellableRooms: number;
      occupiedRooms: number;
      occupancyPct: number;
      roomRevenueMinor: number;
      adrMinor: number;
      revParMinor: number;
    }>;
    totalRoomRevenueMinor: number;
  };
}

interface ReportsViewProps {
  bootstrap: BootstrapPayload;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function ReportsView({ bootstrap, onNotify }: ReportsViewProps) {
  const cur = bootstrap.hotelState.currencyCode;
  const [reportDate, setReportDate] = useState(bootstrap.hotelState.currentBusinessDate);
  const [subTab, setSubTab] = useState<'flash' | 'trial' | 'statutory' | 'scf' | 'ar' | 'complaints'>('flash');
  const [flash, setFlash] = useState<FlashReport | null>(null);
  const [trial, setTrial] = useState<TrialBalance | null>(null);
  const [statutory, setStatutory] = useState<StatutoryReport | null>(null);

  const businessDate = bootstrap.hotelState.currentBusinessDate;
  const [prevBusinessDate, setPrevBusinessDate] = useState(businessDate);
  if (businessDate !== prevBusinessDate) {
    setPrevBusinessDate(businessDate);
    setReportDate(businessDate);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<FlashReport>(`/reports/manager-flash?businessDate=${reportDate}`),
      apiRequest<TrialBalance>(`/reports/trial-balance?businessDate=${reportDate}`),
      apiRequest<StatutoryReport>(`/reports/statutory?businessDate=${reportDate}`),
    ])
      .then(([f, t, s]) => {
        if (!active) return;
        setFlash(f);
        setTrial(t);
        setStatutory(s);
      })
      .catch((err) => {
        if (active) onNotify('err', err instanceof Error ? err.message : 'Erreur chargement rapports direction.');
      });
    return () => {
      active = false;
    };
  }, [reportDate, bootstrap.organization?.activePropertyId, onNotify]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 border border-[var(--hc-border)] rounded-lg">
          {[
            { id: 'flash', label: 'Flash Direction (KPI)' },
            { id: 'trial', label: 'Balance GÃ©nÃ©rale' },
            { id: 'statutory', label: 'Ã‰tats F12 Â· F7 Â· F31 Â· F36' },
            { id: 'scf', label: 'G50 Â· Export SCF' },
            { id: 'ar', label: 'Comptes Sociétés & AR' },
            { id: 'complaints', label: 'Réclamations (92-101)' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as 'flash' | 'trial' | 'statutory' | 'scf' | 'ar' | 'complaints')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === tab.id ? 'bg-teal-700 text-white shadow-xs' : 'text-[var(--hc-text-2)] hover:text-[var(--hc-text-1)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="report-date" className="text-xs font-medium text-[var(--hc-text-2)]">
            JournÃ©e comptable
          </label>
          <input
            id="report-date"
            type="date"
            value={reportDate}
            onChange={(e) => setReportDate(e.target.value)}
            className="h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] text-sm font-mono-num"
          />
          {subTab !== 'scf' && (
            <>
              <button
                type="button"
                onClick={() => {
                  const rows: string[] = [];
                  if (subTab === 'flash' && flash) {
                    rows.push('KPI,Valeur');
                    rows.push(`Date,${flash.businessDate}`);
                    rows.push(`Occupation,${flash.kpis.occupancyPct}%`);
                    rows.push(`CA_Total_DZD,${(flash.kpis.totalRevenueMinor / 100).toFixed(2)}`);
                    rows.push(`Encaissements_DZD,${(flash.kpis.paymentsCollectedMinor / 100).toFixed(2)}`);
                  } else if (subTab === 'trial' && trial) {
                    rows.push('Code,Libelle,Categorie,Debit_DZD,Credit_DZD,Net_DZD');
                    for (const r of trial.rows) {
                      rows.push(`${r.code},"${r.label.replace(/"/g, '""')}",${r.category},${(r.debitMinor / 100).toFixed(2)},${(r.creditMinor / 100).toFixed(2)},${(r.netMinor / 100).toFixed(2)}`);
                    }
                  } else if (subTab === 'statutory' && statutory) {
                    rows.push('Etat,Document,Montant_DZD');
                    for (const r of statutory.f12PaidInvoices.rows) {
                      rows.push(`F12,${r.invoiceNo},${(r.totalMinor / 100).toFixed(2)}`);
                    }
                  }
                  const blob = new Blob([`\uFEFF${rows.join('\n')}`], { type: 'text/csv;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `helys-${subTab}-${reportDate}.csv`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5"
                style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5"
                style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
              >
                <Printer className="w-3.5 h-3.5" />
                Imprimer / PDF
              </button>
            </>
          )}
        </div>
      </div>

      {subTab === 'flash' && flash && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            {[
              { label: 'Occupation (OCC)', value: `${flash.kpis.occupancyPct}%`, sub: `${flash.kpis.occupiedRooms}/${flash.kpis.sellableRooms} vendables Â· ${flash.kpis.oooRooms} OOO` },
              { label: 'ADR (Prix moyen)', value: formatDzd(flash.kpis.adrMinor, cur), sub: 'Revenu ch. / occupÃ©e' },
              { label: 'RevPAR', value: formatDzd(flash.kpis.revParMinor, cur), sub: 'Revenu ch. / vendable' },
              { label: 'TrevPAR', value: formatDzd(flash.kpis.trevParMinor, cur), sub: 'Revenu total / vendable' },
              { label: 'ALOS (DurÃ©e moy.)', value: `${flash.kpis.alosNights} nuit(s)`, sub: `EncaissÃ© : ${formatDzd(flash.kpis.paymentsCollectedMinor, cur)}` },
            ].map((card) => (
              <div key={card.label} className="p-4 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl">
                <div className="text-xs font-medium text-slate-500">{card.label}</div>
                <div className="mt-1.5 font-mono-num text-xl font-semibold text-[var(--hc-text-1)]">{card.value}</div>
                <div className="mt-1 text-xs text-slate-500">{card.sub}</div>
              </div>
            ))}
          </div>

          <section className="p-5 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl grid grid-cols-2 md:grid-cols-5 gap-4 text-sm">
            <div>
              <div className="text-xs text-slate-500">ArrivÃ©es</div>
              <div className="font-mono-num text-lg font-semibold text-[var(--hc-text-1)] mt-0.5">{flash.arrivalsCount}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">DÃ©parts</div>
              <div className="font-mono-num text-lg font-semibold text-[var(--hc-text-1)] mt-0.5">{flash.departuresCount}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">En maison</div>
              <div className="font-mono-num text-lg font-semibold text-[var(--hc-text-1)] mt-0.5">{flash.inHouseCount}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">No-Shows</div>
              <div className="font-mono-num text-lg font-semibold text-[var(--hc-text-1)] mt-0.5">{flash.noShowsCount}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Encours Direct Bill (F7)</div>
              <div className="font-mono-num text-lg font-semibold text-teal-800 mt-0.5">
                {formatDzd(flash.directBillOutstandingMinor, cur)}
              </div>
            </div>
          </section>
        </div>
      )}

      {subTab === 'trial' && trial && (
        <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--hc-border)] flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">
              Balance GÃ©nÃ©rale du <span className="font-mono-num">{trial.businessDate}</span>
            </h2>
            <div className="text-xs font-mono-num text-[var(--hc-text-2)]">
              DÃ©bits : {formatDzd(trial.totalDebitMinor, cur)} Â· CrÃ©dits : {formatDzd(trial.totalCreditMinor, cur)}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[var(--hc-bg-canvas)] border-b border-[var(--hc-border)] text-xs text-[var(--hc-text-2)]">
                <tr>
                  <th className="text-left font-medium px-5 py-2.5">Code & LibellÃ©</th>
                  <th className="text-left font-medium px-4 py-2.5">CatÃ©gorie</th>
                  <th className="text-right font-medium px-4 py-2.5">Ã‰critures</th>
                  <th className="text-right font-medium px-4 py-2.5">DÃ©bit</th>
                  <th className="text-right font-medium px-4 py-2.5">CrÃ©dit</th>
                  <th className="text-right font-medium px-5 py-2.5">Solde net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {trial.rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-5 text-slate-500">
                      Aucune Ã©criture comptable sur cette journÃ©e.
                    </td>
                  </tr>
                ) : (
                  trial.rows.map((r) => (
                    <tr key={r.transactionCodeId}>
                      <td className="px-5 py-2.5">
                        <span className="font-mono-num font-semibold text-[var(--hc-text-1)]">{r.code}</span> Â· {r.label}
                      </td>
                      <td className="px-4 py-2.5 text-[var(--hc-text-2)]">{r.category}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{r.entryCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatDzd(r.debitMinor, cur)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700">
                        {formatDzd(r.creditMinor, cur)}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono-num font-semibold text-[var(--hc-text-1)]">
                        {formatDzd(r.netMinor, cur)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {subTab === 'statutory' && statutory && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl p-5 space-y-3">
            <div className="flex justify-between items-baseline">
              <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)]">Ã‰tat F12 Â· Factures rÃ©glÃ©es</h3>
              <span className="font-mono-num text-xs font-semibold text-[var(--hc-text-1)]">
                {formatDzd(statutory.f12PaidInvoices.totalMinor, cur)}
              </span>
            </div>
            {statutory.f12PaidInvoices.rows.length === 0 ? (
              <p className="text-xs text-slate-500">Aucune facture F12 Ã©mise sur cette date.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {statutory.f12PaidInvoices.rows.map((r) => (
                  <div key={r.invoiceId} className="py-2 flex justify-between">
                    <span>
                      <span className="font-mono-num font-medium">{r.invoiceNo}</span> Â· {r.payerName}
                    </span>
                    <span className="font-mono-num font-medium">{formatDzd(r.totalMinor, cur)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl p-5 space-y-3">
            <div className="flex justify-between items-baseline">
              <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)]">Ã‰tat F7 Â· DÃ©biteurs Direct Bill</h3>
              <span className="font-mono-num text-xs font-semibold text-teal-800">
                {formatDzd(statutory.f7DebtorReceivables.totalOutstandingMinor, cur)}
              </span>
            </div>
            {statutory.f7DebtorReceivables.rows.length === 0 ? (
              <p className="text-xs text-slate-500">Aucun encours sociÃ©tÃ© dÃ©biteur Ã  cette date.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {statutory.f7DebtorReceivables.rows.map((r) => (
                  <div key={r.reservationId} className="py-2 flex justify-between">
                    <span>
                      <span className="font-medium text-[var(--hc-text-1)]">{r.companyName}</span> Â· {r.confirmationNo}
                      {r.arAccountNo ? ` (${r.arAccountNo})` : ''}
                    </span>
                    <span className="font-mono-num font-semibold">{formatDzd(r.outstandingMinor, cur)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl p-5 space-y-3">
            <div className="flex justify-between items-baseline">
              <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)]">Ã‰tat F31 Â· Recettes caisses</h3>
              <span className="font-mono-num text-xs font-semibold text-emerald-700">
                {formatDzd(statutory.f31CashierReceipts.totalCollectedMinor, cur)}
              </span>
            </div>
            {statutory.f31CashierReceipts.rows.length === 0 ? (
              <p className="text-xs text-slate-500">Aucun encaissement F31 sur cette journÃ©e.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {statutory.f31CashierReceipts.rows.map((r, idx) => (
                  <div key={`${r.cashierSessionId}-${r.paymentCode}-${idx}`} className="py-2 flex justify-between">
                    <span>
                      {r.cashierName} Â· {r.paymentLabel} ({r.count})
                    </span>
                    <span className="font-mono-num font-semibold text-emerald-700">
                      {formatDzd(r.collectedMinor, cur)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl p-5 space-y-3">
            <div className="flex justify-between items-baseline">
              <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)]">
                Ã‰tat F36 Â· Occupation & revenus chambres
              </h3>
              <span className="font-mono-num text-xs font-semibold text-[var(--hc-text-1)]">
                {formatDzd(statutory.f36RoomOccupancyRevenue.totalRoomRevenueMinor, cur)}
              </span>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {statutory.f36RoomOccupancyRevenue.rows.map((r) => (
                <div key={r.roomTypeId} className="py-2 flex justify-between">
                  <span>
                    <span className="font-mono-num font-semibold">{r.roomTypeCode}</span> Â· {r.roomTypeName} (
                    {r.occupiedRooms}/{r.sellableRooms} Â· {r.occupancyPct}%)
                  </span>
                  <span className="font-mono-num font-medium">{formatDzd(r.roomRevenueMinor, cur)}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {subTab === 'complaints' && (
        <ComplaintsPanel businessDate={reportDate} onNotify={onNotify} />
      )}

      {subTab === 'ar' && (
        <ArAgingPanel currencyCode={cur} asOfDate={reportDate} onNotify={onNotify} />
      )}

      {subTab === 'scf' && (
        <ReportsScfTab reportDate={reportDate} currencyCode={cur} onNotify={onNotify} />
      )}
    </div>
  );
}
