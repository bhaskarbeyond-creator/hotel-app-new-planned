import React, { useId, useMemo, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import type { SupportedLang } from '../../../i18n';
import { Button, MakerCheckerDiffCard, ZeroFeeTrustShield, type StatusPillTone } from '../../../ui';
import {
  MusterStatusSection,
  WORKER_FEE_ZERO_PAISE,
  formatMusterInr,
  getSharedMusterCopy,
  resolveMusterLang,
  resolveMusterStatusKind,
  sanitizeMusterText,
  type MusterPanelStateProps,
} from './musterShared';

export type PendingMusterReportStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface PendingMusterReportItem {
  readonly reportId: string;
  readonly bookingRef: string;
  readonly propertyLabel: string;
  readonly hallName: string;
  readonly cityCode: string;
  readonly agencyName: string;
  readonly makerUserId: string;
  readonly makerAlias: string;
  readonly checkerAlias?: string | null;
  readonly currentActorUserId: string;
  readonly submittedAtLabel: string;
  readonly reason: string;
  readonly beforeSeats: number;
  readonly afterSeats: number;
  readonly beforePayablePaise: bigint;
  readonly afterPayablePaise: bigint;
  readonly workerFeePaise: bigint;
  readonly status: PendingMusterReportStatus;
}

export interface BuyerApprovalsPendingReportsPanelProps extends MusterPanelStateProps {
  reports?: readonly PendingMusterReportItem[];
  pendingReportId?: string | null;
  onApproveReport?: (reportId: string) => void;
  onRejectReport?: (reportId: string) => void;
}

interface PendingReportsCopy {
  heading: string;
  subtitle: string;
  emptyTitle: string;
  emptyDesc: string;
  filterAll: string;
  filterPending: string;
  seatsField: string;
  payableField: string;
  workerFeeField: string;
  approveLabel: string;
  rejectLabel: string;
  statusLabels: Record<PendingMusterReportStatus, string>;
}

const PENDING_REPORTS_COPY: Readonly<Record<SupportedLang, PendingReportsCopy>> = {
  en: {
    heading: 'Shift Report Review',
    subtitle: 'Review and decide pending property muster corrections with dual-control enforcement.',
    emptyTitle: 'No pending shift reports to review',
    emptyDesc: 'Agency attendance adjustments and overtime muster diffs submitted for your venue will appear here.',
    filterAll: 'All Reports',
    filterPending: 'Pending Decision',
    seatsField: 'Verified seats',
    payableField: 'Buyer payable',
    workerFeeField: 'Worker fee',
    approveLabel: 'Approve Report',
    rejectLabel: 'Reject Report',
    statusLabels: {
      PENDING: 'Pending Review',
      APPROVED: 'Approved',
      REJECTED: 'Rejected',
    },
  },
  te: {
    heading: 'షిఫ్ట్ నివేదిక సమీక్ష',
    subtitle: 'ద్వంద్వ నియంత్రణతో హోటల్ హాజరు సవరణలు మరియు నివేదికలను ఆమోదించండి లేదా తిరస్కరించండి.',
    emptyTitle: 'సమీక్ష కోసం పెండింగ్ నివేదికలు లేవు',
    emptyDesc: 'మీ వేదికకు ఏజెన్సీ సమర్పించిన హాజరు సవరణలు ఇక్కడ కనిపిస్తాయి.',
    filterAll: 'అన్ని నివేదికలు',
    filterPending: 'పెండింగ్ నిర్ణయం',
    seatsField: 'ధృవీకరించిన సీట్లు',
    payableField: 'కొనుగోలు మొత్తం',
    workerFeeField: 'కార్మిక రుసుము',
    approveLabel: 'నివేదిక ఆమోదించు',
    rejectLabel: 'తిరస్కరించు',
    statusLabels: {
      PENDING: 'సమీక్ష పెండింగ్',
      APPROVED: 'ఆమోదించబడింది',
      REJECTED: 'తిరస్కరించబడింది',
    },
  },
  hi: {
    heading: 'शिफ्ट रिपोर्ट समीक्षा',
    subtitle: 'दोहरे नियंत्रण (मेकर-चेकर) के साथ लंबित उपस्थिति सुधारों की समीक्षा करें और निर्णय लें।',
    emptyTitle: 'समीक्षा के लिए कोई शिफ्ट रिपोर्ट लंबित नहीं है',
    emptyDesc: 'आपके वेन्यू के लिए एजेंसी द्वारा भेजे गए उपस्थिति बदलाव यहां दिखाई देंगे।',
    filterAll: 'सभी रिपोर्ट',
    filterPending: 'निर्णय लंबित',
    seatsField: 'सत्यापित सीटें',
    payableField: 'देय राशि',
    workerFeeField: 'वर्कर शुल्क',
    approveLabel: 'रिपोर्ट स्वीकृत करें',
    rejectLabel: 'अस्वीकार करें',
    statusLabels: {
      PENDING: 'समीक्षा प्रतीक्षित',
      APPROVED: 'स्वीकृत',
      REJECTED: 'अस्वीकृत',
    },
  },
};

export function BuyerApprovalsPendingReportsPanel({
  reports = [],
  pendingReportId = null,
  onApproveReport,
  onRejectReport,
  ...stateProps
}: BuyerApprovalsPendingReportsPanelProps) {
  const lang = resolveMusterLang(stateProps.lang);
  const copy = PENDING_REPORTS_COPY[lang] ?? PENDING_REPORTS_COPY.en;
  const shared = getSharedMusterCopy(lang);
  const headingId = useId();

  const [filterMode, setFilterMode] = useState<'ALL' | 'PENDING'>('ALL');
  const statusKind = resolveMusterStatusKind(stateProps, reports.length > 0);

  const visibleReports = useMemo(() => {
    if (filterMode === 'PENDING') return reports.filter((r) => r.status === 'PENDING');
    return reports;
  }, [filterMode, reports]);

  const statusTone = (status: PendingMusterReportStatus): StatusPillTone => {
    if (status === 'APPROVED') return 'success';
    if (status === 'REJECTED') return 'danger';
    return 'warn';
  };

  return (
    <section
      aria-labelledby={headingId}
      data-destination="buyer.approvals.pending-reports"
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
            {(['ALL', 'PENDING'] as const).map((tab) => {
              const active = filterMode === tab;
              const label = tab === 'ALL' ? copy.filterAll : copy.filterPending;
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
            {visibleReports.map((report) => {
              const sameActor =
                report.makerUserId.trim().length > 0 &&
                report.makerUserId.trim() === report.currentActorUserId.trim();
              const feeValid = report.workerFeePaise === WORKER_FEE_ZERO_PAISE;
              const isBusy = pendingReportId === report.reportId;

              return (
                <MakerCheckerDiffCard
                  key={report.reportId}
                  title={`${sanitizeMusterText(report.propertyLabel)} · ${sanitizeMusterText(report.hallName)} (${sanitizeMusterText(report.cityCode).toUpperCase()})`}
                  referenceId={`${sanitizeMusterText(report.bookingRef)} · ${sanitizeMusterText(report.agencyName)} · ${sanitizeMusterText(report.submittedAtLabel)}`}
                  statusLabel={copy.statusLabels[report.status]}
                  statusTone={statusTone(report.status)}
                  makerLabel={sanitizeMusterText(report.makerAlias)}
                  checkerLabel={report.checkerAlias ? sanitizeMusterText(report.checkerAlias) : undefined}
                  reason={sanitizeMusterText(report.reason)}
                  diffs={[
                    {
                      field: copy.seatsField,
                      before: `${report.beforeSeats}`,
                      after: `${report.afterSeats}`,
                      numeric: true,
                    },
                    {
                      field: copy.payableField,
                      before: formatMusterInr(report.beforePayablePaise),
                      after: formatMusterInr(report.afterPayablePaise),
                      numeric: true,
                    },
                    {
                      field: copy.workerFeeField,
                      before: formatMusterInr(WORKER_FEE_ZERO_PAISE),
                      after: formatMusterInr(report.workerFeePaise),
                      numeric: true,
                    },
                  ]}
                  footer={
                    <div className="w-full space-y-2">
                      {!feeValid && (
                        <p role="alert" className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ao-danger-fg)]">
                          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{shared.workerFeeViolationNotice}</span>
                        </p>
                      )}
                      {sameActor && report.status === 'PENDING' && (
                        <p role="alert" className="text-xs font-medium text-[var(--ao-warn-fg)]">
                          {shared.makerCheckerSameActorNotice}
                        </p>
                      )}
                      {report.status === 'PENDING' && (onApproveReport || onRejectReport) && (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {onRejectReport && (
                            <Button
                              variant="secondary"
                              disabled={isBusy}
                              onClick={() => onRejectReport(report.reportId)}
                              leftIcon={<XCircle className="h-4 w-4" />}
                              className="min-h-11"
                            >
                              {copy.rejectLabel}
                            </Button>
                          )}
                          {onApproveReport && (
                            <Button
                              variant="primary"
                              loading={isBusy}
                              disabled={sameActor || !feeValid || isBusy}
                              onClick={() => onApproveReport(report.reportId)}
                              leftIcon={<CheckCircle2 className="h-4 w-4" />}
                              className="min-h-11"
                            >
                              {copy.approveLabel}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  }
                />
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
