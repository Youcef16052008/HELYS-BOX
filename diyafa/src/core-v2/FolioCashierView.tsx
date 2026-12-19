import { useEffect, useState } from 'react';
import { CheckCircle2, FileText, RotateCcw, ShieldAlert } from 'lucide-react';
import { apiRequest, formatDzd, makeIdempotencyKey } from './api';
import type { AuthUser, BootstrapPayload } from './api';
import { CashierPanel } from './CashierPanel';
import type { CashierSession, RecentPayment } from './CashierPanel';
import { FolioActionForms } from './FolioActionForms';
import { FolioInvoicesPanel } from './FolioInvoicesPanel';
import { FolioRoutingPanel } from './FolioRoutingPanel';
import { PaymentLinkModal } from './PaymentLinkModal';

interface FolioEntry {
  id: number;
  businessDate: string;
  transactionCode: string;
  transactionLabel: string;
  entryType: string;
  amountMinor: number;
  quantity: number;
  reference: string | null;
  reasonCode: string | null;
  chainSeq: number;
}

interface FolioWindow {
  id: number;
  windowNo: 1 | 2;
  payerName: string;
  directBillEnabled: boolean;
  balanceMinor: number;
  entries: FolioEntry[];
}

interface FolioSummary {
  folioId: number;
  reservationId: number;
  confirmationNo: string;
  status: 'OPEN' | 'SETTLED';
  noPostFlag: boolean;
  windows: FolioWindow[];
  totalBalanceMinor: number;
}

interface FolioOption {
  id: number;
  confirmationNo: string;
  guestName: string;
  roomNumber: string | null;
  status: string;
}

interface FolioCashierViewProps {
  user: AuthUser;
  bootstrap: BootstrapPayload;
  initialReservationId: number | null;
  onRefresh: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function FolioCashierView({
  user,
  bootstrap,
  initialReservationId,
  onRefresh,
  onNotify,
}: FolioCashierViewProps) {
  const canWrite = user.role === 'ADMIN' || user.role === 'MANAGER' || user.role === 'RECEPTION';
  const cur = bootstrap.hotelState.currencyCode;

  const [options, setOptions] = useState<FolioOption[]>([]);
  const [selectedResId, setSelectedResId] = useState<number | null>(initialReservationId);
  const [folio, setFolio] = useState<FolioSummary | null>(null);
  const [cashier, setCashier] = useState<CashierSession | null>(null);
  const [recentShifts, setRecentShifts] = useState<CashierSession[]>([]);
  const [recentPayments, setRecentPayments] = useState<RecentPayment[]>([]);
  const [invoiceRefreshToken, setInvoiceRefreshToken] = useState(0);
  const [managerPin, setManagerPin] = useState('');
  const [voidReason, setVoidReason] = useState('Erreur de saisie');
  const [openFolioMode, setOpenFolioMode] = useState(false);
  const [payLinkOpen, setPayLinkOpen] = useState(false);

  const chargeCodes = bootstrap.transactionCodes.filter((t) => t.category === 'CHARGE' && !t.isSystemOnly);
  const paymentCodes = bootstrap.transactionCodes.filter((t) => t.category === 'PAYMENT');
  const adjCode = bootstrap.transactionCodes.find((t) => t.category === 'ADJUSTMENT');

  async function loadCashierAndOptions() {
    try {
      const [resv, cs, rec, sh] = await Promise.all([
        apiRequest<{ reservations: FolioOption[] }>('/inventory/reservations'),
        apiRequest<{ session: CashierSession | null }>('/cashier/current'),
        apiRequest<{ payments: RecentPayment[] }>('/cashier/recent-payments'),
        apiRequest<{ shifts: CashierSession[] }>('/shifts'),
      ]);
      const eligible = resv.reservations.filter(
        (r) => r.status === 'CONFIRMED' || r.status === 'CHECKED_IN' || r.status === 'CHECKED_OUT'
      );
      setOptions(eligible);
      setCashier(cs.session);
      setRecentPayments(rec.payments);
      setRecentShifts(sh.shifts);
      const targetId = selectedResId ?? initialReservationId ?? eligible[0]?.id ?? null;
      setSelectedResId(targetId);
      if (targetId) {
        const f = await apiRequest<FolioSummary>(`/folios/${targetId}`);
        setFolio(f);
      } else {
        setFolio(null);
      }
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur chargement folio/caisse.');
    }
  }

  const [prevInitialResId, setPrevInitialResId] = useState(initialReservationId);
  if (initialReservationId !== prevInitialResId) {
    setPrevInitialResId(initialReservationId);
    if (initialReservationId) setSelectedResId(initialReservationId);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ reservations: FolioOption[] }>('/inventory/reservations'),
      apiRequest<{ session: CashierSession | null }>('/cashier/current'),
      apiRequest<{ payments: RecentPayment[] }>('/cashier/recent-payments'),
      apiRequest<{ shifts: CashierSession[] }>('/shifts'),
    ])
      .then(async ([resv, cs, rec, sh]) => {
        if (!active) return;
        const eligible = resv.reservations.filter(
          (r) => r.status === 'CONFIRMED' || r.status === 'CHECKED_IN' || r.status === 'CHECKED_OUT'
        );
        setOptions(eligible);
        setCashier(cs.session);
        setRecentPayments(rec.payments);
        setRecentShifts(sh.shifts);
        const targetId = selectedResId ?? initialReservationId ?? eligible[0]?.id ?? null;
        setSelectedResId(targetId);
        if (targetId) {
          const f = await apiRequest<FolioSummary>(`/folios/${targetId}`);
          if (active) setFolio(f);
        } else {
          setFolio(null);
        }
      })
      .catch((err) => {
        if (active) onNotify('err', err instanceof Error ? err.message : 'Erreur chargement folio/caisse.');
      });
    return () => {
      active = false;
    };
  }, [selectedResId, initialReservationId, bootstrap.hotelState.currentBusinessDate, bootstrap.organization?.activePropertyId, onNotify]);

  const selectedOption = options.find((o) => o.id === selectedResId) ?? null;

  async function handlePostStayCharges() {
    if (!selectedResId) return;
    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': makeIdempotencyKey(`post-stay-${selectedResId}`),
      };
      const out = await apiRequest<{
        nightsPostedCount: number;
        totalPostedMinor: number;
      }>(`/folios/${selectedResId}/post-stay-charges`, {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      if (out.nightsPostedCount > 0) {
        onNotify(
          'ok',
          `${out.nightsPostedCount} nuitÃ©e(s) + taxes postÃ©e(s) (${formatDzd(out.totalPostedMinor, cur)}).`
        );
      } else {
        onNotify('ok', 'Toutes les nuitÃ©es du sÃ©jour sont dÃ©jÃ  postÃ©es sur ce folio.');
      }
      await loadCashierAndOptions();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur posting nuitÃ©es sÃ©jour.');
    }
  }

  async function handleVoidEntry(entryId: number) {
    if (!adjCode) return;
    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': makeIdempotencyKey(`void-${entryId}`),
      };
      if (managerPin.trim()) headers['X-Manager-PIN'] = managerPin.trim();
      const out = await apiRequest<{
        cascadedVoidEntryIds?: number[];
      }>(`/entries/${entryId}/adjust-or-void`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryType: 'VOID',
          transactionCodeId: adjCode.id,
          reasonCode: voidReason || 'Annulation reception',
        }),
      });
      const extraCount = out.cascadedVoidEntryIds?.length ?? 0;
      onNotify(
        'ok',
        extraCount > 0
          ? `Ã‰criture #${entryId} contre-passÃ©e (+${extraCount} Ã©criture(s) enfant(s) TVA/timbre annulÃ©e(s)).`
          : `Ã‰criture #${entryId} contre-passÃ©e (VOID tracÃ©).`
      );
      await loadCashierAndOptions();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur annulation Ã©criture.');
    }
  }

  async function handleIssueInvoice(windowId: number) {
    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': makeIdempotencyKey(`inv-${windowId}`),
      };
      if (managerPin.trim()) headers['X-Manager-PIN'] = managerPin.trim();
      const inv = await apiRequest<{ id: number; invoiceNo: string }>('/invoices', {
        method: 'POST',
        headers,
        body: JSON.stringify({ folioWindowId: windowId }),
      });
      setInvoiceRefreshToken((t) => t + 1);
      onNotify('ok', `Facture ${inv.invoiceNo} Ã©mise et figÃ©e.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur Ã©mission facture.');
    }
  }

  async function handleCheckOut() {
    if (!selectedResId) return;
    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': makeIdempotencyKey(`co-${selectedResId}`),
      };
      if (managerPin.trim()) headers['X-Manager-PIN'] = managerPin.trim();
      await apiRequest(`/reservations/${selectedResId}/check-out`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          isOpenFolio: openFolioMode,
          reason: openFolioMode ? voidReason || 'DÃ©part autorisÃ© Open Folio' : undefined,
        }),
      });
      setOpenFolioMode(false);
      onNotify('ok', 'Check-out effectuÃ© Â· Chambre passÃ©e vacante Ã  nettoyer (DIRTY).');
      onRefresh();
      await loadCashierAndOptions();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Impossible d effectuer le Check-out.');
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      <div className="xl:col-span-8 space-y-6">
        <div className="p-4 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <label htmlFor="folio-select" className="text-xs font-medium text-[var(--hc-text-2)] whitespace-nowrap shrink-0">
              Dossier folio
            </label>
            <select
              id="folio-select"
              value={selectedResId ?? ''}
              onChange={(e) => setSelectedResId(Number(e.target.value))}
              className="h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] text-sm flex-1 min-w-0 w-full truncate"
            >
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  Ch. {o.roomNumber ?? 'â€”'} Â· {o.guestName} ({o.confirmationNo}) Â· {o.status}
                </option>
              ))}
            </select>
          </div>
          {folio && (
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <div className="text-end">
                <div className="text-xs text-slate-500">Solde total</div>
                <div className="font-mono-num text-base font-semibold text-[var(--hc-text-1)]">
                  {formatDzd(folio.totalBalanceMinor, cur)}
                </div>
              </div>
              {canWrite && folio.status === 'OPEN' && (
                <div className="flex flex-wrap items-center gap-2">
                  {(selectedOption?.status === 'CONFIRMED' || selectedOption?.status === 'CHECKED_IN') && (
                    <>
                      <button
                        type="button"
                        onClick={() => setPayLinkOpen(true)}
                        className="h-9 px-3 rounded-lg border text-xs font-medium whitespace-nowrap"
                        style={{
                          background: 'var(--hc-bg-surface)',
                          borderColor: 'var(--hc-border-strong)',
                          color: 'var(--hc-text-1)',
                        }}
                      >
                        Lien acompte
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePostStayCharges()}
                        className="h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-[var(--hc-text-1)] text-xs font-medium whitespace-nowrap"
                      >
                        Poster nuitÃ©es
                      </button>
                    </>
                  )}
                  {selectedOption?.status === 'CHECKED_IN' && (
                    <>
                      {folio.totalBalanceMinor !== 0 && (
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--hc-text-2)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={openFolioMode}
                            onChange={(e) => setOpenFolioMode(e.target.checked)}
                            className="rounded border-[var(--hc-border-strong)]"
                          />
                          <span>Open Folio (PIN)</span>
                        </label>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleCheckOut()}
                        className="h-9 px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Check-out
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {folio?.noPostFlag && (
          <div className="px-4 py-3 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-950 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              <strong>No-Post actif</strong> (sÃ©jour espÃ¨ces sans acompte) : les extras sont bloquÃ©s sur la FenÃªtre 1 jusqu&apos;Ã  encaissement d&apos;un acompte (DEPOSIT).
            </span>
          </div>
        )}

        {folio && (
          <div className="space-y-4">
            {folio.windows.map((win) => (
              <section key={win.id} className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[var(--hc-border)] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)]">
                      {win.windowNo === 1
                        ? `FenÃªtre 1 Â· Client (${win.payerName})`
                        : `FenÃªtre 2 Â· SociÃ©tÃ© / Agence (${win.payerName})`}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {win.windowNo === 2 && win.directBillEnabled
                        ? 'Facturation diffÃ©rÃ©e SociÃ©tÃ© / Agence (Direct Bill AR)'
                        : 'RÃ¨glement direct client (Extras & Solde individuel)'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono-num text-sm font-semibold text-[var(--hc-text-1)]">
                      {formatDzd(win.balanceMinor, cur)}
                    </span>
                    {canWrite && win.entries.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleIssueInvoice(win.id)}
                        className="h-8 px-3 rounded-md border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-xs font-medium text-[var(--hc-text-1)] inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Ã‰mettre facture
                      </button>
                    )}
                  </div>
                </div>

                {win.entries.length === 0 ? (
                  <div className="p-5 text-xs text-slate-500">Aucune Ã©criture sur cette fenÃªtre.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-[var(--hc-bg-canvas)] border-b border-[var(--hc-border)] text-[var(--hc-text-2)]">
                        <tr>
                          <th className="text-start font-medium px-5 py-2">Date Â· Seq</th>
                          <th className="text-start font-medium px-3 py-2">Prestation / Paiement</th>
                          <th className="text-start font-medium px-3 py-2">Type</th>
                          <th className="text-end font-medium px-3 py-2">Montant</th>
                          <th className="text-end font-medium px-5 py-2">Contre-passation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {win.entries.map((e) => (
                          <tr key={e.id}>
                            <td className="px-5 py-2.5 font-mono-num text-[var(--hc-text-2)]">
                              {e.businessDate} Â· #{e.chainSeq}
                            </td>
                            <td className="px-3 py-2.5">
                              <span className="font-medium text-[var(--hc-text-1)]">{e.transactionLabel}</span>
                              {e.reference ? <span className="text-slate-500"> Â· {e.reference}</span> : null}
                              {e.reasonCode ? <span className="text-amber-700"> Â· {e.reasonCode}</span> : null}
                            </td>
                            <td className="px-3 py-2.5 text-[var(--hc-text-2)]">{e.entryType}</td>
                            <td
                              className={`px-3 py-2.5 text-end font-mono-num font-medium ${
                                e.amountMinor < 0 ? 'text-emerald-700' : 'text-[var(--hc-text-1)]'
                              }`}
                            >
                              {formatDzd(e.amountMinor, cur)}
                            </td>
                            <td className="px-5 py-2.5 text-end">
                              {canWrite && e.entryType !== 'VOID' && folio.status === 'OPEN' && (
                                <button
                                  type="button"
                                  onClick={() => void handleVoidEntry(e.id)}
                                  className="inline-flex items-center gap-1 text-rose-700 hover:underline whitespace-nowrap"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Annuler (VOID)
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ))}

            {selectedResId && (
              <FolioInvoicesPanel
                reservationId={selectedResId}
                currencyCode={cur}
                canWrite={canWrite}
                managerPin={managerPin}
                refreshToken={invoiceRefreshToken}
                onIssuedCreditNote={() => {
                  setInvoiceRefreshToken((t) => t + 1);
                  void loadCashierAndOptions();
                }}
                onNotify={onNotify}
              />
            )}
          </div>
        )}

        {canWrite && folio && folio.status === 'OPEN' && selectedResId && (
          <FolioRoutingPanel
            reservationId={selectedResId}
            hasWindow2={folio.windows.some((w) => w.windowNo === 2)}
            currencyCode={cur}
            chargeCodes={chargeCodes.map((c) => ({ id: c.id, code: c.code, label: c.label }))}
            entries={folio.windows.flatMap((w) =>
              w.entries.map((e) => ({
                id: e.id,
                windowNo: w.windowNo,
                transactionLabel: e.transactionLabel,
                entryType: e.entryType,
                amountMinor: e.amountMinor,
              }))
            )}
            onDone={() => void loadCashierAndOptions()}
            onNotify={onNotify}
          />
        )}

        {canWrite && folio && folio.status === 'OPEN' && selectedResId && (
          <FolioActionForms
            reservationId={selectedResId}
            hasWindow2={folio.windows.some((w) => w.windowNo === 2)}
            noPostFlag={folio.noPostFlag}
            taxRegime={bootstrap.hotelState.taxRegime ?? 'REEL'}
            currencyCode={cur}
            chargeCodes={chargeCodes}
            paymentCodes={paymentCodes}
            managerPin={managerPin}
            voidReason={voidReason}
            onManagerPinChange={setManagerPin}
            onVoidReasonChange={setVoidReason}
            onNotify={onNotify}
            onPosted={(shouldRefresh) => {
              if (shouldRefresh) onRefresh();
              void loadCashierAndOptions();
            }}
          />
        )}
      </div>

      <CashierPanel
        userRole={user.role}
        canWrite={canWrite}
        currencyCode={cur}
        cashier={cashier}
        recentPayments={recentPayments}
        recentShifts={recentShifts}
        onNotify={onNotify}
        onUpdated={() => {
          onRefresh();
          void loadCashierAndOptions();
        }}
      />
      {payLinkOpen && folio && (
        <PaymentLinkModal
          reservationId={folio.reservationId}
          currencyCode={cur}
          onClose={() => setPayLinkOpen(false)}
          onConfirmed={() => {
            onRefresh();
            void loadCashierAndOptions();
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
