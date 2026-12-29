import React from 'react';
import { ShieldCheck } from 'lucide-react';

export interface ZeroFeeTrustShieldProps {
  label?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Canonical ₹0 Worker Fee trust shield badge.
 * Reinforces AtithiOps' non-negotiable zero-fee worker invariant with accessible contrast.
 */
export function ZeroFeeTrustShield({
  label = '₹0 Worker Fee',
  compact = false,
  className = '',
}: ZeroFeeTrustShieldProps) {
  return (
    <span
      role="status"
      aria-label={label}
      className={`inline-flex flex-wrap items-center gap-1.5 max-w-full border rounded-full bg-[var(--ao-brass-tint)] border-[var(--ao-brass-border)] text-[var(--ao-brass)] font-semibold ${
        compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm'
      } ${className}`.trim()}
    >
      <ShieldCheck className={compact ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0'} aria-hidden="true" />
      <span className="ao-tabular min-w-0">{label}</span>
    </span>
  );
}
