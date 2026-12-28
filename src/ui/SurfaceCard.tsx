import React from 'react';

export type SurfaceElevation = 0 | 1 | 2 | 3 | 4;
export type SurfaceTone = 'default' | 'tonal' | 'soft' | 'petrol-tint' | 'brass-tint';
export type SurfacePadding = 'none' | 'sm' | 'md' | 'lg';

const TONE_CLASS: Record<SurfaceTone, string> = {
  default: 'bg-[var(--ao-surface)] border-[var(--ao-border)] text-[var(--ao-ink)]',
  tonal: 'bg-[var(--ao-tonal)] border-[var(--ao-border)] text-[var(--ao-ink)]',
  soft: 'bg-[var(--ao-tonal-soft)] border-[var(--ao-border)] text-[var(--ao-ink)]',
  'petrol-tint': 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-ink)]',
  'brass-tint': 'bg-[var(--ao-brass-tint)] border-[var(--ao-brass-border)] text-[var(--ao-ink)]',
};

const ELEVATION_CLASS: Record<SurfaceElevation, string> = {
  0: 'shadow-[var(--ao-elevation-0)]',
  1: 'shadow-[var(--ao-elevation-1)]',
  2: 'shadow-[var(--ao-elevation-2)]',
  3: 'shadow-[var(--ao-elevation-3)]',
  4: 'shadow-[var(--ao-elevation-4)]',
};

const PADDING_CLASS: Record<SurfacePadding, string> = {
  none: '',
  sm: 'p-[var(--ao-space-3)]',
  md: 'p-[var(--ao-space-4)] sm:p-[var(--ao-space-6)]',
  lg: 'p-[var(--ao-space-6)] sm:p-[var(--ao-space-8)]',
};

export interface SurfaceCardProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'aside';
  elevation?: SurfaceElevation;
  tone?: SurfaceTone;
  padding?: SurfacePadding;
  children: React.ReactNode;
}

/**
 * Light-Mode SurfaceCard primitive backed strictly by ui-kit --ao-* elevation,
 * radius, border, and surface tokens.
 */
export function SurfaceCard({
  as: Tag = 'div',
  elevation = 2,
  tone = 'default',
  padding = 'md',
  className = '',
  children,
  ...rest
}: SurfaceCardProps) {
  return (
    <Tag
      className={`border rounded-[var(--ao-radius-card)] ${TONE_CLASS[tone]} ${ELEVATION_CLASS[elevation]} ${PADDING_CLASS[padding]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </Tag>
  );
}
