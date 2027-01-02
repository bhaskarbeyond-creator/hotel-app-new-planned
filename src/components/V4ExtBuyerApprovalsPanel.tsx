/**
 * AtithiOps V15.08 — V4-09-EXT-038-ISOLATED: Buyer Shift Approvals & Amendment Panel
 * Covers: `buyer.approvals.pending-reports`, `buyer.approvals.early-release`,
 *         `buyer.approvals.break-rules`, `buyer.approvals.headcount-edits`, `buyer.approvals.history`.
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, KeyRound, RefreshCw } from 'lucide-react';
import type { ClientSessionUser } from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { listExt038ByPanel } from '../navigation/remaining038Bindings';
import {
  Button,
  MakerCheckerDiffCard,
  MaskedIdentifierChip,
  StatusPill,
  SurfaceCard,
  ZeroFeeTrustShield,
} from '../ui';
import {
  createExt038Proposal,
  createExt038Record,
  decideExt038Proposal,
  fetchExt038Proposals,
  fetchExt038Records,
  generateExt038Export,
  obtainExt038MfaStepUp,
  type Ext038ExportResult,
  type Ext038ProposalItem,
  type Ext038RecordItem,
} from './remaining038Client';
import { getExt038CommonCopy, getExt038DomainMeta } from './remaining038Copy';

export type V4ExtBuyerApprovalsTab =
  | 'pending-reports'
  | 'early-release'
  | 'break-rules'
  | 'headcount-edits'
  | 'history';

export interface V4ExtBuyerApprovalsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: V4ExtBuyerApprovalsTab;
  allowedTabs?: readonly V4ExtBuyerApprovalsTab[];
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
  onRequestMfaStepUp?: (opts: {
    proposalId: string;
    decision: 'APPROVED' | 'REJECTED';
    reason: string;
  }) => Promise<string | null>;
}

const TAB_LABELS: Record<SupportedLang, Record<V4ExtBuyerApprovalsTab, string>> = {
  en: {
    'pending-reports': 'Shift Reports',
    'early-release': 'Early Release',
    'break-rules': 'Break Rules',
    'headcount-edits': 'Headcount Edits',
    history: 'Decision History',
  },
  te: {
    'pending-reports': 'షిఫ్ట్ నివేదికలు',
    'early-release': 'ముందస్తు విడుదల',
    'break-rules': 'విరామ నియమాలు',
    'headcount-edits': 'హెడ్‌కౌంట్ మార్పులు',
    history: 'నిర్ణయ చరిత్ర',
  },
  hi: {
    'pending-reports': 'शिफ्ट रिपोर्ट',
    'early-release': 'अर्ली रिलीज़',
    'break-rules': 'ब्रेक नियम',
    'headcount-edits': 'हेडकाउंट संशोधन',
    history: 'निर्णय इतिहास',
  },
};

const ACTION_BY_TAB: Record<V4ExtBuyerApprovalsTab, string> = {
  'pending-reports': 'BUYER_EARLY_RELEASE',
  'early-release': 'BUYER_EARLY_RELEASE',
  'break-rules': 'BUYER_BREAK_RULE_EDIT',
  'headcount-edits': 'BUYER_HEADCOUNT_EDIT',
  history: 'BUYER_HEADCOUNT_EDIT',
};

const DEST_ENTRIES = listExt038ByPanel('V4ExtBuyerApprovalsPanel');

export function V4ExtBuyerApprovalsPanel({
  authToken,
  authUser,
  initialTab = 'pending-reports',
  allowedTabs,
  onCurrentSessionRevoked,
  onRequestMfaStepUp,
}: V4ExtBuyerApprovalsPanelProps) {
  const { lang } = useI18n();
  const common = getExt038CommonCopy(lang);
  const meta = getExt038DomainMeta('BUYER_APPROVALS', lang);
  const tabLabels = TAB_LABELS[lang] ?? TAB_LABELS.en;
  const targetInputId = useId();
  const summaryInputId = useId();
  const propRefInputId = useId();
  const propReasonInputId = useId();
  const checkerReasonInputId = useId();
  const mfaTotpInputId = useId();

  const [activeTab, setActiveTab] = useState<V4ExtBuyerApprovalsTab>(() =>
    !allowedTabs || allowedTabs.includes(initialTab) ? initialTab : allowedTabs[0] ?? 'pending-reports'
  );
  const [records, setRecords] = useState<Ext038RecordItem[]>([]);
  const [proposals, setProposals] = useState<Ext038ProposalItem[]>([]);
  const [proposalState, setProposalState] = useState<'loading' | 'ready' | 'partial' | 'unavailable'>('loading');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [exportInfo, setExportInfo] = useState<Ext038ExportResult | null>(null);

  const [targetRef, setTargetRef] = useState('');
  const [summaryText, setSummaryText] = useState('');
  const [propTargetRef, setPropTargetRef] = useState('');
  const [propReason, setPropReason] = useState('');
  const [checkerReason, setCheckerReason] = useState('');
  const [mfaPrompt, setMfaPrompt] = useState<{
    proposalId: string;
    decision: 'APPROVED' | 'REJECTED';
    reason: string;
  } | null>(null);
  const [mfaTotpCode, setMfaTotpCode] = useState('');
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaBusy, setMfaBusy] = useState(false);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const isAuthorized = Boolean(authUser && (authUser.role === 'BUYER' || authUser.role === 'ADMIN'));
  const currentEntry = DEST_ENTRIES.find((d) => d.panelTab === activeTab) ?? DEST_ENTRIES[0];
  const scopedDestinationId = allowedTabs ? currentEntry?.id : undefined;
  const visibleProposals = scopedDestinationId ? proposals.filter((p) => p.destinationId === scopedDestinationId) : proposals;

  const loadData = useCallback(
    async (cursor?: string | null) => {
      if (!isAuthorized) {
        setLoading(false);
        return;
      }
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      if (!cursor) {
        setErrorMsg(null);
        if (allowedTabs) setProposalState('loading');
      }
      const [recRes, propRes] = await Promise.all([
        fetchExt038Records({
          domainKey: 'BUYER_APPROVALS',
          destinationId: scopedDestinationId,
          cursor,
          authToken,
          signal: ctrl.signal,
          onSessionRevoked: onCurrentSessionRevoked,
        }),
        cursor
          ? Promise.resolve(null)
          : fetchExt038Proposals({
              domainKey: 'BUYER_APPROVALS',
              authToken,
              signal: ctrl.signal,
              onSessionRevoked: onCurrentSessionRevoked,
            }),
      ]);
      if (!mountedRef.current || ctrl.signal.aborted) return;
      setLoading(false);
      if (propRes?.ok) {
        setProposals(propRes.data.items);
        setProposalState(propRes.data.nextCursor ? 'partial' : 'ready');
      } else if (propRes && allowedTabs) {
        setProposals([]);
        setProposalState('unavailable');
        if (propRes.code !== 'ABORTED') setErrorMsg(`${propRes.code}: ${propRes.message}`);
      }
      if (!recRes.ok) {
        if (recRes.code !== 'ABORTED') setErrorMsg(`${recRes.code}: ${recRes.message}`);
        return;
      }
      setRecords((prev) => (cursor ? [...prev, ...recRes.data.items] : recRes.data.items));
      setNextCursor(recRes.data.nextCursor);
    },
    [authToken, isAuthorized, onCurrentSessionRevoked, scopedDestinationId, allowedTabs]
  );

  useEffect(() => {
    void loadData(null);
  }, [loadData]);

  const handleLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorized || !currentEntry) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const out = await createExt038Record({
      destinationId: currentEntry.id,
      targetRef: targetRef.trim(),
      statusCode: 'PENDING_REVIEW',
      summaryText: summaryText.trim(),
      idempotencyKey: crypto.randomUUID(),
      authToken,
      onSessionRevoked: onCurrentSessionRevoked,
    });
    if (!mountedRef.current) return;
    setSubmitting(false);
    if (!out.ok) {
      setErrorMsg(`${out.code}: ${out.message}`);
      return;
    }
    setSummaryText('');
    setStatusMsg(common.recordSavedOk);
    await loadData(null);
  };

  const handlePropose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorized || !currentEntry) return;
    setSubmitting(true);
    setErrorMsg(null);
    const out = await createExt038Proposal({
      destinationId: currentEntry.id,
      actionCode: ACTION_BY_TAB[activeTab],
      targetRef: propTargetRef.trim(),
      amountPaise: '0',
      reason: propReason.trim(),
      idempotencyKey: crypto.randomUUID(),
      authToken,
      onSessionRevoked: onCurrentSessionRevoked,
    });
    if (!mountedRef.current) return;
    setSubmitting(false);
    if (!out.ok) {
      setErrorMsg(`${out.code}: ${out.message}`);
      return;
    }
    setPropReason('');
    setStatusMsg(common.proposalSavedOk);
    await loadData(null);
  };

  const commitDecision = async (
    proposalId: string,
    decision: 'APPROVED' | 'REJECTED',
    reason: string,
    stepUpToken?: string
  ) => {
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const out = await decideExt038Proposal({
      proposalId,
      decision,
      reason,
      mfaStepUpToken: stepUpToken,
      authToken,
      onSessionRevoked: onCurrentSessionRevoked,
    });
    if (!mountedRef.current) return false;
    setSubmitting(false);
    if (!out.ok) {
      setErrorMsg(`${out.code}: ${out.message}`);
      return false;
    }
    setCheckerReason('');
    setStatusMsg(`${decision}: ${proposalId}`);
    await loadData(null);
    return true;
  };

  const handleOpenDecision = async (proposalId: string, decision: 'APPROVED' | 'REJECTED') => {
    if (!isAuthorized || (allowedTabs && !visibleProposals.some((p) => p.id === proposalId))) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setMfaError(null);
    const reason = checkerReason.trim() || `Buyer checker ${decision.toLowerCase()} property shift amendment`;
    const requiresMfa = authUser?.role === 'ADMIN' || decision === 'APPROVED';
    if (!requiresMfa) {
      await commitDecision(proposalId, decision, reason);
      return;
    }
    if (onRequestMfaStepUp) {
      const token = await onRequestMfaStepUp({ proposalId, decision, reason });
      if (!mountedRef.current || !token) return;
      await commitDecision(proposalId, decision, reason, token);
      return;
    }
    setMfaTotpCode('');
    setMfaPrompt({ proposalId, decision, reason });
  };

  const handleConfirmMfaDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaPrompt || (allowedTabs && !visibleProposals.some((p) => p.id === mfaPrompt.proposalId))) return;
    setMfaBusy(true);
    setMfaError(null);
    const stepUpRes = await obtainExt038MfaStepUp({
      proposalId: mfaPrompt.proposalId,
      decision: mfaPrompt.decision,
      reason: mfaPrompt.reason,
      totpCode: mfaTotpCode.trim() || undefined,
      authToken,
      onSessionRevoked: onCurrentSessionRevoked,
    });
    if (!mountedRef.current) return;
    if (!stepUpRes.ok) {
      setMfaBusy(false);
      setMfaError(`${stepUpRes.code}: ${stepUpRes.message}`);
      return;
    }
    const ok = await commitDecision(
      mfaPrompt.proposalId,
      mfaPrompt.decision,
      mfaPrompt.reason,
      stepUpRes.data.stepUpToken
    );
    if (!mountedRef.current) return;
    setMfaBusy(false);
    if (ok) {
      setMfaPrompt(null);
      setMfaTotpCode('');
    }
  };

  const handleExport = async (format: 'CSV' | 'DRAFT_PDF') => {
    setErrorMsg(null);
    const out = await generateExt038Export({
      format,
      domainKey: 'BUYER_APPROVALS',
      authToken,
      onSessionRevoked: onCurrentSessionRevoked,
    });
    if (!mountedRef.current) return;
    if (!out.ok) {
      setErrorMsg(`${out.code}: ${out.message}`);
      return;
    }
    setExportInfo(out.data);
  };

  if (!isAuthorized) {
    return (
      <SurfaceCard elevation={1} padding="lg" className="space-y-2">
        <div className="flex items-center gap-2 text-[var(--ao-ink)]">
          <AlertTriangle className="h-5 w-5 text-[var(--ao-warn-fg)]" aria-hidden="true" />
          <h2 className="text-lg font-semibold">{common.authRequiredTitle}</h2>
        </div>
        <p className="text-sm text-[var(--ao-muted)]">{common.authRequiredBody}</p>
      </SurfaceCard>
    );
  }

  const visible = records.filter((r) => !currentEntry || r.destinationId === currentEntry.id);
  const proposalNotice = lang === 'te'
    ? { partial: 'మొదటి పేజీ మాత్రమే. మరిన్ని ప్రతిపాదనలు ఉండవచ్చు.', unavailable: 'ప్రతిపాదనల స్థితి తెలియదు. మళ్లీ ప్రయత్నించండి.', empty: 'ఈ ట్యాబ్‌లో ప్రతిపాదనలు లేవు.' }
    : lang === 'hi'
      ? { partial: 'केवल पहला पृष्ठ। और प्रस्ताव हो सकते हैं।', unavailable: 'प्रस्तावों की स्थिति अज्ञात है। फिर प्रयास करें।', empty: 'इस टैब में कोई प्रस्ताव नहीं है।' }
      : { partial: 'First page only. More proposals may exist.', unavailable: 'Proposal status is unknown. Retry to refresh.', empty: 'No proposals in this tab.' };

  return (
    <div className="space-y-4">
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-[var(--ao-ink)]">{meta.title}</h2>
            <p className="text-sm text-[var(--ao-muted)]">{meta.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ZeroFeeTrustShield label={common.zeroFeeBanner} compact />
            <Button variant="secondary" size="md" className="min-h-11" onClick={() => void handleExport('CSV')}>
              <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
              {common.exportCsvBtn}
            </Button>
            <Button variant="secondary" size="md" className="min-h-11" onClick={() => void loadData(null)} disabled={loading}>
              <RefreshCw className="h-4 w-4 mr-1.5" aria-hidden="true" />
              {common.refreshBtn}
            </Button>
          </div>
        </div>

        <div role="tablist" aria-label={meta.title} className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3">
          {DEST_ENTRIES.filter((entry) => !allowedTabs || allowedTabs.includes(entry.panelTab as V4ExtBuyerApprovalsTab)).map((entry) => {
            const tabId = entry.panelTab as V4ExtBuyerApprovalsTab;
            const selected = activeTab === tabId;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setActiveTab(tabId);
                  if (allowedTabs && tabId !== activeTab) {
                    abortRef.current?.abort();
                    setProposalState('loading');
                    setRecords([]);
                    setNextCursor(null);
                    setMfaPrompt(null);
                    setMfaTotpCode('');
                  }
                }}
                className={`inline-flex items-center px-3.5 py-2 min-h-11 rounded-[var(--ao-radius-button)] text-sm font-medium border whitespace-nowrap shrink-0 ${
                  selected
                    ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-surface)] border-[var(--ao-border)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-tonal)]'
                }`}
              >
                {tabLabels[tabId]}
              </button>
            );
          })}
        </div>

        {errorMsg && (
          <div role="alert" className="p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] text-sm">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div role="status" className="p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] text-sm flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{statusMsg}</span>
          </div>
        )}
        {exportInfo && (
          <div className="p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-xs text-[var(--ao-ink-soft)] ao-tabular">
            {common.exportReadyLabel} {exportInfo.artifactSha256.slice(0, 16)}… ({exportInfo.recordCount})
          </div>
        )}

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{common.proposalsTitle}</h3>
            <span className="text-xs text-[var(--ao-muted)]">{common.makerCheckerHint}</span>
          </div>

          <div className="max-w-xl">
            <label htmlFor={checkerReasonInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
              {common.checkerDecisionReasonLabel}
            </label>
            <input
              id={checkerReasonInputId}
              type="text"
              value={checkerReason}
              onChange={(e) => setCheckerReason(e.target.value)}
              className="w-full min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
            />
          </div>

          {mfaPrompt && (
            <SurfaceCard
              elevation={2}
              padding="md"
              role="dialog"
              aria-modal="true"
              aria-label={common.mfaPromptTitle}
              className="space-y-3 border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)]"
            >
              <div className="flex items-center gap-2 text-[var(--ao-ink)]">
                <KeyRound className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                <h4 className="text-sm font-semibold">{common.mfaPromptTitle}</h4>
              </div>
              <p className="text-xs text-[var(--ao-ink-soft)]">{common.mfaPromptDesc}</p>
              {mfaError && (
                <div role="alert" className="p-2 rounded-[var(--ao-radius-button)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] text-xs">
                  {mfaError}
                </div>
              )}
              <form onSubmit={(e) => void handleConfirmMfaDecision(e)} className="space-y-3">
                <div>
                  <label htmlFor={mfaTotpInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                    {common.mfaTotpLabel}
                  </label>
                  <input
                    id={mfaTotpInputId}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="one-time-code"
                    value={mfaTotpCode}
                    onChange={(e) => setMfaTotpCode(e.target.value)}
                    className="w-full max-w-xs min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)] ao-tabular"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" variant="primary" size="md" className="min-h-11" disabled={mfaBusy}>
                    {mfaBusy ? common.savingLabel : common.mfaConfirmBtn}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    className="min-h-11"
                    disabled={mfaBusy}
                    onClick={() => {
                      setMfaPrompt(null);
                      setMfaError(null);
                    }}
                  >
                    {common.mfaCancelBtn}
                  </Button>
                </div>
              </form>
            </SurfaceCard>
          )}

          {allowedTabs && proposalState !== 'ready' && (
            <p role={proposalState === 'unavailable' ? 'alert' : 'status'} className="text-sm text-[var(--ao-muted)] py-2">
              {proposalState === 'loading' ? common.loadingLabel : proposalNotice[proposalState]}
            </p>
          )}
          {visibleProposals.length === 0 ? (
            (!allowedTabs || proposalState === 'ready') && <p className="text-sm text-[var(--ao-muted)] py-2">{allowedTabs ? proposalNotice.empty : common.emptyProposals}</p>
          ) : (
            visibleProposals.map((prop) => (
              <MakerCheckerDiffCard
                key={prop.id}
                title={`${prop.actionCode} · ${prop.destinationId}`}
                referenceId={prop.targetRef}
                statusLabel={prop.status}
                statusTone={prop.status === 'APPROVED' ? 'success' : prop.status === 'REJECTED' ? 'danger' : 'warn'}
                makerLabel={prop.makerUserId.slice(0, 8)}
                checkerLabel={prop.checkerUserId ? prop.checkerUserId.slice(0, 8) : undefined}
                reason={prop.reason}
                diffs={[{ field: 'Worker Pay Protection', before: '₹0 Fee', after: '₹0 Fee (DBT)' }]}
                footer={
                  prop.canDecide ? (
                    <>
                      <Button variant="primary" size="md" className="min-h-11" disabled={submitting || mfaBusy || Boolean(allowedTabs && proposalState === 'loading')} onClick={() => void handleOpenDecision(prop.id, 'APPROVED')}>
                        {common.approveBtn}
                      </Button>
                      <Button variant="secondary" size="md" className="min-h-11" disabled={submitting || mfaBusy || Boolean(allowedTabs && proposalState === 'loading')} onClick={() => void handleOpenDecision(prop.id, 'REJECTED')}>
                        {common.rejectBtn}
                      </Button>
                    </>
                  ) : null
                }
              />
            ))
          )}

          <form onSubmit={(e) => void handlePropose(e)} className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
            <div>
              <label htmlFor={propRefInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                {common.targetRefLabel}
              </label>
              <input
                id={propRefInputId}
                type="text"
                required
                value={propTargetRef}
                onChange={(e) => setPropTargetRef(e.target.value)}
                className="w-full min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor={propReasonInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                {common.proposalReasonLabel}
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id={propReasonInputId}
                  type="text"
                  required
                  minLength={5}
                  maxLength={240}
                  value={propReason}
                  onChange={(e) => setPropReason(e.target.value)}
                  className="flex-1 min-w-[200px] min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
                />
                <Button type="submit" variant="primary" size="md" className="min-h-11" disabled={submitting || !propTargetRef.trim() || propReason.trim().length < 5}>
                  {common.submitProposalBtn}
                </Button>
              </div>
            </div>
          </form>
        </div>

        <div className="pt-3 border-t border-[var(--ao-border)] space-y-3">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{common.recordsHeading}</h3>
          {loading && records.length === 0 ? (
            <p className="text-sm text-[var(--ao-muted)] py-3">{common.loadingLabel}</p>
          ) : visible.length === 0 ? (
            <p className="text-sm text-[var(--ao-muted)] py-2">{common.emptyRecords}</p>
          ) : (
            <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
              {visible.map((rec) => (
                <li key={rec.id} className="p-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-[var(--ao-ink)]">{rec.summaryText}</span>
                    <StatusPill tone="petrol" label={rec.statusCode} mono />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ao-muted)] ao-tabular">
                    <MaskedIdentifierChip label="Shift" maskedValue={rec.targetRef} />
                    <span>· {new Date(rec.createdAt).toLocaleString()}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {nextCursor && (
            <Button variant="secondary" size="md" className="min-h-11" onClick={() => void loadData(nextCursor)} disabled={loading}>
              {common.loadMoreBtn}
            </Button>
          )}

          <form onSubmit={(e) => void handleLog(e)} className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor={targetInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                {common.targetRefLabel}
              </label>
              <input
                id={targetInputId}
                type="text"
                required
                value={targetRef}
                onChange={(e) => setTargetRef(e.target.value)}
                className="w-full min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor={summaryInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                {common.summaryLabel}
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id={summaryInputId}
                  type="text"
                  required
                  minLength={3}
                  maxLength={240}
                  value={summaryText}
                  onChange={(e) => setSummaryText(e.target.value)}
                  className="flex-1 min-w-[200px] min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
                />
                <Button type="submit" variant="secondary" size="md" className="min-h-11" disabled={submitting || !targetRef.trim() || summaryText.trim().length < 3}>
                  {submitting ? common.savingLabel : common.logRecordBtn}
                </Button>
              </div>
            </div>
          </form>
        </div>
      </SurfaceCard>
    </div>
  );
}

export default V4ExtBuyerApprovalsPanel;
