import React from 'react';

export interface BrandMonogramProps {
  size?: number;
  title?: string;
  className?: string;
  tone?: 'petrol' | 'current' | 'brass';
}

/**
 * Canonical geometric AtithiOps Brand Mark (atithiops-monogram).
 * Token-driven Light-Mode colors only — zero raw hexes.
 */
export function BrandMonogram({
  size = 28,
  title = 'AtithiOps',
  className = '',
  tone = 'petrol',
}: BrandMonogramProps) {
  const strokeColor =
    tone === 'current'
      ? 'currentColor'
      : tone === 'brass'
      ? 'var(--ao-brass)'
      : 'var(--ao-petrol)';

  const isDecorative = title.trim().length === 0;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      role={isDecorative ? undefined : 'img'}
      aria-label={isDecorative ? undefined : title}
      aria-hidden={isDecorative ? true : undefined}
      className={`inline-block shrink-0 ${className}`.trim()}
    >
      <rect
        x="2"
        y="2"
        width="28"
        height="28"
        rx="8"
        fill={tone === 'current' ? 'none' : 'var(--ao-petrol-tint)'}
        stroke={strokeColor}
        strokeWidth="1.75"
      />
      <path
        d="M9.5 22.5V15.5C9.5 11.91 12.41 9 16 9C19.59 9 22.5 11.91 22.5 15.5V22.5"
        stroke={strokeColor}
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M12.5 17.25L15 19.75L19.75 14.5"
        stroke={tone === 'current' ? 'currentColor' : 'var(--ao-brass)'}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
