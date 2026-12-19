import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Coffee, AlertTriangle, X } from 'lucide-react';
import { apiRequest } from './api';

interface BreakfastRow {
  reservationId: number;
  roomNumber: string;
  guestName: string;
  mealPlanCode: string;
  breakfastIncluded: boolean;
  paxAllowed: number;
  paxServed: number;
  servedAt: string | null;
}

interface BreakfastBoardModalProps {
  onClose: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function BreakfastBoardModal({ onClose, onNotify }: BreakfastBoardModalProps) {
  const [rows, setRows] = useState<BreakfastRow[]>([]);
  const [businessDate, setBusinessDate] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ businessDate: string; rows: BreakfastRow[] }>(
        '/operations/breakfast-board'
      );
      setBusinessDate(res.businessDate);
      setRows(res.rows);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur chargement pointage petit-déjeuner.');
    }
  }, [onNotify]);

  useEffect(() => {
    let active = true;
    apiRequest<{ businessDate: string; rows: BreakfastRow[] }>('/operations/breakfast-board')
      .then((res) => {
        if (!active) return;
        setBusinessDate(res.businessDate);
        setRows(res.rows);
      })
      .catch((err) => {
        if (!active) return;
        onNotify('err', err instanceof Error ? err.message : 'Erreur chargement pointage petit-déjeuner.');
      });
    return () => {
      active = false;
    };
  }, [onNotify]);

  async function handleCheckIn(row: BreakfastRow) {
    setBusyId(row.reservationId);
    try {
      await apiRequest(`/operations/breakfast-board/${row.reservationId}/checkin`, {
        method: 'POST',
        body: JSON.stringify({ paxServed: row.paxAllowed || 1 }),
      });
      await load();
      onNotify(
        'ok',
        row.breakfastIncluded
          ? `Petit-déjeuner pointé : Ch. ${row.roomNumber}.`
          : `Ch. ${row.roomNumber} pointée EN EXTRA (formule ${row.mealPlanCode}).`
      );
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur pointage petit-déjeuner.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
      role="dialog"
      aria-modal="true"
      data-testid="breakfast-board-modal"
    >
      <div
        className="w-full max-w-2xl max-h-[85vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <header
          className="px-5 py-4 border-b flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--hc-border)' }}
        >
          <div className="flex items-center gap-2">
            <Coffee className="w-4 h-4 text-[var(--hc-accent)]" aria-hidden="true" />
            <div>
              <h2 className="font-display text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
                Pointage petit-déjeuner ({businessDate || '—'})
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--hc-text-2)' }}>
                Vue restauration 100 % opérationnelle (aucune donnée financière).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="h-8 w-8 rounded-lg border inline-flex items-center justify-center"
            style={{ borderColor: 'var(--hc-border)', color: 'var(--hc-text-2)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-4 overflow-y-auto space-y-2">
          {rows.length === 0 ? (
            <p className="text-xs text-center py-8" style={{ color: 'var(--hc-text-2)' }}>
              Aucune chambre en maison actuellement.
            </p>
          ) : (
            rows.map((row) => (
              <div
                key={row.reservationId}
                className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border text-xs"
                style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border)' }}
              >
                <div>
                  <div className="font-semibold" style={{ color: 'var(--hc-text-1)' }}>
                    Ch. {row.roomNumber} · {row.guestName}
                  </div>
                  <div className="text-[11px] mt-0.5 flex items-center gap-2" style={{ color: 'var(--hc-text-2)' }}>
                    <span className="font-mono-num font-semibold">{row.mealPlanCode}</span>
                    <span>
                      {row.breakfastIncluded
                        ? `Inclus (${row.paxAllowed} pax)`
                        : 'Non inclus — EXTRA'}
                    </span>
                    {!row.breakfastIncluded && (
                      <span className="inline-flex items-center gap-1 text-amber-600 font-semibold">
                        <AlertTriangle className="w-3 h-3" aria-hidden="true" /> Extra
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {row.paxServed > 0 ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-600">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Servi ({row.paxServed})
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busyId === row.reservationId}
                      onClick={() => void handleCheckIn(row)}
                      className="h-8 px-3 rounded-lg bg-teal-700 text-white text-xs font-medium"
                    >
                      {busyId === row.reservationId ? '...' : 'Pointer 1 tap'}
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
