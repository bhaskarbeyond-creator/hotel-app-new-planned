/**
 * AtithiOps V15.08 — V4-09-EXT-038-ISOLATED: Agency Compliance Vault GST, KYB & Bank Panel
 * Covers: `agency.vault.gst`, `agency.onboarding.kyb`, `agency.onboarding.bank`.
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import type { ClientSessionUser } from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { listExt038ByPanel } from '../navigation/remaining038Bindings';
import { Button, MaskedIdentifierChip, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';
import {
  checkExt038ProviderGate,
  createExt038Record,
  fetchExt038Records,
  type Ext038RecordItem,
} from './remaining038Client';
import { getExt038CommonCopy, getExt038DomainMeta } from './remaining038Copy';

export type V4ExtAgencyComplianceTab = 'gst' | 'kyb' | 'bank';

export interface V4ExtAgencyCompliancePanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: V4ExtAgencyComplianceTab;
  allowedTabs?: readonly V4ExtAgencyComplianceTab[];
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

const TAB_LABELS: Record<SupportedLang, Record<V4ExtAgencyComplianceTab, string>> = {
  en: { gst: 'GST Compliance', kyb: 'Business KYB', bank: 'Settlement Account' },
  te: { gst: 'GST పన్ను స్థితి', kyb: 'వ్యాపార KYB', bank: 'సెటిల్‌మెంట్ బ్యాంక్ ఖాతా' },
  hi: { gst: 'GST अनुपालन', kyb: 'व्यापार KYB', bank: 'निपटान बैंक खाता' },
};

const DEST_ENTRIES = listExt038ByPanel('V4ExtAgencyCompliancePanel');

export function V4ExtAgencyCompliancePanel({
  authToken,
  authUser,
  initialTab = 'gst',
  allowedTabs,
  onCurrentSessionRevoked,
}: V4ExtAgencyCompliancePanelProps) {
  const { lang } = useI18n();
  const common = getExt038CommonCopy(lang);
  const meta = getExt038DomainMeta('AGENCY_COMPLIANCE', lang);
  const tabLabels = TAB_LABELS[lang] ?? TAB_LABELS.en;
  const targetInputId = useId();
  const maskedInputId = useId();
  const summaryInputId = useId();

  const [activeTab, setActiveTab] = useState<V4ExtAgencyComplianceTab>(() => !allowedTabs || allowedTabs.includes(initialTab) ? initialTab : allowedTabs[0] ?? initialTab);
  const [records, setRecords] = useState<Ext038RecordItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [targetRef, setTargetRef] = useState('');
  const [maskedTaxRef, setMaskedTaxRef] = useState('');
  const [summaryText, setSummaryText] = useState('');

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const isAuthorized = Boolean(authUser && (authUser.role === 'AGENCY' || authUser.role === 'ADMIN'));
  const currentEntry = DEST_ENTRIES.find((d) => d.panelTab === activeTab) ?? DEST_ENTRIES[0];
  const scopedDestinationId = currentEntry?.id;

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
      if (!cursor) setErrorMsg(null);
      const res = await fetchExt038Records({
        domainKey: 'AGENCY_COMPLIANCE',
        destinationId: scopedDestinationId,
        cursor,
        authToken,
        signal: ctrl.signal,
        onSessionRevoked: onCurrentSessionRevoked,
      });
      if (!mountedRef.current || ctrl.signal.aborted) return;
      setLoading(false);
      if (!res.ok) {
        if (res.code !== 'ABORTED') setErrorMsg(`${res.code}: ${res.message}`);
        return;
      }
      setRecords((prev) => (cursor ? [...prev, ...res.data.items] : res.data.items));
      setNextCursor(res.data.nextCursor);
    },
    [authToken, isAuthorized, onCurrentSessionRevoked, scopedDestinationId]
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
      maskedTaxRef: maskedTaxRef.trim() || null,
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

  const handleProviderCheck = async () => {
    setErrorMsg(null);
    const cleanRef = targetRef.trim();
    if (!cleanRef) {
      setErrorMsg(common.providerTargetRequired);
      return;
    }
    const out = await checkExt038ProviderGate({
      providerAction: activeTab === 'bank' ? 'BANK_PENNY_DROP' : 'KYB_VERIFY',
      targetRef: cleanRef,
      authToken,
      onSessionRevoked: onCurrentSessionRevoked,
    });
    if (!mountedRef.current) return;
    if (!out.ok) setErrorMsg(`${out.code}: ${out.message}`);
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
            <Button variant="secondary" size="md" className="min-h-11" onClick={() => void loadData(null)} disabled={loading}>
              <RefreshCw className="h-4 w-4 mr-1.5" aria-hidden="true" />
              {common.refreshBtn}
            </Button>
          </div>
        </div>

        <div role="tablist" aria-label={meta.title} className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3">
          {DEST_ENTRIES.filter((entry) => !allowedTabs || allowedTabs.includes(entry.panelTab as V4ExtAgencyComplianceTab)).map((entry) => {
            const tabId = entry.panelTab as V4ExtAgencyComplianceTab;
            const selected = activeTab === tabId;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={selected}
                disabled={submitting}
                onClick={() => {
                  if (tabId === activeTab) return;
                  abortRef.current?.abort();
                  setRecords([]);
                  setNextCursor(null);
                  setLoading(true);
                  setActiveTab(tabId);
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

        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] text-xs text-[var(--ao-warn-fg)]">
          <span className="inline-flex items-center gap-1.5">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            {common.providerNoticeLabel}
          </span>
          <Button variant="secondary" size="md" className="min-h-11" onClick={() => void handleProviderCheck()}>
            {common.providerCheckBtn}
          </Button>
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

        {loading && records.length === 0 ? (
          <p className="text-sm text-[var(--ao-muted)] py-4">{common.loadingLabel}</p>
        ) : visible.length === 0 ? (
          <p className="text-sm text-[var(--ao-muted)] py-4">{common.emptyRecords}</p>
        ) : (
          <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
            {visible.map((rec) => (
              <li key={rec.id} className="p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[var(--ao-ink)]">{rec.summaryText}</span>
                  <StatusPill tone="petrol" label={rec.statusCode} mono />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ao-muted)] ao-tabular">
                  <MaskedIdentifierChip label="Compliance" maskedValue={rec.maskedTaxRef ?? rec.targetRef} />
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

        <form onSubmit={(e) => void handleLog(e)} className="pt-3 border-t border-[var(--ao-border)] grid grid-cols-1 md:grid-cols-3 gap-3">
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
          <div>
            <label htmlFor={maskedInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
              {common.maskedTaxRefLabel}
            </label>
            <input
              id={maskedInputId}
              type="text"
              value={maskedTaxRef}
              onChange={(e) => setMaskedTaxRef(e.target.value)}
              className="w-full min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
            />
          </div>
          <div className="md:col-span-3">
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
              <Button type="submit" variant="primary" size="md" className="min-h-11" disabled={submitting || !targetRef.trim() || summaryText.trim().length < 3}>
                {submitting ? common.savingLabel : common.logRecordBtn}
              </Button>
            </div>
          </div>
        </form>
      </SurfaceCard>
    </div>
  );
}

export default V4ExtAgencyCompliancePanel;
