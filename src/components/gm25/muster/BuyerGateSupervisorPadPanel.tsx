import React, { useId, useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Flag, RefreshCw, ShieldAlert } from 'lucide-react';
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

export type SupervisorSignOffStatus = 'AWAITING_SIGNOFF' | 'SIGNED' | 'DISPUTED';

export interface SupervisorSignOffItem {
  readonly shiftId: string;
  readonly propertyLabel: string;
  readonly hallName: string;
  readonly cityCode: string;
  readonly shiftWindowLabel: string;
  readonly committedSeats: number;
  readonly verifiedSeats: number;
  readonly approvedPayablePaise: bigint;
  readonly workerFeePaise: bigint;
  readonly signOffStatus: SupervisorSignOffStatus;
  readonly supervisorAlias?: string | null;
  readonly signedAtLabel?: string | null;
  readonly auditNote?: string | null;
}

export interface BuyerGateSupervisorPadPanelProps extends MusterPanelStateProps {
  shifts?: readonly SupervisorSignOffItem[];
  pendingShiftId?: string | null;
  onConfirmSignOff?: (shiftId: string, note: string) => void;
  onFlagVariance?: (shiftId: string, note: string) => void;
}

interface SupervisorPadCopy {
  heading: string;
  subtitle: string;
  emptyTitle: string;
  emptyDesc: string;
  filterAll: string;
  filterAwaiting: string;
  filterSigned: string;
  verifiedLabel: string;
  payableLabel: string;
  noteLabel: string;
  notePlaceholder: string;
  confirmLabel: string;
  flagLabel: string;
  statusLabels: Record<SupervisorSignOffStatus, string>;
}

const SUPERVISOR_PAD_COPY: Readonly<Record<SupportedLang, SupervisorPadCopy>> = {
  en: {
    heading: 'Supervisor Sign-Off Pad',
    subtitle: 'Digital post-event duty manager muster attestation with BigInt settlement lock and ₹0 worker fee.',
    emptyTitle: 'No shifts awaiting supervisor sign-off',
    emptyDesc: 'Completed ballroom and F&B shifts ready for final muster sign-off will appear here.',
    filterAll: 'All Shifts',
    filterAwaiting: 'Awaiting Sign-Off',
    filterSigned: 'Signed',
    verifiedLabel: 'Verified seats',
    payableLabel: 'Approved payable',
    noteLabel: 'Attestation note (optional, zero phone/Aadhaar/GPS)',
    notePlaceholder: 'Record hall handover or headcount note...',
    confirmLabel: 'Confirm Digital Sign-Off',
    flagLabel: 'Flag Variance',
    statusLabels: {
      AWAITING_SIGNOFF: 'Awaiting Sign-Off',
      SIGNED: 'Signed',
      DISPUTED: 'Variance Flagged',
    },
  },
  te: {
    heading: 'సూపర్‌వైజర్ సైన్-ఆఫ్ ప్యాడ్',
    subtitle: 'ఈవెంట్ అనంతర డ్యూటీ మేనేజర్ హాజరు ఆమోదం మరియు ₹0 కార్మిక రుసుము హామీ.',
    emptyTitle: 'సైన్-ఆఫ్ కోసం పెండింగ్ షిఫ్ట్‌లు లేవు',
    emptyDesc: 'తుది హాజరు ఆమోదం కోసం సిద్ధంగా ఉన్న హాల్ షిఫ్ట్‌లు ఇక్కడ కనిపిస్తాయి.',
    filterAll: 'అన్ని షిఫ్ట్‌లు',
    filterAwaiting: 'సైన్-ఆఫ్ పెండింగ్',
    filterSigned: 'ఆమోదించబడినవి',
    verifiedLabel: 'ధృవీకరించిన సీట్లు',
    payableLabel: 'ఆమోదించిన మొత్తం',
    noteLabel: 'ఆమోద గమనిక (ఫోన్/ఆధార్/GPS లేకుండా)',
    notePlaceholder: 'హాల్ హ్యాండోవర్ లేదా హాజరు గమనిక నమోదు చేయండి...',
    confirmLabel: 'డిజిటల్ సైన్-ఆఫ్ నిర్ధారించు',
    flagLabel: 'తేడాను నివేదించు',
    statusLabels: {
      AWAITING_SIGNOFF: 'సైన్-ఆఫ్ పెండింగ్',
      SIGNED: 'సంతకం పూర్తయింది',
      DISPUTED: 'తేడా నివేదించబడింది',
    },
  },
  hi: {
    heading: 'सुपरवाइज़र साइन-ऑफ पैड',
    subtitle: 'इवेंट के बाद ड्यूटी मैनेजर डिजिटल उपस्थिति हस्ताक्षर और ₹0 वर्कर शुल्क गारंटी।',
    emptyTitle: 'सुपरवाइज़र साइन-ऑफ के लिए कोई शिफ्ट लंबित नहीं है',
    emptyDesc: 'अंतिम उपस्थिति हस्ताक्षर के लिए तैयार पूर्ण शिफ्ट यहां दिखाई देंगी।',
    filterAll: 'सभी शिफ्ट',
    filterAwaiting: 'साइन-ऑफ प्रतीक्षित',
    filterSigned: 'हस्ताक्षरित',
    verifiedLabel: 'सत्यापित सीटें',
    payableLabel: 'स्वीकृत देय राशि',
    noteLabel: 'सत्यापन टिप्पणी (फोन/आधार/GPS के बिना)',
    notePlaceholder: 'हॉल हैंडओवर या उपस्थिति टिप्पणी दर्ज करें...',
    confirmLabel: 'डिजिटल साइन-ऑफ पुष्ट करें',
    flagLabel: 'अंतर दर्ज करें',
    statusLabels: {
      AWAITING_SIGNOFF: 'साइन-ऑफ प्रतीक्षित',
      SIGNED: 'हस्ताक्षरित',
      DISPUTED: 'अंतर चिह्नित',
    },
  },
};

export function BuyerGateSupervisorPadPanel({
  shifts = [],
  pendingShiftId = null,
  onConfirmSignOff,
  onFlagVariance,
  ...stateProps
}: BuyerGateSupervisorPadPanelProps) {
  const lang = resolveMusterLang(stateProps.lang);
  const copy = SUPERVISOR_PAD_COPY[lang] ?? SUPERVISOR_PAD_COPY.en;
  const shared = getSharedMusterCopy(lang);
  const headingId = useId();

  const [filterMode, setFilterMode] = useState<'ALL' | 'AWAITING' | 'SIGNED'>('ALL');
  const [notesByShift, setNotesByShift] = useState<Record<string, string>>({});
  const [piiBlockedShiftId, setPiiBlockedShiftId] = useState<string | null>(null);

  const statusKind = resolveMusterStatusKind(stateProps, shifts.length > 0);

  const visibleShifts = useMemo(() => {
    return shifts.filter((item) => {
      if (filterMode === 'AWAITING') return item.signOffStatus === 'AWAITING_SIGNOFF';
      if (filterMode === 'SIGNED') return item.signOffStatus === 'SIGNED';
      return true;
    });
  }, [filterMode, shifts]);

  const statusTone = (status: SupervisorSignOffStatus): string => {
    if (status === 'DISPUTED') return 'text-[var(--ao-danger-fg)]';
    if (status === 'AWAITING_SIGNOFF') return 'text-[var(--ao-warn-fg)]';
    return 'text-[var(--ao-success-fg)]';
  };

  const handleAction = (shift: SupervisorSignOffItem, kind: 'confirm' | 'flag') => {
    const rawNote = notesByShift[shift.shiftId] ?? shift.auditNote ?? '';
    if (containsRawPiiOrGps(rawNote)) {
      setPiiBlockedShiftId(shift.shiftId);
      return;
    }
    setPiiBlockedShiftId(null);
    const safeNote = sanitizeMusterText(rawNote);
    if (kind === 'confirm') {
      onConfirmSignOff?.(shift.shiftId, safeNote);
    } else {
      onFlagVariance?.(shift.shiftId, safeNote);
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      data-destination="buyer.gate.supervisor-pad"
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
            {(['ALL', 'AWAITING', 'SIGNED'] as const).map((tab) => {
              const active = filterMode === tab;
              const label =
                tab === 'ALL' ? copy.filterAll : tab === 'AWAITING' ? copy.filterAwaiting : copy.filterSigned;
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
            {visibleShifts.map((shift) => {
              const feeValid = shift.workerFeePaise === WORKER_FEE_ZERO_PAISE;
              const isBusy = pendingShiftId === shift.shiftId;
              const noteInputId = `sup-note-${shift.shiftId}`;
              const noteVal =
                notesByShift[shift.shiftId] !== undefined
                  ? notesByShift[shift.shiftId]
                  : sanitizeMusterText(shift.auditNote ?? '');

              return (
                <SurfaceCard key={shift.shiftId} tone="default" elevation={1} padding="md">
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--ao-border)] pb-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <ClipboardCheck className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                            {sanitizeMusterText(shift.propertyLabel)} · {sanitizeMusterText(shift.hallName)}
                          </h3>
                          <span className="text-xs font-mono text-[var(--ao-muted)]">
                            {sanitizeMusterText(shift.cityCode).toUpperCase()}
                          </span>
                          <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                          <span className={`text-xs font-semibold ${statusTone(shift.signOffStatus)}`}>
                            {copy.statusLabels[shift.signOffStatus]}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--ao-ink-soft)] ao-tabular">
                          {sanitizeMusterText(shift.shiftWindowLabel)}
                          {shift.supervisorAlias ? ` · Supervisor: ${sanitizeMusterText(shift.supervisorAlias)}` : ''}
                          {shift.signedAtLabel ? ` · ${sanitizeMusterText(shift.signedAtLabel)}` : ''}
                        </p>
                      </div>

                      <div className="text-xs ao-tabular space-y-0.5 sm:text-right">
                        <div>
                          <span className="text-[var(--ao-muted)]">{copy.verifiedLabel}: </span>
                          <strong className="font-semibold text-[var(--ao-ink)]">
                            {shift.verifiedSeats}/{shift.committedSeats}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[var(--ao-muted)]">{copy.payableLabel}: </span>
                          <strong className="font-semibold text-[var(--ao-ink)]">
                            {formatMusterInr(shift.approvedPayablePaise)}
                          </strong>
                        </div>
                      </div>
                    </div>

                    {!feeValid && (
                      <p role="alert" className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ao-danger-fg)]">
                        <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{shared.workerFeeViolationNotice}</span>
                      </p>
                    )}

                    {shift.signOffStatus === 'AWAITING_SIGNOFF' && (onConfirmSignOff || onFlagVariance) && (
                      <div className="space-y-3">
                        <div>
                          <label
                            htmlFor={noteInputId}
                            className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1"
                          >
                            {copy.noteLabel}
                          </label>
                          <input
                            id={noteInputId}
                            type="text"
                            value={noteVal}
                            onChange={(e) =>
                              setNotesByShift((prev) => ({ ...prev, [shift.shiftId]: e.target.value }))
                            }
                            placeholder={copy.notePlaceholder}
                            className="ao-focus w-full min-h-11 px-3 py-2 text-xs bg-[var(--ao-surface)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)]"
                          />
                        </div>

                        {piiBlockedShiftId === shift.shiftId && (
                          <p role="alert" className="text-xs font-medium text-[var(--ao-danger-fg)]">
                            {shared.piiBlockedNotice}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {onFlagVariance && (
                            <Button
                              variant="secondary"
                              disabled={isBusy}
                              onClick={() => handleAction(shift, 'flag')}
                              leftIcon={<Flag className="h-4 w-4" />}
                              className="min-h-11"
                            >
                              {copy.flagLabel}
                            </Button>
                          )}
                          {onConfirmSignOff && (
                            <Button
                              variant="primary"
                              loading={isBusy}
                              disabled={!feeValid || isBusy}
                              onClick={() => handleAction(shift, 'confirm')}
                              leftIcon={<CheckCircle2 className="h-4 w-4" />}
                              className="min-h-11"
                            >
                              {copy.confirmLabel}
                            </Button>
                          )}
                        </div>
                      </div>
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
