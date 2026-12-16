import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../api';
import type { AuthSessionResponse, DeskOperator } from '../api';
import { AUTH_I18N } from './authI18n';
import { appendPinDigit, backspacePin, isValidPin } from './authUtils';
import type { AuthLang } from './authUtils';

interface AuthPinPanelProps {
  lang: AuthLang;
  drawerOpen: boolean;
  operators: readonly DeskOperator[];
  submitting: boolean;
  verifiedSuccess: boolean;
  setSubmitting: (v: boolean) => void;
  setErrorMsg: (msg: string | null) => void;
  onToast: (message: string) => void;
  onSuccess: (res: AuthSessionResponse, toastMessage: string) => void;
}

export function AuthPinPanel({
  lang,
  drawerOpen,
  operators,
  submitting,
  verifiedSuccess,
  setSubmitting,
  setErrorMsg,
  onToast,
  onSuccess,
}: AuthPinPanelProps) {
  const dict = AUTH_I18N[lang];
  const [selectedOperator, setSelectedOperator] = useState(operators[0]?.username ?? 'reception');
  const [pinValue, setPinValue] = useState('');

  useEffect(() => {
    if (operators.length && !operators.some((o) => o.username === selectedOperator)) {
      setSelectedOperator(operators[0].username);
    }
  }, [operators, selectedOperator]);

  const submitPin = useCallback(
    async (pinToSubmit: string) => {
      setErrorMsg(null);
      if (!isValidPin(pinToSubmit)) {
        setErrorMsg(dict.toastPinShort);
        onToast(dict.toastPinShort);
        return;
      }

      setSubmitting(true);
      try {
        const data = await apiRequest<AuthSessionResponse>('/auth/pin', {
          method: 'POST',
          body: JSON.stringify({ operator: selectedOperator, pin: pinToSubmit }),
        });
        onSuccess(data, dict.toastPin);
      } catch (err) {
        setPinValue('');
        setErrorMsg(err instanceof Error ? err.message : dict.toastPinShort);
      } finally {
        setSubmitting(false);
      }
    },
    [dict.toastPin, dict.toastPinShort, onSuccess, onToast, selectedOperator, setErrorMsg, setSubmitting]
  );

  // Physical keyboard support for 4-digit Desk PIN
  useEffect(() => {
    if (drawerOpen || submitting) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        setPinValue((prev) => appendPinDigit(prev, e.key));
        setErrorMsg(null);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setPinValue((prev) => backspacePin(prev));
      } else if (e.key === 'Enter' && pinValue.length === 4) {
        e.preventDefault();
        void submitPin(pinValue);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, pinValue, setErrorMsg, submitPin, submitting]);

  const operatorLabel = (op: DeskOperator) => {
    if (op.slot === 'morning') return `${dict.opMorning} · ${op.fullName}`;
    if (op.slot === 'night') return `${dict.opNight} · ${op.fullName}`;
    if (op.slot === 'manager') return `${dict.opManager} · ${op.fullName}`;
    return `${op.fullName} (${op.role})`;
  };

  return (
    <form
      className="op-tab-panel"
      onSubmit={(e) => {
        e.preventDefault();
        void submitPin(pinValue);
      }}
      noValidate
    >
      <div className="op-field">
        <div className="op-field-head">
          <label className="op-field-label" htmlFor="op-pin-operator">
            {dict.lblOperator}
          </label>
        </div>
        <div className="op-input-wrap">
          <select
            id="op-pin-operator"
            className="op-field-select"
            value={selectedOperator}
            onChange={(e) => {
              setSelectedOperator(e.target.value);
              setPinValue('');
              setErrorMsg(null);
            }}
          >
            {operators.map((op) => (
              <option key={op.username} value={op.username}>
                {operatorLabel(op)}
              </option>
            ))}
          </select>
          <svg
            className="op-select-chevron"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </div>
      </div>

      <div className="op-pin-dots" aria-label={dict.ariaPinDots} data-testid="pin-dots">
        {[0, 1, 2, 3].map((idx) => (
          <span key={idx} className={`op-pin-dot ${idx < pinValue.length ? 'filled' : ''}`} />
        ))}
      </div>

      <div className="op-pin-grid">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
          <button
            key={digit}
            type="button"
            className="op-pin-key"
            onClick={() => {
              setPinValue((prev) => appendPinDigit(prev, digit));
              setErrorMsg(null);
            }}
          >
            {digit}
          </button>
        ))}
        <button
          type="button"
          className="op-pin-key util"
          onClick={() => {
            setPinValue('');
            setErrorMsg(null);
          }}
        >
          {dict.pinClear}
        </button>
        <button
          type="button"
          className="op-pin-key"
          onClick={() => {
            setPinValue((prev) => appendPinDigit(prev, '0'));
            setErrorMsg(null);
          }}
        >
          0
        </button>
        <button
          type="button"
          className="op-pin-key util"
          aria-label={dict.ariaPinBack}
          onClick={() => setPinValue((prev) => backspacePin(prev))}
        >
          ⌫
        </button>
      </div>

      <button
        type="submit"
        disabled={submitting}
        className={`op-cta-btn ${verifiedSuccess ? 'success' : ''}`}
      >
        {submitting ? (
          <>
            <span className="op-spinner" aria-hidden="true" />
            <span>{dict.verifying}</span>
          </>
        ) : verifiedSuccess ? (
          <>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6">
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span>{dict.verified}</span>
          </>
        ) : (
          <span>{dict.btnPin}</span>
        )}
      </button>
    </form>
  );
}
