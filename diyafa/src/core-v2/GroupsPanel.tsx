import { useCallback, useEffect, useState } from 'react';
import { FileDown, Upload, Users } from 'lucide-react';
import { apiDownloadFile, apiRequest, formatDzd } from './api';
import type { BootstrapPayload } from './api';

interface GroupSummary {
  id: number;
  groupCode: string;
  groupName: string;
  groupType: 'FAMILY' | 'CORPORATE' | 'AGENCY' | 'EVENT';
  payerName: string;
  status: string;
  roomsCount: number;
  totalBalanceMinor: number;
}

interface GroupsPanelProps {
  bootstrap: BootstrapPayload;
  canWrite: boolean;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function GroupsPanel({ bootstrap, canWrite, onNotify }: GroupsPanelProps) {
  const cur = bootstrap.hotelState.currencyCode;
  const bdate = bootstrap.hotelState.currentBusinessDate;
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [groupName, setGroupName] = useState('');
  const [groupType, setGroupType] = useState<'FAMILY' | 'CORPORATE' | 'AGENCY' | 'EVENT'>('FAMILY');
  const [payerId, setPayerId] = useState<number>(bootstrap.profiles[0]?.id ?? 1);
  const [roomCount, setRoomCount] = useState(2);
  const [mealPlan, setMealPlan] = useState<'RO' | 'BB' | 'HB' | 'FB'>('BB');
  const [roomTypeId, setRoomTypeId] = useState<number>(bootstrap.roomTypes[0]?.id ?? 1);
  const [csvText, setCsvText] = useState('last_name,first_name,id_doc_number,room_type_code,adults,children,meal_plan_code\n');
  const [importGroupId, setImportGroupId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ groups: GroupSummary[] }>('/inventory/groups');
      setGroups(res.groups);
    } catch {
      // Silencieux si non autorisé
    }
  }, []);

  useEffect(() => {
    let active = true;
    apiRequest<{ groups: GroupSummary[] }>('/inventory/groups')
      .then((res) => {
        if (active) setGroups(res.groups);
      })
      .catch(() => {
        // Silencieux si non autorisé
      });
    return () => {
      active = false;
    };
  }, [bootstrap.organization?.activePropertyId]);

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!groupName.trim()) return;
    setBusy(true);
    try {
      const dep = new Date(Date.parse(`${bdate}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
      const rooms = Array.from({ length: Math.max(1, roomCount) }, () => ({
        guestProfileId: payerId,
        roomTypeId,
        arrivalDate: bdate,
        departureDate: dep,
        adults: 2,
        mealPlanCode: mealPlan,
      }));
      await apiRequest('/inventory/groups', {
        method: 'POST',
        body: JSON.stringify({ groupName: groupName.trim(), groupType, payerProfileId: payerId, rooms }),
      });
      setGroupName('');
      await load();
      onNotify('ok', `Groupe créé (${roomCount} chambres atomiques).`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur création groupe.');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportRooming(groupId: number) {
    setBusy(true);
    try {
      const dep = new Date(Date.parse(`${bdate}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
      const out = await apiRequest<{ importedCount: number }>(`/inventory/groups/${groupId}/import-rooming`, {
        method: 'POST',
        body: JSON.stringify({ csv: csvText, arrivalDate: bdate, departureDate: dep }),
      });
      setImportGroupId(null);
      await load();
      onNotify('ok', `${out.importedCount} chambre(s) importée(s) depuis la rooming list.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur import CSV rooming list.');
    } finally {
      setBusy(false);
    }
  }

  const inputStyle = {
    background: 'var(--hc-bg-canvas)',
    borderColor: 'var(--hc-border-strong)',
    color: 'var(--hc-text-1)',
  };

  return (
    <div className="space-y-4" data-testid="groups-panel">
      {canWrite && (
        <form
          onSubmit={(e) => void handleCreateGroup(e)}
          className="p-4 rounded-xl border grid grid-cols-1 md:grid-cols-6 gap-3 text-xs items-end"
          style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
        >
          <div className="md:col-span-2">
            <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Nom du groupe / famille</label>
            <input required value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Ex. Famille Benali" className="w-full h-9 px-2.5 rounded-lg border" style={inputStyle} />
          </div>
          <div>
            <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Type</label>
            <select value={groupType} onChange={(e) => setGroupType(e.target.value as GroupSummary['groupType'])} className="w-full h-9 px-2 rounded-lg border" style={inputStyle}>
              <option value="FAMILY">Famille</option>
              <option value="CORPORATE">Corporate</option>
              <option value="AGENCY">Agence</option>
              <option value="EVENT">Événement</option>
            </select>
          </div>
          <div>
            <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Payeur</label>
            <select value={payerId} onChange={(e) => setPayerId(Number(e.target.value))} className="w-full h-9 px-2 rounded-lg border" style={inputStyle}>
              {bootstrap.profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {`${p.firstName ? `${p.firstName} ` : ''}${p.lastName}`}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Ch.</label>
              <input type="number" min={1} max={30} value={roomCount} onChange={(e) => setRoomCount(Number(e.target.value))} className="w-full h-9 px-2 rounded-lg border font-mono-num" style={inputStyle} />
            </div>
            <div>
              <label className="block mb-1" style={{ color: 'var(--hc-text-2)' }}>Repas</label>
              <select value={mealPlan} onChange={(e) => setMealPlan(e.target.value as 'RO' | 'BB' | 'HB' | 'FB')} className="w-full h-9 px-1 rounded-lg border" style={inputStyle}>
                <option value="RO">RO</option>
                <option value="BB">BB</option>
                <option value="HB">HB</option>
                <option value="FB">FB</option>
              </select>
            </div>
          </div>
          <div className="flex gap-1.5">
            <select value={roomTypeId} onChange={(e) => setRoomTypeId(Number(e.target.value))} className="h-9 px-2 rounded-lg border flex-1" style={inputStyle}>
              {bootstrap.roomTypes.map((rt) => (
                <option key={rt.id} value={rt.id}>{rt.code}</option>
              ))}
            </select>
            <button type="submit" disabled={busy} className="h-9 px-3 rounded-lg bg-teal-700 text-white font-medium whitespace-nowrap">
              Créer
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl border overflow-hidden" style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}>
        <div className="px-4 py-3 border-b flex items-center gap-2 text-sm font-semibold" style={{ borderColor: 'var(--hc-border)', color: 'var(--hc-text-1)' }}>
          <Users className="w-4 h-4 text-[var(--hc-accent)]" aria-hidden="true" />
          Groupes &amp; Familles ({groups.length})
        </div>
        {groups.length === 0 ? (
          <div className="p-5 text-xs" style={{ color: 'var(--hc-text-2)' }}>Aucun groupe enregistré.</div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--hc-border)' }}>
            {groups.map((g) => (
              <div key={g.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold" style={{ color: 'var(--hc-text-1)' }}>
                    {g.groupCode} · {g.groupName} ({g.groupType})
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--hc-text-2)' }}>
                    Payeur : {g.payerName} · {g.roomsCount} chambre(s) · Solde :{' '}
                    <span className="font-mono-num font-semibold">{formatDzd(g.totalBalanceMinor, cur)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => setImportGroupId(importGroupId === g.id ? null : g.id)}
                      className="h-8 px-2.5 rounded border inline-flex items-center gap-1"
                      style={inputStyle}
                    >
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" /> Rooming CSV
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      void apiDownloadFile(
                        `/folios/groups/${g.id}/consolidated-invoice/pdf`,
                        `facture-groupe-${g.groupCode}.pdf`
                      ).catch((err) => onNotify('err', err instanceof Error ? err.message : 'Erreur PDF groupe.'))
                    }
                    className="h-8 px-2.5 rounded border inline-flex items-center gap-1"
                    style={inputStyle}
                  >
                    <FileDown className="w-3.5 h-3.5" aria-hidden="true" /> Facture groupée PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {importGroupId !== null && (
        <div className="p-4 rounded-xl border space-y-2 text-xs" style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}>
          <div className="font-semibold" style={{ color: 'var(--hc-text-1)' }}>
            Import CSV Rooming List (groupe #{importGroupId})
          </div>
          <textarea
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full p-2 rounded border font-mono-num text-[11px]"
            style={inputStyle}
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setImportGroupId(null)} className="h-8 px-3 rounded border" style={inputStyle}>
              Annuler
            </button>
            <button type="button" disabled={busy} onClick={() => void handleImportRooming(importGroupId)} className="h-8 px-3 rounded bg-teal-700 text-white font-medium">
              Importer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
