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
        <h2 className="text-xl font-semibold text-[#0F172A]">{title}</h2>
        {subtitle && <p className="text-xs text-[#64748B] mt-0.5">{subtitle}</p>}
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

      <form onSubmit={onSubmit} className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        {fields.map((field) => (
          <div key={field.id} className="space-y-1.5">
            <label htmlFor={field.id} className="block text-xs font-medium text-[#334155]">
              {field.label}
              {field.required && <span className="text-[#DC2626] ml-0.5">*</span>}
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
                className="w-full min-h-24 px-3 py-2 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:opacity-60"
              />
            ) : field.type === 'select' ? (
              <select
                id={field.id}
                value={field.value}
                onChange={(e) => field.onChange(e.target.value)}
                required={field.required}
                disabled={field.disabled || submitting}
                className="w-full min-h-11 px-3 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:opacity-60"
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
                className="w-full min-h-11 px-3 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:opacity-60"
              />
            )}
            {field.error && <p className="text-xs text-[#B91C1C]">{field.error}</p>}
            {!field.error && field.helperText && <p className="text-xs text-[#64748B]">{field.helperText}</p>}
          </div>
        ))}

        {footerSlot}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[#F1F5F9]">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              disabled={submitting}
              className="min-h-11 px-4 py-2 text-xs font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] disabled:opacity-60"
            >
              {cancelLabel ?? t('action.cancel')}
            </button>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="min-h-11 px-5 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-60"
          >
            {submitting ? t('state.loading.title') : (submitLabel ?? t('action.save'))}
          </button>
        </div>
      </form>
    </section>
  );
}
