import React, { useId, useMemo, useState } from 'react';
import { FileCheck2, RefreshCw, Send, ShieldAlert } from 'lucide-react';
import type { SupportedLang } from '../../../i18n';
import { Button, SurfaceCard, ZeroFeeTrustShield } from '../../../ui';
import {
  MusterStatusSection,
  WORKER_FEE_ZERO_PAISE,
  containsRawPiiOrGps,
  formatMusterInr,
  getSharedMusterCopy,
  resolveMusterLang,
  resolveMusterStatusKind,
  sanitizeMusterText,
  type MusterPanelStateProps,
} from './musterShared';

export type AgencyReportSubmissionStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REVISION_REQUIRED';

export interface AgencyMusterDraftItem {
  readonly shiftId: string;
  readonly propertyLabel: string;
  readonly hallName: string;
  readonly cityCode: string;
  readonly shiftWindowLabel: string;
  readonly committedSeats: number;
  readonly actualArrivedSeats: number;
  readonly overtimeMinutesTotal: number;
  readonly estimatedBuyerPayablePaise: bigint;
  readonly workerFeePaise: bigint;
  readonly submissionStatus: AgencyReportSubmissionStatus;
  readonly reconciliationNote?: string | null;
}

export interface AgencyDispatchReportsPanelProps extends MusterPanelStateProps {
  reports?: readonly AgencyMusterDraftItem[];
  pendingShiftId?: string | null;
  onSubmitReport?: (
    shiftId: string,
    payload: { actualArrivedSeats: number; reconciliationNote: string }
  ) => void;
}

interface AgencyReportsCopy {
  heading: string;
  subtitle: string;
  emptyTitle: string;
  emptyDesc: string;
  filterAll: string;
  filterNeedsSubmit: string;
  filterSubmitted: string;
  committedLabel: string;
  overtimeLabel: string;
  payableLabel: string;
  seatsInputLabel: string;
  noteInputLabel: string;
  submitLabel: string;
  seatBoundNotice: string;
  statusLabels: Record<AgencyReportSubmissionStatus, string>;
}

const AGENCY_REPORTS_COPY: Readonly<Record<SupportedLang, AgencyReportsCopy>> = {
  en: {
    heading: 'Submit Shift Attendance Report',
    subtitle: 'Send verified post-shift muster reconciliations for hotel approval with BigInt totals and ₹0 worker fee.',
    emptyTitle: 'No shift attendance reports ready to submit',
    emptyDesc: 'Completed agency shifts requiring muster reconciliation will appear here.',
    filterAll: 'All Shifts',
    filterNeedsSubmit: 'Needs Submission',
    filterSubmitted: 'Submitted / Approved',
    committedLabel: 'Committed seats',
    overtimeLabel: 'Overtime mins',
    payableLabel: 'Estimated payable',
    seatsInputLabel: 'Verified arrived seats (integer 0–500)',
    noteInputLabel: 'Reconciliation note (zero phone/Aadhaar/GPS)',
    submitLabel: 'Submit for Hotel Approval',
    seatBoundNotice: 'Verified seats must be a whole integer between 0 and 500.',
    statusLabels: {
      DRAFT: 'Draft',
      SUBMITTED: 'Submitted',
      APPROVED: 'Approved',
      REVISION_REQUIRED: 'Revision Required',
    },
  },
  te: {
    heading: 'షిఫ్ట్ హాజరు నివేదిక సమర్పణ',
    subtitle: 'హోటల్ ఆమోదం కోసం ధృవీకరించిన షిఫ్ట్ హాజరు సవరణలు మరియు ₹0 కార్మిక రుసుము నివేదికను పంపండి.',
    emptyTitle: 'సమర్పించడానికి సిద్ధంగా ఉన్న నివేదికలు లేవు',
    emptyDesc: 'హాజరు సవరణ అవసరమైన పూర్తయిన ఏజెన్సీ షిఫ్ట్‌లు ఇక్కడ కనిపిస్తాయి.',
    filterAll: 'అన్ని షిఫ్ట్‌లు',
    filterNeedsSubmit: 'సమర్పించవలసినవి',
    filterSubmitted: 'సమర్పించినవి / ఆమోదం',
    committedLabel: 'నిర్ధారిత సీట్లు',
    overtimeLabel: 'ఓవర్‌టైం నిమిషాలు',
    payableLabel: 'అంచనా మొత్తం',
    seatsInputLabel: 'ధృవీకరించిన సీట్లు (0–500 పూర్ణాంకం)',
    noteInputLabel: 'సమన్వయ గమనిక (ఫోన్/ఆధార్/GPS లేకుండా)',
    submitLabel: 'హోటల్ ఆమోదానికి పంపు',
    seatBoundNotice: 'ధృవీకరించిన సీట్లు 0 నుండి 500 మధ్య పూర్ణాంకమై ఉండాలి.',
    statusLabels: {
      DRAFT: 'డ్రాఫ్ట్',
      SUBMITTED: 'సమర్పించబడింది',
      APPROVED: 'ఆమోదించబడింది',
      REVISION_REQUIRED: 'సవరణ అవసరం',
    },
  },
  hi: {
    heading: 'शिफ्ट उपस्थिति रिपोर्ट जमा करें',
    subtitle: 'होटल अनुमोदन के लिए सत्यापित पोस्ट-शिफ्ट उपस्थिति मिलान और ₹0 वर्कर शुल्क रिपोर्ट भेजें।',
    emptyTitle: 'जमा करने के लिए कोई उपस्थिति रिपोर्ट तैयार नहीं है',
    emptyDesc: 'सुलह के लिए तैयार पूर्ण एजेंसी शिफ्ट यहां दिखाई देंगी।',
    filterAll: 'सभी शिफ्ट',
    filterNeedsSubmit: 'जमा करना शेष',
    filterSubmitted: 'जमा / स्वीकृत',
    committedLabel: 'पुष्ट सीटें',
    overtimeLabel: 'ओवरटाइम मिनट',
    payableLabel: 'अनुमानित देय',
    seatsInputLabel: 'सत्यापित उपस्थित सीटें (पूर्णांक 0–500)',
    noteInputLabel: 'मिलान टिप्पणी (फोन/आधार/GPS के बिना)',
    submitLabel: 'होटल अनुमोदन के लिए भेजें',
    seatBoundNotice: 'सत्यापित सीटें 0 से 500 के बीच पूर्णांक होनी चाहिए।',
    statusLabels: {
      DRAFT: 'ड्राफ्ट',
      SUBMITTED: 'जमा',
      APPROVED: 'स्वीकृत',
      REVISION_REQUIRED: 'संशोधन आवश्यक',
    },
  },
};

export function AgencyDispatchReportsPanel({
  reports = [],
  pendingShiftId = null,
  onSubmitReport,
  ...stateProps
}: AgencyDispatchReportsPanelProps) {
  const lang = resolveMusterLang(stateProps.lang);
  const copy = AGENCY_REPORTS_COPY[lang] ?? AGENCY_REPORTS_COPY.en;
  const shared = getSharedMusterCopy(lang);
  const headingId = useId();

  const [filterMode, setFilterMode] = useState<'ALL' | 'NEEDS_SUBMIT' | 'SUBMITTED'>('ALL');
  const [drafts, setDrafts] = useState<Record<string, { seats: string; note: string }>>({});
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

  const statusKind = resolveMusterStatusKind(stateProps, reports.length > 0);

  const visibleReports = useMemo(() => {
    return reports.filter((r) => {
      if (filterMode === 'NEEDS_SUBMIT') {
        return r.submissionStatus === 'DRAFT' || r.submissionStatus === 'REVISION_REQUIRED';
      }
      if (filterMode === 'SUBMITTED') {
        return r.submissionStatus === 'SUBMITTED' || r.submissionStatus === 'APPROVED';
      }
      return true;
    });
  }, [filterMode, reports]);

  const statusTone = (status: AgencyReportSubmissionStatus): string => {
    if (status === 'APPROVED') return 'text-[var(--ao-success-fg)]';
    if (status === 'REVISION_REQUIRED') return 'text-[var(--ao-danger-fg)]';
    if (status === 'SUBMITTED') return 'text-[var(--ao-petrol)]';
    return 'text-[var(--ao-warn-fg)]';
  };

  const handleSubmit = (item: AgencyMusterDraftItem) => {
    if (!onSubmitReport || item.workerFeePaise !== WORKER_FEE_ZERO_PAISE) return;
    const draft = drafts[item.shiftId];
    const seatsStr = draft ? draft.seats : String(item.actualArrivedSeats);
    const noteRaw = draft ? draft.note : item.reconciliationNote ?? '';
    const parsedSeats = Number(seatsStr);

    if (!Number.isInteger(parsedSeats) || parsedSeats < 0 || parsedSeats > 500) {
      setValidationErrors((prev) => ({ ...prev, [item.shiftId]: copy.seatBoundNotice }));
      return;
    }
    if (containsRawPiiOrGps(noteRaw)) {
      setValidationErrors((prev) => ({ ...prev, [item.shiftId]: shared.piiBlockedNotice }));
      return;
    }
    setValidationErrors((prev) => {
      const next = { ...prev };
      delete next[item.shiftId];
      return next;
    });
    onSubmitReport(item.shiftId, {
      actualArrivedSeats: parsedSeats,
      reconciliationNote: sanitizeMusterText(noteRaw),
    });
  };

  return (
    <section
      aria-labelledby={headingId}
      data-destination="agency.dispatch.reports"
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
        <MusterStatusSection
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
            {(['ALL', 'NEEDS_SUBMIT', 'SUBMITTED'] as const).map((tab) => {
              const active = filterMode === tab;
              const label =
                tab === 'ALL'
                  ? copy.filterAll
                  : tab === 'NEEDS_SUBMIT'
                    ? copy.filterNeedsSubmit
                    : copy.filterSubmitted;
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

          <div className="space-y-4">
            {visibleReports.map((item) => {
              const draft = drafts[item.shiftId];
              const seatsVal = draft ? draft.seats : String(item.actualArrivedSeats);
              const noteVal = draft ? draft.note : sanitizeMusterText(item.reconciliationNote ?? '');
              const feeValid = item.workerFeePaise === WORKER_FEE_ZERO_PAISE;
              const isBusy = pendingShiftId === item.shiftId;
              const canEdit =
                item.submissionStatus === 'DRAFT' || item.submissionStatus === 'REVISION_REQUIRED';
              const seatsInputId = `agency-seats-${item.shiftId}`;
              const noteInputId = `agency-note-${item.shiftId}`;

              return (
                <SurfaceCard key={item.shiftId} tone="default" elevation={1} padding="md">
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--ao-border)] pb-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <FileCheck2 className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                            {sanitizeMusterText(item.propertyLabel)} · {sanitizeMusterText(item.hallName)}
                          </h3>
                          <span className="text-xs font-mono text-[var(--ao-muted)]">
                            {sanitizeMusterText(item.cityCode).toUpperCase()}
                          </span>
                          <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                          <span className={`text-xs font-semibold ${statusTone(item.submissionStatus)}`}>
                            {copy.statusLabels[item.submissionStatus]}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--ao-ink-soft)] ao-tabular">
                          {sanitizeMusterText(item.shiftWindowLabel)} · {copy.committedLabel}: {item.committedSeats} ·{' '}
                          {copy.overtimeLabel}: {item.overtimeMinutesTotal}
                        </p>
                      </div>
                      <div className="text-xs ao-tabular sm:text-right">
                        <span className="text-[var(--ao-muted)]">{copy.payableLabel}: </span>
                        <strong className="font-semibold text-[var(--ao-ink)]">
                          {formatMusterInr(item.estimatedBuyerPayablePaise)}
                        </strong>
                      </div>
                    </div>

                    {!feeValid && (
                      <p role="alert" className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ao-danger-fg)]">
                        <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{shared.workerFeeViolationNotice}</span>
                      </p>
                    )}

                    {canEdit && onSubmitReport ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div>
                            <label
                              htmlFor={seatsInputId}
                              className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1"
                            >
                              {copy.seatsInputLabel}
                            </label>
                            <input
                              id={seatsInputId}
                              type="number"
                              min={0}
                              max={500}
                              step={1}
                              value={seatsVal}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [item.shiftId]: { seats: e.target.value, note: noteVal },
                                }))
                              }
                              className="ao-focus w-full min-h-11 px-3 py-2 text-xs bg-[var(--ao-surface)] text-[var(--ao-ink)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] ao-tabular"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={noteInputId}
                              className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1"
                            >
                              {copy.noteInputLabel}
                            </label>
                            <input
                              id={noteInputId}
                              type="text"
                              value={noteVal}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [item.shiftId]: { seats: seatsVal, note: e.target.value },
                                }))
                              }
                              className="ao-focus w-full min-h-11 px-3 py-2 text-xs bg-[var(--ao-surface)] text-[var(--ao-ink)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)]"
                            />
                          </div>
                        </div>

                        {validationErrors[item.shiftId] && (
                          <p role="alert" className="text-xs font-medium text-[var(--ao-danger-fg)]">
                            {validationErrors[item.shiftId]}
                          </p>
                        )}

                        <div className="flex justify-end">
                          <Button
                            variant="primary"
                            loading={isBusy}
                            disabled={!feeValid || isBusy}
                            onClick={() => handleSubmit(item)}
                            leftIcon={<Send className="h-4 w-4" />}
                            className="min-h-11"
                          >
                            {copy.submitLabel}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      noteVal && (
                        <p className="text-xs text-[var(--ao-ink-soft)]">{noteVal}</p>
                      )
                    )}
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
