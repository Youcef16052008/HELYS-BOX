import { useCallback, useEffect, useState } from 'react';
import { Trash2, UserPlus, Users } from 'lucide-react';
import { apiRequest } from './api';
import { MrzScanButton } from './MrzScanButton';
import type { MrzPrefillFields } from './MrzScanButton';

export interface OccupantItem {
  id: number;
  occupantRole: 'PRIMARY' | 'SPOUSE' | 'COMPANION' | 'CHILD';
  lastName: string;
  firstName: string | null;
  nationality: string | null;
  idDocType: string | null;
  idDocNumber: string | null;
  isForeign: boolean;
  isComplete: boolean;
}

interface PoliceOccupantsSectionProps {
  reservationId: number;
  adults: number;
  canWrite: boolean;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

const ROLE_LABELS: Record<OccupantItem['occupantRole'], string> = {
  PRIMARY: 'Titulaire',
  SPOUSE: 'Conjoint(e)',
  COMPANION: 'Accompagnant(e)',
  CHILD: 'Enfant',
};

export function PoliceOccupantsSection({
  reservationId,
  adults,
  canWrite,
  onNotify,
}: PoliceOccupantsSectionProps) {
  const [occupants, setOccupants] = useState<OccupantItem[]>([]);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    occupantRole: 'SPOUSE' as 'SPOUSE' | 'COMPANION' | 'CHILD',
    lastName: '',
    firstName: '',
    nationality: '',
    birthDate: '',
    birthPlace: '',
    idDocType: 'PASSPORT',
    idDocNumber: '',
  });

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ occupants: OccupantItem[] }>(
        `/police/reservations/${reservationId}/occupants`
      );
      setOccupants(res.occupants);
    } catch {
      // Silencieux si non autorisé
    }
  }, [reservationId]);

  useEffect(() => {
    void load();
  }, [load]);

  function handleMrz(fields: MrzPrefillFields) {
    setForm((prev) => ({
      ...prev,
      lastName: fields.lastName || prev.lastName,
      firstName: fields.firstName || prev.firstName,
      nationality: fields.nationality || prev.nationality,
      birthDate: fields.birthDate || prev.birthDate,
      idDocType: fields.idDocType || prev.idDocType,
      idDocNumber: fields.idDocNumber || prev.idDocNumber,
    }));
  }

  async function handleAdd() {
    if (!form.lastName.trim()) {
      onNotify('err', 'Le nom de l’accompagnant est obligatoire.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequest<{ occupants: OccupantItem[] }>(
        `/police/reservations/${reservationId}/occupants`,
        {
          method: 'POST',
          body: JSON.stringify(form),
        }
      );
      setOccupants(res.occupants);
      setForm({
        occupantRole: 'COMPANION',
        lastName: '',
        firstName: '',
        nationality: '',
        birthDate: '',
        birthPlace: '',
        idDocType: 'PASSPORT',
        idDocNumber: '',
      });
      setAdding(false);
      onNotify('ok', 'Accompagnant ajouté à la fiche de police 24h.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur ajout accompagnant.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(occupantId: number) {
    try {
      const res = await apiRequest<{ occupants: OccupantItem[] }>(
        `/police/reservations/${reservationId}/occupants/${occupantId}`,
        { method: 'DELETE' }
      );
      setOccupants(res.occupants);
      onNotify('ok', 'Accompagnant retiré.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur suppression accompagnant.');
    }
  }

  const inputStyle = {
    background: 'var(--hc-bg-surface)',
    borderColor: 'var(--hc-border-strong)',
    color: 'var(--hc-text-1)',
  };

  return (
    <div
      className="pt-4 mt-2 border-t space-y-3"
      style={{ borderColor: 'var(--hc-border)' }}
      data-testid="police-occupants-section"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--hc-text-1)' }}>
          <Users className="w-4 h-4 text-[var(--hc-accent)]" aria-hidden="true" />
          <span>
            Occupants &amp; accompagnants ({occupants.length}/{adults} ad.)
          </span>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1"
            style={{
              background: 'var(--hc-bg-canvas)',
              borderColor: 'var(--hc-border-strong)',
              color: 'var(--hc-text-1)',
            }}
          >
            <UserPlus className="w-3 h-3" aria-hidden="true" />
            {adding ? 'Fermer' : 'Ajouter un accompagnant'}
          </button>
        )}
      </div>

      <div className="space-y-1.5">
        {occupants.map((occ) => (
          <div
            key={occ.id}
            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs"
            style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border)' }}
          >
            <div className="min-w-0">
              <span className="font-medium" style={{ color: 'var(--hc-text-1)' }}>
                {occ.lastName} {occ.firstName ?? ''}
              </span>
              <span className="ms-2 text-[11px]" style={{ color: 'var(--hc-text-2)' }}>
                {ROLE_LABELS[occ.occupantRole]} · {occ.nationality ?? '—'}
                {occ.idDocNumber ? ` · ${occ.idDocNumber}` : ''}
              </span>
              {occ.isForeign && (
                <span className="ms-2 inline-flex px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-600">
                  Loi 08-11 (24h)
                </span>
              )}
            </div>
            {canWrite && occ.occupantRole !== 'PRIMARY' && (
              <button
                type="button"
                aria-label="Retirer accompagnant"
                onClick={() => void handleDelete(occ.id)}
                className="p-1 rounded border text-[11px]"
                style={{ borderColor: 'var(--hc-border)', color: 'var(--hc-text-2)' }}
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
      </div>

      {adding && canWrite && (
        <div
          className="p-3 rounded-lg border space-y-2.5 text-xs"
          style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border-strong)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold" style={{ color: 'var(--hc-text-1)' }}>
              Nouvel accompagnant
            </span>
            <MrzScanButton compact disabled={saving} onScanned={handleMrz} onNotify={onNotify} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={form.occupantRole}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  occupantRole: e.target.value as 'SPOUSE' | 'COMPANION' | 'CHILD',
                }))
              }
              className="h-8 px-2 rounded border"
              style={inputStyle}
            >
              <option value="SPOUSE">Conjoint(e)</option>
              <option value="COMPANION">Accompagnant(e)</option>
              <option value="CHILD">Enfant</option>
            </select>
            <input
              type="text"
              placeholder="Nom *"
              value={form.lastName}
              onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))}
              className="h-8 px-2 rounded border"
              style={inputStyle}
            />
            <input
              type="text"
              placeholder="Prénom"
              value={form.firstName}
              onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))}
              className="h-8 px-2 rounded border"
              style={inputStyle}
            />
            <input
              type="text"
              placeholder="Nationalité (ex. FR, DZ)"
              value={form.nationality}
              onChange={(e) => setForm((f) => ({ ...f, nationality: e.target.value }))}
              className="h-8 px-2 rounded border"
              style={inputStyle}
            />
            <input
              type="date"
              value={form.birthDate}
              onChange={(e) => setForm((f) => ({ ...f, birthDate: e.target.value }))}
              className="h-8 px-2 rounded border font-mono-num"
              style={inputStyle}
            />
            <input
              type="text"
              placeholder="N° pièce"
              value={form.idDocNumber}
              onChange={(e) => setForm((f) => ({ ...f, idDocNumber: e.target.value }))}
              className="h-8 px-2 rounded border font-mono-num"
              style={inputStyle}
            />
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleAdd()}
              className="h-8 px-3 rounded-md bg-teal-700 text-white font-medium"
            >
              {saving ? 'Ajout...' : 'Enregistrer accompagnant'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
