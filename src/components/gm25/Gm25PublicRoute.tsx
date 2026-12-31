import React, { useEffect, useRef, useState } from 'react';
import { GM25_PANELS } from '../../navigation/gm25Registry';
import { GM25_CATALOG, resolveGm25Entry } from '../../navigation/gm25Catalog';
import type { HotelDemoRequestInput } from './public/PublicHotelsDemoPanel';
import type { SupportTicketInput } from './public/PublicContactSupportPanel';
import type { PublicApiError, PublicDestinationId } from './public/PublicHomeLandingPanel';
import { useI18n } from '../../i18n';
import { Button } from '../../ui';

type PublicInput = HotelDemoRequestInput | SupportTicketInput;
const PUBLIC_ROUTES = GM25_CATALOG.filter((entry) => entry.group === 'public');
const PENDING_COPY = {
  en: 'Pre-production information only. Live status, coverage, legal readiness, rates and provider settlement have not been verified.',
  te: 'ఇది విడుదలకు ముందరి సమాచారం మాత్రమే. ప్రత్యక్ష స్థితి, కవరేజ్, చట్టపరమైన సిద్ధత, ధరలు మరియు చెల్లింపులు ధృవీకరించబడలేదు.',
  hi: 'केवल पूर्व-उत्पादन जानकारी। लाइव स्थिति, कवरेज, कानूनी तैयारी, दरें और भुगतान सत्यापित नहीं हैं।',
};

/** Public surface: no authenticated role or admin link. Two intake forms make
 * real same-origin server calls; the other pages never invent live status. */
export default function Gm25PublicRoute({ destinationId, onNavigate }: {
  destinationId: string;
  onNavigate: (path: string) => void;
}) {
  const { lang } = useI18n();
  const entry = resolveGm25Entry(destinationId);
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [submitting, setSubmitting] = useState(false);
  const [reference, setReference] = useState<string | null>(null);
  const [error, setError] = useState<PublicApiError | null>(null);
  const active = useRef<AbortController | null>(null);
  const navigate = (id: PublicDestinationId) => {
    const target = PUBLIC_ROUTES.find((item) => item.id === id);
    if (target) onNavigate(target.path);
  };
  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
      active.current?.abort();
      active.current = null;
    };
  }, []);

  async function submit(input: PublicInput) {
    if (active.current || reference || !online) return;
    const endpoint = destinationId === 'public.hotels.demo' ? '/api/v1/public/demo-requests' :
      destinationId === 'public.access.support' ? '/api/v1/public/support-tickets' : null;
    if (!endpoint) return;
    const controller = new AbortController();
    active.current = controller;
    setSubmitting(true);
    setError(null);
    let status = 0;
    try {
      const csrf = await fetch('/api/v1/public/csrf', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
      status = csrf.status;
      if (!csrf.ok) throw new Error('csrf');
      const envelope: unknown = await csrf.json();
      if (!envelope || typeof envelope !== 'object' || !('csrfToken' in envelope) ||
        typeof envelope.csrfToken !== 'string' || envelope.csrfToken.length < 16) throw new Error('csrf');
      const response = await fetch(endpoint, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': envelope.csrfToken, 'Idempotency-Key': globalThis.crypto.randomUUID() },
        body: JSON.stringify(input),
      });
      status = response.status;
      if (!response.ok) throw new Error('server');
      const receipt: unknown = await response.json();
      if (!receipt || typeof receipt !== 'object' || !('ok' in receipt) || receipt.ok !== true ||
        !('referenceId' in receipt) || typeof receipt.referenceId !== 'string' ||
        !/^[a-z0-9_-]{8,128}$/i.test(receipt.referenceId)) throw new Error('receipt');
      if (!controller.signal.aborted && active.current === controller) setReference(receipt.referenceId);
    } catch {
      if (controller.signal.aborted || active.current !== controller) return;
      const code = status === 429 ? 'RATE_LIMITED' : status === 403 ? 'REQUEST_FORBIDDEN' :
        status === 422 ? 'VALIDATION_FAILED' : status === 503 ? 'SERVICE_UNAVAILABLE' : 'UNCONFIRMED';
      // No provider payload, tokens, or raw contact data in displayed errors.
      setError({ status, code, message: 'Submission is not confirmed. Check the entered details or contact support before submitting again.' });
    } finally {
      if (active.current === controller) {
        active.current = null;
        setSubmitting(false);
      }
    }
  }

  if (!entry || entry.group !== 'public') return <p role="alert">Page unavailable.</p>;
  const Panel = GM25_PANELS[entry.id];
  const hasIntake = entry.id === 'public.hotels.demo' || entry.id === 'public.access.support';
  const common = { networkStatus: online ? 'ONLINE' as const : 'OFFLINE' as const,
    httpError: hasIntake ? error : { status: 0, code: 'INTEGRATION_PENDING', message: 'Live data unavailable; no request was issued.' } };
  const props = {
    ...common, submitting,
    submittedReferenceId: reference, ticketReferenceId: reference,
    onSubmitDemoRequest: submit, onSubmitSupportTicket: submit,
    onSelectDestination: navigate,
    onContactPartnerDesk: () => navigate('public.access.support'),
    onOpenSupport: () => navigate('public.access.support'),
    onRequestDemo: () => navigate('public.hotels.demo'),
    onRequestQuoteDemo: () => navigate('public.hotels.demo'),
  };
  const DestinationPanel = Panel as React.ComponentType<typeof props>;
  return <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-6 space-y-3" data-testid="gm25-public-route" data-manifest-destination={entry.id}>
    <Button onClick={() => onNavigate('/')} variant="secondary">{lang === 'te' ? 'హోమ్' : lang === 'hi' ? 'होम' : 'Home'}</Button>
    <p role="status" className="text-sm text-[var(--ao-ink-soft)]">{PENDING_COPY[lang]}</p>
    <DestinationPanel {...props} />
  </div>;
}
