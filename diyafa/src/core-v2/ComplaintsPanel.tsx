import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileDown, Plus } from 'lucide-react';
import { apiDownloadFile, apiRequest } from './api';

interface ComplaintItem {
  id: number;
  complaintNo: string;
  businessDate: string;
  guestName: string;
  roomNumber: string | null;
  category: string;
  severity: 'LOW' | 'MEDIUM' | 'CRITICAL';
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
  description: string;
  resolutionNote: string | null;
}

interface ComplaintsPanelProps {
  businessDate: string;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function ComplaintsPanel({ businessDate, onNotify }: ComplaintsPanelProps) {
  const [month, setMonth] = useState(businessDate.slice(0, 7));
  const [items, setItems] = useState<ComplaintItem[]>([]);
  const [guestName, setGuestName] = useState('');
  const [category, setCategory] = useState('CLEANLINESS');
  const [severity, setSeverity] = useState<'LOW' | 'MEDIUM' | 'CRITICAL'>('MEDIUM');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ complaints: ComplaintItem[] }>(
        `/operations/complaints?month=${month}`
      );
      setItems(res.complaints);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur chargement réclamations.');
    }
  }, [month, onNotify]);

  useEffect(() => {
    let active = true;
    apiRequest<{ complaints: ComplaintItem[] }>(`/operations/complaints?month=${month}`)
      .then((res) => {
        if (!active) return;
        setItems(res.complaints);
      })
      .catch((err) => {
        if (!active) return;
        onNotify('err', err instanceof Error ? err.message : 'Erreur chargement réclamations.');
      });
    return () => {
      active = false;
    };
  }, [month, onNotify]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!guestName.trim() || !description.trim()) return;
    setBusy(true);
    try {
      await apiRequest('/operations/complaints', {
        method: 'POST',
        body: JSON.stringify({
          guestName: guestName.trim(),
          category,
          severity,
          description: description.trim(),
        }),
      });
      setGuestName('');
      setDescription('');
      await load();
      onNotify('ok', 'Réclamation enregistrée au registre numérique.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur création réclamation.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResolve(id: number) {
    try {
      await apiRequest(`/operations/complaints/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'RESOLVED', resolutionNote: 'Traitée et clôturée.' }),
      });
      await load();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur clôture réclamation.');
    }
  }

  const inputStyle = {
    background: 'var(--hc-bg-canvas)',
    borderColor: 'var(--hc-border-strong)',
    color: 'var(--hc-text-1)',
  };

  return (
    <section
      className="rounded-xl border overflow-hidden space-y-0"
      style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      data-testid="complaints-panel"
    >
      <div
        className="px-5 py-4 border-b flex flex-wrap items-center justify-between gap-2"
        style={{ borderColor: 'var(--hc-border)' }}
      >
        <div>
          <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
            Registre des réclamations (Décret 92-101 / Loi 99-01 art. 67)
          </h3>
          <p className="text-[11px]" style={{ color: 'var(--hc-text-2)' }}>
            Suivi qualité numérique — à conserver en complément du registre officiel coté et paraphé.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-8 px-2 rounded border font-mono-num text-xs"
            style={inputStyle}
          />
          <button
            type="button"
            onClick={() =>
              void apiDownloadFile(
                `/operations/complaints/monthly-pdf?month=${month}`,
                `registre-reclamations-${month}.pdf`
              ).catch((err) => onNotify('err', err instanceof Error ? err.message : 'Erreur PDF mensuel.'))
            }
            className="h-8 px-3 rounded border text-xs font-medium inline-flex items-center gap-1.5"
            style={inputStyle}
          >
            <FileDown className="w-3.5 h-3.5" aria-hidden="true" /> PDF mensuel
          </button>
        </div>
      </div>

      <form
        onSubmit={(e) => void handleCreate(e)}
        className="p-4 border-b grid grid-cols-1 md:grid-cols-6 gap-2 text-xs"
        style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border)' }}
      >
        <input
          type="text"
          required
          placeholder="Client *"
          value={guestName}
          onChange={(e) => setGuestName(e.target.value)}
          className="h-8 px-2 rounded border"
          style={inputStyle}
        />
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="h-8 px-2 rounded border" style={inputStyle}>
          <option value="CLEANLINESS">Propreté</option>
          <option value="MAINTENANCE">Maintenance</option>
          <option value="NOISE">Bruit</option>
          <option value="BILLING">Facturation</option>
          <option value="SERVICE">Service</option>
          <option value="OTHER">Autre</option>
        </select>
        <select value={severity} onChange={(e) => setSeverity(e.target.value as 'LOW' | 'MEDIUM' | 'CRITICAL')} className="h-8 px-2 rounded border" style={inputStyle}>
          <option value="LOW">Faible</option>
          <option value="MEDIUM">Moyenne</option>
          <option value="CRITICAL">Critique</option>
        </select>
        <input
          type="text"
          required
          placeholder="Description *"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="h-8 px-2 rounded border md:col-span-2"
          style={inputStyle}
        />
        <button type="submit" disabled={busy} className="h-8 px-3 rounded bg-teal-700 text-white font-medium inline-flex items-center justify-center gap-1">
          <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Ajouter
        </button>
      </form>

      {items.length === 0 ? (
        <div className="p-5 text-xs" style={{ color: 'var(--hc-text-2)' }}>Aucune réclamation sur {month}.</div>
      ) : (
        <div className="divide-y" style={{ borderColor: 'var(--hc-border)' }}>
          {items.map((c) => (
            <div key={c.id} className="p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--hc-text-1)' }}>
                  {c.severity === 'CRITICAL' && c.status !== 'RESOLVED' && (
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600" aria-hidden="true" />
                  )}
                  <span className="font-mono-num">{c.complaintNo}</span> · {c.guestName} ({c.category})
                </div>
                <div className="text-[11px]" style={{ color: 'var(--hc-text-2)' }}>
                  {c.description}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {c.status === 'RESOLVED' ? (
                  <span className="inline-flex items-center gap-1 text-emerald-600 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Résolue
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleResolve(c.id)}
                    className="h-7 px-2.5 rounded border font-medium"
                    style={inputStyle}
                  >
                    Résoudre
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
