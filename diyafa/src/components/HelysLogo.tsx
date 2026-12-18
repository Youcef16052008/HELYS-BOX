import type { CSSProperties } from 'react';

export type HelysLogoVariant = 'mark' | 'full';
export type HelysLogoSize = 'sm' | 'md' | 'lg' | number;

export interface HelysLogoProps {
  variant?: HelysLogoVariant;
  size?: HelysLogoSize;
  className?: string;
  wordmarkClassName?: string;
  ariaLabel?: string;
}

const SIZE_MAP: Record<'sm' | 'md' | 'lg', { width: number; height: number; fontSize: number; gap: number }> = {
  sm: { width: 20, height: 23, fontSize: 13, gap: 9 },
  md: { width: 26, height: 30, fontSize: 15, gap: 12 },
  lg: { width: 38, height: 44, fontSize: 20, gap: 16 },
};

export function HelysLogo({
  variant = 'full',
  size = 'md',
  className = '',
  wordmarkClassName = '',
  ariaLabel = 'HELYS',
}: HelysLogoProps) {
  const dims =
    typeof size === 'number'
      ? {
          width: Math.round((size * 100) / 112),
          height: size,
          fontSize: Math.max(12, Math.round(size * 0.5)),
          gap: Math.max(8, Math.round(size * 0.4)),
        }
      : SIZE_MAP[size];

  const mark = (
    <svg
      width={dims.width}
      height={dims.height}
      viewBox="0 0 100 112"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden={variant === 'full' ? 'true' : undefined}
      role={variant === 'mark' ? 'img' : undefined}
      aria-label={variant === 'mark' ? ariaLabel : undefined}
      className="shrink-0"
    >
      <path
        d="M16 104V48C16 29.2223 31.2223 14 50 14C68.7777 14 84 29.2223 84 48V104"
        stroke="currentColor"
        strokeWidth="8.5"
        strokeLinecap="butt"
      />
      <circle cx="50" cy="40" r="9.5" fill="currentColor" />
      <path
        d="M16 50C29 50 34 57 34 71V104"
        stroke="currentColor"
        strokeWidth="8.5"
        strokeLinecap="butt"
      />
      <path
        d="M84 50C71 50 66 57 66 71V104"
        stroke="currentColor"
        strokeWidth="8.5"
        strokeLinecap="butt"
      />
      <line x1="34" y1="76" x2="66" y2="76" stroke="currentColor" strokeWidth="8.5" />
    </svg>
  );

  if (variant === 'mark') {
    return (
      <span
        className={`inline-flex items-center justify-center ${className}`.trim()}
        style={{ color: 'var(--hc-logo-color, currentColor)' }}
      >
        {mark}
      </span>
    );
  }

  const wordmarkStyle: CSSProperties = {
    fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif",
    fontSize: `${dims.fontSize}px`,
    fontWeight: 600,
    letterSpacing: '0.36em',
    lineHeight: 1,
    paddingLeft: '2px',
  };

  return (
    <span
      className={`inline-flex items-center select-none whitespace-nowrap ${className}`.trim()}
      style={{ gap: `${dims.gap}px`, color: 'var(--hc-logo-color, currentColor)' }}
      aria-label={ariaLabel}
    >
      {mark}
      <span className={wordmarkClassName} style={wordmarkStyle}>
        HELYS
      </span>
    </span>
  );
}

export default HelysLogo;
