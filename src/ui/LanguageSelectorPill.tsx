import { SUPPORTED_LANGUAGES, type UiLocale } from '../i18n/localeLoader';

export type SupportedLocaleCode = UiLocale;

export interface LanguageOption {
  code: SupportedLocaleCode;
  shortLabel: string;
  ariaLabel: string;
}

export const DEFAULT_LANGUAGE_OPTIONS: readonly LanguageOption[] = SUPPORTED_LANGUAGES.map(({ code, nativeLabel, ariaLabel }) => ({
  code, shortLabel: nativeLabel, ariaLabel: nativeLabel + ' — Switch language to ' + ariaLabel,
}));

export interface LanguageSelectorPillProps {
  value: SupportedLocaleCode;
  onChange: (next: SupportedLocaleCode) => void;
  options?: readonly LanguageOption[];
  groupLabel?: string;
  className?: string;
}

/**
 * Accessible EN / తె / हि / த / ಕ pill switcher backed by --ao-* tokens.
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
      className={`inline-flex flex-wrap max-w-full items-center p-0.5 rounded-full bg-[var(--ao-tonal)] border border-[var(--ao-border-control)] gap-0.5 ${className}`.trim()}
    >
      {options.map((opt) => {
        const active = opt.code === value;
        return (
          <button
            key={opt.code}
            type="button"
            aria-label={opt.ariaLabel}
            lang={opt.code}
            aria-pressed={active}
            onClick={() => onChange(opt.code)}
            className={`ao-focus min-h-11 min-w-11 px-2.5 text-xs leading-normal font-semibold rounded-full transition-colors whitespace-nowrap ${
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
