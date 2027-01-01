export type SupportedLocaleCode = 'en' | 'te' | 'hi';

export interface LanguageOption {
  code: SupportedLocaleCode;
  shortLabel: string;
  ariaLabel: string;
}

export const DEFAULT_LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  { code: 'en', shortLabel: 'EN', ariaLabel: 'EN — Switch language to English' },
  { code: 'te', shortLabel: 'తె', ariaLabel: 'తె — Switch language to Telugu' },
  { code: 'hi', shortLabel: 'हि', ariaLabel: 'हि — Switch language to Hindi' },
] as const;

export interface LanguageSelectorPillProps {
  value: SupportedLocaleCode;
  onChange: (next: SupportedLocaleCode) => void;
  options?: readonly LanguageOption[];
  groupLabel?: string;
  className?: string;
}

/**
 * Accessible EN / తె / हि pill switcher backed by --ao-* tokens.
 * Enforces >= 44x44px touch targets and explicit aria-pressed state.
 */
export function LanguageSelectorPill({
  value,
  onChange,
  options = DEFAULT_LANGUAGE_OPTIONS,
  groupLabel = 'Select language',
  className = '',
}: LanguageSelectorPillProps) {
  return (
    <div
      role="group"
      aria-label={groupLabel}
      className={`inline-flex items-center p-0.5 rounded-full bg-[var(--ao-tonal)] border border-[var(--ao-border-control)] gap-0.5 ${className}`.trim()}
    >
      {options.map((opt) => {
        const active = opt.code === value;
        return (
          <button
            key={opt.code}
            type="button"
            aria-label={opt.ariaLabel}
            aria-pressed={active}
            onClick={() => onChange(opt.code)}
            className={`ao-focus min-h-11 min-w-11 px-2.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap ${
              active
                ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] shadow-[var(--ao-elevation-1)]'
                : 'text-[var(--ao-ink-soft)] hover:text-[var(--ao-ink)] hover:bg-[var(--ao-surface)]'
            }`}
          >
            {opt.shortLabel}
          </button>
        );
      })}
    </div>
  );
}
