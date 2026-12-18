import { useState } from 'react';
import { apiRequest, formatDzd, makeIdempotencyKey } from './api';
import type { BootstrapPayload } from './api';

interface FolioActionFormsProps {
  reservationId: number;
  hasWindow2: boolean;
  noPostFlag: boolean;
  taxRegime?: 'REEL' | 'IFU';
  currencyCode?: string;
  chargeCodes: BootstrapPayload['transactionCodes'];
  paymentCodes: BootstrapPayload['transactionCodes'];
  managerPin: string;
  voidReason: string;
  onManagerPinChange: (pin: string) => void;
  onVoidReasonChange: (reason: string) => void;
  onPosted: (refreshBootstrap?: boolean) => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

function previewCashStampDutyMinor(cashMinor: number): number {
  if (!Number.isFinite(cashMinor) || cashMinor <= 30_000) return 0;
  const rateBps = cashMinor <= 3_000_000 ? 100 : cashMinor <= 10_000_000 ? 150 : 200;
  const roundedBase = Math.ceil(cashMinor / 10_000) * 10_000;
  const duty = Math.round((roundedBase * rateBps) / 10_000);
  return Math.max(500, duty);
}

export function FolioActionForms({
  reservationId,
  hasWindow2,
  noPostFlag,
  taxRegime = 'REEL',
  currencyCode = 'DZD',
  chargeCodes,
  paymentCodes,
  managerPin,
  voidReason,
  onManagerPinChange,
  onVoidReasonChange,
  onPosted,
  onNotify,
}: FolioActionFormsProps) {
  const [chargeCodeId, setChargeCodeId] = useState<number>(chargeCodes[0]?.id ?? 3);
  const [chargeDzd, setChargeDzd] = useState('2500');
  const [priceMode, setPriceMode] = useState<'TTC' | 'HT'>('TTC');
  const [chargeDiscount, setChargeDiscount] = useState('0');

  const [payCodeId, setPayCodeId] = useState<number>(paymentCodes[0]?.id ?? 6);
  const [payType, setPayType] = useState<'PAYMENT' | 'DEPOSIT'>('PAYMENT');
  const [payDzd, setPayDzd] = useState('5000');
  const [payWindow, setPayWindow] = useState<1 | 2>(1);
  const [payRef, setPayRef] = useState('');
  const [applyStampDuty, setApplyStampDuty] = useState(true);
  const [isRefund, setIsRefund] = useState(false);

  const selectedCharge = chargeCodes.find((c) => c.id === chargeCodeId);
  const effectiveTaxBps = taxRegime === 'IFU' ? 0 : (selectedCharge?.defaultTaxBps ?? 0);
  const parsedChargeMinor = Math.max(0, Math.round((Number(chargeDzd) || 0) * 100));
  const parsedDiscount = Math.min(100, Math.max(0, Number(chargeDiscount) || 0));
  const netChargeInputMinor =
    parsedDiscount > 0 ? Math.round((parsedChargeMinor * (100 - parsedDiscount)) / 100) : parsedChargeMinor;

  const chargePreview = (() => {
    if (effectiveTaxBps === 0 || netChargeInputMinor === 0) {
      return { htMinor: netChargeInputMinor, taxMinor: 0, ttcMinor: netChargeInputMinor };
    }
    if (priceMode === 'TTC') {
      const htMinor = Math.round((netChargeInputMinor * 10_000) / (10_000 + effectiveTaxBps));
      return { htMinor, taxMinor: netChargeInputMinor - htMinor, ttcMinor: netChargeInputMinor };
    }
    const taxMinor = Math.round((netChargeInputMinor * effectiveTaxBps) / 10_000);
    return { htMinor: netChargeInputMinor, taxMinor, ttcMinor: netChargeInputMinor + taxMinor };
  })();

  const selectedPayCode = paymentCodes.find((p) => p.id === payCodeId)?.code ?? '';
  const isCash = selectedPayCode === 'CASH';
  const requiresReference =
    isRefund ||
    selectedPayCode === 'BANK_TRANSFER' ||
    selectedPayCode === 'CHEQUE' ||
    selectedPayCode === 'CHECK';
  const parsedPayMinor = Math.max(0, Math.round((Number(payDzd) || 0) * 100));
  const previewStampMinor = isCash && !isRefund && applyStampDuty ? previewCashStampDutyMinor(parsedPayMinor) : 0;

  async function handlePostCharge(e: React.FormEvent) {
    e.preventDefault();
    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': makeIdempotencyKey(`chg-${reservationId}`),
      };
      if (managerPin.trim()) headers['X-Manager-PIN'] = managerPin.trim();
      const res = await apiRequest<{ amountMinor: number; taxAmountMinor: number; totalTtcMinor: number }>(
        `/folios/${reservationId}/charges`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            transactionCodeId: chargeCodeId,
            amountMinor: Math.round(Number(chargeDzd) * 100),
            priceMode,
            discountPct: Number(chargeDiscount) || 0,
          }),
        }
      );
      onManagerPinChange('');
      onNotify(
        'ok',
        `Prestation postÃ©e (${formatDzd(res.totalTtcMinor, currencyCode)} TTC Â· HT ${formatDzd(res.amountMinor, currencyCode)}).`
      );
      onPosted(false);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur posting prestation.');
    }
  }

  async function handlePostPayment(e: React.FormEvent) {
    e.preventDefault();
    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': makeIdempotencyKey(`pay-${reservationId}`),
      };
      if (managerPin.trim()) headers['X-Manager-PIN'] = managerPin.trim();
      const res = await apiRequest<{
        principalMinor?: number;
        stampDutyMinor?: number;
        totalCashCollectedMinor?: number;
      }>(`/folios/${reservationId}/payments`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          transactionCodeId: payCodeId,
          entryType: isRefund ? 'PAYMENT' : payType,
          isRefund,
          amountMinor: Math.round(Number(payDzd) * 100),
          windowNo: payWindow,
          isCashMovement: isCash,
          applyStampDuty: isCash && !isRefund && applyStampDuty,
          reference: payRef.trim() || null,
        }),
      });
      setPayRef('');
      if (isRefund) {
        onManagerPinChange('');
        onNotify('ok', `Remboursement effectuÃ© (${formatDzd(res.principalMinor ?? parsedPayMinor, currencyCode)}).`);
      } else {
        const label = payType === 'DEPOSIT' ? 'Acompte' : 'Paiement';
        if (res.stampDutyMinor && res.stampDutyMinor > 0 && res.totalCashCollectedMinor) {
          onNotify(
            'ok',
            `${label} encaissÃ© Â· Folio crÃ©ditÃ© : ${formatDzd(res.principalMinor ?? parsedPayMinor, currencyCode)} Â· Timbre : ${formatDzd(res.stampDutyMinor, currencyCode)} Â· Total reÃ§u caisse : ${formatDzd(res.totalCashCollectedMinor, currencyCode)}.`
          );
        } else {
          onNotify('ok', `${label} encaissÃ© (${formatDzd(res.principalMinor ?? parsedPayMinor, currencyCode)}).`);
        }
      }
      onPosted(true);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Erreur encaissement.');
    }
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <form onSubmit={handlePostCharge} className="p-4 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)]">Poster une prestation</h3>
          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-md border border-[var(--hc-border-strong)] bg-slate-100 p-0.5 text-[11px] font-semibold">
              {(['TTC', 'HT'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPriceMode(mode)}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    priceMode === mode ? 'bg-teal-700 text-white' : 'text-[var(--hc-text-2)] hover:text-[var(--hc-text-1)]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
            {noPostFlag && (
              <span className="text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md">
                No-Post
              </span>
            )}
          </div>
        </div>
        <select
          value={chargeCodeId}
          onChange={(e) => setChargeCodeId(Number(e.target.value))}
          className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)]"
        >
          {chargeCodes.map((tc) => (
            <option key={tc.id} value={tc.id}>
              {tc.code} Â· {tc.label} ({taxRegime === 'IFU' ? 'IFU 0%' : `${tc.defaultTaxBps / 100}% TVA`})
            </option>
          ))}
        </select>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="min-w-0">
            <label className="block text-[11px] font-medium text-[var(--hc-text-2)] mb-1">
              Montant {priceMode} ({currencyCode})
            </label>
            <input
              type="number"
              min={1}
              step="0.01"
              value={chargeDzd}
              onChange={(e) => setChargeDzd(e.target.value)}
              placeholder="2500"
              className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num"
            />
          </div>
          <div className="min-w-0">
            <label className="block text-[11px] font-medium text-[var(--hc-text-2)] mb-1">Remise (%) Â· PIN si &gt; 0</label>
            <input
              type="number"
              min={0}
              max={100}
              value={chargeDiscount}
              onChange={(e) => setChargeDiscount(e.target.value)}
              placeholder="0"
              className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num"
            />
          </div>
        </div>
        <div className="px-2.5 py-1.5 rounded-lg bg-[var(--hc-bg-canvas)] border border-[var(--hc-border)] text-[11px] text-[var(--hc-text-2)] font-mono-num flex flex-wrap items-center justify-between gap-2">
          <span>HT : {formatDzd(chargePreview.htMinor, currencyCode)}</span>
          <span>
            {taxRegime === 'IFU' ? 'IFU 0%' : `TVA ${effectiveTaxBps / 100}%`} :{' '}
            {formatDzd(chargePreview.taxMinor, currencyCode)}
          </span>
          <span className="font-semibold text-[var(--hc-text-1)]">
            TTC : {formatDzd(chargePreview.ttcMinor, currencyCode)}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="min-w-0">
            <label className="block text-[11px] font-medium text-[var(--hc-text-2)] mb-1">PIN GÃ©rant (remise/VOID)</label>
            <input
              type="password"
              value={managerPin}
              onChange={(e) => onManagerPinChange(e.target.value)}
              placeholder="Optionnel"
              className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-xs min-w-0"
            />
          </div>
          <div className="min-w-0">
            <label className="block text-[11px] font-medium text-[var(--hc-text-2)] mb-1">Motif (VOID / Avoir)</label>
            <input
              type="text"
              value={voidReason}
              onChange={(e) => onVoidReasonChange(e.target.value)}
              placeholder="Erreur de saisie"
              className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-xs min-w-0"
            />
          </div>
        </div>
        <button
          type="submit"
          className="w-full h-9 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium"
        >
          Ajouter au folio ({priceMode})
        </button>
      </form>

      <form onSubmit={handlePostPayment} className="p-4 bg-[var(--hc-bg-surface)] border border-[var(--hc-border)] rounded-xl space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-[var(--hc-text-1)]">
            {isRefund ? 'Remboursement client' : 'Encaisser paiement / acompte'}
          </h3>
          <div className="inline-flex rounded-md border border-[var(--hc-border-strong)] bg-slate-100 p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setIsRefund(false)}
              className={`px-2 py-0.5 rounded ${
                !isRefund ? 'bg-teal-700 text-white' : 'text-[var(--hc-text-2)] hover:text-[var(--hc-text-1)]'
              }`}
            >
              Encaissement
            </button>
            <button
              type="button"
              onClick={() => setIsRefund(true)}
              className={`px-2 py-0.5 rounded ${
                isRefund ? 'bg-rose-700 text-white' : 'text-[var(--hc-text-2)] hover:text-[var(--hc-text-1)]'
              }`}
            >
              Remboursement
            </button>
          </div>
        </div>
        <select
          value={payCodeId}
          onChange={(e) => setPayCodeId(Number(e.target.value))}
          className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)]"
        >
          {paymentCodes.map((tc) => (
            <option key={tc.id} value={tc.id}>
              {tc.code} Â· {tc.label}
            </option>
          ))}
        </select>
        <div className="grid grid-cols-2 gap-2">
          <select
            value={payType}
            onChange={(e) => setPayType(e.target.value as 'PAYMENT' | 'DEPOSIT')}
            className="h-9 px-2 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)] min-w-0"
          >
            <option value="PAYMENT">Paiement</option>
            <option value="DEPOSIT">Acompte (lÃ¨ve No-Post)</option>
          </select>
          <select
            value={payWindow}
            onChange={(e) => setPayWindow(Number(e.target.value) as 1 | 2)}
            className="h-9 px-2 rounded-lg border border-[var(--hc-border-strong)] text-sm bg-[var(--hc-bg-surface)] min-w-0"
          >
            <option value={1}>FenÃªtre 1 Â· Client</option>
            {hasWindow2 && <option value={2}>FenÃªtre 2 Â· SociÃ©tÃ© (Direct Bill)</option>}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="min-w-0">
            <label className="block text-[11px] font-medium text-[var(--hc-text-2)] mb-1">
              Montant affectÃ© au folio ({currencyCode})
            </label>
            <input
              type="number"
              min={1}
              step="0.01"
              value={payDzd}
              onChange={(e) => setPayDzd(e.target.value)}
              placeholder="5000"
              className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-sm font-mono-num"
            />
          </div>
          <div className="min-w-0">
            <label className="block text-[11px] font-medium text-[var(--hc-text-2)] mb-1">
              {requiresReference ? 'NÂ° ChÃ¨que / Virement *' : 'RÃ©fÃ©rence'}
            </label>
            <input
              type="text"
              required={requiresReference}
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder={requiresReference ? 'Obligatoire' : 'Optionnel'}
              className="w-full h-9 px-2.5 rounded-lg border border-[var(--hc-border-strong)] text-xs min-w-0"
            />
          </div>
        </div>
        {isRefund && (
          <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
            Remboursement : motif obligatoire et X-Manager-PIN requis en RÃ©ception (plafond journalier appliquÃ©).
          </p>
        )}
        {isCash && !isRefund && (
          <>
            <label className="flex items-center gap-2 text-xs text-[var(--hc-text-2)] cursor-pointer">
              <input
                type="checkbox"
                checked={applyStampDuty}
                onChange={(e) => setApplyStampDuty(e.target.checked)}
                className="rounded border-[var(--hc-border-strong)]"
              />
              <span>Appliquer le droit de timbre espÃ¨ces (LF 2025/2026)</span>
            </label>
            {applyStampDuty && parsedPayMinor > 0 && (
              <div className="px-2.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 font-mono-num space-y-0.5">
                <div className="flex justify-between">
                  <span>Folio crÃ©ditÃ© (solde) :</span>
                  <span>{formatDzd(parsedPayMinor, currencyCode)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Droit de timbre espÃ¨ces :</span>
                  <span>+{formatDzd(previewStampMinor, currencyCode)}</span>
                </div>
                <div className="flex justify-between font-semibold border-t border-emerald-200 pt-1">
                  <span>Total espÃ¨ces Ã  encaisser en caisse :</span>
                  <span>{formatDzd(parsedPayMinor + previewStampMinor, currencyCode)}</span>
                </div>
              </div>
            )}
          </>
        )}
        <button
          type="submit"
          className={`w-full h-9 rounded-lg text-white text-xs font-medium ${
            isRefund ? 'bg-rose-700 hover:bg-rose-800' : 'bg-emerald-700 hover:bg-emerald-800'
          }`}
        >
          {isRefund
            ? `Rembourser (${formatDzd(parsedPayMinor, currencyCode)})`
            : `Encaisser${isCash && applyStampDuty && parsedPayMinor > 0 ? ` (${formatDzd(parsedPayMinor + previewStampMinor, currencyCode)})` : ''}`}
        </button>
      </form>
    </div>
  );
}
