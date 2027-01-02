/**
 * W-05 — Worker KYC Status Preview (Masked Last-4 Only)
 * Strictly rejects full 12-digit Aadhaar or 10-character PAN input.
 * In-memory React state only — zero localStorage/IndexedDB persistence, zero fake approvals.
 */
import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, IdCard, Info, ShieldAlert } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  LIVE_BADGE_LABEL,
  OFFLINE_BADGE_LABEL,
  createWorkerKycDoc,
  listWorkerKycDocs,
  type PilotOpsMode,
  type WorkerKycRecord,
} from '../domain/pilotOpsClient';
import { Button, MaskedIdentifierChip, StatusPill, SurfaceCard } from '../ui';

export type KycDocType = 'AADHAAR' | 'PAN' | 'DRIVING_LICENCE' | 'VOTER_ID';

export type MaskedKycValidationErrorCode =
  | 'EMPTY'
  | 'FULL_AADHAAR'
  | 'FULL_PAN'
  | 'INVALID_AADHAAR_LAST4'
  | 'INVALID_PAN_LAST4'
  | 'INVALID_LAST4';

export type MaskedKycValidationResult =
  | { valid: true; maskedLast4: string }
  | { valid: false; code: MaskedKycValidationErrorCode };

export type KycExpiryEvaluationResult =
  | { valid: false; status: 'INVALID_DATE' }
  | { valid: true; status: 'HARD_BLOCK' | 'PENDING_VERIFICATION'; expiryDate: string };

export type MaskedKycInputGuardResult =
  | { accept: true; value: string }
  | { accept: false; nextValue: ''; reason: 'LENGTH_OVER_4' | 'INVALID_CHAR' };

/**
 * Fail-closed input guard applied synchronously in onChange before updating state:
 * - Any value with length > 4 is immediately rejected and cleared to '' (covers full Aadhaar,
 *   dotted/spaced/hyphenated IDs, Devanagari 12-digit IDs, PAN, or any >4-char paste).
 * - Only strict ASCII prefix characters valid for the selected document type are accepted.
 */
export function guardMaskedKycInputChange(
  raw: string,
  docType: KycDocType
): MaskedKycInputGuardResult {
  if (raw.length > 4) {
    return { accept: false, nextValue: '', reason: 'LENGTH_OVER_4' };
  }
  const allowedPattern =
    docType === 'AADHAAR'
      ? /^[0-9]{0,4}$/
      : docType === 'PAN'
        ? /^[0-9]{0,3}[A-Za-z]?$/
        : /^[A-Za-z0-9]{0,4}$/;
  if (!allowedPattern.test(raw)) {
    return { accept: false, nextValue: '', reason: 'INVALID_CHAR' };
  }
  return { accept: true, value: raw };
}

/**
 * Detects full 12-digit Aadhaar (with/without spaces/hyphens) or full 10-char PAN patterns.
 */
export function containsFullKycId(raw: string): 'FULL_AADHAAR' | 'FULL_PAN' | null {
  const compact = raw.replace(/[\s-]/g, '');
  if (/\d{12}/.test(compact)) {
    return 'FULL_AADHAAR';
  }
  if (/[A-Za-z]{5}\d{4}[A-Za-z]/.test(compact)) {
    return 'FULL_PAN';
  }
  return null;
}

/**
 * Returns YYYY-MM-DD in Asia/Kolkata (IST) so midnight IST transitions never lag behind UTC.
 */
export function getIstIsoDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Pure validator rejecting full Aadhaar/PAN and enforcing document-specific last-4 formats.
 * - AADHAAR: 4 digits (/^\d{4}$/)
 * - PAN: 3 digits + 1 letter (/^\d{3}[A-Za-z]$/)
 */
export function validateMaskedKycInput(
  raw: string,
  docType?: KycDocType
): MaskedKycValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, code: 'EMPTY' };
  }

  const fullId = containsFullKycId(trimmed);
  if (fullId) {
    return { valid: false, code: fullId };
  }

  if (docType === 'AADHAAR') {
    if (!/^\d{4}$/.test(trimmed)) {
      return { valid: false, code: 'INVALID_AADHAAR_LAST4' };
    }
    return { valid: true, maskedLast4: trimmed };
  }

  if (docType === 'PAN') {
    if (!/^\d{3}[A-Za-z]$/.test(trimmed)) {
      return { valid: false, code: 'INVALID_PAN_LAST4' };
    }
    return { valid: true, maskedLast4: trimmed.toUpperCase() };
  }

  if (!/^[A-Za-z0-9]{4}$/.test(trimmed)) {
    return { valid: false, code: 'INVALID_LAST4' };
  }

  return { valid: true, maskedLast4: trimmed.toUpperCase() };
}

/**
 * Pure expiry evaluator using IST business date by default.
 * Expired documents return HARD_BLOCK; valid future/current dates stay PENDING_VERIFICATION.
 */
export function evaluateKycDocumentExpiry(
  expiryIso: string,
  nowIsoDate?: string
): KycExpiryEvaluationResult {
  const trimmed = expiryIso.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { valid: false, status: 'INVALID_DATE' };
  }

  const [yStr, mStr, dStr] = trimmed.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    return { valid: false, status: 'INVALID_DATE' };
  }

  const todayIso =
    nowIsoDate && /^\d{4}-\d{2}-\d{2}$/.test(nowIsoDate) ? nowIsoDate : getIstIsoDate();

  if (trimmed < todayIso) {
    return { valid: true, status: 'HARD_BLOCK', expiryDate: trimmed };
  }

  return { valid: true, status: 'PENDING_VERIFICATION', expiryDate: trimmed };
}

export interface WorkerKycPanelProps {
  authToken?: string | null;
}

interface PreviewKycRecord {
  docType: KycDocType;
  maskedLast4: string;
  expiryDate: string;
  status: 'PENDING_VERIFICATION' | 'HARD_BLOCK' | WorkerKycRecord['status'];
  persistedId?: string;
}

/**
 * A51-11: Maps server-computed effective `EXPIRED` status to `HARD_BLOCK` for display.
 */
export function resolveKycDisplayStatus(
  status: 'PENDING_VERIFICATION' | 'HARD_BLOCK' | WorkerKycRecord['status']
): 'HARD_BLOCK' | 'EXPIRING_SOON' | 'VERIFIED' | 'REJECTED' | 'PENDING_VERIFICATION' {
  if (status === 'HARD_BLOCK' || status === 'EXPIRED') return 'HARD_BLOCK';
  if (status === 'EXPIRING_SOON') return 'EXPIRING_SOON';
  if (status === 'VERIFIED') return 'VERIFIED';
  if (status === 'REJECTED') return 'REJECTED';
  return 'PENDING_VERIFICATION';
}

/**
 * A511-06: Ensures an async KYC response is applied only if both session and
 * same-session request generations match the latest user interaction.
 */
export function shouldApplyKycResponse(
  currentSessionGen: number,
  capturedSessionGen: number,
  currentRequestGen: number,
  capturedRequestGen: number
): boolean {
  return currentSessionGen === capturedSessionGen && currentRequestGen === capturedRequestGen;
}

export function WorkerKycPanel({ authToken }: WorkerKycPanelProps = {}) {
  const { t } = useI18n();
  const [docType, setDocType] = useState<KycDocType>('AADHAAR');
  const [last4Input, setLast4Input] = useState('');
  const [expiryInput, setExpiryInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [clearedFullId, setClearedFullId] = useState(false);
  const [record, setRecord] = useState<PreviewKycRecord | null>(null);
  const [savedDocs, setSavedDocs] = useState<WorkerKycRecord[]>([]);
  const [mode, setMode] = useState<PilotOpsMode>('OFFLINE');
  const [busy, setBusy] = useState(false);
  const sessionGenRef = useRef(0);
  const requestGenRef = useRef(0);

  useEffect(() => {
    const gen = ++sessionGenRef.current;
    requestGenRef.current += 1;
    // A51-10 & A511-06: Immediately clear prior-session state and cancel in-flight requests
    setLast4Input('');
    setExpiryInput('');
    setErrorMsg(null);
    setClearedFullId(false);
    setRecord(null);
    setSavedDocs([]);
    setBusy(false);

    if (!authToken) {
      setMode('OFFLINE');
      return;
    }
    void (async () => {
      const res = await listWorkerKycDocs(authToken);
      if (sessionGenRef.current !== gen) return;
      if (res.ok) {
        setMode('LIVE');
        setSavedDocs(res.data);
      } else {
        setMode('OFFLINE');
        if (res.mode === 'ERROR') setErrorMsg(res.error);
      }
    })();
  }, [authToken]);

  const getLast4ErrorText = (code: MaskedKycValidationErrorCode) => {
    if (code === 'FULL_AADHAAR') return t('kyc.errFullAadhaar');
    if (code === 'FULL_PAN') return t('kyc.errFullPan');
    if (code === 'INVALID_AADHAAR_LAST4') return t('kyc.errInvalidAadhaarLast4');
    if (code === 'INVALID_PAN_LAST4') return t('kyc.errInvalidPanLast4');
    if (code === 'EMPTY') return t('kyc.errEmptyLast4');
    return t('kyc.errInvalidLast4');
  };

  const handleLast4Change = (nextRaw: string) => {
    requestGenRef.current += 1;
    setBusy(false);
    setRecord(null);
    const guard = guardMaskedKycInputChange(nextRaw, docType);
    if (!guard.accept) {
      setLast4Input(guard.nextValue);
      if (guard.reason === 'LENGTH_OVER_4') {
        setClearedFullId(true);
        setErrorMsg(null);
      } else {
        setClearedFullId(false);
        setErrorMsg(
          getLast4ErrorText(
            docType === 'AADHAAR'
              ? 'INVALID_AADHAAR_LAST4'
              : docType === 'PAN'
                ? 'INVALID_PAN_LAST4'
                : 'INVALID_LAST4'
          )
        );
      }
      return;
    }
    setClearedFullId(false);
    setErrorMsg(null);
    setLast4Input(guard.value);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setClearedFullId(false);
    const idCheck = validateMaskedKycInput(last4Input, docType);
    if (!idCheck.valid) {
      setErrorMsg(getLast4ErrorText(idCheck.code));
      setRecord(null);
      return;
    }

    const expiryCheck = evaluateKycDocumentExpiry(expiryInput);
    if (!expiryCheck.valid) {
      setErrorMsg(t('kyc.errInvalidExpiry'));
      setRecord(null);
      return;
    }

    setErrorMsg(null);
    if (!authToken || (docType !== 'AADHAAR' && docType !== 'PAN')) {
      setMode('OFFLINE');
      setRecord({
        docType,
        maskedLast4: idCheck.maskedLast4,
        expiryDate: expiryCheck.expiryDate,
        status: expiryCheck.status,
      });
      return;
    }

    setBusy(true);
    const gen = sessionGenRef.current;
    const reqGen = ++requestGenRef.current;
    try {
      const res = await createWorkerKycDoc(
        {
          docType,
          last4Masked: idCheck.maskedLast4,
          expiryDate: expiryCheck.expiryDate,
        },
        authToken
      );
      if (!shouldApplyKycResponse(sessionGenRef.current, gen, requestGenRef.current, reqGen)) return;
      if (!res.ok) {
        if (res.mode === 'OFFLINE') {
          setMode('OFFLINE');
          setRecord({
            docType,
            maskedLast4: idCheck.maskedLast4,
            expiryDate: expiryCheck.expiryDate,
            status: expiryCheck.status,
          });
        } else {
          setErrorMsg(res.error);
          setRecord(null);
        }
        return;
      }
      setMode('LIVE');
      setSavedDocs((prev) => [res.data, ...prev].slice(0, 20));
      setRecord({
        docType: res.data.docType,
        maskedLast4: res.data.last4Masked,
        expiryDate: res.data.expiryDate,
        status: res.data.status,
        persistedId: res.data.id,
      });
    } finally {
      if (shouldApplyKycResponse(sessionGenRef.current, gen, requestGenRef.current, reqGen)) {
        setBusy(false);
      }
    }
  };

  const handleClear = () => {
    requestGenRef.current += 1;
    setBusy(false);
    setLast4Input('');
    setExpiryInput('');
    setErrorMsg(null);
    setClearedFullId(false);
    setRecord(null);
  };

  const hasVerifiedLiveDoc = savedDocs.some((d) => resolveKycDisplayStatus(d.status) === 'VERIFIED');
  const hasBlockedDoc =
    (record != null && resolveKycDisplayStatus(record.status) === 'HARD_BLOCK') ||
    savedDocs.some((d) => resolveKycDisplayStatus(d.status) === 'HARD_BLOCK');
  const hasSubmittedId = savedDocs.length > 0 || record != null;

  const checklistSteps = [
    {
      label: 'Masked ID',
      status: hasVerifiedLiveDoc
        ? ('Verified' as const)
        : hasBlockedDoc
          ? ('Expired' as const)
          : hasSubmittedId
            ? ('Submitted' as const)
            : ('Needed' as const),
      tone: hasVerifiedLiveDoc
        ? ('success' as const)
        : hasBlockedDoc
          ? ('danger' as const)
          : hasSubmittedId
            ? ('petrol' as const)
            : ('warn' as const),
    },
    { label: 'Bank Ref', status: 'Pending link', tone: 'neutral' as const },
    { label: 'Safety Brief', status: 'In Trust tab', tone: 'neutral' as const },
    {
      label: 'Ready',
      status: hasVerifiedLiveDoc && !hasBlockedDoc ? 'Verified' : hasBlockedDoc ? 'Action needed' : 'In review',
      tone: hasVerifiedLiveDoc && !hasBlockedDoc
        ? ('success' as const)
        : hasBlockedDoc
          ? ('danger' as const)
          : ('warn' as const),
    },
  ];

  return (
    <section
      data-testid="worker-kyc-panel"
      aria-labelledby="kyc-panel-title"
      className="space-y-4"
    >
      <SurfaceCard elevation={2} padding="md" className="space-y-5">
        <header className="space-y-2 border-b border-[var(--ao-border)] pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2
              id="kyc-panel-title"
              className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)] flex items-center gap-2"
            >
              <IdCard className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <span>{t('kyc.title')}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <span data-testid="kyc-mode-badge">
                <StatusPill
                  tone={mode === 'LIVE' ? 'success' : 'warn'}
                  label={mode === 'LIVE' ? LIVE_BADGE_LABEL : OFFLINE_BADGE_LABEL}
                  mono
                  className="text-[11px] whitespace-normal"
                />
              </span>
              <span className="text-xs ao-tabular text-[var(--ao-muted)]">
                {t('kyc.statusPending')}
              </span>
            </div>
          </div>
          <p className="text-sm text-[var(--ao-ink-soft)]">{t('kyc.subtitle')}</p>
        </header>

        {/* 4-step Verification Checklist (honest state, zero fake approvals) */}
        <ol
          aria-label="Verification checklist"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2.5"
        >
          {checklistSteps.map((step, idx) => (
            <li
              key={step.label}
              className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-1.5 min-w-0"
            >
              <p className="text-[11px] font-medium text-[var(--ao-muted)]">
                {idx + 1}. {step.label}
              </p>
              <StatusPill tone={step.tone} label={step.status} showDot={false} />
            </li>
          ))}
        </ol>

        <div
          role="note"
          className="flex items-start gap-2.5 px-4 py-3 bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-petrol)]"
        >
          <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            {t('kyc.previewNotice')} {t('kyc.noStorageNote')}
          </span>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4 max-w-xl">
          <div className="space-y-1.5">
            <label htmlFor="kyc-doc-type" className="block text-xs font-medium text-[var(--ao-ink)]">
              {t('kyc.docTypeLabel')}
            </label>
            <select
              id="kyc-doc-type"
              value={docType}
              onChange={(e) => {
                requestGenRef.current += 1;
                setBusy(false);
                setDocType(e.target.value as KycDocType);
                setRecord(null);
                setErrorMsg(null);
                setClearedFullId(false);
              }}
              className="ao-focus w-full min-h-11 px-3 py-2 text-sm text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)]"
            >
              <option value="AADHAAR">{t('kyc.docAadhaar')}</option>
              <option value="PAN">{t('kyc.docPan')}</option>
              <option value="DRIVING_LICENCE">{t('kyc.docDriving')}</option>
              <option value="VOTER_ID">{t('kyc.docVoter')}</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="kyc-last4" className="block text-xs font-medium text-[var(--ao-ink)]">
              {t('kyc.last4Label')}
            </label>
            <input
              id="kyc-last4"
              type="text"
              autoComplete="off"
              spellCheck={false}
              inputMode="text"
              value={last4Input}
              onChange={(e) => handleLast4Change(e.target.value)}
              placeholder={t('kyc.last4Placeholder')}
              aria-describedby="kyc-last4-hint"
              aria-invalid={clearedFullId ? true : undefined}
              className="ao-focus w-full min-h-11 px-3 py-2 text-sm ao-tabular uppercase text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] placeholder:text-[var(--ao-muted)]"
            />
            <p id="kyc-last4-hint" className="text-xs text-[var(--ao-muted)]">
              {t('kyc.last4Hint')}
            </p>
            {clearedFullId && (
              <p
                role="alert"
                data-testid="kyc-privacy-alert"
                className="flex items-start gap-2 text-xs text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] px-3 py-2"
              >
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{t('kyc.errFullIdCleared')}</span>
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="kyc-expiry" className="block text-xs font-medium text-[var(--ao-ink)]">
              {t('kyc.expiryLabel')}
            </label>
            <input
              id="kyc-expiry"
              type="date"
              value={expiryInput}
              onChange={(e) => {
                requestGenRef.current += 1;
                setBusy(false);
                setExpiryInput(e.target.value);
                setErrorMsg(null);
                setRecord(null);
              }}
              aria-describedby="kyc-expiry-hint"
              className="ao-focus w-full min-h-11 px-3 py-2 text-sm tabular-nums text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)]"
            />
            <p id="kyc-expiry-hint" className="text-xs text-[var(--ao-muted)]">
              {t('kyc.expiryHint')}
            </p>
          </div>

          <p className="text-xs text-[var(--ao-muted)]">{t('kyc.privacyWarning')}</p>

          {errorMsg && (
            <div
              role="alert"
              data-testid="kyc-error-banner"
              className="flex items-start gap-2 px-3.5 py-2.5 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="submit"
              variant="primary"
              loading={busy}
              className="text-xs whitespace-normal break-words max-w-full"
            >
              {t('kyc.submitBtn')}
            </Button>
            <Button
              variant="secondary"
              onClick={handleClear}
              className="text-xs whitespace-normal break-words max-w-full"
            >
              {t('kyc.clearBtn')}
            </Button>
          </div>
        </form>

        {record && (() => {
          const effectiveDisplay = resolveKycDisplayStatus(record.status);
          const isHardBlock = effectiveDisplay === 'HARD_BLOCK';
          return (
            <div
              role="status"
              data-testid="kyc-result-card"
              className={`p-4 border rounded-[var(--ao-radius-md)] space-y-2 ${
                isHardBlock
                  ? 'bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)]'
                  : 'bg-[var(--ao-tonal-soft)] border-[var(--ao-border-strong)] text-[var(--ao-ink)]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold">
                  {t('kyc.statusLabel')}:{' '}
                  <span className="ao-tabular" data-testid="kyc-result-status">
                    {isHardBlock ? t('kyc.statusHardBlock') : t('kyc.statusPending')}
                  </span>
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <MaskedIdentifierChip label={record.docType} maskedValue={`XXXX-${record.maskedLast4}`} />
                  <span className="ao-tabular tabular-nums">{record.expiryDate}</span>
                </div>
              </div>
              <p className="text-xs">
                {isHardBlock ? t('kyc.statusHardBlockDesc') : t('kyc.statusPendingDesc')}
              </p>
              <p className="text-xs text-[var(--ao-muted)]">
                {record.persistedId
                  ? `Saved masked metadata to PostgreSQL (ref: ${record.persistedId.slice(0, 8)}).`
                  : `${OFFLINE_BADGE_LABEL} — ${t('kyc.submittedMsg')}`}
              </p>
            </div>
          );
        })()}

        {mode === 'LIVE' && savedDocs.length > 0 && (
          <div className="space-y-2 border-t border-[var(--ao-border)] pt-4">
            <h3 className="text-xs font-semibold text-[var(--ao-ink)]">Saved Masked KYC Records</h3>
            <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] text-xs">
              {savedDocs.slice(0, 6).map((doc) => {
                const display = resolveKycDisplayStatus(doc.status);
                const isBlocked = display === 'HARD_BLOCK';
                return (
                  <li
                    key={doc.id}
                    className={`px-3 py-2 flex flex-wrap items-center justify-between gap-2 ${
                      isBlocked ? 'bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)]' : 'bg-[var(--ao-surface)]'
                    }`}
                  >
                    <MaskedIdentifierChip label={doc.docType} maskedValue={`XXXX-${doc.last4Masked}`} />
                    <span className="ao-tabular tabular-nums">
                      {doc.expiryDate} · {isBlocked ? 'HARD_BLOCK (EXPIRED)' : doc.status}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default WorkerKycPanel;
