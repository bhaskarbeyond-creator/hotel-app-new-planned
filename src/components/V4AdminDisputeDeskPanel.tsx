/**
 * AtithiOps V15.05 — V4 Admin Dispute Desk Panel
 * Destinations: admin.disputes.arbitration, admin.disputes.evidence-hashes,
 *               admin.disputes.recovery-ledger
 * Enforces Maker != Checker UI + X-MFA-Step-Up (<= 300s) on high-risk arbitration/recovery commits.
 * Light Mode --ao-* tokens only · Zero browser storage · Cookie+CSRF auth
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, Lock, RefreshCw, Scale } from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, StatusPill, SurfaceCard } from '../ui';
import { parseStrictPaiseInput } from '../domain/strictPaiseInput';

const DESTINATIONS = [
  'admin.disputes.arbitration',
  'admin.disputes.evidence-hashes',
  'admin.disputes.recovery-ledger',
] as const;

type DisputeDest = (typeof DESTINATIONS)[number];

const disputeItemSchema = z.object({
  id: z.string(),
  destinationId: z.string(),
  termKind: z.string(),
  amountPaise: z.nullable(z.number()),
  zeroWorkerFeeLocked: z.literal(true),
  proposerUserId: z.nullable(z.string()),
  proposalEventId: z.nullable(z.string()),
  actorUserId: z.string(),
  termRef: z.string(),
  evidenceSha256: z.string(),
  reason: z.string(),
  createdAt: z.string(),
});

const listSchema = z.object({
  ok: z.literal(true),
  items: z.array(disputeItemSchema),
  nextCursor: z.nullable(z.string()),
});

type DisputeItem = z.infer<typeof disputeItemSchema>;

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    refresh: string;
    refLabel: string;
    amountLabel: string;
    shaLabel: string;
    reasonLabel: string;
    stepUpLabel: string;
    proposeBtn: string;
    commitBtn: string;
    selfMakerLock: string;
    empty: string;
    loadMore: string;
    dbUnavailable: string;
    forbidden: string;
    tabs: Record<DisputeDest, string>;
  }
> = {
  en: {
    title: 'Admin Dispute & 55/45 Recovery Desk',
    subtitle: 'Neutral arbitration rulings, sealed SHA-256 evidence digests, and Maker != Checker + MFA (<=300s) recovery splits.',
    refresh: 'Refresh cases',
    refLabel: 'Dispute Case Ref',
    amountLabel: 'Recovery Split (Paise)',
    shaLabel: 'Evidence SHA-256',
    reasonLabel: 'Arbitration Rationale',
    stepUpLabel: 'X-MFA-Step-Up Grant Token (<= 300s)',
    proposeBtn: 'Submit Proposal / Evidence',
    commitBtn: 'Commit High-Risk Ruling (MFA)',
    selfMakerLock: 'Maker != Checker: another ADMIN must commit your proposal',
    empty: 'No dispute arbitration or evidence records found.',
    loadMore: 'Load older cases',
    dbUnavailable: 'Persistence offline (503 DB_UNAVAILABLE).',
    forbidden: 'Admin surface role required.',
    tabs: {
      'admin.disputes.arbitration': 'Arbitration Queue',
      'admin.disputes.evidence-hashes': 'Evidence Hash Log',
      'admin.disputes.recovery-ledger': '55/45 Recovery Ledger',
    },
  },
  te: {
    title: 'అడ్మిన్ వివాద పరిష్కార & 55/45 రికవరీ డెస్క్',
    subtitle: 'మధ్యవర్తిత్వ నిర్ణయాలు, SHA-256 సాక్ష్యాలు మరియు Maker != Checker + MFA నిర్ధారణలు.',
    refresh: 'రిఫ్రెష్',
    refLabel: 'వివాద రిఫరెన్స్',
    amountLabel: 'మొత్తం (పైసలు)',
    shaLabel: 'సాక్ష్యం SHA-256',
    reasonLabel: 'నిర్ణయ వివరణ',
    stepUpLabel: 'X-MFA-Step-Up టోకెన్ (<= 300 సె)',
    proposeBtn: 'ప్రతిపాదన / సాక్ష్యం సమర్పించండి',
    commitBtn: 'తుది నిర్ణయం (MFA)',
    selfMakerLock: 'Maker != Checker: వేరే అడ్మిన్ మాత్రమే ఆమోదించగలరు',
    empty: 'వివాద రికార్డులు ఇంకా లేవు.',
    loadMore: 'మరిన్ని లోడ్ చేయండి',
    dbUnavailable: 'డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    forbidden: 'అడ్మిన్ అనుమతి అవసరం.',
    tabs: {
      'admin.disputes.arbitration': 'మధ్యవర్తిత్వ క్యూ',
      'admin.disputes.evidence-hashes': 'సాక్ష్య హాష్ లాగ్',
      'admin.disputes.recovery-ledger': '55/45 రికవరీ లెడ్జర్',
    },
  },
  hi: {
    title: 'एडमिन विवाद एवं 55/45 रिकवरी डेस्क',
    subtitle: 'तटस्थ मध्यस्थता निर्णय, SHA-256 साक्ष्य हैश, और Maker != Checker + MFA (<=300s) अनुमोदन।',
    refresh: 'रीफ़्रेश करें',
    refLabel: 'विवाद संदर्भ कोड',
    amountLabel: 'राशि (पैसे में)',
    shaLabel: 'साक्ष्य SHA-256',
    reasonLabel: 'निर्णय विवरण',
    stepUpLabel: 'X-MFA-Step-Up टोकन (<= 300 सेकंड)',
    proposeBtn: 'प्रस्ताव / साक्ष्य दर्ज करें',
    commitBtn: 'अंतिम निर्णय लॉक करें (MFA)',
    selfMakerLock: 'Maker != Checker: आपका प्रस्ताव केवल दूसरा एडमिन अनुमोदित कर सकता है',
    empty: 'कोई विवाद या साक्ष्य रिकॉर्ड नहीं मिला।',
    loadMore: 'और केस लोड करें',
    dbUnavailable: 'डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    forbidden: 'एडमिन भूमिका आवश्यक है।',
    tabs: {
      'admin.disputes.arbitration': 'मध्यस्थता कतार',
      'admin.disputes.evidence-hashes': 'साक्ष्य हैश लॉग',
      'admin.disputes.recovery-ledger': '55/45 रिकवरी बही',
    },
  },
};

export interface V4AdminDisputeDeskPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
}

export function V4AdminDisputeDeskPanel({
  user,
  onSessionExpired,
  activeDestinationId,
}: V4AdminDisputeDeskPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];

  const [activeTab, setActiveTab] = useState<DisputeDest>(() =>
    DESTINATIONS.includes(activeDestinationId as DisputeDest)
      ? (activeDestinationId as DisputeDest)
      : 'admin.disputes.arbitration'
  );
  const [items, setItems] = useState<DisputeItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [termRef, setTermRef] = useState('DISP_CASE_01');
  const [amountPaise, setAmountPaise] = useState('55000');
  const [evidenceSha256, setEvidenceSha256] = useState('c'.repeat(64));
  const [reason, setReason] = useState('');
  const [stepUpToken, setStepUpToken] = useState('');

  useEffect(() => {
    if (DESTINATIONS.includes(activeDestinationId as DisputeDest)) {
      setActiveTab(activeDestinationId as DisputeDest);
    }
  }, [activeDestinationId]);

  const fetchDisputes = useCallback(
    async (cursorVal: string | null, append: boolean) => {
      if (user.role !== 'ADMIN') {
        setErrorMsg(copy.forbidden);
        return;
      }
      setLoading(true);
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({ destinationId: activeTab, limit: '25' });
        if (cursorVal) qs.set('cursor', cursorVal);
        const res = await fetch(`/api/v1/final-ops/admin/disputes?${qs.toString()}`, {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
        });
        const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!res.ok) {
          const code = String(payload?.code ?? `HTTP_${res.status}`);
          if (shouldClearSessionForAuthError(res.status, code)) {
            onSessionExpired?.(formatReauthBannerMessage(code));
            return;
          }
          setErrorMsg(res.status === 503 ? copy.dbUnavailable : String(payload?.error ?? code));
          return;
        }
        const parsed = listSchema.safeParse(payload);
        if (!parsed.success) {
          setErrorMsg('Invalid dispute response shape');
          return;
        }
        setItems((prev) => (append ? [...prev, ...parsed.data.items] : parsed.data.items));
        setNextCursor(parsed.data.nextCursor);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
      } finally {
        setLoading(false);
      }
    },
    [activeTab, copy.dbUnavailable, copy.forbidden, onSessionExpired, user.role]
  );

  useEffect(() => {
    void fetchDisputes(null, false);
  }, [fetchDisputes, user.sub, user.tenantId]);

  const handlePropose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const termKind =
        activeTab === 'admin.disputes.evidence-hashes'
          ? 'EVIDENCE_HASH_SEALED'
          : activeTab === 'admin.disputes.recovery-ledger'
            ? 'RECOVERY_LEDGER_PROPOSED'
            : 'DISPUTE_ARBITRATION_PROPOSED';
      const parsedAmount = parseStrictPaiseInput(amountPaise) ?? Number.NaN;
      const res = await fetch('/api/v1/final-ops/admin/disputes/propose', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
        body: JSON.stringify({
          destinationId: activeTab,
          termKind,
          termRef: termRef.trim(),
          amountPaise: Number.isFinite(parsedAmount) && parsedAmount >= 0 ? parsedAmount : null,
          evidenceSha256: evidenceSha256.trim(),
          reason: reason.trim(),
        }),
      });
      const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) {
        const code = String(payload?.code ?? `HTTP_${res.status}`);
        if (shouldClearSessionForAuthError(res.status, code)) {
          onSessionExpired?.(formatReauthBannerMessage(code));
          return;
        }
        setErrorMsg(res.status === 503 ? copy.dbUnavailable : String(payload?.error ?? code));
        return;
      }
      setReason('');
      setStatusMsg('Proposal sealed in dispute ledger.');
      await fetchDisputes(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  const handleCommit = async (prop: DisputeItem) => {
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const commitKind =
        prop.termKind === 'RECOVERY_LEDGER_PROPOSED'
          ? 'RECOVERY_LEDGER_COMMITTED'
          : 'DISPUTE_ARBITRATION_COMMITTED';
      const commitDest: DisputeDest =
        commitKind === 'RECOVERY_LEDGER_COMMITTED'
          ? 'admin.disputes.recovery-ledger'
          : 'admin.disputes.arbitration';
      const res = await fetch('/api/v1/final-ops/admin/disputes/commit', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({
          method: 'POST',
          hasJsonBody: true,
          extraHeaders: stepUpToken.trim() ? { 'X-MFA-Step-Up': stepUpToken.trim() } : {},
        }),
        body: JSON.stringify({
          destinationId: commitDest,
          termKind: commitKind,
          proposalEventId: prop.id,
          termRef: prop.termRef,
          amountPaise: prop.amountPaise,
          evidenceSha256: prop.evidenceSha256,
          reason: `Checker commit ratified for ${prop.termRef}`,
        }),
      });
      const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) {
        const code = String(payload?.code ?? `HTTP_${res.status}`);
        if (shouldClearSessionForAuthError(res.status, code)) {
          onSessionExpired?.(formatReauthBannerMessage(code));
          return;
        }
        setErrorMsg(res.status === 503 ? copy.dbUnavailable : String(payload?.error ?? code));
        return;
      }
      setStatusMsg(`Committed ruling for ${prop.termRef}.`);
      await fetchDisputes(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="space-y-4"
      data-testid="v4-admin-dispute-panel"
      aria-label={copy.title}
    >
      <SurfaceCard elevation={2} padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Scale className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="mt-1 text-sm text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void fetchDisputes(null, false)}
            loading={loading}
          >
            {copy.refresh}
          </Button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3" role="tablist">
          {DESTINATIONS.map((dest) => (
            <button
              key={dest}
              type="button"
              role="tab"
              aria-selected={activeTab === dest}
              onClick={() => setActiveTab(dest)}
              className={`ao-focus min-h-11 px-4 py-2 text-sm font-semibold rounded-[var(--ao-radius-md)] border transition-colors ${
                activeTab === dest
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-ink)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {copy.tabs[dest]}
            </button>
          ))}
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-4 py-3 text-sm font-medium text-[var(--ao-danger-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {statusMsg && (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-4 py-3 text-sm font-medium text-[var(--ao-success-fg)]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{statusMsg}</span>
          </div>
        )}

        <form onSubmit={(e) => void handlePropose(e)} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.refLabel}</span>
            <input
              type="text"
              required
              value={termRef}
              onChange={(e) => setTermRef(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
            />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.amountLabel}</span>
            <input
              type="number"
              min={0}
              value={amountPaise}
              onChange={(e) => setAmountPaise(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)] ao-tabular"
            />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.shaLabel}</span>
            <input
              type="text"
              required
              pattern="[0-9a-fA-F]{64}"
              value={evidenceSha256}
              onChange={(e) => setEvidenceSha256(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 font-mono text-xs text-[var(--ao-ink)]"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.reasonLabel}</span>
            <input
              type="text"
              required
              minLength={5}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
            />
          </label>
          <label className="block">
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--ao-ink-soft)]">
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              {copy.stepUpLabel}
            </span>
            <input
              type="password"
              value={stepUpToken}
              onChange={(e) => setStepUpToken(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-tonal-soft)] px-3 text-sm text-[var(--ao-ink)]"
            />
          </label>
          <div className="sm:col-span-3 flex justify-end">
            <Button type="submit" loading={saving} disabled={user.role !== 'ADMIN'}>
              {copy.proposeBtn}
            </Button>
          </div>
        </form>
      </SurfaceCard>

      <SurfaceCard elevation={1} padding="md">
        {items.length === 0 ? (
          <div className="py-8 text-center text-sm text-[var(--ao-muted)]">{copy.empty}</div>
        ) : (
          <ul className="divide-y divide-[var(--ao-border)]">
            {items.map((item) => {
              const isProposal =
                item.termKind === 'DISPUTE_ARBITRATION_PROPOSED' ||
                item.termKind === 'RECOVERY_LEDGER_PROPOSED';
              const isSelfMaker = item.actorUserId.toLowerCase() === user.sub.toLowerCase();
              return (
                <li key={item.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[var(--ao-ink)]">{item.termRef}</span>
                      <StatusPill
                        tone={item.termKind.includes('COMMITTED') ? 'success' : 'warn'}
                        label={item.termKind}
                      />
                    </div>
                    <p className="text-sm text-[var(--ao-ink-soft)]">{item.reason}</p>
                    <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                      {item.amountPaise !== null ? `INR ${(item.amountPaise / 100).toFixed(2)} · ` : ''}
                      SHA {item.evidenceSha256.slice(0, 12)} · {new Date(item.createdAt).toLocaleString()}
                    </p>
                  </div>
                  {isProposal && (
                    <div className="flex items-center gap-2">
                      {isSelfMaker ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ao-warn-fg)]">
                          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                          {copy.selfMakerLock}
                        </span>
                      ) : (
                        <Button
                          variant="accent"
                          loading={saving}
                          onClick={() => void handleCommit(item)}
                        >
                          {copy.commitBtn}
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {nextCursor && (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={() => void fetchDisputes(nextCursor, true)}>
              {copy.loadMore}
            </Button>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default V4AdminDisputeDeskPanel;
