import { useCallback, useEffect, useState } from 'react';
import { KeyRound, RefreshCw, ShieldCheck, UserPlus, Users, UserX, UserCheck } from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { UserRole } from '../api';
import type { LocaleId } from './preferences';

interface StaffMember {
  id: number;
  username: string;
  email: string | null;
  fullName: string;
  role: UserRole;
  cashierNo: number | null;
  isActive: boolean;
  createdAt: string;
}

interface StaffListResponse {
  staff: StaffMember[];
}

const CREATABLE_ROLES: readonly UserRole[] = ['RECEPTION', 'HOUSEKEEPING', 'AUDITOR', 'MANAGER'];
const MANAGER_CREATABLE_ROLES: readonly UserRole[] = ['RECEPTION', 'HOUSEKEEPING', 'AUDITOR'];

const COPY: Record<
  LocaleId,
  {
    heading: string;
    desc: string;
    addToggle: string;
    roleLabel: string;
    nameLabel: string;
    usernameLabel: string;
    passwordLabel: string;
    submit: string;
    submitting: string;
    empty: string;
    active: string;
    inactive: string;
    disable: string;
    enable: string;
    resetPassword: string;
    newPassword: string;
    confirmReset: string;
    refresh: string;
    roleAdmin: string;
    roleManager: string;
    roleReception: string;
    roleHousekeeping: string;
    roleAuditor: string;
    passwordHint: string;
    created: string;
    disabled: string;
    enabled: string;
    resetDone: string;
    selfDisableBlocked: string;
  }
> = {
  fr: {
    heading: 'Equipe & Comptes',
    desc: "Creez les comptes Reception, Housekeeping et Audit avec un mot de passe propre a chacun. Chaque action est journalisee en base.",
    addToggle: 'Creer un compte',
    roleLabel: 'Role',
    nameLabel: 'Nom complet',
    usernameLabel: 'Identifiant ou email',
    passwordLabel: 'Mot de passe (10 caracteres minimum)',
    submit: 'Creer le compte',
    submitting: 'Creation...',
    empty: 'Aucun compte pour le moment.',
    active: 'Actif',
    inactive: 'Desactive',
    disable: 'Desactiver',
    enable: 'Reactiver',
    resetPassword: 'Reinitialiser',
    newPassword: 'Nouveau mot de passe',
    confirmReset: 'Valider',
    refresh: 'Rafraichir',
    roleAdmin: 'Administrateur',
    roleManager: 'Direction',
    roleReception: 'Reception',
    roleHousekeeping: 'Housekeeping',
    roleAuditor: 'Audit',
    passwordHint: 'Le mot de passe par defaut helys2026 est refuse en production.',
    created: 'Compte cree.',
    disabled: 'Compte desactive.',
    enabled: 'Compte reactive.',
    resetDone: 'Mot de passe reinitialise.',
    selfDisableBlocked: 'Impossible de desactiver son propre compte.',
  },
  en: {
    heading: 'Team & Accounts',
    desc: 'Create Reception, Housekeeping and Audit accounts with an individual password. Every action is journaled in the database.',
    addToggle: 'Create account',
    roleLabel: 'Role',
    nameLabel: 'Full name',
    usernameLabel: 'Username or email',
    passwordLabel: 'Password (10 characters minimum)',
    submit: 'Create account',
    submitting: 'Creating...',
    empty: 'No account yet.',
    active: 'Active',
    inactive: 'Disabled',
    disable: 'Disable',
    enable: 'Enable',
    resetPassword: 'Reset',
    newPassword: 'New password',
    confirmReset: 'Confirm',
    refresh: 'Refresh',
    roleAdmin: 'Administrator',
    roleManager: 'Management',
    roleReception: 'Reception',
    roleHousekeeping: 'Housekeeping',
    roleAuditor: 'Audit',
    passwordHint: 'The default password helys2026 is rejected in production.',
    created: 'Account created.',
    disabled: 'Account disabled.',
    enabled: 'Account enabled.',
    resetDone: 'Password reset.',
    selfDisableBlocked: 'You cannot disable your own account.',
  },
  ar: {
    heading: 'الفريق والحسابات',
    desc: 'أنشئ حسابات الاستقبال والتدبير والمراجعة بكلمة سر خاصة لكل واحد. كل عملية تُسجَّل في قاعدة البيانات.',
    addToggle: 'إنشاء حساب',
    roleLabel: 'الدور',
    nameLabel: 'الاسم الكامل',
    usernameLabel: 'المعرف أو البريد',
    passwordLabel: 'كلمة السر (10 أحرف على الأقل)',
    submit: 'إنشاء الحساب',
    submitting: 'جار الإنشاء...',
    empty: 'لا يوجد أي حساب حاليا.',
    active: 'نشط',
    inactive: 'معطَّل',
    disable: 'تعطيل',
    enable: 'تفعيل',
    resetPassword: 'إعادة التعيين',
    newPassword: 'كلمة سر جديدة',
    confirmReset: 'تأكيد',
    refresh: 'تحديث',
    roleAdmin: 'مدير النظام',
    roleManager: 'الإدارة',
    roleReception: 'الاستقبال',
    roleHousekeeping: 'التدبير',
    roleAuditor: 'المراجعة',
    passwordHint: 'كلمة السر الافتراضية helys2026 مرفوضة في الإنتاج.',
    created: 'تم إنشاء الحساب.',
    disabled: 'تم تعطيل الحساب.',
    enabled: 'تم تفعيل الحساب.',
    resetDone: 'تمت إعادة تعيين كلمة السر.',
    selfDisableBlocked: 'لا يمكن تعطيل حسابك الخاص.',
  },
};

function roleLabel(c: (typeof COPY)['fr'], role: UserRole): string {
  switch (role) {
    case 'ADMIN':
      return c.roleAdmin;
    case 'MANAGER':
      return c.roleManager;
    case 'RECEPTION':
      return c.roleReception;
    case 'HOUSEKEEPING':
      return c.roleHousekeeping;
    default:
      return c.roleAuditor;
  }
}

function roleBadgeStyle(role: UserRole): React.CSSProperties {
  if (role === 'ADMIN' || role === 'MANAGER') {
    return { background: 'var(--hc-copper-soft)', color: 'var(--hc-copper-strong)', border: '1px solid var(--hc-copper-border)' };
  }
  return { background: 'var(--hc-bg-surface-2)', color: 'var(--hc-text-2)', border: '1px solid var(--hc-border)' };
}

export interface StaffAccountsPanelProps {
  locale: LocaleId;
  userRole: UserRole;
  /** Identifiant du compte connecte : interdit l'auto-desactivation cote client. */
  currentUserId?: number;
}

export function StaffAccountsPanel({ locale, userRole, currentUserId }: StaffAccountsPanelProps) {
  const c = COPY[locale] ?? COPY.fr;
  const canManage = userRole === 'ADMIN' || userRole === 'MANAGER';
  const creatableRoles = userRole === 'ADMIN' ? CREATABLE_ROLES : MANAGER_CREATABLE_ROLES;

  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    fullName: '',
    username: '',
    password: '',
    role: 'RECEPTION' as UserRole,
  });
  const [resetTarget, setResetTarget] = useState<number | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<StaffListResponse>('/staff');
      setStaff(data.staff);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Impossible de charger les comptes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!canManage) return;
    let active = true;
    apiRequest<StaffListResponse>('/staff')
      .then((data) => {
        if (!active) return;
        setStaff(data.staff);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Impossible de charger les comptes.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canManage]);

  if (!canManage) return null;

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest<{ staff: StaffMember }>('/staff', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setNotice(c.created);
      setForm({ fullName: '', username: '', password: '', role: 'RECEPTION' });
      setShowForm(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Creation impossible.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(member: StaffMember) {
    if (member.isActive && currentUserId !== undefined && member.id === currentUserId) {
      setError(c.selfDisableBlocked);
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await apiRequest<{ staff: StaffMember }>(`/staff/${member.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !member.isActive }),
      });
      setNotice(member.isActive ? c.disabled : c.enabled);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Mise a jour impossible.');
    }
  }

  async function handleReset(id: number) {
    setError(null);
    setNotice(null);
    try {
      await apiRequest<{ ok: boolean }>(`/staff/${id}/password`, {
        method: 'PATCH',
        body: JSON.stringify({ password: resetPassword }),
      });
      setNotice(c.resetDone);
      setResetTarget(null);
      setResetPassword('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Reinitialisation impossible.');
    }
  }

  return (
    <section
      className="rounded-xl p-5 space-y-3"
      style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)' }}
      data-testid="settings-staff-accounts"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <Users className="w-4 h-4 mt-1 shrink-0" style={{ color: 'var(--hc-text-2)' }} aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="text-base font-semibold" style={{ color: 'var(--hc-text-1)' }}>
              {c.heading}
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--hc-text-2)' }}>
              {c.desc}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="px-3 h-9 rounded-lg text-xs font-medium inline-flex items-center gap-1.5"
            style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
            data-testid="staff-refresh"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{c.refresh}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="px-3 h-9 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
            style={{ background: 'var(--hc-copper)', color: 'var(--hc-copper-fg)' }}
            data-testid="staff-add-toggle"
          >
            <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{c.addToggle}</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          className="p-3 rounded-lg text-xs"
          style={{ background: 'var(--hc-rose-soft)', color: 'var(--hc-rose-text)' }}
          data-testid="staff-error"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          className="p-3 rounded-lg text-xs"
          style={{ background: 'var(--hc-emerald-soft)', color: 'var(--hc-emerald-text)' }}
          data-testid="staff-notice"
        >
          {notice}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleCreate}
          className="grid sm:grid-cols-2 gap-3 p-3.5 rounded-xl"
          style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)' }}
          data-testid="staff-create-form"
        >
          <label className="space-y-1 text-xs" style={{ color: 'var(--hc-text-2)' }}>
            <span>{c.nameLabel}</span>
            <input
              className="w-full h-9 px-2.5 rounded-lg"
              style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              data-testid="staff-fullname"
              required
            />
          </label>
          <label className="space-y-1 text-xs" style={{ color: 'var(--hc-text-2)' }}>
            <span>{c.usernameLabel}</span>
            <input
              className="w-full h-9 px-2.5 rounded-lg"
              style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              data-testid="staff-username"
              required
            />
          </label>
          <label className="space-y-1 text-xs" style={{ color: 'var(--hc-text-2)' }}>
            <span>{c.passwordLabel}</span>
            <input
              type="password"
              className="w-full h-9 px-2.5 rounded-lg"
              style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              data-testid="staff-password"
              minLength={10}
              required
            />
          </label>
          <label className="space-y-1 text-xs" style={{ color: 'var(--hc-text-2)' }}>
            <span>{c.roleLabel}</span>
            <select
              className="w-full h-9 px-2.5 rounded-lg"
              style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
              data-testid="staff-role"
            >
              {creatableRoles.map((role) => (
                <option key={role} value={role}>
                  {roleLabel(c, role)}
                </option>
              ))}
            </select>
          </label>
          <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] inline-flex items-center gap-1" style={{ color: 'var(--hc-text-3)' }}>
              <ShieldCheck className="w-3 h-3" aria-hidden="true" />
              {c.passwordHint}
            </span>
            <button
              type="submit"
              disabled={saving}
              className="px-3 h-9 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
              style={{ background: 'var(--hc-copper)', color: 'var(--hc-copper-fg)', opacity: saving ? 0.6 : 1 }}
              data-testid="staff-submit"
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{saving ? c.submitting : c.submit}</span>
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="text-xs" style={{ color: 'var(--hc-text-3)' }}>
          ...
        </p>
      ) : staff.length === 0 ? (
        <p className="text-xs" style={{ color: 'var(--hc-text-3)' }}>{c.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs" data-testid="staff-table">
            <thead>
              <tr style={{ color: 'var(--hc-text-3)' }}>
                <th className="text-start font-medium py-2 pe-3">{c.nameLabel}</th>
                <th className="text-start font-medium py-2 pe-3">{c.usernameLabel}</th>
                <th className="text-start font-medium py-2 pe-3">{c.roleLabel}</th>
                <th className="text-start font-medium py-2 pe-3" />
              </tr>
            </thead>
            <tbody>
              {staff.map((member) => (
                <tr key={member.id} style={{ borderTop: '1px solid var(--hc-border)' }} data-testid={`staff-row-${member.id}`}>
                  <td className="py-2 pe-3" style={{ color: 'var(--hc-text-1)' }}>
                    {member.fullName}
                    {!member.isActive && (
                      <span className="ms-2 text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'var(--hc-rose-soft)', color: 'var(--hc-rose-text)' }}>
                        {c.inactive}
                      </span>
                    )}
                  </td>
                  <td className="py-2 pe-3 font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
                    {member.username}
                  </td>
                  <td className="py-2 pe-3">
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-medium" style={roleBadgeStyle(member.role)}>
                      {roleLabel(c, member.role)}
                    </span>
                  </td>
                  <td className="py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleToggle(member)}
                        className="px-2 h-8 rounded-lg text-[11px] font-medium inline-flex items-center gap-1"
                        style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
                        data-testid={`staff-toggle-${member.id}`}
                      >
                        {member.isActive ? <UserX className="w-3 h-3" aria-hidden="true" /> : <UserCheck className="w-3 h-3" aria-hidden="true" />}
                        <span>{member.isActive ? c.disable : c.enable}</span>
                      </button>
                      {resetTarget === member.id ? (
                        <>
                          <input
                            type="password"
                            value={resetPassword}
                            onChange={(e) => setResetPassword(e.target.value)}
                            placeholder={c.newPassword}
                            minLength={10}
                            className="h-8 px-2 rounded-lg text-[11px] w-40"
                            style={{ background: 'var(--hc-bg-surface)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
                            data-testid={`staff-reset-input-${member.id}`}
                          />
                          <button
                            type="button"
                            onClick={() => void handleReset(member.id)}
                            className="px-2 h-8 rounded-lg text-[11px] font-semibold"
                            style={{ background: 'var(--hc-copper)', color: 'var(--hc-copper-fg)' }}
                            data-testid={`staff-reset-confirm-${member.id}`}
                          >
                            {c.confirmReset}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(member.id);
                            setResetPassword('');
                          }}
                          className="px-2 h-8 rounded-lg text-[11px] font-medium inline-flex items-center gap-1"
                          style={{ background: 'var(--hc-bg-surface-2)', border: '1px solid var(--hc-border)', color: 'var(--hc-text-1)' }}
                          data-testid={`staff-reset-${member.id}`}
                        >
                          <KeyRound className="w-3 h-3" aria-hidden="true" />
                          <span>{c.resetPassword}</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
