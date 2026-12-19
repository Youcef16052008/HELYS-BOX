import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardList, Send, X } from 'lucide-react';
import { apiRequest } from './api';

interface LogbookEntry {
  id: number;
  shiftSlot: 'MORNING' | 'AFTERNOON' | 'NIGHT';
  category: 'GUEST_REQUEST' | 'PAYMENT' | 'MAINTENANCE' | 'VIP' | 'HANDOVER';
  roomNumber: string | null;
  priority: 'NORMAL' | 'URGENT';
  message: string;
  createdByName: string;
  createdAt: string;
  resolvedAt: string | null;
}

interface LogbookPayload {
  entries: LogbookEntry[];
  unresolvedCount: number;
  urgentCount: number;
  currentShift: 'MORNING' | 'AFTERNOON' | 'NIGHT';
  acks: Array<{ id: number; userName: string; shiftSlot: string; ackedAt: string }>;
}

interface RoomOption {
  id: number;
  roomNumber: string;
}

interface ShiftLogbookDrawerProps {
  rooms: readonly RoomOption[];
  canWrite: boolean;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

const SHIFT_LABEL: Record<string, string> = {
  MORNING: 'Matin (07h)',
  AFTERNOON: 'Après-midi (15h)',
  NIGHT: 'Nuit (23h)',
};

export function ShiftLogbookDrawer({ rooms, canWrite, onNotify }: ShiftLogbookDrawerProps) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<LogbookPayload | null>(null);
  const [message, setMessage] = useState('');
  const [roomId, setRoomId] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [category, setCategory] = useState<LogbookEntry['category']>('HANDOVER');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<LogbookPayload>('/operations/logbook');
      setData(res);
    } catch {
      // Silencieux si non autorisé (ex. AUDITOR)
    }
  }, []);

  useEffect(() => {
    let active = true;
    apiRequest<LogbookPayload>('/operations/logbook')
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {
        // Silencieux si non autorisé (ex. AUDITOR)
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!message.trim()) return;
    setBusy(true);
    try {
      await apiRequest('/operations/logbook', {
        method: 'POST',
        body: JSON.stringify({
          message: message.trim(),
          category,
          priority: urgent ? 'URGENT' : 'NORMAL',
          roomId: roomId ? Number(roomId) : null,
        }),
      });
      setMessage('');
      setUrgent(false);
      await load();
      onNotify('ok', 'Consigne ajoutée au journal de quart.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur création consigne.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResolve(id: number) {
    try {
      await apiRequest(`/operations/logbook/${id}/resolve`, { method: 'PATCH', body: JSON.stringify({}) });
      await load();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur résolution consigne.');
    }
  }

  async function handleAck() {
    setBusy(true);
    try {
      await apiRequest('/operations/logbook/ack', {
        method: 'POST',
        body: JSON.stringify({ shiftSlot: data?.currentShift }),
      });
      await load();
      onNotify('ok', 'Passation de quart accusée.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur accusé de réception.');
    } finally {
      setBusy(false);
    }
  }

  const unresolved = data?.unresolvedCount ?? 0;
  const urgentCnt = data?.urgentCount ?? 0;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void load();
        }}
        data-testid="shift-logbook-button"
        className="h-10 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
        style={{
          background: 'var(--hc-bg-surface)',
          borderColor: 'var(--hc-border-strong)',
          color: 'var(--hc-text-1)',
        }}
      >
        <ClipboardList className="w-3.5 h-3.5 text-[var(--hc-accent)]" aria-hidden="true" />
        <span>Logbook</span>
        {unresolved > 0 && (
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold font-mono-num ${
              urgentCnt > 0 ? 'bg-rose-500/20 text-rose-600' : 'bg-amber-500/20 text-amber-600'
            }`}
          >
            {unresolved}
          </span>
        )}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/40"
          role="dialog"
          aria-modal="true"
          data-testid="shift-logbook-drawer"
        >
          <div
            className="w-full max-w-md h-full border-s flex flex-col shadow-2xl"
            style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
          >
            <header
              className="px-4 py-3.5 border-b flex items-center justify-between gap-2"
              style={{ borderColor: 'var(--hc-border)' }}
            >
              <div>
                <h2 className="font-display text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
                  Passation de quart · {data ? SHIFT_LABEL[data.currentShift] : '—'}
                </h2>
                <p className="text-[11px]" style={{ color: 'var(--hc-text-2)' }}>
                  {unresolved} non résolue(s) · {urgentCnt} urgente(s)
                </p>
              </div>
              <button
                type="button"
                aria-label="Fermer le logbook"
                onClick={() => setOpen(false)}
                className="h-8 w-8 rounded-lg border inline-flex items-center justify-center"
                style={{ borderColor: 'var(--hc-border)', color: 'var(--hc-text-2)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </header>

            {canWrite && (
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className="p-3.5 border-b space-y-2"
                style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border)' }}
              >
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Consigne rapide de passation..."
                    className="flex-1 h-9 px-2.5 rounded-lg border text-xs"
                    style={{
                      background: 'var(--hc-bg-surface)',
                      borderColor: 'var(--hc-border-strong)',
                      color: 'var(--hc-text-1)',
                    }}
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-9 px-3 rounded-lg bg-teal-700 text-white text-xs font-medium inline-flex items-center gap-1"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as LogbookEntry['category'])}
                    className="h-7 px-2 rounded border"
                    style={{
                      background: 'var(--hc-bg-surface)',
                      borderColor: 'var(--hc-border-strong)',
                      color: 'var(--hc-text-1)',
                    }}
                  >
                    <option value="HANDOVER">Passation</option>
                    <option value="GUEST_REQUEST">Demande client</option>
                    <option value="MAINTENANCE">Maintenance</option>
                    <option value="VIP">VIP</option>
                    <option value="PAYMENT">Paiement</option>
                  </select>
                  <select
                    value={roomId}
                    onChange={(e) => setRoomId(e.target.value)}
                    className="h-7 px-2 rounded border"
                    style={{
                      background: 'var(--hc-bg-surface)',
                      borderColor: 'var(--hc-border-strong)',
                      color: 'var(--hc-text-1)',
                    }}
                  >
                    <option value="">Chambre (opt.)</option>
                    {rooms.map((rm) => (
                      <option key={rm.id} value={rm.id}>
                        Ch. {rm.roomNumber}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-1 cursor-pointer font-medium" style={{ color: 'var(--hc-text-1)' }}>
                    <input
                      type="checkbox"
                      checked={urgent}
                      onChange={(e) => setUrgent(e.target.checked)}
                    />
                    Urgent
                  </label>
                </div>
              </form>
            )}

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
              {(!data || data.entries.length === 0) && (
                <p className="text-xs text-center py-8" style={{ color: 'var(--hc-text-2)' }}>
                  Aucune consigne sur ce quart.
                </p>
              )}
              {data?.entries.map((entry) => (
                <div
                  key={entry.id}
                  className="p-2.5 rounded-lg border text-xs space-y-1"
                  style={{
                    background: 'var(--hc-bg-canvas)',
                    borderColor: entry.priority === 'URGENT' && !entry.resolvedAt ? '#e11d48' : 'var(--hc-border)',
                    opacity: entry.resolvedAt ? 0.65 : 1,
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-semibold" style={{ color: 'var(--hc-text-1)' }}>
                      {entry.priority === 'URGENT' && !entry.resolvedAt && (
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600" aria-hidden="true" />
                      )}
                      {entry.category}
                      {entry.roomNumber ? ` · Ch. ${entry.roomNumber}` : ''}
                    </span>
                    <span className="text-[10px] font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
                      {SHIFT_LABEL[entry.shiftSlot]}
                    </span>
                  </div>
                  <p style={{ color: 'var(--hc-text-1)' }}>{entry.message}</p>
                  <div className="flex items-center justify-between gap-2 pt-1 text-[10px]" style={{ color: 'var(--hc-text-2)' }}>
                    <span>Par {entry.createdByName}</span>
                    {!entry.resolvedAt && canWrite ? (
                      <button
                        type="button"
                        onClick={() => void handleResolve(entry.id)}
                        className="px-2 py-0.5 rounded border font-medium"
                        style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
                      >
                        Résoudre
                      </button>
                    ) : entry.resolvedAt ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600">
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" /> Résolue
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            {canWrite && (
              <footer className="p-3.5 border-t" style={{ borderColor: 'var(--hc-border)' }}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleAck()}
                  className="w-full h-9 rounded-lg bg-teal-700 text-white text-xs font-medium"
                >
                  Accuser réception du quart
                </button>
              </footer>
            )}
          </div>
        </div>
      )}
    </>
  );
}
