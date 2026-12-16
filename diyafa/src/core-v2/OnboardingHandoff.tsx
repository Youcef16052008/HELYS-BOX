import { useState } from 'react';
import { ArrowRight, Building2, Layers, LogOut } from 'lucide-react';
import { HelysLogo } from '../components/HelysLogo';
import { apiRequest } from './api';
import type { AuthUser, PropertyStructureMode } from './api';

interface OnboardingHandoffProps {
  user: AuthUser;
  hotelName: string;
  initialStructureMode: PropertyStructureMode;
  onComplete: (structureMode: PropertyStructureMode) => void;
  onLogout: () => void;
}

export function OnboardingHandoff({
  user,
  hotelName,
  initialStructureMode,
  onComplete,
  onLogout,
}: OnboardingHandoffProps) {
  const [mode, setMode] = useState<PropertyStructureMode>(initialStructureMode);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleContinue() {
    setSaving(true);
    setError(null);
    try {
      await apiRequest('/auth/onboarding/complete', {
        method: 'POST',
        body: JSON.stringify({ structureMode: mode }),
      });
      onComplete(mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la validation.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#07090D] text-slate-100 flex flex-col justify-between p-6 sm:p-10">
      <header className="max-w-3xl w-full mx-auto flex items-center justify-between">
        <HelysLogo variant="full" size="md" className="text-slate-50" />
        <button
          type="button"
          onClick={onLogout}
          className="h-9 px-3 rounded-lg border border-white/15 hover:bg-white/5 text-xs font-medium text-slate-300 inline-flex items-center gap-2 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Déconnexion
        </button>
      </header>

      <main className="max-w-2xl w-full mx-auto my-auto py-10">
        <div className="rounded-2xl border border-white/12 bg-[#0B0E14] p-8 shadow-2xl space-y-6">
          <div className="space-y-2">
            <div className="font-mono-num text-xs uppercase tracking-widest text-emerald-400">
              Onboarding établissement
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white">
              {hotelName}
            </h1>
            <p className="text-sm text-slate-300">
              Compte administrateur initialisé pour <span className="text-white font-medium">{user.username}</span>.
              Confirmez le mode de structure pré-sélectionné avant d&apos;ouvrir votre espace HELYS.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="group" aria-label="Mode établissement">
            <button
              type="button"
              aria-pressed={mode === 'SINGLE'}
              data-mode="SINGLE"
              onClick={() => setMode('SINGLE')}
              className={`text-left p-4 rounded-xl border transition-colors ${
                mode === 'SINGLE'
                  ? 'border-white/50 bg-white/10 text-white'
                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between">
                <Building2 className="w-5 h-5" />
                <span className="font-mono-num text-[11px] text-emerald-400">SINGLE</span>
              </div>
              <div className="mt-3 text-sm font-semibold">Mono-hôtel</div>
              <p className="mt-1 text-xs text-slate-300">
                Un établissement indépendant avec inventaire, folios REA et Night Audit dédiés.
              </p>
            </button>

            <button
              type="button"
              aria-pressed={mode === 'MULTI'}
              data-mode="MULTI"
              onClick={() => setMode('MULTI')}
              className={`text-left p-4 rounded-xl border transition-colors ${
                mode === 'MULTI'
                  ? 'border-white/50 bg-white/10 text-white'
                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between">
                <Layers className="w-5 h-5" />
                <span className="font-mono-num text-[11px] text-emerald-400">MULTI</span>
              </div>
              <div className="mt-3 text-sm font-semibold">Multi-hôtels</div>
              <p className="mt-1 text-xs text-slate-300">
                Groupe ou chaîne avec espaces cloisonnés par établissement et consolidation direction.
              </p>
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200" role="alert">
              {error}
            </div>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleContinue()}
            className="w-full h-11 rounded-xl bg-slate-50 hover:bg-slate-200 disabled:opacity-60 text-[#07090D] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <span>{saving ? 'Finalisation...' : 'Ouvrir mon espace HELYS'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </main>

      <footer className="max-w-3xl w-full mx-auto text-center font-mono-num text-[11px] text-slate-400">
        TLS 1.3 · Isolation native · Audit actif
      </footer>
    </div>
  );
}
