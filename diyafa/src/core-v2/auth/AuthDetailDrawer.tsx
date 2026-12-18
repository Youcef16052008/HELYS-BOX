import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { ARCHITECTURE_PILLARS, AUTH_I18N } from './authI18n';
import type { AuthLang } from './authUtils';

export interface AuthDetailDrawerProps {
  open: boolean;
  pillarIndex: number;
  lang: AuthLang;
  icon: ReactNode;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
}

export function AuthDetailDrawer({
  open,
  pillarIndex,
  lang,
  icon,
  onClose,
  onPrev,
  onNext,
}: AuthDetailDrawerProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const dict = AUTH_I18N[lang];
  const pillar = ARCHITECTURE_PILLARS[pillarIndex] ?? ARCHITECTURE_PILLARS[0];

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => closeBtnRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  return (
    <>
      <div
        className={`op-drawer-backdrop ${open ? 'open' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`op-drawer ${open ? 'open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-hidden={!open}
        aria-labelledby="helys-drawer-title"
      >
        <div className="op-drawer-head">
          <div>
            <div className="op-drawer-meta">
              <span className="op-drawer-idx">
                0{pillarIndex + 1} / 0{ARCHITECTURE_PILLARS.length}
              </span>
              <span className="op-verified-pill">{dict.verifiedPill}</span>
            </div>
            <div className="op-drawer-title-row">
              <div className="op-drawer-icon" aria-hidden="true">
                {icon}
              </div>
              <h2 id="helys-drawer-title" className="op-drawer-title">
                {dict[pillar.titleKey]}
              </h2>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            className="op-drawer-close"
            onClick={onClose}
            aria-label={dict.ariaCloseDrawer}
            tabIndex={open ? 0 : -1}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="op-drawer-body">
          {ARCHITECTURE_PILLARS.map((item, idx) => {
            const isActive = idx === pillarIndex;
            const itemContent = item[lang === 'ar' ? 'fr' : lang];
            return (
              <div
                key={item.slot}
                className="op-drawer-panel"
                data-agent-slot={item.slot}
                hidden={!isActive}
              >
                {itemContent.specs.map((spec) => (
                  <div key={spec.h} className="op-spec-card">
                    <h4>{spec.h}</h4>
                    <p>{spec.p}</p>
                  </div>
                ))}

                <div className="op-guarantee-box">
                  <span className="op-guarantee-label">{dict.guaranteeLabel}</span>
                  <span className="op-guarantee-text">{itemContent.guarantee}</span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="op-drawer-foot">
          <button
            type="button"
            className="op-nav-btn"
            onClick={onPrev}
            tabIndex={open ? 0 : -1}
          >
            {dict.drawerPrev}
          </button>
          <button
            type="button"
            className="op-nav-btn"
            onClick={onNext}
            tabIndex={open ? 0 : -1}
          >
            {dict.drawerNext}
          </button>
        </div>
      </aside>
    </>
  );
}
