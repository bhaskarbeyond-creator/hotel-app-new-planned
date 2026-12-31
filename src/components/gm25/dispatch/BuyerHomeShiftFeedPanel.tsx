import React, { useId, useMemo, useState } from 'react';
import { ArrowDownUp, RefreshCw } from 'lucide-react';
import type { SupportedLang } from '../../../i18n';
import { Button, SurfaceCard } from '../../../ui';
import {
  DispatchStatusSection,
  formatDispatchInr,
  getSharedDispatchCopy,
  resolveDispatchStatusKind,
  resolveEffectiveLang,
  sanitizeDispatchText,
  type DispatchPanelStateProps,
} from './dispatchShared';

export type ShiftFeedCategory = 'BOOKING' | 'GATE_CHECKIN' | 'STANDBY_SWAP' | 'SIGNOFF' | 'ALERT';

export interface ShiftFeedEventItem {
  readonly eventId: string;
  readonly occurredAtLabel: string;
  readonly category: ShiftFeedCategory;
  readonly hallName: string;
  readonly cityCode: string;
  readonly actorRoleLabel: string;
  readonly actorAlias: string;
  readonly summary: string;
  readonly affectedSeatsCount?: number;
  readonly adjustmentPaise?: bigint | null;
}

export interface BuyerHomeShiftFeedPanelProps extends DispatchPanelStateProps {
  events?: readonly ShiftFeedEventItem[];
  onSelectEvent?: (eventId: string) => void;
}

interface ShiftFeedCopy {
  heading: string;
  subtitle: string;
  emptyTitle: string;
  emptyDesc: string;
  filterAll: string;
  filterGate: string;
  filterSwaps: string;
  filterSignoff: string;
  sortNewest: string;
  sortOldest: string;
  seatsLabel: string;
  viewDetails: string;
  categoryLabels: Record<ShiftFeedCategory, string>;
}

const SHIFT_FEED_COPY: Readonly<Record<SupportedLang, ShiftFeedCopy>> = {
  en: {
    heading: 'Event Activity Timeline',
    subtitle: 'Chronological agency confirmations, gate check-ins, standby swaps, and sign-offs.',
    emptyTitle: 'No shift activity recorded yet',
    emptyDesc: 'Confirmed bookings, gate scan entries, and supervisor sign-offs will stream here chronologically.',
    filterAll: 'All Events',
    filterGate: 'Gate Check-ins',
    filterSwaps: 'Swaps & Alerts',
    filterSignoff: 'Sign-offs',
    sortNewest: 'Newest first',
    sortOldest: 'Oldest first',
    seatsLabel: 'Seats',
    viewDetails: 'Details',
    categoryLabels: {
      BOOKING: 'Booking',
      GATE_CHECKIN: 'Gate Check-in',
      STANDBY_SWAP: 'Standby Swap',
      SIGNOFF: 'Sign-off',
      ALERT: 'Roster Alert',
    },
  },
  te: {
    heading: 'కార్యక్రమ కాలక్రమం',
    subtitle: 'ఏజెన్సీ నిర్ధారణలు, గేట్ హాజరు, స్టాండ్‌బై మార్పులు మరియు ఆమోదాల వరుస.',
    emptyTitle: 'ఇంకా షిఫ్ట్ కార్యకలాపాలు నమోదు కాలేదు',
    emptyDesc: 'ధృవీకరించిన బుకింగ్‌లు మరియు గేట్ ఎంట్రీలు సమయానుసారంగా ఇక్కడ కనిపిస్తాయి.',
    filterAll: 'అన్ని సంఘటనలు',
    filterGate: 'గేట్ హాజరు',
    filterSwaps: 'మార్పులు & హెచ్చరికలు',
    filterSignoff: 'ఆమోదాలు',
    sortNewest: 'తాజావి ముందుగా',
    sortOldest: 'పాతవి ముందుగా',
    seatsLabel: 'సీట్లు',
    viewDetails: 'వివరాలు',
    categoryLabels: {
      BOOKING: 'బుకింగ్',
      GATE_CHECKIN: 'గేట్ చెక్-ఇన్',
      STANDBY_SWAP: 'స్టాండ్‌బై మార్పు',
      SIGNOFF: 'ఆమోదం',
      ALERT: 'హెచ్చరిక',
    },
  },
  hi: {
    heading: 'इवेंट गतिविधि टाइमलाइन',
    subtitle: 'बुकिंग पुष्टि, गेट चेक-इन, स्टैंडबाय बदलाव और पर्यवेक्षक हस्ताक्षर की क्रमिक सूची।',
    emptyTitle: 'अभी कोई शिफ्ट गतिविधि दर्ज नहीं है',
    emptyDesc: 'पुष्ट बुकिंग, गेट स्कैन और शिफ्ट अनुमोदन क्रमिक रूप से यहां दिखाई देंगे।',
    filterAll: 'सभी घटनाएं',
    filterGate: 'गेट चेक-इन',
    filterSwaps: 'बदलाव व अलर्ट',
    filterSignoff: 'हस्ताक्षर अनुमोदन',
    sortNewest: 'नवीनतम पहले',
    sortOldest: 'पुराने पहले',
    seatsLabel: 'सीटें',
    viewDetails: 'विवरण',
    categoryLabels: {
      BOOKING: 'बुकिंग',
      GATE_CHECKIN: 'गेट चेक-इन',
      STANDBY_SWAP: 'स्टैंडबाय बदलाव',
      SIGNOFF: 'हस्ताक्षर',
      ALERT: 'रोस्टर अलर्ट',
    },
  },
};

export function BuyerHomeShiftFeedPanel({
  events = [],
  onSelectEvent,
  ...stateProps
}: BuyerHomeShiftFeedPanelProps) {
  const lang = resolveEffectiveLang(stateProps.lang);
  const copy = SHIFT_FEED_COPY[lang] ?? SHIFT_FEED_COPY.en;
  const shared = getSharedDispatchCopy(lang);
  const headingId = useId();

  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'GATE' | 'SWAPS' | 'SIGNOFF'>('ALL');
  const [reverseOrder, setReverseOrder] = useState(false);

  const statusKind = resolveDispatchStatusKind(stateProps, events.length > 0);

  const visibleEvents = useMemo(() => {
    const filtered = events.filter((ev) => {
      if (categoryFilter === 'GATE') return ev.category === 'GATE_CHECKIN';
      if (categoryFilter === 'SWAPS') return ev.category === 'STANDBY_SWAP' || ev.category === 'ALERT';
      if (categoryFilter === 'SIGNOFF') return ev.category === 'SIGNOFF' || ev.category === 'BOOKING';
      return true;
    });
    return reverseOrder ? [...filtered].reverse() : filtered;
  }, [categoryFilter, events, reverseOrder]);

  return (
    <section
      aria-labelledby={headingId}
      data-destination="buyer.home.shift-feed"
      className="bg-[var(--ao-canvas)] text-[var(--ao-ink)] space-y-5"
    >
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--ao-border)] pb-4">
        <div className="space-y-1">
          <h2 id={headingId} className="text-xl font-semibold tracking-tight text-[var(--ao-ink)]">
            {copy.heading}
          </h2>
          <p className="text-xs text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
        </div>
        <div className="flex items-center gap-3">
          {stateProps.onRetry && (
            <Button
              variant="secondary"
              onClick={stateProps.onRetry}
              leftIcon={<RefreshCw className="h-4 w-4" />}
              className="min-h-11"
            >
              {shared.refreshLabel}
            </Button>
          )}
        </div>
      </header>

      {statusKind !== 'ready' ? (
        <DispatchStatusSection
          status={statusKind}
          lang={lang}
          errorMessage={stateProps.errorMessage}
          emptyTitle={copy.emptyTitle}
          emptyDescription={copy.emptyDesc}
          onRetry={stateProps.onRetry}
          onSignIn={stateProps.onSignIn}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="group" aria-label={copy.heading} className="flex flex-wrap items-center gap-2">
              {(['ALL', 'GATE', 'SWAPS', 'SIGNOFF'] as const).map((tab) => {
                const active = categoryFilter === tab;
                const label =
                  tab === 'ALL'
                    ? copy.filterAll
                    : tab === 'GATE'
                      ? copy.filterGate
                      : tab === 'SWAPS'
                        ? copy.filterSwaps
                        : copy.filterSignoff;
                return (
                  <button
                    key={tab}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategoryFilter(tab)}
                    className={`ao-focus min-h-11 px-4 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border transition-colors ${
                      active
                        ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                        : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <Button
              variant="secondary"
              onClick={() => setReverseOrder((prev) => !prev)}
              leftIcon={<ArrowDownUp className="h-4 w-4" />}
              className="min-h-11"
            >
              {reverseOrder ? copy.sortOldest : copy.sortNewest}
            </Button>
          </div>

          <ol className="space-y-3" aria-label={copy.heading}>
            {visibleEvents.map((ev) => {
              const toneClass =
                ev.category === 'ALERT'
                  ? 'text-[var(--ao-danger-fg)]'
                  : ev.category === 'STANDBY_SWAP'
                    ? 'text-[var(--ao-warn-fg)]'
                    : 'text-[var(--ao-petrol)]';

              return (
                <li key={ev.eventId}>
                  <SurfaceCard tone="default" elevation={1} padding="md">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                          <time className="font-mono text-[var(--ao-muted)] ao-tabular">
                            {sanitizeDispatchText(ev.occurredAtLabel)}
                          </time>
                          <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                          <span className={`font-semibold ${toneClass}`}>
                            {copy.categoryLabels[ev.category]}
                          </span>
                          <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                          <span className="font-medium text-[var(--ao-ink)]">
                            {sanitizeDispatchText(ev.hallName)}
                          </span>
                          <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                          <span className="font-mono text-[var(--ao-muted)]">
                            {sanitizeDispatchText(ev.cityCode).toUpperCase()}
                          </span>
                        </div>
                        <p className="text-sm text-[var(--ao-ink)]">
                          {sanitizeDispatchText(ev.summary)}
                        </p>
                        <p className="text-xs text-[var(--ao-ink-soft)]">
                          {sanitizeDispatchText(ev.actorRoleLabel)} · {sanitizeDispatchText(ev.actorAlias)}
                          {typeof ev.affectedSeatsCount === 'number'
                            ? ` · ${copy.seatsLabel}: ${ev.affectedSeatsCount}`
                            : ''}
                          {ev.adjustmentPaise !== undefined && ev.adjustmentPaise !== null
                            ? ` · ${formatDispatchInr(ev.adjustmentPaise)}`
                            : ''}
                        </p>
                      </div>

                      {onSelectEvent && (
                        <Button
                          variant="secondary"
                          onClick={() => onSelectEvent(ev.eventId)}
                          className="min-h-11 shrink-0 self-start sm:self-center"
                        >
                          {copy.viewDetails}
                        </Button>
                      )}
                    </div>
                  </SurfaceCard>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
