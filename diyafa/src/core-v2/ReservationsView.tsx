import { useEffect, useState } from 'react';
import { CalendarPlus, ShieldCheck, XCircle } from 'lucide-react';
import { addDaysIso, apiRequest, formatDzd } from './api';
import type { AuthUser, BootstrapPayload } from './api';
import { PoliceFormModal } from './PoliceFormModal';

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
      onNotify('err', err instanceof Error ? err.message : 'Erreur chargement disponibilités.');
    }
  }

  useEffect(() => {
    setArrivalDate(bdate);
    setDepartureDate(addDaysIso(bdate, 2));
    void loadData();
  }, [bdate, bootstrap.organization?.activePropertyId]);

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
      onNotify('ok', `Réservation ${created.confirmationNo} enregistrée.`);
      onRefresh();
      await loadData();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur création réservation.');
    }
  }

  async function handleCancel(id: number, confirmationNo: string) {
    try {
      await apiRequest(`/inventory/reservations/${id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Annulation demandée par le client' }),
      });
      onNotify('ok', `Réservation ${confirmationNo} annulée et inventaire libéré.`);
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
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Disponibilités nuit par nuit (J à J+4)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Chambres disponibles nettes après déduction des blocages OOO et réservations actives
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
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
                    <span className="font-medium text-slate-900">{rt.name}</span>
                    <span className="ml-2 text-xs text-slate-500 font-mono-num">{rt.code}</span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-xs text-slate-700">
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

      {canWrite && (
        <form
          onSubmit={handleCreate}
          className="p-5 bg-white border border-slate-200 rounded-xl space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900">Nouvelle réservation</h2>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isDayUse}
                onChange={(e) => setIsDayUse(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              Day-Use (même journée)
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Client</label>
              <select
                value={guestProfileId}
                onChange={(e) => setGuestProfileId(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {individuals.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.firstName ? `${p.firstName} ${p.lastName}` : p.lastName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Société (Direct Bill)</label>
              <select
                value={companyProfileId}
                onChange={(e) => setCompanyProfileId(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Catégorie</label>
              <select
                value={roomTypeId}
                onChange={(e) => setRoomTypeId(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {bootstrap.roomTypes.map((rt) => (
                  <option key={rt.id} value={rt.id}>
                    {rt.code} · {rt.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Arrivée</label>
              <input
                type="date"
                value={arrivalDate}
                onChange={(e) => setArrivalDate(e.target.value)}
                required
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Départ</label>
              <input
                type="date"
                disabled={isDayUse}
                value={isDayUse ? arrivalDate : departureDate}
                onChange={(e) => setDepartureDate(e.target.value)}
                required
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm font-mono-num disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Adultes</label>
              <input
                type="number"
                min={1}
                max={4}
                value={adults}
                onChange={(e) => setAdults(Number(e.target.value))}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm font-mono-num"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Mode de règlement</label>
              <select
                value={paymentMethod}
                onChange={(e) =>
                  setPaymentMethod(e.target.value as 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'DIRECT_BILL')
                }
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
              >
                <option value="CASH">Espèces</option>
                <option value="CARD">Carte CIB / Edahabia</option>
                <option value="BANK_TRANSFER">Virement bancaire</option>
                <option value="DIRECT_BILL">Facturation société (Direct Bill)</option>
              </select>
            </div>

            <div className="md:col-span-3 flex justify-end">
              <button
                type="submit"
                className="h-9 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
              >
                <CalendarPlus className="w-4 h-4" />
                Enregistrer la réservation
              </button>
            </div>
          </div>
        </form>
      )}

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-slate-900">Carnet des réservations</h2>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {['ALL', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'NO_SHOW', 'CANCELLED'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'ALL' ? 'Toutes' : st}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="text-left font-medium px-5 py-2.5">Dossier</th>
                <th className="text-left font-medium px-4 py-2.5">Client</th>
                <th className="text-left font-medium px-4 py-2.5">Dates</th>
                <th className="text-left font-medium px-4 py-2.5">Statut</th>
                <th className="text-right font-medium px-4 py-2.5">Hébergement estimé</th>
                <th className="text-right font-medium px-5 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleReservations.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-mono-num text-xs font-medium text-slate-900">
                    {r.confirmationNo}
                    {r.roomNumber ? <span className="text-slate-500"> · Ch. {r.roomNumber}</span> : null}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-medium text-slate-900">{r.guestName}</span>
                    {r.companyName ? <span className="text-xs text-slate-500"> · {r.companyName}</span> : null}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-xs text-slate-700">
                    {r.arrivalDate} → {r.departureDate}
                    {r.isDayUse ? ' · Day-Use' : ''}
                  </td>
                  <td className="px-4 py-3 text-xs font-medium text-slate-700">{r.status}</td>
                  <td className="px-4 py-3 text-right font-mono-num text-xs text-slate-800">
                    {formatDzd(r.estRoomTotalMinor, bootstrap.hotelState.currencyCode)}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      {canWrite && r.status !== 'CANCELLED' && (
                        <button
                          type="button"
                          onClick={() => setPoliceResId(r.id)}
                          className="h-7 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
                          Fiche police
                        </button>
                      )}
                      {(r.status === 'CONFIRMED' || r.status === 'CHECKED_IN' || r.status === 'CHECKED_OUT') && (
                        <button
                          type="button"
                          onClick={() => onOpenFolio(r.id)}
                          className="h-7 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap"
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
    </div>
  );
}
