/**
 * AtithiOps V15.05 — V4 Admin Compliance Desk Panel
 * Destinations: admin.compliance.retention, admin.compliance.vendor-docs,
 *               admin.compliance.grievance-log
 * Enforces Maker != Checker UI + X-MFA-Step-Up (<= 300s) on policy/rule commits.
 * Light Mode --ao-* tokens only · Zero browser storage · Cookie+CSRF auth
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, StatusPill, SurfaceCard } from '../ui';

const DESTINATIONS = [
  'admin.compliance.retention',
  'admin.compliance.vendor-docs',
  'admin.compliance.grievance-log',
] as const;

type AdminComplianceDest = (typeof DESTINATIONS)[number];

const PROPOSE_KIND_BY_DEST: Record<
  AdminComplianceDest,
  'RETENTION_POLICY_PROPOSAL' | 'VENDOR_DOC_PROPOSAL' | 'GRIEVANCE_SLA_PROPOSAL'
> = {
  'admin.compliance.retention': 'RETENTION_POLICY_PROPOSAL',
  'admin.compliance.vendor-docs': 'VENDOR_DOC_PROPOSAL',
  'admin.compliance.grievance-log': 'GRIEVANCE_SLA_PROPOSAL',
};

const COMMIT_KIND_BY_PROPOSAL: Record<
  string,
  'RETENTION_POLICY_COMMIT' | 'VENDOR_DOC_COMMIT' | 'GRIEVANCE_SLA_COMMIT'
> = {
  RETENTION_POLICY_PROPOSAL: 'RETENTION_POLICY_COMMIT',
  VENDOR_DOC_PROPOSAL: 'VENDOR_DOC_COMMIT',
  GRIEVANCE_SLA_PROPOSAL: 'GRIEVANCE_SLA_COMMIT',
};

const ruleSchema = z.object({
  id: z.string(),
  destinationId: z.string(),
  ruleKind: z.string(),
  versionNo: z.number(),
  actorUserId: z.string(),
  ruleKey: z.string(),
  ruleSummary: z.string(),
  payloadSha256: z.string(),
  createdAt: z.string(),
});

const listSchema = z.object({
  ok: z.literal(true),
  items: z.array(ruleSchema),
  nextCursor: z.nullable(z.string()),
});

type ComplianceRule = z.infer<typeof ruleSchema>;

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    refresh: string;
    keyLabel: string;
    versionLabel: string;
    shaLabel: string;
    summaryLabel: string;
    stepUpLabel: string;
    proposeBtn: string;
    commitBtn: string;
    selfMakerLock: string;
    empty: string;
    loadMore: string;
    dbUnavailable: string;
    forbidden: string;
    tabs: Record<AdminComplianceDest, string>;
  }
> = {
  en: {
    title: 'Admin Statutory & Retention Compliance',
    subtitle: 'DPDP retention rules, agency PF/ESIC/licence checklists, and grievance SLA ledger with dual-admin MFA ratification.',
    refresh: 'Refresh rules',
    keyLabel: 'Rule Code',
    versionLabel: 'Version #',
    shaLabel: 'Payload SHA-256',
    summaryLabel: 'Statutory Rule Summary',
    stepUpLabel: 'X-MFA-Step-Up Grant Token (<= 300s)',
    proposeBtn: 'Propose Compliance Rule',
    commitBtn: 'Ratify Commit (MFA)',
    selfMakerLock: 'Maker != Checker: awaiting peer ADMIN sign-off',
    empty: 'No compliance rules recorded in this category.',
    loadMore: 'Load older versions',
    dbUnavailable: 'Persistence offline (503 DB_UNAVAILABLE).',
    forbidden: 'Admin surface role required.',
    tabs: {
      'admin.compliance.retention': 'Retention Policies',
      'admin.compliance.vendor-docs': 'Agency Statutory Docs',
      'admin.compliance.grievance-log': 'Grievance SLA Log',
    },
  },
  te: {
    title: 'అడ్మిన్ చట్టబద్ధమైన & రిటెన్షన్ నియమాలు',
    subtitle: 'DPDP నిలుపుదల విధానాలు, PF/ESIC డాక్యుమెంట్లు మరియు ఫిర్యాదుల SLA రిజిస్టర్.',
    refresh: 'రిఫ్రెష్',
    keyLabel: 'రూల్ కోడ్',
    versionLabel: 'వెర్షన్ #',
    shaLabel: 'పేలోడ్ SHA-256',
    summaryLabel: 'నియమ సారాంశం',
    stepUpLabel: 'X-MFA-Step-Up టోకెన్ (<= 300 సె)',
    proposeBtn: 'నియమం ప్రతిపాదించండి',
    commitBtn: 'నిర్ధారించండి (MFA)',
    selfMakerLock: 'Maker != Checker: మరో అడ్మిన్ ఆమోదం అవసరం',
    empty: 'ఈ విభాగంలో నియమాలు ఏవీ లేవు.',
    loadMore: 'మరిన్ని లోడ్ చేయండి',
    dbUnavailable: 'డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    forbidden: 'అడ్మిన్ అనుమతి అవసరం.',
    tabs: {
      'admin.compliance.retention': 'రిటెన్షన్ విధానాలు',
      'admin.compliance.vendor-docs': 'వెండర్ డాక్యుమెంట్లు',
      'admin.compliance.grievance-log': 'ఫిర్యాదుల SLA లాగ్',
    },
  },
  hi: {
    title: 'एडमिन वैधानिक एवं प्रतिधारण अनुपालन',
    subtitle: 'DPDP डेटा प्रतिधारण नियम, एजेंसी PF/ESIC दस्तावेज़ और शिकायत SLA रजिस्टर।',
    refresh: 'रीफ़्रेश करें',
    keyLabel: 'नियम कोड',
    versionLabel: 'संस्करण #',
    shaLabel: 'पेलोड SHA-256',
    summaryLabel: 'नियम सारांश',
    stepUpLabel: 'X-MFA-Step-Up टोकन (<= 300 सेकंड)',
    proposeBtn: 'नियम प्रस्तावित करें',
    commitBtn: 'नियम लागू करें (MFA)',
    selfMakerLock: 'Maker != Checker: दूसरे एडमिन की स्वीकृति प्रतीक्षित है',
    empty: 'इस श्रेणी में अभी कोई अनुपालन नियम दर्ज नहीं है।',
    loadMore: 'और नियम लोड करें',
    dbUnavailable: 'डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    forbidden: 'एडमिन भूमिका आवश्यक है।',
    tabs: {
      'admin.compliance.retention': 'प्रतिधारण नीतियाँ',
      'admin.compliance.vendor-docs': 'एजेंसी वैधानिक दस्तावेज़',
      'admin.compliance.grievance-log': 'शिकायत SLA लॉग',
    },
  },
};

export interface V4AdminComplianceDeskPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
}

export function V4AdminComplianceDeskPanel({
  user,
  onSessionExpired,
  activeDestinationId,
}: V4AdminComplianceDeskPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];

  const [activeTab, setActiveTab] = useState<AdminComplianceDest>(() =>
    DESTINATIONS.includes(activeDestinationId as AdminComplianceDest)
      ? (activeDestinationId as AdminComplianceDest)
      : 'admin.compliance.retention'
  );
  const [items, setItems] = useState<ComplianceRule[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [ruleKey, setRuleKey] = useState('DPDP_365D');
  const [versionNo, setVersionNo] = useState('1');
  const [payloadSha256, setPayloadSha256] = useState('d'.repeat(64));
  const [ruleSummary, setRuleSummary] = useState('');
  const [stepUpToken, setStepUpToken] = useState('');

  useEffect(() => {
    if (DESTINATIONS.includes(activeDestinationId as AdminComplianceDest)) {
      setActiveTab(activeDestinationId as AdminComplianceDest);
    }
  }, [activeDestinationId]);

  const loadRules = useCallback(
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
        const res = await fetch(`/api/v1/final-ops/admin/compliance?${qs.toString()}`, {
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
          setErrorMsg('Invalid compliance response shape');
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
    void loadRules(null, false);
  }, [loadRules, user.sub, user.tenantId]);

  const handlePropose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleSummary.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/v1/final-ops/admin/compliance/propose', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
        body: JSON.stringify({
          destinationId: activeTab,
          ruleKind: PROPOSE_KIND_BY_DEST[activeTab],
          ruleKey: ruleKey.trim(),
          versionNo: Math.max(1, Number.parseInt(versionNo, 10) || 1),
          ruleSummary: ruleSummary.trim(),
          payloadSha256: payloadSha256.trim(),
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
      setRuleSummary('');
      setStatusMsg('Compliance rule proposal logged.');
      await loadRules(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  const handleCommit = async (prop: ComplianceRule) => {
    const commitKind = COMMIT_KIND_BY_PROPOSAL[prop.ruleKind];
    if (!commitKind) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/v1/final-ops/admin/compliance/commit', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({
          method: 'POST',
          hasJsonBody: true,
          extraHeaders: stepUpToken.trim() ? { 'X-MFA-Step-Up': stepUpToken.trim() } : {},
        }),
        body: JSON.stringify({
          destinationId: prop.destinationId,
          ruleKind: commitKind,
          proposalEventId: prop.id,
          ruleKey: prop.ruleKey,
          versionNo: prop.versionNo + 1,
          ruleSummary: `Ratified v${prop.versionNo + 1}: ${prop.ruleSummary}`,
          payloadSha256: prop.payloadSha256,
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
      setStatusMsg(`Committed rule ${prop.ruleKey} v${prop.versionNo + 1}.`);
      await loadRules(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="space-y-4"
      data-testid="v4-admin-compliance-panel"
      aria-label={copy.title}
    >
      <SurfaceCard elevation={2} padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="mt-1 text-sm text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadRules(null, false)}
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

        <form onSubmit={(e) => void handlePropose(e)} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.keyLabel}</span>
            <input
              type="text"
              required
              value={ruleKey}
              onChange={(e) => setRuleKey(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
            />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.versionLabel}</span>
            <input
              type="number"
              min={1}
              required
              value={versionNo}
              onChange={(e) => setVersionNo(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)] ao-tabular"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.shaLabel}</span>
            <input
              type="text"
              required
              pattern="[0-9a-fA-F]{64}"
              value={payloadSha256}
              onChange={(e) => setPayloadSha256(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 font-mono text-xs text-[var(--ao-ink)]"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.summaryLabel}</span>
            <input
              type="text"
              required
              minLength={5}
              maxLength={300}
              value={ruleSummary}
              onChange={(e) => setRuleSummary(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
            />
          </label>
          <label className="block sm:col-span-2">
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
          <div className="sm:col-span-4 flex justify-end">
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
              const isProposal = Boolean(COMMIT_KIND_BY_PROPOSAL[item.ruleKind]);
              const isSelfMaker = item.actorUserId.toLowerCase() === user.sub.toLowerCase();
              return (
                <li key={item.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[var(--ao-ink)]">{item.ruleKey}</span>
                      <StatusPill
                        tone={item.ruleKind.includes('COMMIT') ? 'success' : 'warn'}
                        label={`${item.ruleKind} v${item.versionNo}`}
                      />
                    </div>
                    <p className="text-sm text-[var(--ao-ink-soft)]">{item.ruleSummary}</p>
                    <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                      SHA {item.payloadSha256.slice(0, 12)} · {new Date(item.createdAt).toLocaleString()}
                    </p>
                  </div>
                  {isProposal && (
                    <div>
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
            <Button variant="secondary" onClick={() => void loadRules(nextCursor, true)}>
              {copy.loadMore}
            </Button>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default V4AdminComplianceDeskPanel;
