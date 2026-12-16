import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { apiRequest } from '../api';
import type { AuthSessionResponse } from '../api';
import { AUTH_I18N } from './authI18n';
import {
  computePasswordStrength,
  getStrengthBarColor,
  validateRegisterInput,
} from './authUtils';
import type { AuthLang, StructureMode } from './authUtils';

interface AuthRegisterPanelProps {
  lang: AuthLang;
  submitting: boolean;
  verifiedSuccess: boolean;
  setSubmitting: (v: boolean) => void;
  setErrorMsg: (msg: string | null) => void;
  onSuccess: (res: AuthSessionResponse, toastMessage: string) => void;
}

export function AuthRegisterPanel({
  lang,
  submitting,
  verifiedSuccess,
  setSubmitting,
  setErrorMsg,
  onSuccess,
}: AuthRegisterPanelProps) {
  const dict = AUTH_I18N[lang];
  const [regHotel, setRegHotel] = useState('');
  const [structureMode, setStructureMode] = useState<StructureMode>('SINGLE');
  const [regEmail, setRegEmail] = useState('');
  const [regPwd, setRegPwd] = useState('');
  const [showRegPwd, setShowRegPwd] = useState(false);

  useEffect(() => {
    setErrorMsg(null);
  }, [setErrorMsg]);

  const pwdScore = computePasswordStrength(regPwd);
  const strengthColor = getStrengthBarColor(pwdScore);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const check = validateRegisterInput({ hotelName: regHotel, email: regEmail, password: regPwd });
    if (check === 'invalid_hotel') {
      setErrorMsg(dict.errInvalidHotel);
      return;
    }
    if (check === 'invalid_email') {
      setErrorMsg(dict.errInvalidEmail);
      return;
    }
    if (check === 'weak_password') {
      setErrorMsg(dict.errWeakPwd);
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiRequest<AuthSessionResponse>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          hotelName: regHotel.trim(),
          structureMode,
          email: regEmail.trim(),
          password: regPwd,
        }),
      });
      onSuccess(data, dict.toastRegister);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : dict.errInvalidHotel);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="op-tab-panel" onSubmit={(e) => void handleSubmit(e)} noValidate>
      <div className="op-field">
        <div className="op-field-head">
          <label className="op-field-label" htmlFor="op-reg-hotel">
            {dict.lblHotelName}
          </label>
        </div>
        <input
          id="op-reg-hotel"
          className="op-field-input"
          type="text"
          value={regHotel}
          onChange={(e) => setRegHotel(e.target.value)}
          placeholder={dict.phHotelName}
          required
        />
      </div>

      <div className="op-field">
        <div className="op-field-head">
          <span className="op-field-label">{dict.lblStructure}</span>
        </div>
        <div className="op-mode-selector" role="group" aria-label={dict.lblStructure}>
          <button
            type="button"
            aria-pressed={structureMode === 'SINGLE'}
            className={`op-mode-opt ${structureMode === 'SINGLE' ? 'active' : ''}`}
            onClick={() => setStructureMode('SINGLE')}
          >
            {dict.modeSingle}
          </button>
          <button
            type="button"
            aria-pressed={structureMode === 'MULTI'}
            className={`op-mode-opt ${structureMode === 'MULTI' ? 'active' : ''}`}
            onClick={() => setStructureMode('MULTI')}
          >
            {dict.modeMulti}
          </button>
        </div>
      </div>

      <div className="op-field">
        <div className="op-field-head">
          <label className="op-field-label" htmlFor="op-reg-email">
            {dict.lblWorkEmail}
          </label>
        </div>
        <input
          id="op-reg-email"
          className="op-field-input"
          type="email"
          value={regEmail}
          onChange={(e) => setRegEmail(e.target.value)}
          placeholder={dict.phWorkEmail}
          autoComplete="email"
          required
        />
      </div>

      <div className="op-field">
        <div className="op-field-head">
          <label className="op-field-label" htmlFor="op-reg-pwd">
            {dict.lblPwd}
          </label>
          {pwdScore > 0 && (
            <span className="op-text-link" style={{ color: strengthColor }}>
              {dict.strengthLabels[pwdScore]}
            </span>
          )}
        </div>
        <div className="op-input-wrap">
          <input
            id="op-reg-pwd"
            className="op-field-input has-eye"
            type={showRegPwd ? 'text' : 'password'}
            value={regPwd}
            onChange={(e) => setRegPwd(e.target.value)}
            placeholder={dict.phNewPwd}
            autoComplete="new-password"
            required
          />
          <button
            type="button"
            className="op-eye-btn"
            aria-label={dict.ariaTogglePwd}
            onClick={() => setShowRegPwd((v) => !v)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
              <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>
        </div>
        <div className="op-strength-bars" aria-hidden="true">
          {[0, 1, 2, 3].map((idx) => (
            <span
              key={idx}
              className="op-strength-bar"
              style={{ backgroundColor: idx < pwdScore ? strengthColor : undefined }}
            />
          ))}
        </div>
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
          <span>{dict.btnRegister}</span>
        )}
      </button>
    </form>
  );
}
