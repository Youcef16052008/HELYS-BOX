import { useEffect, useState } from 'react';
import { Clock, FileSpreadsheet, KeyRound, Lock, Search, ShieldAlert, ShieldCheck, UserPlus } from 'lucide-react';
import { ApiError, apiDownloadFile, apiRequest, formatDzd, makeIdempotencyKey } from './api';
import type { AuthUser, BootstrapPayload } from './api';
import { FrontDeskRowMenu } from './FrontDeskRowMenu';
import { PoliceFormModal } from './PoliceFormModal';
import { Foreign24hAlertBadge } from './Foreign24hAlertBadge';
import { ShiftLogbookDrawer } from './ShiftLogbookDrawer';
import { BreakfastBoardModal } from './BreakfastBoardModal';
import { WalkInForm } from './WalkInForm';

interface ReservationItem {
  id: number;
  confirmationNo: string;
  status: string;
  arrivalDate: string;
  departureDate: string;
  isDayUse: boolean;
  adults: number;
  roomTypeId: number;
  roomTypeCode: string;
  roomId: number | null;
  roomNumber: string | null;
  paymentMethod: string;
  noPostFlag: boolean;
  queueEnteredAt: string | null;
  eta: string | null;
  doNotMove?: boolean;
  holdExpiresAt?: string | null;
  isOpenFolio?: boolean;
  guestName: string;
  vipLevel: string;
  nationality?: string | null;
  checkedInAt?: string | null;
  policeDeclaredAt?: string | null;
  companyName: string | null;
  folioBalanceMinor: number;
}

interface FrontDeskViewProps {
  user: AuthUser;
  bootstrap: BootstrapPayload;
  onRefresh: () => void;
  onOpenFolio: (reservationId: number) => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function FrontDeskView({
  user,
  bootstrap,
  onRefresh,
  onOpenFolio,
  onNotify,
}: FrontDeskViewProps) {
  const canWrite = user.role === 'ADMIN' || user.role === 'MANAGER' || user.role === 'RECEPTION';
  const [search, setSearch] = useState('');
  const [reservations, setReservations] = useState<ReservationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRoomByRes, setSelectedRoomByRes] = useState<Record<number, number>>({});
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [policeResId, setPoliceResId] = useState<number | null>(null);
  const [breakfastOpen, setBreakfastOpen] = useState(false);
  const [pinPromptRes, setPinPromptRes] = useState<{ res: ReservationItem; roomId: number } | null>(null);
  const [managerPin, setManagerPin] = useState('');

  async function loadReservations() {
    setLoading(true);
    try {
      const data = await apiRequest<{ reservations: ReservationItem[] }>(
        `/inventory/reservations${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''}`
      );
      setReservations(data.reservations);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur de chargement Front Desk.');
    } finally {
      setLoading(false);
    }
  }

  const searchQuery = search.trim();

  useEffect(() => {
    let active = true;
    apiRequest<{ reservations: ReservationItem[] }>(
      `/inventory/reservations${searchQuery ? `?q=${encodeURIComponent(searchQuery)}` : ''}`
    )
      .then((data) => {
        if (active) setReservations(data.reservations);
      })
      .catch((err) => {
        if (active) onNotify('err', err instanceof Error ? err.message : 'Erreur de chargement Front Desk.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [bootstrap.hotelState.currentBusinessDate, bootstrap.organization?.activePropertyId, onNotify, searchQuery]);

  const bdate = bootstrap.hotelState.currentBusinessDate;
  const cleanVacantRooms = bootstrap.rooms.filter(
    (r) => r.foStatus === 'VACANT' && (r.hkStatus === 'CLEAN' || r.hkStatus === 'INSPECTED')
  );

  const arrivalsToday = reservations.filter(
    (r) => (r.status === 'CONFIRMED' || r.status === 'OPTION_HOLD') && r.arrivalDate <= bdate
  );
  const optionHolds = reservations.filter((r) => r.status === 'OPTION_HOLD');
  const inHouse = reservations.filter((r) => r.status === 'CHECKED_IN');

  async function handleCheckIn(res: ReservationItem, overridePin?: string) {
    const matchingRooms = cleanVacantRooms.filter((rm) => rm.roomTypeId === res.roomTypeId);
    const chosenRoomId = selectedRoomByRes[res.id] || res.roomId || matchingRooms[0]?.id;
    if (!chosenRoomId) {
      onNotify('err', 'Aucune chambre propre de cette catÃ©gorie. Mettez le client en file (Queue).');
      return;
    }
    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': makeIdempotencyKey(`ci-${res.id}`),
      };
      if (overridePin) headers['X-Manager-PIN'] = overridePin;

      const out = await apiRequest<{
        roomNumber: string;
        noPostFlag: boolean;
        checkInAlerts: Array<{ message: string }>;
      }>(`/reservations/${res.id}/check-in`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ roomId: chosenRoomId }),
      });
      setPinPromptRes(null);
      setManagerPin('');
      const alertSuffix = out.checkInAlerts.length
        ? ` Â· Alerte : ${out.checkInAlerts.map((a) => a.message).join(' / ')}`
        : '';
      const noPostSuffix = out.noPostFlag ? ' Â· No-Post activÃ© (espÃ¨ces sans acompte)' : '';
      onNotify('ok', `Check-in effectuÃ© en chambre ${out.roomNumber}${noPostSuffix}${alertSuffix}`);
      onRefresh();
      await loadReservations();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'GUEST_RESTRICTED') {
        setPinPromptRes({ res, roomId: chosenRoomId });
        onNotify('err', 'Client restreint : saisissez le PIN GÃ©rant pour autoriser le Check-in.');
        return;
      }
      onNotify('err', err instanceof Error ? err.message : 'Erreur Check-in.');
    }
  }

  async function handleQueue(res: ReservationItem) {
    try {
      await apiRequest(`/reservations/${res.id}/queue`, { method: 'POST', body: JSON.stringify({}) });
      onNotify('ok', `${res.guestName} placÃ© en file d'attente rÃ©ception.`);
      await loadReservations();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur mise en file.');
    }
  }

  async function handleReleaseExpiredHolds() {
    try {
      const out = await apiRequest<{ releasedCount: number }>('/reservations/option-holds/release-expired', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      onNotify('ok', `${out.releasedCount} option(s) expirÃ©e(s) libÃ©rÃ©e(s) dans l'inventaire.`);
      onRefresh();
      await loadReservations();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur libÃ©ration options.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <form
          className="flex items-center gap-2 flex-1 max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            void loadReservations();
          }}
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-3" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher par client, confirmation ou chambre..."
              className="w-full h-10 ps-9 pe-3 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] text-sm focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-700"
            />
          </div>
          <button
            type="submit"
            className="h-10 px-4 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-sm font-medium text-[var(--hc-text-2)] whitespace-nowrap"
          >
            Filtrer
          </button>
        </form>

        <div className="flex items-center gap-2">
          {user.role !== 'AUDITOR' && (
            <>
              <button
                type="button"
                onClick={() => setBreakfastOpen(true)}
                data-testid="breakfast-board-button"
                className="h-10 px-3 rounded-lg border text-xs font-medium whitespace-nowrap"
                style={{
                  background: 'var(--hc-bg-surface)',
                  borderColor: 'var(--hc-border-strong)',
                  color: 'var(--hc-text-1)',
                }}
              >
                Petit-déj
              </button>
              <ShiftLogbookDrawer
                rooms={bootstrap.rooms.map((r) => ({ id: r.id, roomNumber: r.roomNumber }))}
                canWrite={canWrite || user.role === 'HOUSEKEEPING'}
                onNotify={onNotify}
              />
            </>
          )}
          {canWrite && optionHolds.length > 0 && (
            <button
              type="button"
              onClick={() => void handleReleaseExpiredHolds()}
              className="h-10 px-3.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Clock className="w-3.5 h-3.5" />
              LibÃ©rer options expirÃ©es ({optionHolds.length})
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                void apiDownloadFile('/police/register.csv', `registre-police-24h-${bdate}.csv`)
                  .then(() => onNotify('ok', 'Registre de police 24h (CSV) tÃ©lÃ©chargÃ©.'))
                  .catch((err) =>
                    onNotify('err', err instanceof Error ? err.message : 'Erreur export registre police.')
                  );
              }}
              className="h-10 px-3.5 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-[var(--hc-text-1)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
              Registre Police 24h (CSV)
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => setShowWalkIn((v) => !v)}
              className="h-10 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" />
              {showWalkIn ? 'Fermer Walk-in' : 'Nouveau Walk-in (< 30s)'}
            </button>
          )}
        </div>
      </div>

      {pinPromptRes && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCheckIn(pinPromptRes.res, managerPin);
          }}
          className="p-4 rounded-xl border border-amber-300 bg-amber-50 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 text-xs text-amber-950 font-medium">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              DÃ©rogation PIN GÃ©rant requise pour le Check-in de {pinPromptRes.res.guestName} ({pinPromptRes.res.confirmationNo})
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="password"
              required
              value={managerPin}
              onChange={(e) => setManagerPin(e.target.value)}
              placeholder="PIN GÃ©rant"
              className="h-9 w-36 px-3 rounded-lg border border-amber-300 bg-[var(--hc-bg-surface)] text-xs font-mono-num"
            />
            <button type="submit" className="h-9 px-3 rounded-lg bg-amber-800 text-white text-xs font-medium">
              Autoriser Check-in
            </button>
            <button
              type="button"
              onClick={() => {
                setPinPromptRes(null);
                setManagerPin('');
              }}
              className="h-9 px-2.5 rounded-lg border border-amber-300 text-xs text-amber-900"
            >
              Annuler
            </button>
          </div>
        </form>
      )}

      {showWalkIn && canWrite && (
        <WalkInForm
          bootstrap={bootstrap}
          cleanVacantRooms={cleanVacantRooms}
          onNotify={onNotify}
          onCreated={() => {
            setShowWalkIn(false);
            onRefresh();
            void loadReservations();
          }}
        />
      )}

      <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--hc-border)] flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">ArrivÃ©es attendues du jour</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {arrivalsToday.length} dossier(s) Â· JournÃ©e comptable du <span className="font-mono-num">{bdate}</span>
            </p>
          </div>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-slate-500">Chargement des arrivÃ©es...</div>
        ) : arrivalsToday.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">Aucune arrivÃ©e en attente pour cette date.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[var(--hc-bg-canvas)] border-b border-[var(--hc-border)] text-xs text-[var(--hc-text-2)]">
                <tr>
                  <th className="text-start font-medium px-5 py-2.5">Client &amp; Dossier</th>
                  <th className="text-start font-medium px-4 py-2.5">SÃ©jour</th>
                  <th className="text-start font-medium px-4 py-2.5">CatÃ©gorie &amp; Paiement</th>
                  <th className="text-start font-medium px-4 py-2.5">Assignation chambre</th>
                  <th className="text-end font-medium px-5 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {arrivalsToday.map((res) => {
                  const eligibleRooms = cleanVacantRooms.filter((r) => r.roomTypeId === res.roomTypeId);
                  return (
                    <tr key={res.id} className="hover:bg-[var(--hc-bg-canvas)]/70">
                      <td className="px-5 py-3">
                        <div className="font-medium text-[var(--hc-text-1)]">{res.guestName}</div>
                        <div className="text-xs text-slate-500 font-mono-num">
                          {res.confirmationNo}
                          {res.status === 'OPTION_HOLD' ? ' Â· OPTION HOLD' : ''}
                          {res.companyName ? ` Â· ${res.companyName}` : ''}
                          {res.vipLevel !== 'NONE' ? ` Â· ${res.vipLevel}` : ''}
                          {res.queueEnteredAt ? ' Â· En file' : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono-num text-xs text-[var(--hc-text-2)]">
                        {res.arrivalDate} â†’ {res.departureDate}
                        {res.eta ? <div className="text-slate-500">ETA {res.eta}</div> : null}
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--hc-text-2)]">
                        <span className="font-medium">{res.roomTypeCode}</span> Â· {res.paymentMethod}
                      </td>
                      <td className="px-4 py-3">
                        {eligibleRooms.length > 0 ? (
                          <select
                            aria-label={`Chambre pour ${res.guestName}`}
                            value={selectedRoomByRes[res.id] ?? res.roomId ?? eligibleRooms[0].id}
                            onChange={(e) =>
                              setSelectedRoomByRes((prev) => ({ ...prev, [res.id]: Number(e.target.value) }))
                            }
                            className="h-8 px-2 rounded-md border border-[var(--hc-border-strong)] text-xs bg-[var(--hc-bg-surface)] font-mono-num"
                          >
                            {eligibleRooms.map((rm) => (
                              <option key={rm.id} value={rm.id}>
                                Ch. {rm.roomNumber} ({rm.hkStatus})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-xs text-amber-700 font-medium">Aucune chambre propre</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-end">
                        <div className="inline-flex items-center gap-2">
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => setPoliceResId(res.id)}
                              className="h-8 px-2.5 rounded-md border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-[var(--hc-text-1)] text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
                              Fiche police
                            </button>
                          )}
                          {canWrite && eligibleRooms.length > 0 && (
                            <button
                              type="button"
                              onClick={() => void handleCheckIn(res)}
                              className="h-8 px-3 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              Check-in
                            </button>
                          )}
                          {canWrite && eligibleRooms.length === 0 && !res.queueEnteredAt && (
                            <button
                              type="button"
                              onClick={() => void handleQueue(res)}
                              className="h-8 px-3 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-medium whitespace-nowrap"
                            >
                              Mettre en file
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl overflow-visible">
        <div className="px-5 py-4 border-b border-[var(--hc-border)]">
          <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">Clients en maison (In-House)</h2>
          <p className="text-xs text-slate-500 mt-0.5">{inHouse.length} chambre(s) occupÃ©e(s)</p>
        </div>

        {inHouse.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">Aucun client actuellement enregistrÃ© en maison.</div>
        ) : (
          <div className="overflow-x-visible">
            <table className="w-full text-sm">
              <thead className="bg-[var(--hc-bg-canvas)] border-b border-[var(--hc-border)] text-xs text-[var(--hc-text-2)]">
                <tr>
                  <th className="text-start font-medium px-5 py-2.5">Chambre</th>
                  <th className="text-start font-medium px-4 py-2.5">Client</th>
                  <th className="text-start font-medium px-4 py-2.5">DÃ©part</th>
                  <th className="text-end font-medium px-4 py-2.5">Solde folio</th>
                  <th className="text-end font-medium px-5 py-2.5">OpÃ©rations</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {inHouse.map((res) => (
                  <tr key={res.id} className="hover:bg-[var(--hc-bg-canvas)]/70">
                    <td className="px-5 py-3 font-mono-num font-semibold text-[var(--hc-text-1)]">
                      <span className="inline-flex items-center gap-1.5">
                        {res.roomNumber ?? 'â€”'}
                        {res.doNotMove && <Lock className="w-3.5 h-3.5 text-amber-700" aria-label="Do Not Move" />}
                      </span>
                      <span className="ms-2 text-xs font-normal text-slate-500">{res.roomTypeCode}</span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-[var(--hc-text-1)]">{res.guestName}</div>
                      <div className="text-xs text-slate-500">
                        <span className="font-mono-num">{res.confirmationNo}</span>
                        {res.companyName ? ` Â· ${res.companyName}` : ''}
                        {res.noPostFlag ? ' Â· No-Post actif' : ''}
                      </div>
                      <div className="mt-1">
                        <Foreign24hAlertBadge
                          reservationId={res.id}
                          status={res.status}
                          nationality={res.nationality}
                          checkedInAt={res.checkedInAt}
                          policeDeclaredAt={res.policeDeclaredAt}
                          canWrite={canWrite}
                          onDeclared={() => void loadReservations()}
                          onNotify={onNotify}
                        />
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono-num text-xs text-[var(--hc-text-2)]">{res.departureDate}</td>
                    <td className="px-4 py-3 text-end font-mono-num font-medium text-[var(--hc-text-1)]">
                      {formatDzd(res.folioBalanceMinor, bootstrap.hotelState.currencyCode)}
                    </td>
                    <td className="px-5 py-3 text-end">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenFolio(res.id)}
                          className="h-8 px-3 rounded-md border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-[var(--hc-text-1)] text-xs font-medium whitespace-nowrap"
                        >
                          Folio
                        </button>
                        <FrontDeskRowMenu
                          reservation={res}
                          businessDate={bdate}
                          canWrite={canWrite}
                          cleanVacantRooms={cleanVacantRooms}
                          onOpenFolio={onOpenFolio}
                          onOpenPolice={(id) => setPoliceResId(id)}
                          onRefresh={() => {
                            onRefresh();
                            void loadReservations();
                          }}
                          onNotify={onNotify}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {policeResId !== null && (
        <PoliceFormModal
          reservationId={policeResId}
          canWrite={canWrite}
          onClose={() => setPoliceResId(null)}
          onNotify={onNotify}
        />
      )}
      {breakfastOpen && (
        <BreakfastBoardModal onClose={() => setBreakfastOpen(false)} onNotify={onNotify} />
      )}
    </div>
  );
}
