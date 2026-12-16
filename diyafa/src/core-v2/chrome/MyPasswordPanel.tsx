import { useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { LocaleId } from './preferences';

interface MyPasswordPanelProps {
  locale: LocaleId;
}

const COPY: Record<
  LocaleId,
  {
    heading: string;
    desc: string;
    currentLabel: string;
    newLabel: string;
    confirmLabel: string;
    submit: string;
    submitting: string;
    success: string;
    mismatch: string;
    weak: string;
    offlineNote: string;
  }
> = {
  fr: {
    heading: 'Mon mot de passe',
    desc: "Changez votre propre mot de passe. Aucun email n'est envoyé : cette installation fonctionne hors-ligne.",
    currentLabel: 'Mot de passe actuel',
    newLabel: 'Nouveau mot de passe (10 caracteres minimum)',
    confirmLabel: 'Confirmer le nouveau mot de passe',
    submit: 'Changer mon mot de passe',
    submitting: 'Modification...',
    success: 'Mot de passe modifie. Il sera demande a la prochaine connexion.',
    mismatch: 'Les deux nouveaux mots de passe ne correspondent pas.',
    weak: 'Le nouveau mot de passe doit contenir au moins 10 caracteres.',
    offlineNote:
      "Si vous oubliez votre mot de passe, seul un administrateur present sur cette machine peut le reinitialiser.",
  },
  en: {
    heading: 'My password',
    desc: 'Change your own password. No email is sent: this installation runs offline.',
    currentLabel: 'Current password',
    newLabel: 'New password (10 characters minimum)',
    confirmLabel: 'Confirm new password',
    submit: 'Change my password',
    submitting: 'Updating...',
    success: 'Password changed. It will be required at next sign-in.',
    mismatch: 'The two new passwords do not match.',
    weak: 'The new password must be at least 10 characters.',
    offlineNote:
      'If you forget your password, only an administrator present on this machine can reset it.',
  },
  ar: {
    heading: 'كلمة سري',
    desc: 'غيّر كلمة سرك الخاصة. لا يُرسَل أي بريد: هذا التثبيت يعمل دون اتصال.',
    currentLabel: 'كلمة السر الحالية',
    newLabel: 'كلمة سر جديدة (10 أحرف على الأقل)',
    confirmLabel: 'تأكيد كلمة السر الجديدة',
    submit: 'تغيير كلمة سري',
    submitting: 'جار التعديل...',
    success: 'تم تغيير كلمة السر. ستُطلب عند الاتصال القادم.',
    mismatch: 'كلمتا السر الجديدتان غير متطابقتين.',
    weak: 'يجب أن تحتوي كلمة السر الجديدة على 10 أحرف على الأقل.',
    offlineNote: 'إذا نسيت كلمة سرك، يمكن لمدير النظام الموجود على هذا الجهاز إعادة تعيينها فقط.',
  },
};

export function MyPasswordPanel({ locale }: MyPasswordPanelProps) {
  const c = COPY[locale] ?? COPY.fr;

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (newPassword.length < 10) {
      setError(c.weak);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(c.mismatch);
      return;
    }

    setSaving(true);
    try {
      await apiRequest<{ ok: boolean }>('/auth/password', {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setNotice(c.success);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Modification impossible.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="rounded-xl p-5 space-y-3"
      style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)' }}
      data-testid="settings-my-password"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <ShieldCheck className="w-4 h-4 mt-1 shrink-0" style={{ color: 'var(--hc-text-2)' }} aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="text-base font-semibold" style={{ color: 'var(--hc-text-1)' }}>
            {c.heading}
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--hc-text-2)' }}>
            {c.desc}
          </p>
        </div>
      </div>

      {error && (
        <div
          className="p-3 rounded-lg text-xs"
          style={{ background: 'var(--hc-rose-soft)', color: 'var(--hc-rose-text)' }}
          data-testid="my-password-error"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          className="p-3 rounded-lg text-xs"
          style={{ background: 'var(--hc-emerald-soft)', color: 'var(--hc-emerald-text)' }}
          data-testid="my-password-notice"
        >
          {notice}
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid sm:grid-cols-3 gap-3" data-testid="my-password-form">
        <label className="space-y-1 text-xs" style={{ color: 'var(--hc-text-2)' }}>
          <span>{c.currentLabel}</span>
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            autoComplete="current-password"
            required
            className="w-full h-9 px-3 rounded-lg text-xs"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
            data-testid="my-password-current"
          />
        </label>
        <label className="space-y-1 text-xs" style={{ color: 'var(--hc-text-2)' }}>
          <span>{c.newLabel}</span>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
            minLength={10}
            required
            className="w-full h-9 px-3 rounded-lg text-xs"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
            data-testid="my-password-new"
          />
        </label>
        <label className="space-y-1 text-xs" style={{ color: 'var(--hc-text-2)' }}>
          <span>{c.confirmLabel}</span>
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            minLength={10}
            required
            className="w-full h-9 px-3 rounded-lg text-xs"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
            data-testid="my-password-confirm"
          />
        </label>
        <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px]" style={{ color: 'var(--hc-text-3)' }}>
            {c.offlineNote}
          </p>
          <button
            type="submit"
            disabled={saving}
            className="px-3 h-9 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
            style={{ background: 'var(--hc-copper)', color: 'var(--hc-copper-fg)' }}
            data-testid="my-password-submit"
          >
            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{saving ? c.submitting : c.submit}</span>
          </button>
        </div>
      </form>
    </section>
  );
}
