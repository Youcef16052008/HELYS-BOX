import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Database, Download, ShieldCheck } from 'lucide-react';
import { apiDownloadFile, apiRequest } from '../api';

interface BackupEntry {
  readonly filename: string;
  readonly sizeBytes: number;
  readonly createdAt: string;
  readonly hasManifest: boolean;
  readonly sha256: string | null;
}

interface BackupsResponse {
  readonly backupDir: string;
  readonly backups: BackupEntry[];
  readonly lastBackupAt: string | null;
  readonly staleWarning: boolean;
}

interface SystemStatusResponse {
  readonly deployMode: string;
  readonly sandboxMode?: boolean;
  readonly version: string;
  readonly domain: string;
  readonly backupCount: number;
  readonly uptimeSec: number;
}

export function BackupHostingPanel() {
  const [data, setData] = useState<BackupsResponse | null>(null);
  const [sysStatus, setSysStatus] = useState<SystemStatusResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function loadBackups() {
    try {
      const [res, st] = await Promise.all([
        apiRequest<BackupsResponse>('/system/backups'),
        apiRequest<SystemStatusResponse>('/system/status').catch(() => null),
      ]);
      setData(res);
      setSysStatus(st);
    } catch {
      setData(null);
    }
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<BackupsResponse>('/system/backups'),
      apiRequest<SystemStatusResponse>('/system/status').catch(() => null),
    ])
      .then(([res, st]) => {
        if (!active) return;
        setData(res);
        setSysStatus(st);
      })
      .catch(() => {
        if (active) setData(null);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleCreateBackup() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await apiRequest<{ filename: string; sha256: string }>('/system/backups', {
        method: 'POST',
      });
      setStatusMsg(`Sauvegarde créée : ${res.filename} (SHA-256 ${res.sha256.slice(0, 12)}…)`);
      await loadBackups();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Erreur création sauvegarde.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyBackup(filename: string) {
    setBusy(true);
    try {
      const res = await apiRequest<{ valid: boolean; integrity: string; shaValid: boolean }>(
        '/system/backups/verify',
        {
          method: 'POST',
          body: JSON.stringify({ filename }),
        }
      );
      setStatusMsg(
        res.valid
          ? `Vérification OK (${filename}) · PRAGMA integrity_check=${res.integrity}`
          : `ALERTE intégrité sur ${filename} (${res.integrity})`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Erreur vérification.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="p-4 rounded-xl border space-y-3"
      style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-teal-600" />
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
              Hébergement &amp; Sauvegardes SQLite (WAL-safe)
            </h3>
            <p className="text-[11px] font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
              Mode : {sysStatus?.deployMode ?? 'local-box'} · v{sysStatus?.version ?? '1.1.0'} · Dossier : {data?.backupDir ?? 'data/backups'}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleCreateBackup()}
          className="h-9 px-3.5 rounded-lg bg-teal-700 text-white text-xs font-medium"
        >
          {busy ? 'Sauvegarde...' : 'Sauvegarder maintenant'}
        </button>
        {sysStatus?.sandboxMode && (
          <button
            type="button"
            disabled={busy}
            data-testid="sandbox-reset-button"
            onClick={() => {
              setBusy(true);
              void apiRequest<{ roomsCount: number; reservationsCount: number }>(
                '/system/sandbox/reset',
                { method: 'POST' }
              )
                .then((res) => {
                  setStatusMsg(
                    `Sandbox réinitialisée : ${res.roomsCount} chambres, ${res.reservationsCount} réservations fictives.`
                  );
                })
                .catch((err) => {
                  setStatusMsg(err instanceof Error ? err.message : 'Erreur reset Sandbox.');
                })
                .finally(() => setBusy(false));
            }}
            className="h-9 px-3.5 rounded-lg border border-amber-500/40 bg-amber-500/15 text-amber-600 text-xs font-medium"
          >
            Réinitialiser la Sandbox
          </button>
        )}
      </div>

      {data?.staleWarning && (
        <div className="p-2.5 rounded-lg bg-amber-500/15 text-amber-600 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Aucune sauvegarde récente (&gt; 24h) — lancez une sauvegarde immédiate.</span>
        </div>
      )}

      {statusMsg && (
        <div className="p-2.5 rounded-lg bg-teal-500/15 text-teal-600 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {data && data.backups.length > 0 && (
        <div className="divide-y rounded-lg border overflow-hidden" style={{ borderColor: 'var(--hc-border)' }}>
          {data.backups.slice(0, 8).map((b) => (
            <div key={b.filename} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-mono-num font-medium" style={{ color: 'var(--hc-text-1)' }}>
                  {b.filename}
                </div>
                <div className="text-[11px] font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
                  {Math.round(b.sizeBytes / 1024)} Ko · {b.createdAt.slice(0, 19).replace('T', ' ')}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleVerifyBackup(b.filename)}
                  className="h-8 px-2.5 rounded border text-xs inline-flex items-center gap-1"
                  style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Vérifier
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void apiDownloadFile(`/system/backups/${b.filename}/download`, b.filename).catch((e) =>
                      setStatusMsg(e instanceof Error ? e.message : 'Erreur téléchargement.')
                    )
                  }
                  className="h-8 px-2.5 rounded border text-xs inline-flex items-center gap-1"
                  style={{ borderColor: 'var(--hc-border-strong)', color: 'var(--hc-text-1)' }}
                >
                  <Download className="w-3.5 h-3.5" />
                  Télécharger
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
