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

  return (
    <section
      data-testid="worker-kyc-panel"
      aria-labelledby="kyc-panel-title"
      className="space-y-4"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-6 space-y-5">
        <header className="space-y-1.5 border-b border-[#E2E8F0] pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2
              id="kyc-panel-title"
              className="text-lg font-semibold text-[#0F172A] flex items-center gap-2"
            >
              <IdCard className="h-5 w-5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <span>{t('kyc.title')}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="kyc-mode-badge"
                className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                  mode === 'LIVE'
                    ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
                    : 'bg-[#FFFBEB] border-[#FDE68A] text-[#78350F]'
                }`}
              >
                {mode === 'LIVE' ? LIVE_BADGE_LABEL : OFFLINE_BADGE_LABEL}
              </span>
              <span className="text-xs font-mono text-[#475569]">
                W-05 · {t('kyc.statusPending')}
              </span>
            </div>
          </div>
          <p className="text-sm text-[#475569]">{t('kyc.subtitle')}</p>
        </header>

        <div
          role="note"
          className="flex items-start gap-2.5 px-4 py-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-md text-xs text-[#1E3A8A]"
        >
          <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            {t('kyc.previewNotice')} {t('kyc.noStorageNote')}
          </span>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4 max-w-xl">
          <div className="space-y-1.5">
            <label htmlFor="kyc-doc-type" className="block text-xs font-medium text-[#0F172A]">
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
              className="w-full min-h-11 px-3 py-2 text-sm text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              <option value="AADHAAR">{t('kyc.docAadhaar')}</option>
              <option value="PAN">{t('kyc.docPan')}</option>
              <option value="DRIVING_LICENCE">{t('kyc.docDriving')}</option>
              <option value="VOTER_ID">{t('kyc.docVoter')}</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="kyc-last4" className="block text-xs font-medium text-[#0F172A]">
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
              className="w-full min-h-11 px-3 py-2 text-sm font-mono uppercase text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            />
            <p id="kyc-last4-hint" className="text-xs text-[#475569]">
              {t('kyc.last4Hint')}
            </p>
            {clearedFullId && (
              <p
                role="alert"
                data-testid="kyc-privacy-alert"
                className="flex items-start gap-2 text-xs text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] rounded-md px-3 py-2"
              >
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{t('kyc.errFullIdCleared')}</span>
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="kyc-expiry" className="block text-xs font-medium text-[#0F172A]">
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
              className="w-full min-h-11 px-3 py-2 text-sm tabular-nums text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            />
            <p id="kyc-expiry-hint" className="text-xs text-[#475569]">
              {t('kyc.expiryHint')}
            </p>
          </div>

          <p className="text-xs text-[#475569]">{t('kyc.privacyWarning')}</p>

          {errorMsg && (
            <div
              role="alert"
              data-testid="kyc-error-banner"
              className="flex items-start gap-2 px-3.5 py-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-md text-xs text-[#7F1D1D]"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={busy}
              className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
            >
              {t('kyc.submitBtn')}
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="min-h-11 px-4 py-2 text-xs font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              {t('kyc.clearBtn')}
            </button>
          </div>
        </form>

        {record && (() => {
          const effectiveDisplay = resolveKycDisplayStatus(record.status);
          const isHardBlock = effectiveDisplay === 'HARD_BLOCK';
          return (
            <div
              role="status"
              data-testid="kyc-result-card"
              className={`p-4 border rounded-md space-y-2 ${
                isHardBlock
                  ? 'bg-[#FEF2F2] border-[#FECACA] text-[#7F1D1D]'
                  : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#0F172A]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold">
                  {t('kyc.statusLabel')}:{' '}
                  <span className="font-mono" data-testid="kyc-result-status">
                    {isHardBlock ? t('kyc.statusHardBlock') : t('kyc.statusPending')}
                  </span>
                </span>
                <span className="font-mono tabular-nums">
                  {record.docType} · XXXX-{record.maskedLast4} · {record.expiryDate}
                </span>
              </div>
              <p className="text-xs leading-relaxed">
                {isHardBlock ? t('kyc.statusHardBlockDesc') : t('kyc.statusPendingDesc')}
              </p>
              <p className="text-xs opacity-90">
                {record.persistedId
                  ? `Saved masked metadata to PostgreSQL (ref: ${record.persistedId.slice(0, 8)}).`
                  : `${OFFLINE_BADGE_LABEL} — ${t('kyc.submittedMsg')}`}
              </p>
            </div>
          );
        })()}

        {mode === 'LIVE' && savedDocs.length > 0 && (
          <div className="space-y-2 border-t border-[#E2E8F0] pt-4">
            <h3 className="text-xs font-semibold text-[#0F172A]">Saved Masked KYC Records</h3>
            <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-md text-xs">
              {savedDocs.slice(0, 6).map((doc) => {
                const display = resolveKycDisplayStatus(doc.status);
                const isBlocked = display === 'HARD_BLOCK';
                return (
                  <li
                    key={doc.id}
                    className={`px-3 py-2 flex flex-wrap items-center justify-between gap-2 ${
                      isBlocked ? 'bg-[#FEF2F2] text-[#7F1D1D]' : ''
                    }`}
                  >
                    <span className="font-mono">
                      {doc.docType} · XXXX-{doc.last4Masked}
                    </span>
                    <span className="font-mono tabular-nums">
                      {doc.expiryDate} · {isBlocked ? 'HARD_BLOCK (EXPIRED)' : doc.status}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

export default WorkerKycPanel;
