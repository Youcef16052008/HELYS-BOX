import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { HelysLogo } from '../components/HelysLogo';
import type { AuthSessionResponse } from './api';
import { AuthCard } from './auth/AuthCard';
import { AuthDetailDrawer } from './auth/AuthDetailDrawer';
import { ARCHITECTURE_PILLARS, AUTH_I18N, PANORAMIC_SCENES } from './auth/authI18n';
import { wrapIndex } from './auth/authUtils';
import type { AuthLang, AuthTheme } from './auth/authUtils';
import './auth/obsidian-auth.css';

interface LoginScreenProps {
  onAuthenticated: (result: AuthSessionResponse) => void;
}

const PILLAR_ICONS = [
  <svg key="privacy" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
  </svg>,
  <svg key="financial" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <line x1="9" y1="15" x2="15" y2="15" />
  </svg>,
  <svg key="offline" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
    <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
  </svg>,
  <svg key="security" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
    <rect x="3" y="11" width="18" height="11" rx="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </svg>,
];

export function LoginScreen({ onAuthenticated }: LoginScreenProps) {
  const [theme, setTheme] = useState<AuthTheme>('dark');
  const [lang, setLang] = useState<AuthLang>('fr');
  const [sceneIdx, setSceneIdx] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pillarIdx, setPillarIdx] = useState(0);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const dict = AUTH_I18N[lang];

  // Sync html lang and dir (RTL for Arabic)
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  // Panoramic background crossfade loop (28s)
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSceneIdx((prev) => (prev + 1) % PANORAMIC_SCENES.length);
    }, 28000);
    return () => window.clearInterval(timer);
  }, [sceneIdx]);

  // Escape closes detail inspector drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && drawerOpen) {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const showToast = useCallback((message: string) => {
    setToastMsg(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 3200);
  }, []);

  const handlePillarMouseMove = (e: MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  return (
    <div className="helys-auth-root" data-theme={theme}>
      {/* Full-bleed panoramic hotel exterior photography (local offline assets, zero interactive hotspots) */}
      <div className="op-bg-stage" aria-hidden="true">
        <div className="op-bg-intro">
          {PANORAMIC_SCENES.map((scene, idx) => (
            <div
              key={scene.id}
              className={`op-bg-slide ${sceneIdx === idx ? 'active' : ''}`}
              style={{ backgroundImage: `url('${scene.url}')` }}
            />
          ))}
        </div>
        <div className="op-bg-scrim" />
      </div>

      <div className="op-shell">
        <header className="op-topbar">
          <div style={{ color: 'var(--text-primary)' }}>
            <HelysLogo variant="full" size="md" />
          </div>

          <div className="op-top-controls">
            <div className="op-control-pill op-scene-pill" role="group" aria-label={dict.ariaScenes}>
              {PANORAMIC_SCENES.map((scene, idx) => (
                <button
                  key={scene.id}
                  type="button"
                  aria-pressed={sceneIdx === idx}
                  className={`op-pill-btn ${sceneIdx === idx ? 'active' : ''}`}
                  onClick={() => setSceneIdx(idx)}
                >
                  {scene.id}
                </button>
              ))}
            </div>

            <div className="op-control-pill" role="group" aria-label={dict.ariaLang}>
              <button
                type="button"
                aria-pressed={lang === 'fr'}
                className={`op-pill-btn ${lang === 'fr' ? 'active' : ''}`}
                onClick={() => setLang('fr')}
              >
                FR
              </button>
              <button
                type="button"
                aria-pressed={lang === 'en'}
                className={`op-pill-btn ${lang === 'en' ? 'active' : ''}`}
                onClick={() => setLang('en')}
              >
                EN
              </button>
              <button
                type="button"
                aria-pressed={lang === 'ar'}
                className={`op-pill-btn ${lang === 'ar' ? 'active' : ''}`}
                onClick={() => setLang('ar')}
              >
                AR
              </button>
            </div>

            <button
              type="button"
              className="op-theme-btn"
              aria-label={dict.ariaTheme}
              aria-pressed={theme === 'light'}
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            >
              <svg
                className="op-theme-icon op-icon-sun"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
              <svg
                className="op-theme-icon op-icon-moon"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
              >
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            </button>
          </div>
        </header>

        <main className="op-stage">
          <section className="op-left-zone">
            <div className="op-hero-copy">
              <h1 className="op-hero-title">{dict.headline}</h1>
              <p className="op-hero-sub">{dict.subline}</p>
            </div>

            <div className="op-pillars-grid">
              {ARCHITECTURE_PILLARS.map((pillar, idx) => (
                <button
                  key={pillar.slot}
                  type="button"
                  className="op-pillar-card"
                  onMouseMove={handlePillarMouseMove}
                  onClick={() => {
                    setPillarIdx(idx);
                    setDrawerOpen(true);
                  }}
                >
                  <div className="op-pillar-top">
                    <div className="op-pillar-icon" aria-hidden="true">
                      {PILLAR_ICONS[idx]}
                    </div>
                    <div className="op-pillar-title">{dict[pillar.titleKey]}</div>
                    <p className="op-pillar-summary">{dict[pillar.sumKey]}</p>
                  </div>
                  <span className="op-pillar-link">{dict.detailsBtn}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="op-right-zone">
            <AuthCard
              lang={lang}
              drawerOpen={drawerOpen}
              onAuthenticated={onAuthenticated}
              onToast={showToast}
            />
          </section>
        </main>
      </div>

      <AuthDetailDrawer
        open={drawerOpen}
        pillarIndex={pillarIdx}
        lang={lang}
        icon={PILLAR_ICONS[pillarIdx]}
        onClose={() => setDrawerOpen(false)}
        onPrev={() => setPillarIdx((i) => wrapIndex(i, -1, ARCHITECTURE_PILLARS.length))}
        onNext={() => setPillarIdx((i) => wrapIndex(i, 1, ARCHITECTURE_PILLARS.length))}
      />

      <div className={`op-toast ${toastMsg ? 'show' : ''}`} role="status" aria-live="polite">
        <span className="op-toast-dot" aria-hidden="true" />
        <span>{toastMsg ?? ''}</span>
      </div>
    </div>
  );
}
