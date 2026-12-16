import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { apiRequest, setInMemoryAuthToken } from '../api';
import type { AuthSessionResponse, DeskOperator } from '../api';
import { AUTH_I18N } from './authI18n';
import { AuthPinPanel } from './AuthPinPanel';
import { AuthRegisterPanel } from './AuthRegisterPanel';
import { validateLoginInput, validateRecoveryEmail } from './authUtils';
import type { AuthLang, AuthTabId } from './authUtils';

export interface AuthCardProps {
  lang: AuthLang;
  drawerOpen: boolean;
  onAuthenticated: (result: AuthSessionResponse) => void;
  onToast: (message: string) => void;
}

const FALLBACK_OPERATORS: readonly DeskOperator[] = [
  { id: 2, username: 'reception', fullName: 'Samira Touati', role: 'RECEPTION', slot: 'morning' },
  { id: 4, username: 'auditor', fullName: 'Rachid Mansouri', role: 'AUDITOR', slot: 'night' },
  { id: 1, username: 'manager', fullName: 'Karim Benali', role: 'MANAGER', slot: 'manager' },
];

const TAB_ORDER: readonly AuthTabId[] = ['login', 'register', 'pin'];

export function AuthCard({ lang, drawerOpen, onAuthenticated, onToast }: AuthCardProps) {
  const dict = AUTH_I18N[lang];
  const [activeTab, setActiveTab] = useState<AuthTabId>('login');
  const [recoveryOpen, setRecoveryOpen] = useState(false);

  const [loginId, setLoginId] = useState('');
  const [loginPwd, setLoginPwd] = useState('');
  const [remember, setRemember] = useState(true);
  const [showLoginPwd, setShowLoginPwd] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState('');

  const [operators, setOperators] = useState<readonly DeskOperator[]>(FALLBACK_OPERATORS);
  const [submitting, setSubmitting] = useState(false);
  const [verifiedSuccess, setVerifiedSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loginInputRef = useRef<HTMLInputElement | null>(null);
  const recoveryInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ operators: DeskOperator[] }>('/auth/operators')
      .then((res) => {
        if (active && res.operators?.length) setOperators(res.operators);
      })
      .catch(() => {
        // Fallback operator descriptors remain available offline
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia('(min-width: 1025px)').matches) return;
    const timer = window.setTimeout(() => {
      loginInputRef.current?.focus({ preventScroll: true });
    }, 420);
    return () => window.clearTimeout(timer);
  }, []);

  const switchTab = (tab: AuthTabId) => {
    setActiveTab(tab);
    setErrorMsg(null);
    setVerifiedSuccess(false);
    if (tab === 'login') setRecoveryOpen(false);
  };

  const completeAuth = useCallback(
    (res: AuthSessionResponse, toastMessage: string) => {
      if (res.token) setInMemoryAuthToken(res.token);
      setVerifiedSuccess(true);
      onToast(toastMessage);
      window.setTimeout(() => {
        onAuthenticated(res);
      }, 420);
    },
    [onAuthenticated, onToast]
  );

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const check = validateLoginInput(loginId, loginPwd);
    if (check === 'missing_identifier') {
      setErrorMsg(dict.errMissingId);
      return;
    }
    if (check === 'missing_password') {
      setErrorMsg(dict.errMissingPwd);
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiRequest<AuthSessionResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: loginId.trim(), password: loginPwd, remember }),
      });
      completeAuth(data, dict.toastLogin);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : dict.errMissingPwd);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoverySubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!validateRecoveryEmail(recoveryEmail)) {
      setErrorMsg(dict.errInvalidEmail);
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest<{ ok: boolean }>('/auth/recovery', {
        method: 'POST',
        body: JSON.stringify({ email: recoveryEmail.trim() }),
      });
      setVerifiedSuccess(true);
      onToast(dict.toastRecovery);
      window.setTimeout(() => {
        setVerifiedSuccess(false);
        setRecoveryOpen(false);
        setRecoveryEmail('');
      }, 1100);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : dict.errInvalidEmail);
    } finally {
      setSubmitting(false);
    }
  };

  const activeIdx = TAB_ORDER.indexOf(activeTab);

  const renderCtaContent = (idleLabel: string) => {
    if (submitting) {
      return (
        <>
          <span className="op-spinner" aria-hidden="true" />
          <span>{dict.verifying}</span>
        </>
      );
    }
    if (verifiedSuccess) {
      return (
        <>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <span>{dict.verified}</span>
        </>
      );
    }
    return <span>{idleLabel}</span>;
  };

  return (
    <div className="op-auth-card">
      <div className="op-seg-tabs" role="tablist">
        <div
          className="op-seg-thumb"
          style={{ transform: `translateX(${activeIdx * 100}%)` }}
          aria-hidden="true"
        />
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'login'}
          className={`op-seg-btn ${activeTab === 'login' ? 'active' : ''}`}
          onClick={() => switchTab('login')}
        >
          {dict.tabLogin}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'register'}
          className={`op-seg-btn ${activeTab === 'register' ? 'active' : ''}`}
          onClick={() => switchTab('register')}
        >
          {dict.tabRegister}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pin'}
          className={`op-seg-btn ${activeTab === 'pin' ? 'active' : ''}`}
          onClick={() => switchTab('pin')}
        >
          {dict.tabPin}
        </button>
      </div>

      {errorMsg && (
        <div className="op-error-alert" role="alert">
          {errorMsg}
        </div>
      )}

      {activeTab === 'login' && !recoveryOpen && (
        <form className="op-tab-panel" onSubmit={(e) => void handleLoginSubmit(e)} noValidate>
          <div className="op-field">
            <div className="op-field-head">
              <label className="op-field-label" htmlFor="op-login-email">
                {dict.lblEmail}
              </label>
            </div>
            <input
              ref={loginInputRef}
              id="op-login-email"
              className="op-field-input"
              type="text"
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              placeholder={dict.phEmail}
              autoComplete="username"
              required
            />
          </div>

          <div className="op-field">
            <div className="op-field-head">
              <label className="op-field-label" htmlFor="op-login-pwd">
                {dict.lblPwd}
              </label>
              <button
                type="button"
                className="op-text-link"
                onClick={() => {
                  setErrorMsg(null);
                  setRecoveryOpen(true);
                  window.setTimeout(() => recoveryInputRef.current?.focus(), 40);
                }}
              >
                {dict.lblForgot}
              </button>
            </div>
            <div className="op-input-wrap">
              <input
                id="op-login-pwd"
                className="op-field-input has-eye"
                type={showLoginPwd ? 'text' : 'password'}
                value={loginPwd}
                onChange={(e) => setLoginPwd(e.target.value)}
                placeholder={dict.phPwd}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="op-eye-btn"
                aria-label={dict.ariaTogglePwd}
                onClick={() => setShowLoginPwd((v) => !v)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                  <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              </button>
            </div>
          </div>

          <label className="op-check-row">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            <span>{dict.lblRemember}</span>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className={`op-cta-btn ${verifiedSuccess ? 'success' : ''}`}
          >
            {renderCtaContent(dict.btnLogin)}
          </button>
        </form>
      )}

      {activeTab === 'login' && recoveryOpen && (
        <form className="op-tab-panel" onSubmit={(e) => void handleRecoverySubmit(e)} noValidate>
          <p className="op-recovery-note">{dict.recoveryNote}</p>
          <div className="op-field">
            <div className="op-field-head">
              <label className="op-field-label" htmlFor="op-rec-email">
                {dict.lblWorkEmail}
              </label>
            </div>
            <input
              ref={recoveryInputRef}
              id="op-rec-email"
              className="op-field-input"
              type="email"
              value={recoveryEmail}
              onChange={(e) => setRecoveryEmail(e.target.value)}
              placeholder={dict.phEmail}
              required
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className={`op-cta-btn ${verifiedSuccess ? 'success' : ''}`}
          >
            {renderCtaContent(dict.btnRecovery)}
          </button>

          <button
            type="button"
            className="op-back-link"
            onClick={() => {
              setErrorMsg(null);
              setRecoveryOpen(false);
            }}
          >
            {dict.backToLogin}
          </button>
        </form>
      )}

      {activeTab === 'register' && (
        <AuthRegisterPanel
          lang={lang}
          submitting={submitting}
          verifiedSuccess={verifiedSuccess}
          setSubmitting={setSubmitting}
          setErrorMsg={setErrorMsg}
          onSuccess={completeAuth}
        />
      )}

      {activeTab === 'pin' && (
        <AuthPinPanel
          lang={lang}
          drawerOpen={drawerOpen}
          operators={operators}
          submitting={submitting}
          verifiedSuccess={verifiedSuccess}
          setSubmitting={setSubmitting}
          setErrorMsg={setErrorMsg}
          onToast={onToast}
          onSuccess={completeAuth}
        />
      )}

      <div className="op-card-footer">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="11" width="18" height="11" rx="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
        <span>{dict.trustFooter}</span>
      </div>
    </div>
  );
}
