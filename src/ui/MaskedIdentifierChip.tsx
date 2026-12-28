import React from 'react';
import { Lock } from 'lucide-react';

export interface MaskedIdentifierChipProps {
  label: string;
  maskedValue: string;
  className?: string;
}

const RAW_AADHAAR_PATTERN = /\b\d{4}\s?\d{4}\s?\d{4}\b/;
const RAW_PAN_PATTERN = /\b[A-Z]{5}\d{4}[A-Z]\b/i;

function sanitizeMaskedDisplay(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '••••';
  // Fail-closed guard: never render accidental raw 12-digit Aadhaar or full PAN
  if (RAW_AADHAAR_PATTERN.test(trimmed) || RAW_PAN_PATTERN.test(trimmed)) {
    const tail = trimmed.replace(/\s+/g, '').slice(-4);
    return `•••• ${tail || '••••'}`;
  }
  return trimmed;
}

/**
 * Displays pre-masked PII references (e.g., Aadhaar last-4, phone tail, GST/PAN ref)
 * using tabular monospace typography with a fail-closed raw-ID display guard.
 */
export function MaskedIdentifierChip({
  label,
  maskedValue,
  className = '',
}: MaskedIdentifierChipProps) {
  const safeValue = sanitizeMaskedDisplay(maskedValue);
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs border rounded-[var(--ao-radius-sm)] bg-[var(--ao-tonal-soft)] border-[var(--ao-border)] text-[var(--ao-ink-soft)] whitespace-nowrap ${className}`.trim()}
    >
      <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--ao-petrol)]" aria-hidden="true" />
      <span className="font-medium text-[var(--ao-muted)]">{label}:</span>
      <span className="ao-tabular font-semibold text-[var(--ao-ink)]">{safeValue}</span>
    </span>
  );
}
