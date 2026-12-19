import { useState } from 'react';
import { UtensilsCrossed } from 'lucide-react';
import { KdsScreen } from './KdsScreen';

export function PosView({ propertyId = 1 }: { propertyId?: number }) {
  const [mode, setMode] = useState<'POS' | 'KDS'>('POS');
  const [serviceSlot, setServiceSlot] = useState<'BREAKFAST' | 'LUNCH' | 'DINNER' | 'FTOUR' | 'SHOUR'>('LUNCH');

  if (mode === 'KDS') {
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => setMode('POS')}
          className="px-3 py-1.5 rounded-lg border text-xs font-medium"
          style={{ borderColor: 'var(--hc-border-strong)' }}
        >
          ← Retour POS
        </button>
        <KdsScreen propertyId={propertyId} />
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="pos-view">
      <div
        className="p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <div className="flex items-center gap-2 font-semibold text-sm">
          <UtensilsCrossed className="w-4 h-4 text-teal-700" />
          POS Restauration Halal-First (Zéro Bar)
        </div>
        <div className="flex items-center gap-2">
          {(['BREAKFAST', 'LUNCH', 'DINNER', 'FTOUR', 'SHOUR'] as const).map((slot) => (
            <button
              key={slot}
              type="button"
              onClick={() => setServiceSlot(slot)}
              className="px-2.5 py-1 rounded-lg border text-xs font-medium"
              style={{
                borderColor: serviceSlot === slot ? 'var(--hc-accent)' : 'var(--hc-border)',
              }}
            >
              {slot}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setMode('KDS')}
            className="px-3 py-1 rounded-lg bg-teal-700 text-white text-xs font-medium"
          >
            Écran KDS
          </button>
        </div>
      </div>

      <div
        className="p-6 rounded-xl border text-xs"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)', color: 'var(--hc-text-2)' }}
      >
        Créneau actif : <strong>{serviceSlot}</strong> · Caisse POS strictement séparée de la caisse Réception · Clôture aveugle activée.
      </div>
    </div>
  );
}
