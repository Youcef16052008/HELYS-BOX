import { useState } from 'react';
import { ArrowLeftRight, Split } from 'lucide-react';
import { apiRequest, formatDzd, makeIdempotencyKey } from './api';

interface TransferableEntry {
  readonly id: number;
  readonly windowNo: 1 | 2;
  readonly transactionLabel: string;
  readonly entryType: string;
  readonly amountMinor: number;
}

interface ChargeCodeOption {
  readonly id: number;
  readonly code: string;
  readonly label: string;
}

interface FolioRoutingPanelProps {
  reservationId: number;
  hasWindow2: boolean;
  currencyCode: string;
  chargeCodes: ChargeCodeOption[];
  entries: TransferableEntry[];
  onDone: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function FolioRoutingPanel({
  reservationId,
  hasWindow2,
  currencyCode,
  chargeCodes,
  entries,
  onDone,
  onNotify,
}: FolioRoutingPanelProps) {
  const transferable = entries.filter((e) => e.entryType === 'POSTING' && e.amountMinor > 0);
  const [selectedEntryId, setSelectedEntryId] = useState<number>(transferable[0]?.id ?? 0);
  const [routeCodeId, setRouteCodeId] = useState<number>(chargeCodes[0]?.id ?? 0);
  const [busy, setBusy] = useState(false);

  if (!hasWindow2) return null;

  const activeEntry = transferable.find((e) => e.id === selectedEntryId) ?? transferable[0];
  const targetWindowNo: 1 | 2 = activeEntry?.windowNo === 1 ? 2 : 1;

  async function handleTransferEntry() {
    if (!activeEntry) {
      onNotify('err', 'Aucune prestation transfÃ©rable.');
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/entries/${activeEntry.id}/transfer-window`, {
        method: 'POST',
        headers: { 'Idempotency-Key': makeIdempotencyKey(`xfer-${activeEntry.id}`) },
        body: JSON.stringify({ targetWindowNo }),
      });
      onNotify('ok', `Ã‰criture #${activeEntry.id} transfÃ©rÃ©e vers la FenÃªtre ${targetWindowNo}.`);
      onDone();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur transfert fenÃªtre.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddRoutingRule() {
    if (!routeCodeId) return;
    setBusy(true);
    try {
      await apiRequest(`/reservations/${reservationId}/routing`, {
        method: 'POST',
        body: JSON.stringify({ transactionCodeId: routeCodeId, targetWindowNo: 2 }),
      });
      onNotify('ok', 'RÃ¨gle de routage vers FenÃªtre 2 (SociÃ©tÃ©) enregistrÃ©e.');
      onDone();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur routage FenÃªtre 2.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="p-4 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl space-y-3">
      <div className="flex items-center gap-2">
        <Split className="w-4 h-4 text-teal-700" />
        <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)]">
          Routage & Transfert FenÃªtre 1 (Client) â†” FenÃªtre 2 (SociÃ©tÃ©)
        </h3>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="flex items-center gap-2">
          <select
            value={activeEntry?.id ?? ''}
            onChange={(e) => setSelectedEntryId(Number(e.target.value))}
            className="flex-1 h-9 px-2 rounded-lg border border-[var(--hc-border-strong)] text-xs bg-[var(--hc-bg-surface)] min-w-0"
          >
            {transferable.length === 0 ? (
              <option value="">Aucune prestation Ã  transfÃ©rer</option>
            ) : (
              transferable.map((e) => (
                <option key={e.id} value={e.id}>
                  F{e.windowNo} Â· {e.transactionLabel} ({formatDzd(e.amountMinor, currencyCode)})
                </option>
              ))
            )}
          </select>
          <button
            type="button"
            disabled={busy || !activeEntry}
            onClick={() => void handleTransferEntry()}
            className="h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-45 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            Vers F{targetWindowNo}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={routeCodeId}
            onChange={(e) => setRouteCodeId(Number(e.target.value))}
            className="flex-1 h-9 px-2 rounded-lg border border-[var(--hc-border-strong)] text-xs bg-[var(--hc-bg-surface)] min-w-0"
          >
            {chargeCodes.map((c) => (
              <option key={c.id} value={c.id}>
                Router {c.code} Â· {c.label} â†’ F2
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || !routeCodeId}
            onClick={() => void handleAddRoutingRule()}
            className="h-9 px-3 rounded-lg border border-[var(--hc-border-strong)] bg-[var(--hc-bg-surface)] hover:bg-[var(--hc-bg-canvas)] text-xs font-medium text-[var(--hc-text-1)] whitespace-nowrap"
          >
            Activer routage F2
          </button>
        </div>
      </div>
    </section>
  );
}
