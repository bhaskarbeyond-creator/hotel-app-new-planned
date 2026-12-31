import React, { useId, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, UserPlus } from 'lucide-react';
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

export type DispatchSeatStatus = 'CONFIRMED' | 'INVITED' | 'UNFILLED' | 'CLASH_BLOCKED';

export interface DispatchBoardSeatSlot {
  readonly seatId: string;
  readonly seatNumber: number;
  readonly roleLabel: string;
  readonly maskedWorkerCode: string | null;
  readonly displayAlias: string | null;
  readonly confirmationStatus: DispatchSeatStatus;
  readonly hasScheduleClash: boolean;
  readonly clashReason?: string | null;
}

export interface DispatchBoardShiftGroup {
  readonly shiftId: string;
  readonly propertyLabel: string;
  readonly hallName: string;
  readonly cityCode: string;
  readonly shiftWindowLabel: string;
  readonly requiredSeats: number;
  readonly confirmedSeats: number;
  readonly clashDetectedCount: number;
  readonly seatRatePaise?: bigint | null;
  readonly workerFeePaise?: 0n;
  readonly seats: readonly DispatchBoardSeatSlot[];
}

export interface AgencyDispatchBoardPanelProps extends DispatchPanelStateProps {
  shifts?: readonly DispatchBoardShiftGroup[];
  onAssignSeat?: (shiftId: string, seatId: string) => void;
  onConfirmSeat?: (shiftId: string, seatId: string) => void;
}

interface DispatchBoardCopy {
  heading: string;
  subtitle: string;
  emptyTitle: string;
  emptyDesc: string;
  filterAll: string;
  filterUnfilled: string;
  filterClashes: string;
  seatPrefix: string;
  seatRateLabel: string;
  confirmedRatioLabel: string;
  clashLabel: string;
  assignLabel: string;
  confirmLabel: string;
  unassignedLabel: string;
  seatStatusLabels: Record<DispatchSeatStatus, string>;
}

const DISPATCH_BOARD_COPY: Readonly<Record<SupportedLang, DispatchBoardCopy>> = {
  en: {
    heading: 'Seat Allocation Board',
    subtitle: 'Seat-by-seat crew assignment board with schedule-clash protection.',
    emptyTitle: 'No open dispatch boards right now',
    emptyDesc: 'Assigned hotel shift bookings requiring seat allocation will appear here once active.',
    filterAll: 'All Seats',
    filterUnfilled: 'Unfilled Only',
    filterClashes: 'Clash Blocked',
    seatPrefix: 'Seat',
    seatRateLabel: 'Seat pay',
    confirmedRatioLabel: 'Confirmed',
    clashLabel: 'Clash protection active',
    assignLabel: 'Assign Crew',
    confirmLabel: 'Confirm Seat',
    unassignedLabel: 'Awaiting crew assignment',
    seatStatusLabels: {
      CONFIRMED: 'Confirmed',
      INVITED: 'Offer Sent',
      UNFILLED: 'Unfilled',
      CLASH_BLOCKED: 'Clash Blocked',
    },
  },
  te: {
    heading: 'సీటు కేటాయింపు బోర్డు',
    subtitle: 'షెడ్యూల్ క్లాష్ రక్షణతో ఒక్కో సీటుకు సిబ్బందిని కేటాయించే డిస్పాచ్ బోర్డు.',
    emptyTitle: 'ప్రస్తుతం డిస్పాచ్ బోర్డులు లేవు',
    emptyDesc: 'సిబ్బంది కేటాయింపు అవసరమైన హోటల్ షిఫ్ట్ బుకింగ్‌లు ఇక్కడ కనిపిస్తాయి.',
    filterAll: 'అన్ని సీట్లు',
    filterUnfilled: 'ఖాళీ సీట్లు',
    filterClashes: 'క్లాష్ బ్లాక్',
    seatPrefix: 'సీటు',
    seatRateLabel: 'సీటు వేతనం',
    confirmedRatioLabel: 'నిర్ధారణ',
    clashLabel: 'క్లాష్ రక్షణ సక్రియం',
    assignLabel: 'సిబ్బందిని కేటాయించు',
    confirmLabel: 'సీటు నిర్ధారించు',
    unassignedLabel: 'సిబ్బంది కేటాయింపు పెండింగ్',
    seatStatusLabels: {
      CONFIRMED: 'నిర్ధారించబడింది',
      INVITED: 'ఆఫర్ పంపబడింది',
      UNFILLED: 'ఖాళీగా ఉంది',
      CLASH_BLOCKED: 'క్లాష్ బ్లాక్',
    },
  },
  hi: {
    heading: 'सीट आवंटन डिस्पैच बोर्ड',
    subtitle: 'समय-टकराव सुरक्षा के साथ सीट-दर-सीट स्टाफ आवंटन और पुष्टि ट्रैकिंग।',
    emptyTitle: 'अभी कोई डिस्पैच बोर्ड सक्रिय नहीं है',
    emptyDesc: 'सीट आवंटन वाली सक्रिय होटल बुकिंग सिंक होने के बाद यहां दिखाई देंगी।',
    filterAll: 'सभी सीटें',
    filterUnfilled: 'रिक्त सीटें',
    filterClashes: 'टकराव अवरोधित',
    seatPrefix: 'सीट',
    seatRateLabel: 'सीट भुगतान',
    confirmedRatioLabel: 'पुष्ट',
    clashLabel: 'टकराव सुरक्षा सक्रिय',
    assignLabel: 'स्टाफ असाइन करें',
    confirmLabel: 'सीट पुष्ट करें',
    unassignedLabel: 'स्टाफ आवंटन प्रतीक्षित',
    seatStatusLabels: {
      CONFIRMED: 'पुष्ट',
      INVITED: 'प्रस्ताव भेजा गया',
      UNFILLED: 'रिक्त',
      CLASH_BLOCKED: 'टकराव अवरोधित',
    },
  },
};

export function AgencyDispatchBoardPanel({
  shifts = [],
  onAssignSeat,
  onConfirmSeat,
  ...stateProps
}: AgencyDispatchBoardPanelProps) {
  const lang = resolveEffectiveLang(stateProps.lang);
  const copy = DISPATCH_BOARD_COPY[lang] ?? DISPATCH_BOARD_COPY.en;
  const shared = getSharedDispatchCopy(lang);
  const headingId = useId();

  const [seatFilter, setSeatFilter] = useState<'ALL' | 'UNFILLED' | 'CLASH'>('ALL');
  const statusKind = resolveDispatchStatusKind(stateProps, shifts.length > 0);

  const filteredGroups = useMemo(() => {
    return shifts.map((group) => ({
      ...group,
      visibleSeats: group.seats.filter((seat) => {
        if (seatFilter === 'UNFILLED') return seat.confirmationStatus === 'UNFILLED' || seat.confirmationStatus === 'INVITED';
        if (seatFilter === 'CLASH') return seat.hasScheduleClash || seat.confirmationStatus === 'CLASH_BLOCKED';
        return true;
      }),
    }));
  }, [seatFilter, shifts]);

  const statusTone = (status: DispatchSeatStatus): string => {
    if (status === 'CLASH_BLOCKED') return 'text-[var(--ao-danger-fg)]';
    if (status === 'UNFILLED' || status === 'INVITED') return 'text-[var(--ao-warn-fg)]';
    return 'text-[var(--ao-success-fg)]';
  };

  return (
    <section
      aria-labelledby={headingId}
      data-destination="agency.dispatch.board"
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
        <div className="space-y-5">
          <div role="group" aria-label={copy.heading} className="flex flex-wrap items-center gap-2">
            {(['ALL', 'UNFILLED', 'CLASH'] as const).map((tab) => {
              const active = seatFilter === tab;
              const label =
                tab === 'ALL' ? copy.filterAll : tab === 'UNFILLED' ? copy.filterUnfilled : copy.filterClashes;
              return (
                <button
                  key={tab}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSeatFilter(tab)}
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

          <div className="space-y-4">
            {filteredGroups.map((group) => (
              <SurfaceCard key={group.shiftId} tone="default" elevation={1} padding="md">
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--ao-border)] pb-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                          {sanitizeDispatchText(group.propertyLabel)} · {sanitizeDispatchText(group.hallName)}
                        </h3>
                        <span className="text-xs font-mono text-[var(--ao-muted)]">
                          {sanitizeDispatchText(group.cityCode).toUpperCase()}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--ao-ink-soft)] ao-tabular">
                        {sanitizeDispatchText(group.shiftWindowLabel)} · {copy.confirmedRatioLabel}: {group.confirmedSeats}/{group.requiredSeats}
                        {group.seatRatePaise !== undefined && group.seatRatePaise !== null
                          ? ` · ${copy.seatRateLabel}: ${formatDispatchInr(group.seatRatePaise)}`
                          : ''}
                      </p>
                    </div>
                    {group.clashDetectedCount > 0 && (
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ao-danger-fg)] ao-tabular">
                        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>
                          {copy.clashLabel}: {group.clashDetectedCount}
                        </span>
                      </div>
                    )}
                  </div>

                  {group.visibleSeats.length === 0 ? (
                    <p className="text-xs text-[var(--ao-muted)] py-2">{copy.emptyTitle}</p>
                  ) : (
                    <ul className="divide-y divide-[var(--ao-border)]" aria-label={sanitizeDispatchText(group.hallName)}>
                      {group.visibleSeats.map((seat) => (
                        <li
                          key={seat.seatId}
                          className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                              <span className="font-mono font-semibold text-[var(--ao-ink)] ao-tabular">
                                {copy.seatPrefix} #{seat.seatNumber}
                              </span>
                              <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                              <span className="font-medium text-[var(--ao-ink)]">
                                {sanitizeDispatchText(seat.roleLabel)}
                              </span>
                              <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                              <span className={`font-semibold ${statusTone(seat.confirmationStatus)}`}>
                                {copy.seatStatusLabels[seat.confirmationStatus]}
                              </span>
                            </div>
                            <p className="text-xs text-[var(--ao-ink-soft)]">
                              {seat.displayAlias || seat.maskedWorkerCode
                                ? `${sanitizeDispatchText(seat.displayAlias ?? '')}${
                                    seat.maskedWorkerCode ? ` (${sanitizeDispatchText(seat.maskedWorkerCode)})` : ''
                                  }`.trim()
                                : copy.unassignedLabel}
                            </p>
                            {seat.hasScheduleClash && seat.clashReason && (
                              <p className="text-xs text-[var(--ao-danger-fg)]">
                                {sanitizeDispatchText(seat.clashReason)}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {onAssignSeat && seat.confirmationStatus !== 'CONFIRMED' && (
                              <Button
                                variant="secondary"
                                disabled={seat.hasScheduleClash}
                                onClick={() => onAssignSeat(group.shiftId, seat.seatId)}
                                leftIcon={<UserPlus className="h-4 w-4" />}
                                className="min-h-11"
                              >
                                {copy.assignLabel}
                              </Button>
                            )}
                            {onConfirmSeat && seat.confirmationStatus === 'INVITED' && !seat.hasScheduleClash && (
                              <Button
                                variant="primary"
                                onClick={() => onConfirmSeat(group.shiftId, seat.seatId)}
                                leftIcon={<CheckCircle2 className="h-4 w-4" />}
                                className="min-h-11"
                              >
                                {copy.confirmLabel}
                              </Button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </SurfaceCard>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
