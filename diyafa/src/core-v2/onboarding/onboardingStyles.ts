import type React from 'react';

export const ONB_INPUT_CLASS = 'w-full h-10 px-3 rounded-lg text-sm outline-none transition-colors';

export function onbFieldStyle(): React.CSSProperties {
  return {
    background: 'var(--hc-bg-surface-2)',
    border: '1px solid var(--hc-border-strong)',
    color: 'var(--hc-text-1)',
  };
}
