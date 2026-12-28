import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'accent' | 'danger';
export type ButtonSize = 'md' | 'lg';

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border border-[var(--ao-petrol)] hover:bg-[var(--ao-petrol-dark)] active:bg-[var(--ao-pressed-dark)]',
  secondary:
    'bg-[var(--ao-surface)] text-[var(--ao-ink)] border border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)] active:bg-[var(--ao-tonal)]',
  tertiary:
    'bg-transparent text-[var(--ao-petrol)] border border-transparent hover:bg-[var(--ao-hover-tint)] active:bg-[var(--ao-petrol-tint)]',
  accent:
    'bg-[var(--ao-brass-tint)] text-[var(--ao-brass)] border border-[var(--ao-brass-border)] hover:bg-[var(--ao-tonal)] active:bg-[var(--ao-border)]',
  danger:
    'bg-[var(--ao-danger-fg)] text-[var(--ao-inverse)] border border-[var(--ao-danger-fg)] hover:opacity-95 active:opacity-90',
};

const SIZE_CLASS: Record<ButtonSize, string> = {
  md: 'px-4 py-2 text-sm gap-2',
  lg: 'px-5 py-2.5 text-base gap-2.5',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
}

/**
 * Shared Button primitive honoring Indic-safe min-height (>= 44px, never fixed height),
 * minimum 44x44 touch target, accessible focus ring, and loading/disabled states.
 */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    disabled = false,
    type = 'button',
    leftIcon,
    rightIcon,
    fullWidth = false,
    className = '',
    children,
    ...rest
  },
  ref
) {
  const isDisabled = disabled || loading;
  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`ao-focus inline-flex items-center justify-center min-h-[44px] min-w-[44px] font-semibold rounded-[var(--ao-radius-md)] transition-colors duration-[var(--ao-dur-fast)] ease-[var(--ao-ease-standard)] disabled:bg-[var(--ao-disabled-bg)] disabled:text-[var(--ao-disabled-fg)] disabled:border-[var(--ao-border)] disabled:cursor-not-allowed ${
        VARIANT_CLASS[variant]
      } ${SIZE_CLASS[size]} ${fullWidth ? 'w-full' : ''} ${className}`.trim()}
      {...rest}
    >
      {loading ? (
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
      ) : (
        leftIcon && (
          <span className="inline-flex shrink-0" aria-hidden="true">
            {leftIcon}
          </span>
        )
      )}
      <span>{children}</span>
      {!loading && rightIcon && (
        <span className="inline-flex shrink-0" aria-hidden="true">
          {rightIcon}
        </span>
      )}
    </button>
  );
});
