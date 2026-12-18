import { useState } from 'react';
import {
  ArrowRightLeft,
  CalendarDays,
  ChevronDown,
  FileText,
  Lock,
  Receipt,
  RotateCcw,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { apiRequest, makeIdempotencyKey } from './api';
import { StayDatesModal } from './StayDatesModal';

export interface RowMenuReservation {
  id: number;
  confirmationNo: string;
  status: string;
  arrivalDate: string;
  departureDate: string;
  roomId: number | null;
  roomNumber: string | null;
  guestName: string;
  doNotMove?: boolean;
}

interface CleanRoomOption {
  id: number;
  roomNumber: string;
  roomTypeCode: string;
}

interface FrontDeskRowMenuProps {
  reservation: RowMenuReservation;
  businessDate: string;
  canWrite: boolean;
  cleanVacantRooms: CleanRoomOption[];
  onOpenFolio: (reservationId: number) => void;
  onOpenPolice?: (reservationId: number) => void;
  onRefresh: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function FrontDeskRowMenu({
  reservation,
  businessDate,
  canWrite,
  cleanVacantRooms,
  onOpenFolio,
  onOpenPolice,
  onRefresh,
  onNotify,
}: FrontDeskRowMenuProps) {
  const [open, setOpen] = useState(false);
  const [datesModalOpen, setDatesModalOpen] = useState(false);
  const [mode, setMode] = useState<'menu' | 'move' | 'reverse'>('menu');
  const [targetRoomId, setTargetRoomId] = useState<number>(cleanVacantRooms[0]?.id ?? 0);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const isInHouse = reservation.status === 'CHECKED_IN';
  const canReverseCi = isInHouse && reservation.arrivalDate === businessDate;

  async function handleToggleDoNotMove() {
    setBusy(true);
    try {
      const next = !reservation.doNotMove;
      await apiRequest(`/reservations/${reservation.id}/do-not-move`, {
        method: 'PATCH',
        body: JSON.stringify({ doNotMove: next }),
      });
      onNotify(
        'ok',
        next
          ? `Chambre ${reservation.roomNumber ?? ''} verrouillÃ©e (Do Not Move activÃ©).`
          : `Verrou Do Not Move levÃ© pour ${reservation.confirmationNo}.`
      );
      setOpen(false);
      onRefresh();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur verrou Do Not Move.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitMove(e: React.FormEvent) {
    e.preventDefault();
    if (!targetRoomId) {
      onNotify('err', 'SÃ©lectionnez une chambre propre de destination.');
      return;
    }
    setBusy(true);
    try {
      const out = await apiRequest<{ toRoomNumber: string }>(`/reservations/${reservation.id}/room-move`, {
        method: 'POST',
        headers: { 'Idempotency-Key': makeIdempotencyKey(`move-${reservation.id}`) },
        body: JSON.stringify({
          toRoomId: targetRoomId,
          returnHkStatus: 'DIRTY',
          reason: reason.trim() || 'Changement de chambre Front Desk',
        }),
      });
      onNotify('ok', `${reservation.guestName} dÃ©placÃ© vers la chambre ${out.toRoomNumber}.`);
      setOpen(false);
      setMode('menu');
      setReason('');
      onRefresh();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur Room Move.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitReverseCi(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest(`/reservations/${reservation.id}/cancel-check-in`, {
        method: 'POST',
        headers: { 'Idempotency-Key': makeIdempotencyKey(`revci-${reservation.id}`) },
        body: JSON.stringify({
          returnHkStatus: 'CLEAN',
          reason: reason.trim() || 'Annulation Check-in Front Desk',
        }),
      });
      onNotify('ok', `Check-in annulÃ© pour ${reservation.confirmationNo}.`);
      setOpen(false);
      setMode('menu');
      setReason('');
      onRefresh();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Annulation Check-in refusÃ©e.');
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickInvoice() {
    setBusy(true);
    try {
      const folio = await apiRequest<{ windows: Array<{ id: number; windowNo: number; entries: unknown[] }> }>(
        `/folios/${reservation.id}`
      );
      const targetWin = folio.windows.find((w) => w.entries.length > 0) ?? folio.windows[0];
      if (!targetWin) {
        onNotify('err', 'Aucune fenÃªtre folio facturable.');
        return;
      }
      const inv = await apiRequest<{ id: number; invoiceNo: string }>('/invoices', {
        method: 'POST',
        headers: { 'Idempotency-Key': makeIdempotencyKey(`inv-${targetWin.id}`) },
        body: JSON.stringify({ folioWindowId: targetWin.id }),
      });
      onNotify('ok', `Document ${inv.invoiceNo} gÃ©nÃ©rÃ© Â· Ouvrez le folio pour le PDF.`);
      setOpen(false);
      onOpenFolio(reservation.id);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur gÃ©nÃ©ration document.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative inline-block text-start">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setMode('menu');
        }}
        className="h-8 px-3 rounded-md border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-[var(--hc-text-1)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
      >
        <span>I Want To...</span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
      </button>

      {open && (
        <div className="absolute end-0 mt-1.5 w-72 rounded-xl border border-[var(--hc-border)] bg-[var(--hc-bg-surface)] shadow-xl z-40 p-2 space-y-1">
          {mode === 'menu' && (
            <>
              <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Facturer &amp; Documents
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenFolio(reservation.id);
                }}
                className="w-full px-2.5 py-2 rounded-lg text-xs text-[var(--hc-text-1)] hover:bg-slate-100 flex items-center gap-2 text-start"
              >
                <Receipt className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span>Facturer Â· Ouvrir le folio (F1 / F2)</span>
              </button>
              {canWrite && isInHouse && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleQuickInvoice()}
                  className="w-full px-2.5 py-2 rounded-lg text-xs text-[var(--hc-text-1)] hover:bg-slate-100 flex items-center gap-2 text-start"
                >
                  <FileText className="w-3.5 h-3.5 text-[var(--hc-text-2)] shrink-0" />
                  <span>Documents Â· Ã‰mettre facture PDF</span>
                </button>
              )}
              {canWrite && onOpenPolice && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenPolice(reservation.id);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-xs text-[var(--hc-text-1)] hover:bg-slate-100 flex items-center gap-2 text-start"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span>Documents Â· Fiche de police 24h (PDF/CSV)</span>
                </button>
              )}

              {canWrite && isInHouse && (
                <>
                  <div className="my-1 border-t border-slate-100" />
                  <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Modifier le sÃ©jour
                  </div>
                  <button
                    type="button"
                    disabled={busy || reservation.doNotMove || cleanVacantRooms.length === 0}
                    onClick={() => {
                      setTargetRoomId(cleanVacantRooms[0]?.id ?? 0);
                      setMode('move');
                    }}
                    className="w-full px-2.5 py-2 rounded-lg text-xs text-[var(--hc-text-1)] hover:bg-slate-100 disabled:opacity-45 flex items-center gap-2 text-start"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5 text-[var(--hc-text-2)] shrink-0" />
                    <span>
                      {reservation.doNotMove
                        ? 'DÃ©loger bloquÃ© (Do Not Move)'
                        : 'DÃ©loger / Room Move'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setOpen(false);
                      setDatesModalOpen(true);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg text-xs text-[var(--hc-text-1)] hover:bg-slate-100 flex items-center gap-2 text-start"
                  >
                    <CalendarDays className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    <span>Modifier dates (Prolonger / DÃ©part anticipÃ©)</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleDoNotMove()}
                    className="w-full px-2.5 py-2 rounded-lg text-xs text-[var(--hc-text-1)] hover:bg-slate-100 flex items-center gap-2 text-start"
                  >
                    {reservation.doNotMove ? (
                      <Unlock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    )}
                    <span>
                      {reservation.doNotMove ? 'Lever verrou Do Not Move' : 'Verrouiller chambre (Do Not Move)'}
                    </span>
                  </button>
                  {canReverseCi && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setMode('reverse')}
                      className="w-full px-2.5 py-2 rounded-lg text-xs text-rose-700 hover:bg-rose-50 flex items-center gap-2 text-start"
                    >
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      <span>Annuler le Check-in (Reverse C/I)</span>
                    </button>
                  )}
                </>
              )}
            </>
          )}

          {mode === 'move' && (
            <form onSubmit={handleSubmitMove} className="p-1.5 space-y-2">
              <div className="text-xs font-semibold text-[var(--hc-text-1)]">Room Move Â· Ch. {reservation.roomNumber}</div>
              <select
                value={targetRoomId}
                onChange={(e) => setTargetRoomId(Number(e.target.value))}
                className="w-full h-8 px-2 rounded-md border border-[var(--hc-border-strong)] text-xs bg-[var(--hc-bg-surface)] font-mono-num"
              >
                {cleanVacantRooms.map((rm) => (
                  <option key={rm.id} value={rm.id}>
                    Ch. {rm.roomNumber} ({rm.roomTypeCode})
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Motif obligatoire (ex. bruit / upgrade)"
                className="w-full h-8 px-2 rounded-md border border-[var(--hc-border-strong)] text-xs"
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode('menu')}
                  className="h-7 px-2.5 rounded-md border border-[var(--hc-border)] text-xs text-[var(--hc-text-2)]"
                >
                  Retour
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-7 px-3 rounded-md bg-slate-900 text-white text-xs font-medium"
                >
                  DÃ©placer
                </button>
              </div>
            </form>
          )}

          {mode === 'reverse' && (
            <form onSubmit={handleSubmitReverseCi} className="p-1.5 space-y-2">
              <div className="text-xs font-semibold text-rose-800">Reverse Check-in Â· {reservation.confirmationNo}</div>
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Motif obligatoire (ex. erreur dossier)"
                className="w-full h-8 px-2 rounded-md border border-[var(--hc-border-strong)] text-xs"
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode('menu')}
                  className="h-7 px-2.5 rounded-md border border-[var(--hc-border)] text-xs text-[var(--hc-text-2)]"
                >
                  Retour
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-7 px-3 rounded-md bg-rose-700 text-white text-xs font-medium"
                >
                  Confirmer
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {datesModalOpen && (
        <StayDatesModal
          reservationId={reservation.id}
          confirmationNo={reservation.confirmationNo}
          guestName={reservation.guestName}
          arrivalDate={reservation.arrivalDate}
          currentDepartureDate={reservation.departureDate}
          businessDate={businessDate}
          onClose={() => setDatesModalOpen(false)}
          onUpdated={onRefresh}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
