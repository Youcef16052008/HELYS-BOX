import { useEffect, useState } from 'react';
import { apiRequest, formatDzd } from './api';
import type { BootstrapPayload } from './api';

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
  const [subTab, setSubTab] = useState<'flash' | 'trial' | 'statutory'>('flash');
  const [flash, setFlash] = useState<FlashReport | null>(null);
  const [trial, setTrial] = useState<TrialBalance | null>(null);
  const [statutory, setStatutory] = useState<StatutoryReport | null>(null);

  useEffect(() => {
    setReportDate(bootstrap.hotelState.currentBusinessDate);
  }, [bootstrap.hotelState.currentBusinessDate]);

  useEffect(() => {
    async function loadReports() {
      try {
        const [f, t, s] = await Promise.all([
          apiRequest<FlashReport>(`/reports/manager-flash?businessDate=${reportDate}`),
          apiRequest<TrialBalance>(`/reports/trial-balance?businessDate=${reportDate}`),
          apiRequest<StatutoryReport>(`/reports/statutory?businessDate=${reportDate}`),
        ]);
        setFlash(f);
        setTrial(t);
        setStatutory(s);
      } catch (err) {
        onNotify('err', err instanceof Error ? err.message : 'Erreur chargement rapports direction.');
      }
    }
    void loadReports();
  }, [reportDate, bootstrap.organization?.activePropertyId]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
          {[
            { id: 'flash', label: 'Flash Direction (KPI)' },
            { id: 'trial', label: 'Balance Générale' },
            { id: 'statutory', label: 'États F12 · F7 · F31 · F36' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as 'flash' | 'trial' | 'statutory')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === tab.id ? 'bg-teal-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="report-date" className="text-xs font-medium text-slate-600">
            Journée comptable
          </label>
          <input
            id="report-date"
            type="date"
            value={reportDate}
            onChange={(e) => setReportDate(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num"
          />
        </div>
      </div>

      {subTab === 'flash' && flash && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            {[
              { label: 'Occupation (OCC)', value: `${flash.kpis.occupancyPct}%`, sub: `${flash.kpis.occupiedRooms}/${flash.kpis.sellableRooms} vendables · ${flash.kpis.oooRooms} OOO` },
              { label: 'ADR (Prix moyen)', value: formatDzd(flash.kpis.adrMinor, cur), sub: 'Revenu ch. / occupée' },
              { label: 'RevPAR', value: formatDzd(flash.kpis.revParMinor, cur), sub: 'Revenu ch. / vendable' },
              { label: 'TrevPAR', value: formatDzd(flash.kpis.trevParMinor, cur), sub: 'Revenu total / vendable' },
              { label: 'ALOS (Durée moy.)', value: `${flash.kpis.alosNights} nuit(s)`, sub: `Encaissé : ${formatDzd(flash.kpis.paymentsCollectedMinor, cur)}` },
            ].map((card) => (
              <div key={card.label} className="p-4 bg-white border border-slate-200 rounded-xl">
                <div className="text-xs font-medium text-slate-500">{card.label}</div>
                <div className="mt-1.5 font-mono-num text-xl font-semibold text-slate-900">{card.value}</div>
                <div className="mt-1 text-xs text-slate-500">{card.sub}</div>
              </div>
            ))}
          </div>

          <section className="p-5 bg-white border border-slate-200 rounded-xl grid grid-cols-2 md:grid-cols-5 gap-4 text-sm">
            <div>
              <div className="text-xs text-slate-500">Arrivées</div>
              <div className="font-mono-num text-lg font-semibold text-slate-900 mt-0.5">{flash.arrivalsCount}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Départs</div>
              <div className="font-mono-num text-lg font-semibold text-slate-900 mt-0.5">{flash.departuresCount}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">En maison</div>
              <div className="font-mono-num text-lg font-semibold text-slate-900 mt-0.5">{flash.inHouseCount}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">No-Shows</div>
              <div className="font-mono-num text-lg font-semibold text-slate-900 mt-0.5">{flash.noShowsCount}</div>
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
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Balance Générale du <span className="font-mono-num">{trial.businessDate}</span>
            </h2>
            <div className="text-xs font-mono-num text-slate-600">
              Débits : {formatDzd(trial.totalDebitMinor, cur)} · Crédits : {formatDzd(trial.totalCreditMinor, cur)}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-2.5">Code & Libellé</th>
                  <th className="text-left font-medium px-4 py-2.5">Catégorie</th>
                  <th className="text-right font-medium px-4 py-2.5">Écritures</th>
                  <th className="text-right font-medium px-4 py-2.5">Débit</th>
                  <th className="text-right font-medium px-4 py-2.5">Crédit</th>
                  <th className="text-right font-medium px-5 py-2.5">Solde net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {trial.rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-5 text-slate-500">
                      Aucune écriture comptable sur cette journée.
                    </td>
                  </tr>
                ) : (
                  trial.rows.map((r) => (
                    <tr key={r.transactionCodeId}>
                      <td className="px-5 py-2.5">
                        <span className="font-mono-num font-semibold text-slate-900">{r.code}</span> · {r.label}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{r.category}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{r.entryCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatDzd(r.debitMinor, cur)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700">
                        {formatDzd(r.creditMinor, cur)}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono-num font-semibold text-slate-900">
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
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex justify-between items-baseline">
              <h3 className="font-display text-sm font-semibold text-slate-900">État F12 · Factures réglées</h3>
              <span className="font-mono-num text-xs font-semibold text-slate-900">
                {formatDzd(statutory.f12PaidInvoices.totalMinor, cur)}
              </span>
            </div>
            {statutory.f12PaidInvoices.rows.length === 0 ? (
              <p className="text-xs text-slate-500">Aucune facture F12 émise sur cette date.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {statutory.f12PaidInvoices.rows.map((r) => (
                  <div key={r.invoiceId} className="py-2 flex justify-between">
                    <span>
                      <span className="font-mono-num font-medium">{r.invoiceNo}</span> · {r.payerName}
                    </span>
                    <span className="font-mono-num font-medium">{formatDzd(r.totalMinor, cur)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex justify-between items-baseline">
              <h3 className="font-display text-sm font-semibold text-slate-900">État F7 · Débiteurs Direct Bill</h3>
              <span className="font-mono-num text-xs font-semibold text-teal-800">
                {formatDzd(statutory.f7DebtorReceivables.totalOutstandingMinor, cur)}
              </span>
            </div>
            {statutory.f7DebtorReceivables.rows.length === 0 ? (
              <p className="text-xs text-slate-500">Aucun encours société débiteur à cette date.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {statutory.f7DebtorReceivables.rows.map((r) => (
                  <div key={r.reservationId} className="py-2 flex justify-between">
                    <span>
                      <span className="font-medium text-slate-900">{r.companyName}</span> · {r.confirmationNo}
                      {r.arAccountNo ? ` (${r.arAccountNo})` : ''}
                    </span>
                    <span className="font-mono-num font-semibold">{formatDzd(r.outstandingMinor, cur)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex justify-between items-baseline">
              <h3 className="font-display text-sm font-semibold text-slate-900">État F31 · Recettes caisses</h3>
              <span className="font-mono-num text-xs font-semibold text-emerald-700">
                {formatDzd(statutory.f31CashierReceipts.totalCollectedMinor, cur)}
              </span>
            </div>
            {statutory.f31CashierReceipts.rows.length === 0 ? (
              <p className="text-xs text-slate-500">Aucun encaissement F31 sur cette journée.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {statutory.f31CashierReceipts.rows.map((r, idx) => (
                  <div key={`${r.cashierSessionId}-${r.paymentCode}-${idx}`} className="py-2 flex justify-between">
                    <span>
                      {r.cashierName} · {r.paymentLabel} ({r.count})
                    </span>
                    <span className="font-mono-num font-semibold text-emerald-700">
                      {formatDzd(r.collectedMinor, cur)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex justify-between items-baseline">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                État F36 · Occupation & revenus chambres
              </h3>
              <span className="font-mono-num text-xs font-semibold text-slate-900">
                {formatDzd(statutory.f36RoomOccupancyRevenue.totalRoomRevenueMinor, cur)}
              </span>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {statutory.f36RoomOccupancyRevenue.rows.map((r) => (
                <div key={r.roomTypeId} className="py-2 flex justify-between">
                  <span>
                    <span className="font-mono-num font-semibold">{r.roomTypeCode}</span> · {r.roomTypeName} (
                    {r.occupiedRooms}/{r.sellableRooms} · {r.occupancyPct}%)
                  </span>
                  <span className="font-mono-num font-medium">{formatDzd(r.roomRevenueMinor, cur)}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
