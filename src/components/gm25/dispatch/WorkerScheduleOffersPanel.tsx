import React, { useId, useMemo, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import type { SupportedLang } from '../../../i18n';
import { Button, SurfaceCard, ZeroFeeTrustShield } from '../../../ui';
import {
  DispatchStatusSection,
  WORKER_FEE_ZERO_PAISE,
  formatDispatchInr,
  getSharedDispatchCopy,
  resolveDispatchStatusKind,
  resolveEffectiveLang,
  sanitizeDispatchText,
  type DispatchPanelStateProps,
} from './dispatchShared';

export type WorkerOfferStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';

export interface WorkerShiftOfferItem {
  readonly offerId: string;
  readonly shiftId: string;
  readonly propertyLabel: string;
  readonly hallName: string;
  readonly cityCode: string;
  readonly coarseZoneLabel: string;
  readonly roleLabel: string;
  readonly shiftDateLabel: string;
  readonly shiftWindowLabel: string;
  readonly guaranteedPayoutPaise: bigint;
  readonly workerFeePaise: bigint;
  readonly offerStatus: WorkerOfferStatus;
  readonly expiresAtLabel: string;
  readonly uniformSummary: string;
}

export interface WorkerScheduleOffersPanelProps extends DispatchPanelStateProps {
  offers?: readonly WorkerShiftOfferItem[];
  pendingOfferId?: string | null;
  onAcceptOffer?: (offerId: string) => void;
  onDeclineOffer?: (offerId: string) => void;
}

interface WorkerOffersCopy {
  heading: string;
  subtitle: string;
  emptyTitle: string;
  emptyDesc: string;
  filterPending: string;
  filterAccepted: string;
  filterAll: string;
  payoutLabel: string;
  workerFeeLabel: string;
  expiresLabel: string;
  acceptLabel: string;
  declineLabel: string;
  feeViolationNotice: string;
  statusLabels: Record<WorkerOfferStatus, string>;
}

const WORKER_OFFERS_COPY: Readonly<Record<SupportedLang, WorkerOffersCopy>> = {
  en: {
    heading: 'Shift Offers',
    subtitle: 'Review incoming hospitality shift invitations with guaranteed direct bank payout and ₹0 worker fee.',
    emptyTitle: 'No shift offers waiting right now',
    emptyDesc: 'New banquet and F&B shift invitations matching your verified skills will appear here.',
    filterPending: 'Pending',
    filterAccepted: 'Accepted',
    filterAll: 'All Offers',
    payoutLabel: 'Guaranteed take-home payout',
    workerFeeLabel: 'Worker deduction',
    expiresLabel: 'Respond by',
    acceptLabel: 'Accept Shift',
    declineLabel: 'Decline',
    feeViolationNotice: 'Blocked fail-closed: worker fee must always be ₹0.00.',
    statusLabels: {
      PENDING: 'Pending Response',
      ACCEPTED: 'Accepted',
      DECLINED: 'Declined',
      EXPIRED: 'Expired',
    },
  },
  te: {
    heading: 'షిఫ్ట్ ఆఫర్లు',
    subtitle: '₹0 కార్మిక రుసుము మరియు నేరుగా బ్యాంకు DBT చెల్లింపుతో వచ్చే షిఫ్ట్ ఆహ్వానాలను సమీక్షించండి.',
    emptyTitle: 'ప్రస్తుతం షిఫ్ట్ ఆఫర్లు లేవు',
    emptyDesc: 'మీ నైపుణ్యాలకు సరిపోయే కొత్త హోటల్ షిఫ్ట్ ఆహ్వానాలు ఇక్కడ కనిపిస్తాయి.',
    filterPending: 'పెండింగ్',
    filterAccepted: 'అంగీకరించినవి',
    filterAll: 'అన్ని ఆఫర్లు',
    payoutLabel: 'హామీ వేతనం',
    workerFeeLabel: 'కార్మిక రుసుము',
    expiresLabel: 'గడువు',
    acceptLabel: 'షిఫ్ట్ అంగీకరించు',
    declineLabel: 'తిరస్కరించు',
    feeViolationNotice: 'నిరోధించబడింది: కార్మిక రుసుము ఎల్లప్పుడూ ₹0.00 ఉండాలి.',
    statusLabels: {
      PENDING: 'ప్రతిస్పందన పెండింగ్',
      ACCEPTED: 'అంగీకరించబడింది',
      DECLINED: 'తిరస్కరించబడింది',
      EXPIRED: 'గడువు ముగిసింది',
    },
  },
  hi: {
    heading: 'शिफ्ट ऑफ़र',
    subtitle: 'गारंटीड सीधे बैंक भुगतान और ₹0 वर्कर शुल्क के साथ आने वाले शिफ्ट निमंत्रण देखें।',
    emptyTitle: 'अभी कोई शिफ्ट ऑफ़र लंबित नहीं है',
    emptyDesc: 'आपके कौशल से मेल खाने वाले नए होटल शिफ्ट निमंत्रण यहां दिखाई देंगे।',
    filterPending: 'लंबित',
    filterAccepted: 'स्वीकृत',
    filterAll: 'सभी ऑफ़र',
    payoutLabel: 'गारंटीड शुद्ध भुगतान',
    workerFeeLabel: 'वर्कर कटौती',
    expiresLabel: 'जवाब समय-सीमा',
    acceptLabel: 'शिफ्ट स्वीकार करें',
    declineLabel: 'अस्वीकार करें',
    feeViolationNotice: 'सुरक्षित रूप से अवरोधित: वर्कर शुल्क हमेशा ₹0.00 होना चाहिए।',
    statusLabels: {
      PENDING: 'जवाब प्रतीक्षित',
      ACCEPTED: 'स्वीकृत',
      DECLINED: 'अस्वीकृत',
      EXPIRED: 'समय-सीमा समाप्त',
    },
  },
};

export function WorkerScheduleOffersPanel({
  offers = [],
  pendingOfferId = null,
  onAcceptOffer,
  onDeclineOffer,
  ...stateProps
}: WorkerScheduleOffersPanelProps) {
  const lang = resolveEffectiveLang(stateProps.lang);
  const copy = WORKER_OFFERS_COPY[lang] ?? WORKER_OFFERS_COPY.en;
  const shared = getSharedDispatchCopy(lang);
  const headingId = useId();

  const [tabFilter, setTabFilter] = useState<'PENDING' | 'ACCEPTED' | 'ALL'>('ALL');
  const statusKind = resolveDispatchStatusKind(stateProps, offers.length > 0);

  const visibleOffers = useMemo(() => {
    return offers.filter((offer) => {
      if (tabFilter === 'PENDING') return offer.offerStatus === 'PENDING';
      if (tabFilter === 'ACCEPTED') return offer.offerStatus === 'ACCEPTED';
      return true;
    });
  }, [offers, tabFilter]);

  const statusTone = (status: WorkerOfferStatus): string => {
    if (status === 'ACCEPTED') return 'text-[var(--ao-success-fg)]';
    if (status === 'PENDING') return 'text-[var(--ao-petrol)]';
    if (status === 'DECLINED') return 'text-[var(--ao-danger-fg)]';
    return 'text-[var(--ao-muted)]';
  };

  return (
    <section
      aria-labelledby={headingId}
      data-destination="worker.schedule.offers"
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
        <div className="space-y-4">
          <div role="group" aria-label={copy.heading} className="flex flex-wrap items-center gap-2">
            {(['ALL', 'PENDING', 'ACCEPTED'] as const).map((tab) => {
              const active = tabFilter === tab;
              const label =
                tab === 'ALL' ? copy.filterAll : tab === 'PENDING' ? copy.filterPending : copy.filterAccepted;
              return (
                <button
                  key={tab}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTabFilter(tab)}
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

          <div className="space-y-3">
            {visibleOffers.map((offer) => {
              const feeValid = offer.workerFeePaise === WORKER_FEE_ZERO_PAISE;
              const isBusy = pendingOfferId === offer.offerId;

              return (
                <SurfaceCard key={offer.offerId} tone="default" elevation={1} padding="md">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                          {sanitizeDispatchText(offer.propertyLabel)} · {sanitizeDispatchText(offer.hallName)}
                        </h3>
                        <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                        <span className="text-xs font-mono text-[var(--ao-muted)]">
                          {sanitizeDispatchText(offer.cityCode).toUpperCase()}
                        </span>
                        <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                        <span className={`text-xs font-semibold ${statusTone(offer.offerStatus)}`}>
                          {copy.statusLabels[offer.offerStatus]}
                        </span>
                      </div>

                      <p className="text-xs text-[var(--ao-ink-soft)] ao-tabular">
                        {sanitizeDispatchText(offer.roleLabel)} · {sanitizeDispatchText(offer.shiftDateLabel)} ·{' '}
                        {sanitizeDispatchText(offer.shiftWindowLabel)} · {sanitizeDispatchText(offer.coarseZoneLabel)}
                      </p>

                      <p className="text-xs text-[var(--ao-muted)]">
                        {sanitizeDispatchText(offer.uniformSummary)} · {copy.expiresLabel}:{' '}
                        <span className="ao-tabular">{sanitizeDispatchText(offer.expiresAtLabel)}</span>
                      </p>

                      {!feeValid && (
                        <p role="alert" className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ao-danger-fg)]">
                          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{copy.feeViolationNotice}</span>
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-4 shrink-0">
                      <div className="text-xs space-y-0.5 ao-tabular">
                        <div>
                          <span className="text-[var(--ao-muted)]">{copy.payoutLabel}: </span>
                          <strong className="text-sm font-semibold text-[var(--ao-ink)]">
                            {formatDispatchInr(offer.guaranteedPayoutPaise)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[var(--ao-muted)]">{copy.workerFeeLabel}: </span>
                          <strong className="font-semibold text-[var(--ao-success-fg)]">
                            {formatDispatchInr(WORKER_FEE_ZERO_PAISE)}
                          </strong>
                        </div>
                      </div>

                      {offer.offerStatus === 'PENDING' && (
                        <div className="flex flex-wrap items-center gap-2">
                          {onAcceptOffer && (
                            <Button
                              variant="primary"
                              loading={isBusy}
                              disabled={!feeValid || isBusy}
                              onClick={() => onAcceptOffer(offer.offerId)}
                              leftIcon={<CheckCircle2 className="h-4 w-4" />}
                              className="min-h-11"
                            >
                              {copy.acceptLabel}
                            </Button>
                          )}
                          {onDeclineOffer && (
                            <Button
                              variant="secondary"
                              disabled={isBusy}
                              onClick={() => onDeclineOffer(offer.offerId)}
                              leftIcon={<XCircle className="h-4 w-4" />}
                              className="min-h-11"
                            >
                              {copy.declineLabel}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </SurfaceCard>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
