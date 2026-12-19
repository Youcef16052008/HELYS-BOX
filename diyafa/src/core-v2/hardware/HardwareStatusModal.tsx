import { useEffect, useState } from 'react';
import { Cpu, Printer, Wifi, X } from 'lucide-react';
import { apiRequest } from '../api';

interface HardwareEndpoint {
  readonly id: number;
  readonly kind: string;
  readonly name: string;
  readonly host: string;
  readonly port: number;
  readonly isEnabled: boolean;
  readonly lastSeenAt: string | null;
  readonly lastError: string | null;
}

interface HardwareLogRow {
  readonly id: number;
  readonly kind: string;
  readonly command_type: string;
  readonly status: string;
  readonly last_error: string | null;
  readonly updated_at: string;
}

export function HardwareStatusModal({
  propertyId = 1,
  onClose,
}: {
  propertyId?: number;
  onClose: () => void;
}) {
  const [endpoints, setEndpoints] = useState<HardwareEndpoint[]>([]);
  const [logs, setLogs] = useState<HardwareLogRow[]>([]);

  useEffect(() => {
    let active = true;
    apiRequest<{ endpoints: HardwareEndpoint[]; logs: HardwareLogRow[] }>(
      `/hardware/endpoints?propertyId=${propertyId}`
    )
      .then((res) => {
        if (!active) return;
        setEndpoints(res.endpoints);
        setLogs(res.logs);
      })
      .catch(() => {
        // Silencieux si hors-ligne
      });
    return () => {
      active = false;
    };
  }, [propertyId]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      data-testid="hardware-status-modal"
    >
      <div
        className="w-full max-w-2xl rounded-2xl border overflow-hidden shadow-2xl"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <header
          className="px-5 py-4 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--hc-border)' }}
        >
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Cpu className="w-4 h-4 text-teal-700" />
            Équipements hôteliers (FIAS / Wi-Fi / ESC/POS)
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg border" style={{ borderColor: 'var(--hc-border)' }}>
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
          {endpoints.length === 0 ? (
            <p style={{ color: 'var(--hc-text-2)' }}>Aucun équipement configuré sur ce site.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {endpoints.map((ep) => (
                <div
                  key={ep.id}
                  className="p-3 rounded-xl border space-y-1"
                  style={{ borderColor: 'var(--hc-border)', background: 'var(--hc-bg-canvas)' }}
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    {ep.kind === 'RADIUS_WIFI' ? <Wifi className="w-3.5 h-3.5" /> : <Printer className="w-3.5 h-3.5" />}
                    <span>{ep.name}</span>
                  </div>
                  <div className="font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
                    {ep.kind} · {ep.host}:{ep.port}
                  </div>
                  {ep.lastError ? (
                    <div className="text-rose-700">{ep.lastError}</div>
                  ) : (
                    <div className="text-emerald-700">{ep.lastSeenAt ? `OK · ${ep.lastSeenAt}` : 'Prêt'}</div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <h3 className="font-semibold text-xs">Journal des trames & file de retry</h3>
            {logs.length === 0 ? (
              <p style={{ color: 'var(--hc-text-2)' }}>Aucune commande envoyée récemment.</p>
            ) : (
              <div className="border rounded-xl overflow-hidden" style={{ borderColor: 'var(--hc-border)' }}>
                {logs.slice(0, 10).map((log) => (
                  <div
                    key={log.id}
                    className="px-3 py-2 border-b last:border-b-0 flex items-center justify-between gap-2"
                    style={{ borderColor: 'var(--hc-border)' }}
                  >
                    <span className="font-mono-num">
                      {log.kind} · {log.command_type}
                    </span>
                    <span className={log.status === 'ACK' ? 'text-emerald-700' : 'text-amber-700'}>
                      {log.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
