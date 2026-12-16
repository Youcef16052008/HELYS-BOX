import type { LayoutId } from '../preferences';
import { ClassicLayout } from './ClassicLayout';
import { ExecutiveTopNavLayout } from './ExecutiveTopNavLayout';
import { FloatingDockLayout } from './FloatingDockLayout';
import { ObsidianRailLayout } from './ObsidianRailLayout';
import { ReceptionProLayout } from './ReceptionProLayout';
import type { ShellLayoutProps } from './types';

export interface ShellDispatcherProps extends ShellLayoutProps {
  layout: LayoutId;
}

export function ShellDispatcher({ layout, ...rest }: ShellDispatcherProps) {
  switch (layout) {
    case 'obsidian-rail':
      return <ObsidianRailLayout {...rest} />;
    case 'executive-topnav':
      return <ExecutiveTopNavLayout {...rest} />;
    case 'floating-dock':
      return <FloatingDockLayout {...rest} />;
    case 'reception-pro':
      return <ReceptionProLayout {...rest} />;
    case 'classic':
    default:
      return <ClassicLayout {...rest} />;
  }
}
