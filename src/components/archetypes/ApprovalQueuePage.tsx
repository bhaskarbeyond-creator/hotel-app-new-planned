/**
 * AtithiOps V14.30 — Enterprise Archetype 4: ApprovalQueuePage
 * Evidence card, Approve / Reject / Escalate controls (min-h-11), and maker-checker safeguard note.
 */
import React, { useState } from 'react';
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
        <h2 className="text-xl font-semibold text-[#0F172A]">{title}</h2>
        {subtitle && <p className="text-xs text-[#64748B] mt-0.5">{subtitle}</p>}
      </div>

      <div className="flex items-center gap-2 px-3.5 py-2.5 bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E3A8A] rounded-md text-xs">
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
                className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <h3 className="text-base font-semibold text-[#0F172A]">{item.title}</h3>
                    <p className="text-xs font-mono text-[#64748B]">
                      {item.referenceCode} · {item.submittedBy} · {item.submittedAt}
                    </p>
                  </div>
                  {item.amountLabel && (
                    <span className="text-base font-semibold tabular-nums text-[#0F172A]">
                      {item.amountLabel}
                    </span>
                  )}
                </div>

                <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-md p-3 text-sm text-[#334155]">
                  {item.evidenceSummary}
                </div>

                <div className="space-y-1">
                  <label htmlFor={noteId} className="block text-xs font-medium text-[#475569]">
                    {t('archetype.decisionNoteLabel')}
                  </label>
                  <input
                    id={noteId}
                    type="text"
                    value={noteVal}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                    placeholder={t('archetype.decisionNotePlaceholder')}
                    disabled={busy}
                    className="w-full min-h-11 px-3 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy || isSelf}
                    onClick={() => onApprove(item.id, noteVal)}
                    className="min-h-11 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#15803D] rounded-md hover:bg-[#166534] disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('action.approve')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy || isSelf}
                    onClick={() => onReject(item.id, noteVal)}
                    className="min-h-11 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#B91C1C] rounded-md hover:bg-[#991B1B] disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('action.reject')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onEscalate(item.id, noteVal)}
                    className="min-h-11 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#78350F] bg-[#FFFBEB] border border-[#FCD34D] rounded-md hover:bg-[#FEF3C7] disabled:opacity-50"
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
