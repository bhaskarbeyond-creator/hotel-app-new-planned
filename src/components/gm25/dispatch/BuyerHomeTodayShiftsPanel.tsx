import React, { useId, useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import type { SupportedLang } from '../../../i18n';
import { Button, SurfaceCard, ZeroFeeTrustShield } from '../../../ui';
import {
  DispatchStatusSection,
  formatDispatchInr,
  getSharedDispatchCopy,
  resolveDispatchStatusKind,
  resolveEffectiveLang,
  sanitizeDispatchText,
  type DispatchPanelStateProps,
} from './dispatchShared';

export type TodayShiftRosterStatus = 'ON_TRACK' | 'GAP_ALERT' | 'CHECKIN_OPEN' | 'COMPLETED';

export interface TodayShiftRosterItem {
  readonly shiftId: string;
  readonly hallName: string;
  readonly outletType: string;
  readonly cityCode: string;
  readonly shiftWindowLabel: string;
  readonly committedCount: number;
  readonly checkedInCount: number;
  readonly standbyAssignedCount: number;
  readonly status: TodayShiftRosterStatus;
  readonly buyerPayablePaise?: bigint | null;
  readonly workerFeePaise?: 0n;
  readonly captainAlias?: string | null;
}

export interface BuyerHomeTodayShiftsPanelProps extends DispatchPanelStateProps {
  shifts?: readonly TodayShiftRosterItem[];
  onInspectShift?: (shiftId: string) => void;
}

interface TodayShiftsCopy {
  heading: string;
  subtitle: string;
  emptyTitle: string;
  emptyDesc: string;
  searchLabel: string;
  searchPlaceholder: string;
  filterAll: string;
  filterGaps: string;
  filterOnTrack: string;
  arrivedLabel: string;
  committedLabel: string;
  standbyLabel: string;
  payableLabel: string;
  inspectLabel: string;
  statusLabels: Record<TodayShiftRosterStatus, string>;
}

const TODAY_SHIFTS_COPY: Readonly<Record<SupportedLang, TodayShiftsCopy>> = {
  en: {
    heading: "Today's Hall Roster",
    subtitle: 'Live ballroom and outlet check-in coverage across active venue shifts.',
    emptyTitle: 'No active shifts scheduled today',
    emptyDesc: 'Confirmed banquet and F&B hall shifts for today will appear here once synced.',
    searchLabel: 'Filter by hall, outlet, or city',
    searchPlaceholder: 'Search hall or city...',
    filterAll: 'All Halls',
    filterGaps: 'Gap Alerts',
    filterOnTrack: 'On Track',
    arrivedLabel: 'Checked in',
    committedLabel: 'Committed',
    standbyLabel: 'Standby',
    payableLabel: 'Estimated buyer total',
    inspectLabel: 'Inspect Roster',
    statusLabels: {
      ON_TRACK: 'On Track',
      GAP_ALERT: 'Gap Alert',
      CHECKIN_OPEN: 'Gate Open',
      COMPLETED: 'Completed',
    },
  },
  te: {
    heading: 'నేటి హాల్ షిఫ్ట్‌లు',
    subtitle: 'నేటి బాంక్వెట్ హాళ్లు మరియు ఎఫ్&బి విభాగాల వారీగా ప్రత్యక్ష హాజరు స్థితి.',
    emptyTitle: 'నేడు షెడ్యూల్ చేసిన షిఫ్ట్‌లు లేవు',
    emptyDesc: 'ధృవీకరించబడిన నేటి హాల్ షిఫ్ట్‌లు సమకాలీకరించబడిన తర్వాత ఇక్కడ కనిపిస్తాయి.',
    searchLabel: 'హాల్, విభాగం లేదా నగరం ద్వారా శోధించండి',
    searchPlaceholder: 'హాల్ లేదా నగరం...',
    filterAll: 'అన్ని హాళ్లు',
    filterGaps: 'కొరత హెచ్చరికలు',
    filterOnTrack: 'సరైన స్థితి',
    arrivedLabel: 'హాజరైనవారు',
    committedLabel: 'నిర్ధారిత సీట్లు',
    standbyLabel: 'స్టాండ్‌బై',
    payableLabel: 'అంచనా కొనుగోలు మొత్తం',
    inspectLabel: 'రోస్టర్ చూడండి',
    statusLabels: {
      ON_TRACK: 'సరైన స్థితి',
      GAP_ALERT: 'కొరత హెచ్చరిక',
      CHECKIN_OPEN: 'గేట్ తెరిచి ఉంది',
      COMPLETED: 'పూర్తయింది',
    },
  },
  hi: {
    heading: 'आज की हॉल शिफ्ट सूची',
    subtitle: 'सक्रिय बॉलरूम और एफएंडबी आउटलेट के अनुसार लाइव चेक-इन स्थिति।',
    emptyTitle: 'आज कोई सक्रिय शिफ्ट निर्धारित नहीं है',
    emptyDesc: 'सिंक होने के बाद आज की पुष्ट बैंक्वेट और आउटलेट शिफ्ट यहां दिखाई देंगी।',
    searchLabel: 'हॉल, आउटलेट या शहर से खोजें',
    searchPlaceholder: 'हॉल या शहर खोजें...',
    filterAll: 'सभी हॉल',
    filterGaps: 'कमी अलर्ट',
    filterOnTrack: 'सही गति पर',
    arrivedLabel: 'चेक-इन',
    committedLabel: 'पुष्ट सीटें',
    standbyLabel: 'स्टैंडबाय',
    payableLabel: 'अनुमानित कुल राशि',
    inspectLabel: 'रोस्टर देखें',
    statusLabels: {
      ON_TRACK: 'सही गति पर',
      GAP_ALERT: 'कमी अलर्ट',
      CHECKIN_OPEN: 'गेट खुला',
      COMPLETED: 'पूर्ण',
    },
  },
};

export function BuyerHomeTodayShiftsPanel({
  shifts = [],
  onInspectShift,
  ...stateProps
}: BuyerHomeTodayShiftsPanelProps) {
  const lang = resolveEffectiveLang(stateProps.lang);
  const copy = TODAY_SHIFTS_COPY[lang] ?? TODAY_SHIFTS_COPY.en;
  const shared = getSharedDispatchCopy(lang);
  const headingId = useId();
  const searchId = useId();

  const [filterMode, setFilterMode] = useState<'ALL' | 'GAP_ALERT' | 'ON_TRACK'>('ALL');
  const [query, setQuery] = useState('');

  const statusKind = resolveDispatchStatusKind(stateProps, shifts.length > 0);

  const filteredShifts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return shifts.filter((item) => {
      if (filterMode === 'GAP_ALERT' && item.status !== 'GAP_ALERT') return false;
      if (filterMode === 'ON_TRACK' && item.status !== 'ON_TRACK' && item.status !== 'COMPLETED') return false;
      if (!q) return true;
      return (
        item.hallName.toLowerCase().includes(q) ||
        item.outletType.toLowerCase().includes(q) ||
        item.cityCode.toLowerCase().includes(q)
      );
    });
  }, [filterMode, query, shifts]);

  const statusTextTone = (status: TodayShiftRosterStatus): string => {
    if (status === 'GAP_ALERT') return 'text-[var(--ao-danger-fg)]';
    if (status === 'CHECKIN_OPEN') return 'text-[var(--ao-warn-fg)]';
    return 'text-[var(--ao-success-fg)]';
  };

  return (
    <section
      aria-labelledby={headingId}
      data-destination="buyer.home.today-shifts"
      className="bg-[var(--ao-canvas)] text-[var(--ao-ink)] space-y-5"
    >
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[var(--ao-border)] pb-4">
        <div className="space-y-1">
          <h2 id={headingId} className="text-xl font-semibold tracking-tight text-[var(--ao-ink)]">
            {copy.heading}
          </h2>
          <p className="text-xs text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ZeroFeeTrustShield compact label={shared.workerFeeGuarantee} />
          {stateProps.lastSyncedLabel && (
            <span className="text-xs text-[var(--ao-muted)] ao-tabular">
              {shared.syncedPrefix}: {sanitizeDispatchText(stateProps.lastSyncedLabel)}
            </span>
          )}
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
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div role="group" aria-label={copy.heading} className="flex flex-wrap items-center gap-2">
              {(['ALL', 'GAP_ALERT', 'ON_TRACK'] as const).map((tab) => {
                const active = filterMode === tab;
                const label =
                  tab === 'ALL' ? copy.filterAll : tab === 'GAP_ALERT' ? copy.filterGaps : copy.filterOnTrack;
                return (
                  <button
                    key={tab}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilterMode(tab)}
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

            <div className="relative min-w-60">
              <label htmlFor={searchId} className="sr-only">
                {copy.searchLabel}
              </label>
              <Search
                className="h-4 w-4 text-[var(--ao-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id={searchId}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={copy.searchPlaceholder}
                className="ao-focus w-full min-h-11 pl-9 pr-3 py-2 text-xs bg-[var(--ao-surface)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)]"
              />
            </div>
          </div>

          {filteredShifts.length === 0 ? (
            <DispatchStatusSection
              status="empty"
              lang={lang}
              emptyTitle={copy.emptyTitle}
              emptyDescription={copy.emptyDesc}
              onRetry={() => {
                setFilterMode('ALL');
                setQuery('');
              }}
            />
          ) : (
            <div className="space-y-3">
              {filteredShifts.map((shift) => {
                const safeHall = sanitizeDispatchText(shift.hallName);
                const safeOutlet = sanitizeDispatchText(shift.outletType);
                const safeCity = sanitizeDispatchText(shift.cityCode).toUpperCase();
                const safeWindow = sanitizeDispatchText(shift.shiftWindowLabel);
                const safeCaptain = shift.captainAlias ? sanitizeDispatchText(shift.captainAlias) : null;

                return (
                  <SurfaceCard key={shift.shiftId} tone="default" elevation={1} padding="md">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{safeHall}</h3>
                          <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                          <span className="text-xs text-[var(--ao-ink-soft)]">{safeOutlet}</span>
                          <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                          <span className="text-xs font-mono text-[var(--ao-muted)]">{safeCity}</span>
                          <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                          <span className={`text-xs font-semibold ${statusTextTone(shift.status)}`}>
                            {copy.statusLabels[shift.status]}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                          {safeWindow}
                          {safeCaptain ? ` · Lead: ${safeCaptain}` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-5 shrink-0">
                        <div className="text-xs ao-tabular">
                          <span className="text-[var(--ao-muted)]">{copy.arrivedLabel}: </span>
                          <strong className="font-semibold text-[var(--ao-ink)]">
                            {shift.checkedInCount}/{shift.committedCount}
                          </strong>
                          <span className="text-[var(--ao-muted)]"> ({copy.committedLabel})</span>
                        </div>
                        <div className="text-xs ao-tabular">
                          <span className="text-[var(--ao-muted)]">{copy.standbyLabel}: </span>
                          <strong className="font-semibold text-[var(--ao-ink)]">{shift.standbyAssignedCount}</strong>
                        </div>
                        {shift.buyerPayablePaise !== undefined && shift.buyerPayablePaise !== null && (
                          <div className="text-xs ao-tabular">
                            <span className="text-[var(--ao-muted)]">{copy.payableLabel}: </span>
                            <strong className="font-semibold text-[var(--ao-ink)]">
                              {formatDispatchInr(shift.buyerPayablePaise)}
                            </strong>
                          </div>
                        )}
                        {onInspectShift && (
                          <Button
                            variant="secondary"
                            onClick={() => onInspectShift(shift.shiftId)}
                            className="min-h-11"
                          >
                            {copy.inspectLabel}
                          </Button>
                        )}
                      </div>
                    </div>
                  </SurfaceCard>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
