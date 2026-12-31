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

export type AdminApprovalCategory = 'MUSTER_OVERRIDE' | 'PAYOUT_RELEASE' | 'CREDIT_LIMIT' | 'WAIVER';
export type AdminApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface AdminMusterApprovalItem {
  readonly approvalId: string;
  readonly tenantLabel: string;
  readonly propertyLabel: string;
  readonly cityCode: string;
  readonly category: AdminApprovalCategory;
  readonly makerUserId: string;
  readonly makerAlias: string;
  readonly checkerAlias?: string | null;
  readonly currentActorUserId: string;
  readonly requestedAtLabel: string;
  readonly reason: string;
  readonly beforeValueLabel: string;
  readonly afterValueLabel: string;
  readonly impactPaise: bigint;
  readonly workerFeePaise: bigint;
  readonly status: AdminApprovalStatus;
}

export interface AdminApprovalsInboxPanelProps extends MusterPanelStateProps {
  items?: readonly AdminMusterApprovalItem[];
  pendingApprovalId?: string | null;
  onApproveItem?: (approvalId: string) => void;
  onRejectItem?: (approvalId: string) => void;
}

interface AdminInboxCopy {
  heading: string;
  subtitle: string;
  emptyTitle: string;
  emptyDesc: string;
  filterAll: string;
  filterPending: string;
  proposedChangeField: string;
  financialImpactField: string;
  workerFeeField: string;
  approveLabel: string;
  rejectLabel: string;
  categoryLabels: Record<AdminApprovalCategory, string>;
  statusLabels: Record<AdminApprovalStatus, string>;
}

const ADMIN_INBOX_COPY: Readonly<Record<SupportedLang, AdminInboxCopy>> = {
  en: {
    heading: 'Approvals Inbox',
    subtitle: 'Platform-wide maker-checker queue for muster overrides, payout releases, and credit adjustments.',
    emptyTitle: 'Approvals inbox is clear',
    emptyDesc: 'Pending dual-control reviews across tenant properties will appear here when queued.',
    filterAll: 'All Items',
    filterPending: 'Pending Only',
    proposedChangeField: 'Proposed delta',
    financialImpactField: 'Financial impact',
    workerFeeField: 'Worker fee invariant',
    approveLabel: 'Approve',
    rejectLabel: 'Reject',
    categoryLabels: {
      MUSTER_OVERRIDE: 'Muster Override',
      PAYOUT_RELEASE: 'Payout Release',
      CREDIT_LIMIT: 'Credit Limit',
      WAIVER: 'Fee Waiver',
    },
    statusLabels: {
      PENDING: 'Pending Checker',
      APPROVED: 'Approved',
      REJECTED: 'Rejected',
    },
  },
  te: {
    heading: 'ఆమోదాల ఇన్‌బాక్స్',
    subtitle: 'హాజరు మార్పులు, చెల్లింపు విడుదలలు మరియు క్రెడిట్ సమీక్షల కోసం ద్వంద్వ-నియంత్రణ క్యూ.',
    emptyTitle: 'ఆమోదాల ఇన్‌బాక్స్ ఖాళీగా ఉంది',
    emptyDesc: 'పెండింగ్‌లో ఉన్న ద్వంద్వ-నియంత్రణ సమీక్షలు ఇక్కడ కనిపిస్తాయి.',
    filterAll: 'అన్నీ',
    filterPending: 'పెండింగ్ మాత్రమే',
    proposedChangeField: 'ప్రతిపాదిత మార్పు',
    financialImpactField: 'ఆర్థిక ప్రభావం',
    workerFeeField: 'కార్మిక రుసుము',
    approveLabel: 'ఆమోదించు',
    rejectLabel: 'తిరస్కరించు',
    categoryLabels: {
      MUSTER_OVERRIDE: 'హాజరు సవరణ',
      PAYOUT_RELEASE: 'చెల్లింపు విడుదల',
      CREDIT_LIMIT: 'క్రెడిట్ పరిమితి',
      WAIVER: 'రుసుము మినహాయింపు',
    },
    statusLabels: {
      PENDING: 'చెకర్ పెండింగ్',
      APPROVED: 'ఆమోదించబడింది',
      REJECTED: 'తిరస్కరించబడింది',
    },
  },
  hi: {
    heading: 'अनुमोदन इनबॉक्स',
    subtitle: 'उपस्थिति संशोधन, भुगतान रिलीज और क्रेडिट समीक्षाओं के लिए प्लेटफॉर्म-स्तरीय मेकर-चेकर कतार।',
    emptyTitle: 'अनुमोदन इनबॉक्स खाली है',
    emptyDesc: 'लंबित दोहरे नियंत्रण वाले अनुरोध कतारबद्ध होने पर यहां दिखाई देंगे।',
    filterAll: 'सभी आइटम',
    filterPending: 'केवल लंबित',
    proposedChangeField: 'प्रस्तावित बदलाव',
    financialImpactField: 'वित्तीय प्रभाव',
    workerFeeField: 'वर्कर शुल्क',
    approveLabel: 'स्वीकृत करें',
    rejectLabel: 'अस्वीकार करें',
    categoryLabels: {
      MUSTER_OVERRIDE: 'उपस्थिति सुधार',
      PAYOUT_RELEASE: 'भुगतान रिलीज',
      CREDIT_LIMIT: 'क्रेडिट सीमा',
      WAIVER: 'शुल्क छूट',
    },
    statusLabels: {
      PENDING: 'चेकर प्रतीक्षित',
      APPROVED: 'स्वीकृत',
      REJECTED: 'अस्वीकृत',
    },
  },
};

export function AdminApprovalsInboxPanel({
  items = [],
  pendingApprovalId = null,
  onApproveItem,
  onRejectItem,
  ...stateProps
}: AdminApprovalsInboxPanelProps) {
  const lang = resolveMusterLang(stateProps.lang);
  const copy = ADMIN_INBOX_COPY[lang] ?? ADMIN_INBOX_COPY.en;
  const shared = getSharedMusterCopy(lang);
  const headingId = useId();

  const [filterMode, setFilterMode] = useState<'ALL' | 'PENDING'>('ALL');
  const statusKind = resolveMusterStatusKind(stateProps, items.length > 0);

  const visibleItems = useMemo(() => {
    if (filterMode === 'PENDING') return items.filter((item) => item.status === 'PENDING');
    return items;
  }, [filterMode, items]);

  const statusTone = (status: AdminApprovalStatus): StatusPillTone => {
    if (status === 'APPROVED') return 'success';
    if (status === 'REJECTED') return 'danger';
    return 'warn';
  };

  return (
    <section
      aria-labelledby={headingId}
      data-destination="admin.approvals.inbox"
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
            {visibleItems.map((item) => {
              const sameActor =
                item.makerUserId.trim().length > 0 &&
                item.makerUserId.trim() === item.currentActorUserId.trim();
              const feeValid = item.workerFeePaise === WORKER_FEE_ZERO_PAISE;
              const isBusy = pendingApprovalId === item.approvalId;

              return (
                <MakerCheckerDiffCard
                  key={item.approvalId}
                  title={`${copy.categoryLabels[item.category]} · ${sanitizeMusterText(item.tenantLabel)} (${sanitizeMusterText(item.cityCode).toUpperCase()})`}
                  referenceId={`${sanitizeMusterText(item.propertyLabel)} · ${sanitizeMusterText(item.requestedAtLabel)}`}
                  statusLabel={copy.statusLabels[item.status]}
                  statusTone={statusTone(item.status)}
                  makerLabel={sanitizeMusterText(item.makerAlias)}
                  checkerLabel={item.checkerAlias ? sanitizeMusterText(item.checkerAlias) : undefined}
                  reason={sanitizeMusterText(item.reason)}
                  diffs={[
                    {
                      field: copy.proposedChangeField,
                      before: sanitizeMusterText(item.beforeValueLabel),
                      after: sanitizeMusterText(item.afterValueLabel),
                    },
                    {
                      field: copy.financialImpactField,
                      before: formatMusterInr(0n),
                      after: formatMusterInr(item.impactPaise),
                      numeric: true,
                    },
                    {
                      field: copy.workerFeeField,
                      before: formatMusterInr(WORKER_FEE_ZERO_PAISE),
                      after: formatMusterInr(item.workerFeePaise),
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
                      {sameActor && item.status === 'PENDING' && (
                        <p role="alert" className="text-xs font-medium text-[var(--ao-warn-fg)]">
                          {shared.makerCheckerSameActorNotice}
                        </p>
                      )}
                      {item.status === 'PENDING' && (onApproveItem || onRejectItem) && (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {onRejectItem && (
                            <Button
                              variant="secondary"
                              disabled={isBusy}
                              onClick={() => onRejectItem(item.approvalId)}
                              leftIcon={<XCircle className="h-4 w-4" />}
                              className="min-h-11"
                            >
                              {copy.rejectLabel}
                            </Button>
                          )}
                          {onApproveItem && (
                            <Button
                              variant="primary"
                              loading={isBusy}
                              disabled={sameActor || !feeValid || isBusy}
                              onClick={() => onApproveItem(item.approvalId)}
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
