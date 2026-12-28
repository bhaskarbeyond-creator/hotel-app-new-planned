/**
 * AtithiOps V14.30 — Enterprise Archetype 2: FormFlowPage
 * Explicit label htmlFor bindings, 44px touch targets, 401 draft preservation, and 409 conflict banner.
 */
import React from 'react';
import { ConflictBanner, ErrorBanner, SessionExpiryDraftBar } from '../AppStates';
import { useI18n } from '../../i18n';

export interface FormFlowField {
  id: string;
  label: string;
  type?: 'text' | 'email' | 'password' | 'number' | 'date' | 'textarea' | 'select';
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  helperText?: string;
  error?: string;
  options?: ReadonlyArray<{ value: string; label: string }>;
}

export interface FormFlowPageProps {
  title: string;
  subtitle?: string;
  fields: ReadonlyArray<FormFlowField>;
  submitLabel?: string;
  cancelLabel?: string;
  submitting?: boolean;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  onCancel?: () => void;
  error?: string | null;
  onRetry?: () => void;
  sessionExpiredDraft?: {
    label: string;
    onReauth: () => void;
    onDiscard: () => void;
  } | null;
  conflict?: {
    message: string;
    onRefresh?: () => void;
  } | null;
  footerSlot?: React.ReactNode;
}

const INPUT_CLASS =
  'ao-focus w-full px-3 text-sm bg-[var(--ao-tonal-soft)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)] disabled:opacity-60';

export function FormFlowPage({
  title,
  subtitle,
  fields,
  submitLabel,
  cancelLabel,
  submitting = false,
  onSubmit,
  onCancel,
  error = null,
  onRetry,
  sessionExpiredDraft = null,
  conflict = null,
  footerSlot,
}: FormFlowPageProps) {
  const { t } = useI18n();

  return (
    <section className="max-w-2xl space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-[var(--ao-ink)]">{title}</h2>
        {subtitle && <p className="text-xs text-[var(--ao-muted)] mt-0.5">{subtitle}</p>}
      </div>

      {sessionExpiredDraft && (
        <SessionExpiryDraftBar
          draftLabel={sessionExpiredDraft.label}
          onRestore={sessionExpiredDraft.onReauth}
          onDiscard={sessionExpiredDraft.onDiscard}
        />
      )}

      {conflict && <ConflictBanner message={conflict.message} onRefresh={conflict.onRefresh} />}
      {error && <ErrorBanner message={error} onRetry={onRetry} />}

      <form onSubmit={onSubmit} className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] p-5 space-y-4">
        {fields.map((field) => (
          <div key={field.id} className="space-y-1.5">
            <label htmlFor={field.id} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {field.label}
              {field.required && <span className="text-[var(--ao-danger-fg)] ml-0.5">*</span>}
            </label>
            {field.type === 'textarea' ? (
              <textarea
                id={field.id}
                value={field.value}
                onChange={(e) => field.onChange(e.target.value)}
                placeholder={field.placeholder}
                required={field.required}
                disabled={field.disabled || submitting}
                rows={4}
                className={`${INPUT_CLASS} min-h-24 py-2`}
              />
            ) : field.type === 'select' ? (
              <select
                id={field.id}
                value={field.value}
                onChange={(e) => field.onChange(e.target.value)}
                required={field.required}
                disabled={field.disabled || submitting}
                className={`${INPUT_CLASS} min-h-11`}
              >
                {(field.options ?? []).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={field.id}
                type={field.type ?? 'text'}
                value={field.value}
                onChange={(e) => field.onChange(e.target.value)}
                placeholder={field.placeholder}
                required={field.required}
                disabled={field.disabled || submitting}
                className={`${INPUT_CLASS} min-h-11`}
              />
            )}
            {field.error && <p className="text-xs text-[var(--ao-danger-fg)]">{field.error}</p>}
            {!field.error && field.helperText && <p className="text-xs text-[var(--ao-muted)]">{field.helperText}</p>}
          </div>
        ))}

        {footerSlot}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[var(--ao-border)]">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              disabled={submitting}
              className="ao-focus min-h-11 px-4 py-2 text-xs font-medium text-[var(--ao-ink-soft)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-hover-tint)] disabled:opacity-60"
            >
              {cancelLabel ?? t('action.cancel')}
            </button>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="ao-focus min-h-11 px-5 py-2 text-xs font-semibold text-[var(--ao-inverse)] bg-[var(--ao-petrol)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-petrol-dark)] disabled:opacity-60"
          >
            {submitting ? t('state.loading.title') : (submitLabel ?? t('action.save'))}
          </button>
        </div>
      </form>
    </section>
  );
}
