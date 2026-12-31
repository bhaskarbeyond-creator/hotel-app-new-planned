import React, { useEffect, useId, useState } from 'react';
import { HelpCircle, RefreshCw, Send } from 'lucide-react';
import { Button, StatusPill, SurfaceCard } from '../../../ui';
import { PublicCitySelect } from './PublicCitySelect';
import type { PanIndiaCityCode } from '../../../domain/gm25/gm25PublicIntakeContract';
import type { PublicApiError, PublicNetworkStatus } from './PublicHomeLandingPanel';

export type SupportDeskChannel =
  | 'VENUE_ENTERPRISE_DESK'
  | 'AGENCY_PARTNER_DESK'
  | 'WORKER_ZERO_FEE_HELPLINE'
  | 'DPDP_PRIVACY_GRIEVANCE';

export interface SupportTicketInput {
  channel: SupportDeskChannel;
  city: PanIndiaCityCode;
  subject: string;
  message: string;
}

export interface PublicContactSupportPanelProps {
  submitting?: boolean;
  ticketReferenceId?: string | null;
  networkStatus?: PublicNetworkStatus;
  httpError?: PublicApiError | null;
  onSubmitSupportTicket?: (input: SupportTicketInput) => void;
  onRetry?: () => void;
}

const DESK_OPTIONS: { value: SupportDeskChannel; label: string }[] = [
  { value: 'VENUE_ENTERPRISE_DESK', label: 'Hotels & Banquet Venues Desk (Pan-India)' },
  { value: 'AGENCY_PARTNER_DESK', label: 'Staffing Agency Onboarding & Settlement Desk' },
  { value: 'WORKER_ZERO_FEE_HELPLINE', label: 'Worker Zero-Fee & Payout Protection Desk' },
  { value: 'DPDP_PRIVACY_GRIEVANCE', label: 'DPDP Privacy & Data Grievance Officer' },
];

const RAW_PII_GUARD_RE = /(?:\+91[\s-]*)?[6-9]\d{9}\b|\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b|\b[A-Z]{5}\d{4}[A-Z]\b/i;

/**
 * Public Contact & Support (`public.access.support`):
 * Multi-role pan-India support & DPDP grievance routing without fake response SLAs or fake phone numbers.
 */
export function PublicContactSupportPanel({
  submitting = false,
  ticketReferenceId = null,
  networkStatus = 'ONLINE',
  httpError = null,
  onSubmitSupportTicket,
  onRetry,
}: PublicContactSupportPanelProps) {
  const titleId = useId();
  const helpId = useId();
  const channelId = useId();
  const cityId = useId();
  const subjectId = useId();
  const msgId = useId();

  const [city, setCity] = useState<PanIndiaCityCode | ''>('');
  const [channel, setChannel] = useState<SupportDeskChannel>('VENUE_ENTERPRISE_DESK');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => { if (ticketReferenceId) { setSubject(''); setMessage(''); setCity(''); } }, [ticketReferenceId]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanSubject = subject.trim();
    const cleanMessage = message.trim();
    if (cleanSubject.length < 4) {
      setValidationError('Enter a concise summary subject (at least 4 characters).');
      return;
    }
    if (cleanMessage.length < 10) {
      setValidationError('Describe your question or issue (at least 10 characters).');
      return;
    }
    if (RAW_PII_GUARD_RE.test(cleanSubject) || RAW_PII_GUARD_RE.test(cleanMessage)) {
      setValidationError('Remove raw Aadhaar, PAN, or personal phone numbers from the support message.');
      return;
    }
    if (!city) { setValidationError('Select the operating city.'); return; }
    if (submitting || networkStatus === 'OFFLINE' || ticketReferenceId) return;
    setValidationError(null);
    onSubmitSupportTicket?.({
      channel,
      city,
      subject: cleanSubject,
      message: cleanMessage,
    });
  }

  return (
    <section
      aria-labelledby={titleId}
      data-testid="public-contact-support-panel"
      data-destination="public.access.support"
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <header className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HelpCircle className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h1 id={titleId} className="text-xl font-bold text-[var(--ao-ink)]">
                Pan-India Support &amp; Grievance Desk
              </h1>
            </div>
            <StatusPill tone="petrol" label="Hotels · Agencies · Workers · DPDP" />
          </div>
          <p id={helpId} className="text-xs text-[var(--ao-ink-soft)]">
            Route onboarding questions, zero-fee worker payout escalations, or DPDP privacy requests across any state in India. Do not include raw Aadhaar, PAN, or bank passwords.
          </p>
        </header>

        {(httpError || networkStatus === 'OFFLINE') && (
          <div
            role="alert"
            data-testid="public-contact-alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg border border-[var(--ao-border-strong)] bg-[var(--ao-brass-tint)] text-xs text-[var(--ao-ink)]"
          >
            <span>
              {networkStatus === 'OFFLINE'
                ? 'Offline connection — support ticket dispatch requires connectivity.'
                : `Support intake error (${httpError?.code ?? `HTTP_${httpError?.status}`}): ${httpError?.message ?? ''}`}
            </span>
            {onRetry && (
              <Button
                type="button"
                variant="secondary"
                onClick={onRetry}
                leftIcon={<RefreshCw className="h-4 w-4" />}
              >
                Retry
              </Button>
            )}
          </div>
        )}

        {ticketReferenceId && (
          <div
            role="status"
            aria-live="polite"
            className="p-4 rounded-lg border border-[var(--ao-border-strong)] bg-[var(--ao-petrol-tint)] text-xs text-[var(--ao-ink)]"
          >
            Support ticket logged on server under reference <strong>{ticketReferenceId}</strong>.
          </div>
        )}

        <form onSubmit={handleSubmit} aria-describedby={helpId} className="space-y-3">
          <div className="space-y-1">
            <label htmlFor={channelId} className="block text-xs font-semibold text-[var(--ao-ink)]">
              Support Channel
            </label>
            <select
              id={channelId}
              value={channel}
              onChange={(e) => setChannel(e.target.value as SupportDeskChannel)}
              className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-lg border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
            >
              {DESK_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <PublicCitySelect id={cityId} city={city} onChange={setCity} />
          <div className="space-y-1">
            <label htmlFor={subjectId} className="block text-xs font-semibold text-[var(--ao-ink)]">
              Subject
            </label>
            <input
              id={subjectId}
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={120}
              placeholder="e.g., Multi-city banquet GST invoicing setup"
              className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-lg border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor={msgId} className="block text-xs font-semibold text-[var(--ao-ink)]">
              Inquiry Details (Zero Raw Aadhaar / PAN / Phone)
            </label>
            <textarea
              id={msgId}
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={500}
              placeholder="Describe your venue corridor, agency onboarding stage, or payout support query."
              className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-lg border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
            />
          </div>

          {validationError && (
            <p role="alert" className="text-xs font-semibold text-[var(--ao-brass)]">
              {validationError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              disabled={!onSubmitSupportTicket || networkStatus === 'OFFLINE' || submitting || !!ticketReferenceId}
              leftIcon={<Send className="h-4 w-4" />}
            >
              Submit Support Ticket
            </Button>
            {!onSubmitSupportTicket && (
              <span className="text-xs text-[var(--ao-muted)]" data-testid="public-contact-unwired-note">
                Connect live support API to dispatch tickets.
              </span>
            )}
          </div>
        </form>
      </SurfaceCard>
    </section>
  );
}
