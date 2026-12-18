import { useState } from 'react';
import { CalendarDays, X } from 'lucide-react';
import { apiRequest, makeIdempotencyKey } from './api';

interface StayDatesModalProps {
  reservationId: number;
  confirmationNo: string;
  guestName: string;
  arrivalDate: string;
  currentDepartureDate: string;
  businessDate: string;
  onClose: () => void;
  onUpdated: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function StayDatesModal({
  reservationId,
  confirmationNo,
  guestName,
  arrivalDate,
  currentDepartureDate,
  businessDate,
  onClose,
  onUpdated,
  onNotify,
}: StayDatesModalProps) {
  const [newDepartureDate, setNewDepartureDate] = useState(currentDepartureDate);
  const [reasonCode, setReasonCode] = useState('');
  const [busy, setBusy] = useState(false);

  const isExtension = newDepartureDate > currentDepartureDate;
  const isEarly = newDepartureDate < currentDepartureDate;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!newDepartureDate || newDepartureDate === currentDepartureDate) {
      onNotify('err', 'Choisissez une nouvelle date de dÃ©part diffÃ©rente.');
      return;
    }
    setBusy(true);
    try {
      const out = await apiRequest<{
        action: 'STAY_EXTENDED' | 'EARLY_DEPARTURE';
        addedNightsCount: number;
        cancelledNightsCount: number;
      }>(`/inventory/reservations/${reservationId}/dates`, {
        method: 'PATCH',
        headers: { 'Idempotency-Key': makeIdempotencyKey(`stay-dates-${reservationId}`) },
        body: JSON.stringify({
          newDepartureDate,
          reasonCode: reasonCode.trim() || undefined,
        }),
      });
      const label =
        out.action === 'STAY_EXTENDED'
          ? `SÃ©jour prolongÃ© (+${out.addedNightsCount} nuit(s)) jusqu'au ${newDepartureDate}.`
          : `DÃ©part anticipÃ© enregistrÃ© (${out.cancelledNightsCount} nuit(s) future(s) libÃ©rÃ©e(s)).`;
      onNotify('ok', `${confirmationNo} Â· ${label}`);
      onUpdated();
      onClose();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur modification des dates.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-[var(--hc-border)] bg-[var(--hc-bg-surface)] shadow-xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-teal-700" />
            <div>
              <h3 className="text-sm font-semibold text-[var(--hc-text-1)]">
                Modifier dates Â· {confirmationNo}
              </h3>
              <p className="text-xs text-slate-500">
                {guestName} Â· ArrivÃ©e {arrivalDate} Â· DÃ©part actuel {currentDepartureDate}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-[var(--hc-text-2)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
              Nouvelle date de dÃ©part
            </label>
            <input
              type="date"
              required
              min={businessDate > arrivalDate ? businessDate : arrivalDate}
              value={newDepartureDate}
              onChange={(e) => setNewDepartureDate(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num"
            />
            {isExtension && (
              <p className="text-[11px] text-teal-700 mt-1">
                Prolongation : vÃ©rification disponibilitÃ© + OOO sur la chambre assignÃ©e.
              </p>
            )}
            {isEarly && (
              <p className="text-[11px] text-amber-700 mt-1">
                DÃ©part anticipÃ© : seules les nuits futures non auditÃ©es seront libÃ©rÃ©es.
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--hc-text-2)] mb-1">
              Motif (optionnel)
            </label>
            <input
              type="text"
              value={reasonCode}
              onChange={(e) => setReasonCode(e.target.value)}
              placeholder="ex. Prolongation client / DÃ©part matinal"
              className="w-full h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] text-sm"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3 rounded-lg border border-[var(--hc-border)] text-xs font-medium text-[var(--hc-text-2)]"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={busy || newDepartureDate === currentDepartureDate}
              className="h-9 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-medium"
            >
              {busy ? 'Enregistrement...' : 'Confirmer les dates'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
