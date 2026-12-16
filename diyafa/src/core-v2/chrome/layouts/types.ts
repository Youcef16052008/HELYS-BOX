import type { ReactNode } from 'react';
import type { AuthUser, BootstrapPayload, CashierShiftSummary, PropertySummary } from '../../api';
import type { NavItemConfig, NavTabId } from '../navConfig';
import type { LocaleId } from '../preferences';

export interface ShellLayoutProps {
  navItems: readonly NavItemConfig[];
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  user: AuthUser;
  bootstrap: BootstrapPayload | null;
  properties: readonly PropertySummary[];
  activePropertyId: number;
  onSelectProperty: (propertyId: number) => void;
  cashierShift: CashierShiftSummary | null | undefined;
  locale: LocaleId;
  onOpenCommandPalette: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
  children: ReactNode;
}
