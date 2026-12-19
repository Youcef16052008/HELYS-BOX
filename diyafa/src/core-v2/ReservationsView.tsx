import { useEffect, useState } from 'react';
import { CalendarPlus, ShieldCheck, XCircle } from 'lucide-react';
import { addDaysIso, apiRequest, formatDzd } from './api';
import type { AuthUser, BootstrapPayload } from './api';
import { PoliceFormModal } from './PoliceFormModal';
import { ProfileEditorModal } from './ProfileEditorModal';
import { RoomDiaryGrid } from './RoomDiaryGrid';
import { GroupsPanel } from './GroupsPanel';

interface AvailabilityRow {
  stayDate: string;
  roomTypeId: number;
  roomTypeCode: string;
  totalActiveRooms: number;
  oooRooms: number;
  sellableRooms: number;
  occupiedOrReservedRooms: number;
  availableRooms: number;
}

interface ReservationRow {
  id: number;
  confirmationNo: string;
  status: string;
  arrivalDate: string;
  departureDate: string;
  isDayUse: boolean;
  roomTypeCode: string;
  roomTypeId?: number;
  roomId?: number | null;
  roomNumber: string | null;
  guestName: string;
  companyName: string | null;
  estRoomTotalMinor: number;
}

interface ReservationsViewProps {
  user: AuthUser;
  bootstrap: BootstrapPayload;
  onRefresh: () => void;
  onOpenFolio: (reservationId: number) => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function ReservationsView({
  user,
  bootstrap,
  onRefresh,
  onOpenFolio,
  onNotify,
}: ReservationsViewProps) {
  const canWrite = user.role === 'ADMIN' || user.role === 'MANAGER' || user.role === 'RECEPTION';
  const bdate = bootstrap.hotelState.currentBusinessDate;
  const [availability, setAvailability] = useState<AvailabilityRow[]>([]);
  const [reservations, setReservations] = useState<ReservationRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [policeResId, setPoliceResId] = useState<number | null>(null);
  const [viewTab, setViewTab] = useState<'availability' | 'diary' | 'groups'>('availability');
  const [profileModalOpen, setProfileModalOpen] = useState(false);

  const individuals = bootstrap.profiles.filter((p) => p.profileType === 'INDIVIDUAL');
  const companies = bootstrap.profiles.filter((p) => p.profileType === 'COMPANY');

  const [guestProfileId, setGuestProfileId] = useState<number>(individuals[0]?.id ?? 1);
  const [companyProfileId, setCompanyProfileId] = useState<string>('');
  const [roomTypeId, setRoomTypeId] = useState<number>(bootstrap.roomTypes[0]?.id ?? 1);
  const [arrivalDate, setArrivalDate] = useState<string>(bdate);
  const [departureDate, setDepartureDate] = useState<string>(addDaysIso(bdate, 2));
  const [isDayUse, setIsDayUse] = useState(false);
  const [adults, setAdults] = useState(1);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'CARD' | 'BANK_TRANSFER' | 'DIRECT_BILL'>('CASH');

  async function loadData() {
    try {
      const endDate = addDaysIso(bdate, 4);
      const [avail, resv] = await Promise.all([
        apiRequest<{ availability: AvailabilityRow[] }>(
          `/inventory/availability?startDate=${bdate}&endDate=${endDate}`
        ),
        apiRequest<{ reservations: ReservationRow[] }>('/inventory/reservations'),
      ]);
      setAvailability(avail.availability);
      setReservations(resv.reservations);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur chargement disponibilitÃ©s.');
    }
  }

  const [prevBdate, setPrevBdate] = useState(bdate);
  if (bdate !== prevBdate) {
    setPrevBdate(bdate);
    setArrivalDate(bdate);
    setDepartureDate(addDaysIso(bdate, 2));
  }

  useEffect(() => {
    let active = true;
    const endDate = addDaysIso(bdate, 4);
    Promise.all([
      apiRequest<{ availability: AvailabilityRow[] }>(
        `/inventory/availability?startDate=${bdate}&endDate=${endDate}`
      ),
      apiRequest<{ reservations: ReservationRow[] }>('/inventory/reservations'),
    ])
      .then(([avail, resv]) => {
        if (!active) return;
        setAvailability(avail.availability);
        setReservations(resv.reservations);
      })
      .catch((err) => {
        if (active) onNotify('err', err instanceof Error ? err.message : 'Erreur chargement disponibilités.');
      });
    return () => {
      active = false;
    };
  }, [bdate, bootstrap.organization?.activePropertyId, onNotify]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await apiRequest<{ confirmationNo: string }>('/inventory/reservations', {
        method: 'POST',
        body: JSON.stringify({
          guestProfileId,
          companyProfileId: companyProfileId ? Number(companyProfileId) : null,
          arrivalDate,
          departureDate: isDayUse ? arrivalDate : departureDate,
          isDayUse,
          adults,
          roomTypeId,
          ratePlanId: bootstrap.ratePlans[0]?.id ?? 1,
          paymentMethod,
        }),
      });
      onNotify('ok', `RÃ©servation ${created.confirmationNo} enregistrÃ©e.`);
      onRefresh();
      await loadData();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur crÃ©ation rÃ©servation.');
    }
  }

  async function handleCancel(id: number, confirmationNo: string) {
    try {
      await apiRequest(`/inventory/reservations/${id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Annulation demandÃ©e par le client' }),
      });
      onNotify('ok', `RÃ©servation ${confirmationNo} annulÃ©e et inventaire libÃ©rÃ©.`);
      onRefresh();
      await loadData();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur annulation.');
    }
  }

  const dates = [...new Set(availability.map((a) => a.stayDate))].sort();
  const visibleReservations =
    statusFilter === 'ALL' ? reservations : reservations.filter((r) => r.status === statusFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border p-0.5 text-xs font-medium" style={{ borderColor: 'var(--hc-border)', background: 'var(--hc-bg-surface)' }}>
          <button
            type="button"
            onClick={() => setViewTab('availability')}
            className={`px-3 py-1.5 rounded-md ${viewTab === 'availability' ? 'bg-teal-700 text-white' : ''}`}
          >
            DisponibilitÃ©s (J Ã  J+4)
          </button>
          <button
            type="button"
            onClick={() => setViewTab('diary')}
            className={`px-3 py-1.5 rounded-md ${viewTab === 'diary' ? 'bg-teal-700 text-white' : ''}`}
          >
            Planning Chambres (7 jours)
          </button>
          <button
            type="button"
            onClick={() => setViewTab('groups')}
            className={`px-3 py-1.5 rounded-md ${viewTab === 'groups' ? 'bg-teal-700 text-white' : ''}`}
          >
            Groupes &amp; Familles
          </button>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setProfileModalOpen(true)}
            className="h-8 px-3 rounded-lg border text-xs font-medium"
            style={{ borderColor: 'var(--hc-border-strong)', background: 'var(--hc-bg-surface)', color: 'var(--hc-text-1)' }}
          >
            Profils Client / SociÃ©tÃ©
          </button>
        )}
      </div>

      {viewTab === 'groups' ? (
        <GroupsPanel bootstrap={bootstrap} canWrite={canWrite} onNotify={onNotify} />
      ) : viewTab === 'diary' ? (
        <RoomDiaryGrid
          businessDate={bdate}
          rooms={bootstrap.rooms}
          reservations={reservations.map((r) => {
            const matchedRoom = r.roomNumber ? bootstrap.rooms.find((rm) => rm.roomNumber === r.roomNumber) : undefined;
            return {
              id: r.id,
              confirmationNo: r.confirmationNo,
              status: r.status,
              guestName: r.guestName,
              arrivalDate: r.arrivalDate,
              departureDate: r.departureDate,
              roomId: r.roomId ?? matchedRoom?.id ?? null,
              roomTypeId: r.roomTypeId ?? matchedRoom?.roomTypeId ?? (bootstrap.roomTypes[0]?.id ?? 1),
            };
          })}
          onSelectEmptyCell={(rtId, day) => {
            setRoomTypeId(rtId);
            setArrivalDate(day);
            setDepartureDate(addDaysIso(day, 1));
            setViewTab('availability');
          }}
          onOpenFolio={onOpenFolio}
        />
      ) : (
      <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--hc-border)]">
          <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">
            DisponibilitÃ©s nuit par nuit (J Ã  J+4)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Chambres disponibles nettes aprÃ¨s dÃ©duction des blocages OOO et rÃ©servations actives
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[var(--hc-bg-canvas)] border-b border-[var(--hc-border)] text-xs text-[var(--hc-text-2)]">
              <tr>
                <th className="text-left font-medium px-5 py-2.5">Type de chambre</th>
                <th className="text-right font-medium px-4 py-2.5">Tarif de base</th>
                {dates.map((d) => (
                  <th key={d} className="text-right font-medium px-4 py-2.5 font-mono-num">
                    {d.slice(5)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bootstrap.roomTypes.map((rt) => (
                <tr key={rt.id}>
                  <td className="px-5 py-3">
                    <span className="font-medium text-[var(--hc-text-1)]">{rt.name}</span>
                    <span className="ml-2 text-xs text-slate-500 font-mono-num">{rt.code}</span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-xs text-[var(--hc-text-2)]">
                    {formatDzd(rt.baseRateMinor, bootstrap.hotelState.currencyCode)}
                  </td>
                  {dates.map((d) => {
                    const cell = availability.find((a) => a.roomTypeId === rt.id && a.stayDate === d);
                    const avail = cell?.availableRooms ?? 0;
                    return (
                      <td key={d} className="px-4 py-3 text-right font-mono-num">
                        <span
                          className={`font-semibold ${
                            avail === 0
                              ? 'text-rose-700'
                              : avail <= 1
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {avail}
                        </span>
                        <span className="text-xs text-slate-400">/{cell?.sellableRooms ?? 0}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      )}

      {canWrite && (
        <form
          onSubmit={handleCreate}
          className="p-5 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">Nouvelle rÃ©servation</h2>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--hc-text-2)] cursor-pointer">
              <input
                type="checkbox"
                checked={isDayUse}
                onChange={(e) => setIsDayUse(e.target.checked)}
                className="rounded border-[var(--hc-border-strong)] text-teal-700 focus:ring-teal-600"
              />
              Day-Use (mÃªme journÃ©e)
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Client</label>
              <select
                value={guestProfileId}
                onChange={(e) => setGuestProfileId(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)]"
              >
                {individuals.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.firstName ? `${p.firstName} ${p.lastName}` : p.lastName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">SociÃ©tÃ© (Direct Bill)</label>
              <select
                value={companyProfileId}
                onChange={(e) => setCompanyProfileId(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)]"
              >
                <option value="">Aucune</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.lastName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">CatÃ©gorie</label>
              <select
                value={roomTypeId}
                onChange={(e) => setRoomTypeId(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)]"
              >
                {bootstrap.roomTypes.map((rt) => (
                  <option key={rt.id} value={rt.id}>
                    {rt.code} Â· {rt.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">ArrivÃ©e</label>
              <input
                type="date"
                value={arrivalDate}
                onChange={(e) => setArrivalDate(e.target.value)}
                required
                className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">DÃ©part</label>
              <input
                type="date"
                disabled={isDayUse}
                value={isDayUse ? arrivalDate : departureDate}
                onChange={(e) => setDepartureDate(e.target.value)}
                required
                className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Adultes</label>
              <input
                type="number"
                min={1}
                max={4}
                value={adults}
                onChange={(e) => setAdults(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">Mode de rÃ¨glement</label>
              <select
                value={paymentMethod}
                onChange={(e) =>
                  setPaymentMethod(e.target.value as 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'DIRECT_BILL')
                }
                className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)]"
              >
                <option value="CASH">EspÃ¨ces</option>
                <option value="CARD">Carte CIB / Edahabia</option>
                <option value="BANK_TRANSFER">Virement bancaire</option>
                <option value="DIRECT_BILL">Facturation sociÃ©tÃ© (Direct Bill)</option>
              </select>
            </div>

            <div className="md:col-span-3 flex justify-end">
              <button
                type="submit"
                className="h-9 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
              >
                <CalendarPlus className="w-4 h-4" />
                Enregistrer la rÃ©servation
              </button>
            </div>
          </div>
        </form>
      )}

      <section className="bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--hc-border)] flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-[var(--hc-text-1)]">Carnet des rÃ©servations</h2>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {['ALL', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'NO_SHOW', 'CANCELLED'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-[var(--hc-bg-surface)] text-[var(--hc-text-1)] shadow-xs'
                    : 'text-[var(--hc-text-2)] hover:text-[var(--hc-text-1)]'
                }`}
              >
                {st === 'ALL' ? 'Toutes' : st}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[var(--hc-bg-canvas)] border-b border-[var(--hc-border)] text-xs text-[var(--hc-text-2)]">
              <tr>
                <th className="text-left font-medium px-5 py-2.5">Dossier</th>
                <th className="text-left font-medium px-4 py-2.5">Client</th>
                <th className="text-left font-medium px-4 py-2.5">Dates</th>
                <th className="text-left font-medium px-4 py-2.5">Statut</th>
                <th className="text-right font-medium px-4 py-2.5">HÃ©bergement estimÃ©</th>
                <th className="text-right font-medium px-5 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleReservations.map((r) => (
                <tr key={r.id} className="hover:bg-[var(--hc-bg-canvas)]/70">
                  <td className="px-5 py-3 font-mono-num text-xs font-medium text-[var(--hc-text-1)]">
                    {r.confirmationNo}
                    {r.roomNumber ? <span className="text-slate-500"> Â· Ch. {r.roomNumber}</span> : null}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-medium text-[var(--hc-text-1)]">{r.guestName}</span>
                    {r.companyName ? <span className="text-xs text-slate-500"> Â· {r.companyName}</span> : null}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-xs text-[var(--hc-text-2)]">
                    {r.arrivalDate} â†’ {r.departureDate}
                    {r.isDayUse ? ' Â· Day-Use' : ''}
                  </td>
                  <td className="px-4 py-3 text-xs font-medium text-[var(--hc-text-2)]">{r.status}</td>
                  <td className="px-4 py-3 text-right font-mono-num text-xs text-[var(--hc-text-1)]">
                    {formatDzd(r.estRoomTotalMinor, bootstrap.hotelState.currencyCode)}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      {canWrite && r.status !== 'CANCELLED' && (
                        <button
                          type="button"
                          onClick={() => setPoliceResId(r.id)}
                          className="h-7 px-2.5 rounded-md border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-xs font-medium text-[var(--hc-text-2)] inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
                          Fiche police
                        </button>
                      )}
                      {(r.status === 'CONFIRMED' || r.status === 'CHECKED_IN' || r.status === 'CHECKED_OUT') && (
                        <button
                          type="button"
                          onClick={() => onOpenFolio(r.id)}
                          className="h-7 px-2.5 rounded-md border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-xs font-medium text-[var(--hc-text-2)] whitespace-nowrap"
                        >
                          {r.status === 'CONFIRMED' ? 'Folio / Acompte' : 'Ouvrir folio'}
                        </button>
                      )}
                      {canWrite && r.status === 'CONFIRMED' && (
                        <button
                          type="button"
                          onClick={() => void handleCancel(r.id, r.confirmationNo)}
                          className="h-7 px-2.5 rounded-md border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Annuler
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {policeResId !== null && (
        <PoliceFormModal
          reservationId={policeResId}
          canWrite={canWrite}
          onClose={() => setPoliceResId(null)}
          onNotify={onNotify}
        />
      )}

      {profileModalOpen && (
        <ProfileEditorModal
          profiles={bootstrap.profiles}
          userRole={user.role}
          onClose={() => setProfileModalOpen(false)}
          onSaved={onRefresh}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
