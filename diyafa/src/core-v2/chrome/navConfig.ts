import {
  BarChart3,
  BedDouble,
  CalendarRange,
  ClipboardCheck,
  LayoutDashboard,
  MoonStar,
  ReceiptText,
  Settings,
} from 'lucide-react';
import type { UserRole } from '../api';

export type NavTabId =
  | 'dashboard'
  | 'frontdesk'
  | 'reservations'
  | 'folio'
  | 'housekeeping'
  | 'nightaudit'
  | 'reports'
  | 'settings';

export type NavGroup = 'operations' | 'system';

export interface NavItemConfig {
  readonly id: NavTabId;
  readonly group: NavGroup;
  readonly shortcutNumber: number;
  readonly icon: typeof BedDouble;
  readonly roles: readonly UserRole[];
}

/**
 * Source unique de vérité de la navigation HELYS, filtrée strictement par RBAC.
 * Utilisée par les 5 dispositions d'interface, la navigation mobile et la Command Palette.
 */
export const NAV_CONFIG: readonly NavItemConfig[] = [
  {
    id: 'dashboard',
    group: 'operations',
    shortcutNumber: 1,
    icon: LayoutDashboard,
    roles: ['ADMIN', 'MANAGER', 'RECEPTION', 'AUDITOR'],
  },
  {
    id: 'frontdesk',
    group: 'operations',
    shortcutNumber: 2,
    icon: BedDouble,
    roles: ['ADMIN', 'MANAGER', 'RECEPTION'],
  },
  {
    id: 'reservations',
    group: 'operations',
    shortcutNumber: 3,
    icon: CalendarRange,
    roles: ['ADMIN', 'MANAGER', 'RECEPTION'],
  },
  {
    id: 'folio',
    group: 'operations',
    shortcutNumber: 4,
    icon: ReceiptText,
    roles: ['ADMIN', 'MANAGER', 'RECEPTION', 'AUDITOR'],
  },
  {
    id: 'housekeeping',
    group: 'operations',
    shortcutNumber: 5,
    icon: ClipboardCheck,
    roles: ['ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING'],
  },
  {
    id: 'nightaudit',
    group: 'operations',
    shortcutNumber: 6,
    icon: MoonStar,
    roles: ['ADMIN', 'MANAGER', 'RECEPTION', 'AUDITOR'],
  },
  {
    id: 'reports',
    group: 'operations',
    shortcutNumber: 7,
    icon: BarChart3,
    roles: ['ADMIN', 'MANAGER', 'AUDITOR'],
  },
  {
    id: 'settings',
    group: 'system',
    shortcutNumber: 8,
    icon: Settings,
    roles: ['ADMIN', 'MANAGER', 'RECEPTION', 'HOUSEKEEPING', 'AUDITOR'],
  },
];

export function getNavForRole(role: UserRole): readonly NavItemConfig[] {
  return NAV_CONFIG.filter((item) => item.roles.includes(role));
}

export function getOperationalNavForRole(role: UserRole): readonly NavItemConfig[] {
  return NAV_CONFIG.filter((item) => item.group === 'operations' && item.roles.includes(role));
}

export function resolveAllowedTab(role: UserRole, requested: NavTabId): NavTabId {
  const allowed = getNavForRole(role);
  if (allowed.some((item) => item.id === requested)) {
    return requested;
  }
  return allowed[0]?.id ?? 'settings';
}

export function getTabForShortcutDigit(role: UserRole, digit: number): NavTabId | null {
  const allowed = getNavForRole(role);
  const byNumber = allowed.find((item) => item.shortcutNumber === digit);
  if (byNumber) return byNumber.id;
  const byPos = allowed[digit - 1];
  return byPos ? byPos.id : null;
}
