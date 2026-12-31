import React, { useEffect, useId, useState } from 'react';
import { CalendarCheck2, RefreshCw, Send } from 'lucide-react';
import { Button, StatusPill, SurfaceCard } from '../../../ui';
import { PublicCitySelect } from './PublicCitySelect';
import type { PanIndiaCityCode } from '../../../domain/gm25/gm25PublicIntakeContract';
import type { PublicApiError, PublicNetworkStatus } from './PublicHomeLandingPanel';

export type PanIndiaRegion = 'NORTH_INDIA' | 'WEST_INDIA' | 'SOUTH_INDIA' | 'EAST_INDIA' | 'MULTI_REGION';

export interface HotelDemoRequestInput {
  venueName: string;
  city: PanIndiaCityCode;
  contactEmail: string;
  shiftFocus: string;
}

export interface PublicHotelsDemoPanelProps {
  submitting?: boolean;
  submittedReferenceId?: string | null;
  networkStatus?: PublicNetworkStatus;
  httpError?: PublicApiError | null;
  onSubmitDemoRequest?: (input: HotelDemoRequestInput) => void;
  onRetry?: () => void;
}

/**
 * Public Hotels Demo (`public.hotels.demo`):
 * Accessible pan-India venue demo request workflow with strict validation,
 * zero fake SLA timers, and honest offline/error status reporting.
 */
export function PublicHotelsDemoPanel({
  submitting = false,
  submittedReferenceId = null,
  networkStatus = 'ONLINE',
  httpError = null,
  onSubmitDemoRequest,
  onRetry,
}: PublicHotelsDemoPanelProps) {
  const titleId = useId();
  const venueId = useId();
  const regionId = useId();
  const emailId = useId();
  const focusId = useId();
  const helpId = useId();

  const [venueName, setVenueName] = useState('');
  const [city, setCity] = useState<PanIndiaCityCode | ''>('');
  const [contactEmail, setContactEmail] = useState('');
  const [shiftFocus, setShiftFocus] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => { if (submittedReferenceId) { setVenueName(''); setContactEmail(''); setShiftFocus(''); setCity(''); } }, [submittedReferenceId]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanVenue = venueName.trim();
    const cleanEmail = contactEmail.trim();
    const cleanFocus = shiftFocus.trim();
    if (cleanVenue.length < 3) {
      setValidationError('Enter the hotel or convention venue name (minimum 3 characters).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setValidationError('Enter a valid hospitality work email address.');
      return;
    }
    if (cleanFocus.length < 4) {
      setValidationError('Describe your shift workflow focus (e.g., Banquet Stewards & Kitchen Prep).');
      return;
    }
    if (!city) { setValidationError('Select the operating city.'); return; }
    if (submitting || networkStatus === 'OFFLINE' || submittedReferenceId) return;
    setValidationError(null);
    onSubmitDemoRequest?.({
      venueName: cleanVenue,
      city,
      contactEmail: cleanEmail,
      shiftFocus: cleanFocus,
    });
  }

  return (
    <section
      aria-labelledby={titleId}
      data-testid="public-hotels-demo-panel"
      data-destination="public.hotels.demo"
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <header className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarCheck2 className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h1 id={titleId} className="text-xl font-bold text-[var(--ao-ink)]">
                Request a Hospitality Venue Walkthrough
              </h1>
            </div>
            <StatusPill tone="petrol" label="Pan-India Enterprise Onboarding" />
          </div>
          <p id={helpId} className="text-xs text-[var(--ao-ink-soft)]">
            Schedule an operational walkthrough covering gate QR muster, mid-event agency swaps, and GST/TDS settlement verification across any Indian state corridor.
          </p>
        </header>

        {(httpError || networkStatus === 'OFFLINE') && (
          <div
            role="alert"
            data-testid="public-hotels-demo-alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg border border-[var(--ao-border-strong)] bg-[var(--ao-brass-tint)] text-xs text-[var(--ao-ink)]"
          >
            <span>
              {networkStatus === 'OFFLINE'
                ? 'Demo submission is unavailable while offline. Reconnect to send your venue inquiry.'
                : `Demo intake failed (${httpError?.code ?? `HTTP_${httpError?.status}`}): ${httpError?.message ?? 'Try again shortly.'}`}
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

        {submittedReferenceId && (
          <div
            role="status"
            aria-live="polite"
            data-testid="public-hotels-demo-confirmed"
            className="p-4 rounded-lg border border-[var(--ao-border-strong)] bg-[var(--ao-petrol-tint)] text-xs text-[var(--ao-ink)]"
          >
            Walkthrough inquiry recorded on server under reference <strong>{submittedReferenceId}</strong>.
          </div>
        )}

        <form onSubmit={handleSubmit} aria-describedby={helpId} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor={venueId} className="block text-xs font-semibold text-[var(--ao-ink)]">
                Hotel / Convention Venue Name
              </label>
              <input
                id={venueId}
                type="text"
                value={venueName}
                onChange={(e) => setVenueName(e.target.value)}
                maxLength={120}
                placeholder="e.g., Grand Pavilion Convention Centre"
                className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-lg border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>

            <PublicCitySelect id={regionId} city={city} onChange={setCity} />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor={emailId} className="block text-xs font-semibold text-[var(--ao-ink)]">
                Hospitality Work Email
              </label>
              <input
                id={emailId}
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                maxLength={120}
                placeholder="ops@venue-domain.example"
                className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-lg border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor={focusId} className="block text-xs font-semibold text-[var(--ao-ink)]">
                Primary Staffing Need
              </label>
              <input
                id={focusId}
                type="text"
                value={shiftFocus}
                onChange={(e) => setShiftFocus(e.target.value)}
                maxLength={160}
                placeholder="e.g., Banquet stewards, housekeeping, kitchen utility"
                className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-lg border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>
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
              disabled={!onSubmitDemoRequest || networkStatus === 'OFFLINE' || submitting || !!submittedReferenceId}
              leftIcon={<Send className="h-4 w-4" />}
            >
              Submit Walkthrough Request
            </Button>
            {!onSubmitDemoRequest && (
              <span className="text-xs text-[var(--ao-muted)]" data-testid="public-demo-unwired-note">
                Connect live intake service to submit walkthrough requests.
              </span>
            )}
          </div>
        </form>
      </SurfaceCard>
    </section>
  );
}
