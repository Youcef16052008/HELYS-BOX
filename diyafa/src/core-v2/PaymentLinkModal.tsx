import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Link2, QrCode, X } from 'lucide-react';
import { apiRequest, formatDzd } from './api';

interface PaymentLinkItem {
  id: number;
  provider: string;
  externalRef: string;
  amountMinor: number;
  status: string;
  expiresAt: string;
  qrPayload?: string;
}

interface PaymentLinkModalProps {
  reservationId: number;
  currencyCode: string;
  onClose: () => void;
  onConfirmed: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function PaymentLinkModal({
  reservationId,
  currencyCode,
  onClose,
  onConfirmed,
  onNotify,
}: PaymentLinkModalProps) {
  const [links, setLinks] = useState<PaymentLinkItem[]>([]);
  const [amountDa, setAmountDa] = useState(5000);
  const [provider, setProvider] = useState<'MANUAL_BARIDIMOB' | 'BARIDPAY_QR'>('MANUAL_BARIDIMOB');
  const [refInput, setRefInput] = useState('');
  const [lastQr, setLastQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ links: PaymentLinkItem[] }>(`/payments/links/${reservationId}`);
      setLinks(res.links);
    } catch {
      // Silencieux
    }
  }, [reservationId]);

  useEffect(() => {
    let active = true;
    apiRequest<{ links: PaymentLinkItem[] }>(`/payments/links/${reservationId}`)
      .then((res) => {
        if (active) setLinks(res.links);
      })
      .catch(() => {
        // Silencieux
      });
    return () => {
      active = false;
    };
  }, [reservationId]);

  async function handleCreate() {
    setBusy(true);
    try {
      const created = await apiRequest<PaymentLinkItem>('/payments/links', {
        method: 'POST',
        body: JSON.stringify({
          reservationId,
          provider,
          amountMinor: Math.max(100, Math.round(amountDa * 100)),
        }),
      });
      setLastQr(created.qrPayload ?? null);
      await load();
      onNotify('ok', `Lien d’acompte créé (${created.externalRef}).`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur création lien acompte.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirm(linkId: number) {
    if (!refInput.trim()) {
      onNotify('err', 'Saisissez la référence BaridiMob / CCP unique.');
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/payments/links/${linkId}/confirm-manual`, {
        method: 'POST',
        body: JSON.stringify({ paymentReference: refInput.trim() }),
      });
      setRefInput('');
      await load();
      onConfirmed();
      onNotify('ok', 'Acompte confirmé et posté au folio.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur confirmation acompte.');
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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
      role="dialog"
      aria-modal="true"
      data-testid="payment-link-modal"
    >
      <div
        className="w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <header
          className="px-5 py-4 border-b flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--hc-border)' }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--hc-text-1)' }}>
            <Link2 className="w-4 h-4 text-[var(--hc-accent)]" aria-hidden="true" />
            Demander un acompte (Lien / BaridiMob)
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="h-8 w-8 rounded-lg border inline-flex items-center justify-center"
            style={{ borderColor: 'var(--hc-border)', color: 'var(--hc-text-2)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-3 gap-2">
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as 'MANUAL_BARIDIMOB' | 'BARIDPAY_QR')}
              className="h-9 px-2 rounded-lg border"
              style={inputStyle}
            >
              <option value="MANUAL_BARIDIMOB">BaridiMob (manuel)</option>
              <option value="BARIDPAY_QR">BaridPay QR</option>
            </select>
            <input
              type="number"
              min={100}
              value={amountDa}
              onChange={(e) => setAmountDa(Number(e.target.value))}
              className="h-9 px-2.5 rounded-lg border font-mono-num"
              style={inputStyle}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreate()}
              className="h-9 px-3 rounded-lg bg-teal-700 text-white font-medium"
            >
              Générer
            </button>
          </div>

          {lastQr && (
            <div className="p-3 rounded-lg border space-y-1" style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border)' }}>
              <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--hc-text-1)' }}>
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" /> Payload QR / Offline
              </div>
              <code className="block text-[10px] break-all" style={{ color: 'var(--hc-text-2)' }}>{lastQr}</code>
            </div>
          )}

          <div className="space-y-2">
            <input
              type="text"
              placeholder="Référence BaridiMob / CCP reçue (anti-rejeu)"
              value={refInput}
              onChange={(e) => setRefInput(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border font-mono-num"
              style={inputStyle}
            />
            {links.map((l) => (
              <div
                key={l.id}
                className="flex items-center justify-between gap-2 p-2.5 rounded-lg border"
                style={{ background: 'var(--hc-bg-canvas)', borderColor: 'var(--hc-border)' }}
              >
                <div>
                  <div className="font-mono-num font-semibold" style={{ color: 'var(--hc-text-1)' }}>
                    {l.externalRef} · {formatDzd(l.amountMinor, currencyCode)}
                  </div>
                  <div className="text-[10px]" style={{ color: 'var(--hc-text-2)' }}>
                    {l.provider} · {l.status}
                  </div>
                </div>
                {l.status === 'PAID' ? (
                  <span className="inline-flex items-center gap-1 text-emerald-600 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Payé
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleConfirm(l.id)}
                    className="h-7 px-2.5 rounded bg-teal-700 text-white font-medium"
                  >
                    Confirmer
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
