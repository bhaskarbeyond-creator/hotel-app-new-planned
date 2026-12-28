/**
 * AtithiOps V14.30 — Enterprise Archetype 4: ApprovalQueuePage
 * Evidence card, Approve / Reject / Escalate controls (min-h-11), and maker-checker safeguard note.
 */
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { EmptyState, ErrorBanner } from '../AppStates';
import { useI18n } from '../../i18n';

export interface ApprovalQueueItem {
  id: string;
  title: string;
  submittedBy: string;
  submittedAt: string;
  referenceCode: string;
  evidenceSummary: string;
  amountLabel?: string;
}

export interface ApprovalQueuePageProps {
  title: string;
  subtitle?: string;
  items: ReadonlyArray<ApprovalQueueItem>;
  currentActorId?: string;
  error?: string | null;
  busyId?: string | null;
  onApprove: (id: string, note: string) => void;
  onReject: (id: string, note: string) => void;
  onEscalate: (id: string, note: string) => void;
}

export function ApprovalQueuePage({
  title,
  subtitle,
  items,
  currentActorId,
  error = null,
  busyId = null,
  onApprove,
  onReject,
  onEscalate,
}: ApprovalQueuePageProps) {
  const { t } = useI18n();
  const [notes, setNotes] = useState<Record<string, string>>({});

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-[var(--ao-ink)]">{title}</h2>
        {subtitle && <p className="text-xs text-[var(--ao-muted)] mt-0.5">{subtitle}</p>}
      </div>

      <div className="flex items-center gap-2 px-3.5 py-2.5 bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] text-[var(--ao-petrol)] rounded-[var(--ao-radius-md)] text-xs">
        <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('archetype.makerCheckerNote')}</span>
      </div>

      {error && <ErrorBanner message={error} />}

      {items.length === 0 ? (
        <EmptyState
          title={t('state.empty.title')}
          description="No items are currently awaiting maker-checker review."
        />
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const isSelf = Boolean(currentActorId && currentActorId === item.submittedBy);
            const busy = busyId === item.id;
            const noteVal = notes[item.id] ?? '';
            const noteId = `approval-note-${item.id}`;
            return (
              <article
                key={item.id}
                className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] p-4 sm:p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <h3 className="text-base font-semibold text-[var(--ao-ink)]">{item.title}</h3>
                    <p className="text-xs font-mono ao-tabular text-[var(--ao-muted)]">
                      {item.referenceCode} · {item.submittedBy} · {item.submittedAt}
                    </p>
                  </div>
                  {item.amountLabel && (
                    <span className="text-base font-semibold ao-tabular text-[var(--ao-ink)]">
                      {item.amountLabel}
                    </span>
                  )}
                </div>

                <div className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3 text-sm text-[var(--ao-ink-soft)]">
                  {item.evidenceSummary}
                </div>

                <div className="space-y-1">
                  <label htmlFor={noteId} className="block text-xs font-medium text-[var(--ao-muted)]">
                    {t('archetype.decisionNoteLabel')}
                  </label>
                  <input
                    id={noteId}
                    type="text"
                    value={noteVal}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                    placeholder={t('archetype.decisionNotePlaceholder')}
                    disabled={busy}
                    className="ao-focus w-full min-h-11 px-3 text-sm bg-[var(--ao-tonal-soft)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy || isSelf}
                    onClick={() => onApprove(item.id, noteVal)}
                    className="ao-focus min-h-11 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[var(--ao-inverse)] bg-[var(--ao-success-fg)] rounded-[var(--ao-radius-md)] hover:opacity-95 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('action.approve')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy || isSelf}
                    onClick={() => onReject(item.id, noteVal)}
                    className="ao-focus min-h-11 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[var(--ao-inverse)] bg-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] hover:opacity-95 disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('action.reject')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onEscalate(item.id, noteVal)}
                    className="ao-focus min-h-11 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[var(--ao-warn-fg)] bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-tonal)] disabled:opacity-50"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('action.escalate')}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
