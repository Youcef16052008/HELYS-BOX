import { useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { apiRequest } from '../api';

interface DisplacementResult {
  readonly groupNetMarginMinor: number;
  readonly displacedTransientMarginMinor: number;
  readonly netGainMinor: number;
  readonly recommendedAccept: boolean;
}

export function YieldView() {
  const [groupRooms, setGroupRooms] = useState(20);
  const [groupRateDa, setGroupRateDa] = useState(10_000);
  const [ancillaryDa, setAncillaryDa] = useState(200_000);
  const [displacedRooms, setDisplacedRooms] = useState(12);
  const [barRateDa, setBarRateDa] = useState(15_000);
  const [result, setResult] = useState<DisplacementResult | null>(null);

  async function runSim() {
    const res = await apiRequest<DisplacementResult>('/yield/displacement', {
      method: 'POST',
      body: JSON.stringify({
        groupRooms,
        groupNights: 2,
        groupRateMinor: groupRateDa * 100,
        ancillaryMiceFbRevenueMinor: ancillaryDa * 100,
        variableCostPerRoomNightMinor: 250_000,
        displacedTransientRooms: displacedRooms,
        transientBarRateMinor: barRateDa * 100,
      }),
    });
    setResult(res);
  }

  return (
    <div className="space-y-4" data-testid="yield-view">
      <div
        className="p-4 rounded-2xl border flex items-center gap-2 font-semibold text-sm"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <TrendingUp className="w-4 h-4 text-teal-700" />
        Yield Management Anti-Dumping &amp; Group Displacement
      </div>

      <div
        className="p-4 rounded-xl border grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <label className="space-y-1">
          <span>Chambres groupe</span>
          <input type="number" value={groupRooms} onChange={(e) => setGroupRooms(Number(e.target.value))} className="w-full h-9 px-2 rounded-lg border bg-transparent" style={{ borderColor: 'var(--hc-border-strong)' }} />
        </label>
        <label className="space-y-1">
          <span>Tarif groupe (DA)</span>
          <input type="number" value={groupRateDa} onChange={(e) => setGroupRateDa(Number(e.target.value))} className="w-full h-9 px-2 rounded-lg border bg-transparent" style={{ borderColor: 'var(--hc-border-strong)' }} />
        </label>
        <label className="space-y-1">
          <span>Recettes MICE/F&amp;B (DA)</span>
          <input type="number" value={ancillaryDa} onChange={(e) => setAncillaryDa(Number(e.target.value))} className="w-full h-9 px-2 rounded-lg border bg-transparent" style={{ borderColor: 'var(--hc-border-strong)' }} />
        </label>
        <label className="space-y-1">
          <span>Chambres individuelles évincées</span>
          <input type="number" value={displacedRooms} onChange={(e) => setDisplacedRooms(Number(e.target.value))} className="w-full h-9 px-2 rounded-lg border bg-transparent" style={{ borderColor: 'var(--hc-border-strong)' }} />
        </label>
        <label className="space-y-1">
          <span>Tarif BAR individuel (DA)</span>
          <input type="number" value={barRateDa} onChange={(e) => setBarRateDa(Number(e.target.value))} className="w-full h-9 px-2 rounded-lg border bg-transparent" style={{ borderColor: 'var(--hc-border-strong)' }} />
        </label>
        <div className="flex items-end">
          <button type="button" onClick={() => void runSim()} className="w-full h-9 rounded-lg bg-teal-700 text-white font-medium">
            Simuler Displacement
          </button>
        </div>
      </div>

      {result && (
        <div className={`p-4 rounded-xl border text-xs ${result.recommendedAccept ? 'border-emerald-300 bg-emerald-50 text-emerald-950' : 'border-rose-300 bg-rose-50 text-rose-950'}`}>
          Décision recommandée : <strong>{result.recommendedAccept ? 'ACCEPTER LE GROUPE' : 'REFUSER (moins rentable)'}</strong>
          {' · '}Gain net : <span className="font-mono-num">{(result.netGainMinor / 100).toFixed(2)} DA</span>
        </div>
      )}
    </div>
  );
}
