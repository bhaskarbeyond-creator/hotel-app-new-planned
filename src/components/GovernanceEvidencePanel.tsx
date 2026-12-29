/**
 * AtithiOps V15.08 — Governance Evidence, Risk Register & Approval Audit Panel
 *
 * Security & UI Invariants:
 *   - Light Mode `--ao-*` CSS tokens ONLY (zero raw hexes, zero dark classes, zero banned utilities).
 *   - Zero browser storage APIs (`localStorage` / `sessionStorage`); React memory only.
 *   - Zero fake fallback data when offline, unauthenticated, non-ADMIN, or `503 DB_UNAVAILABLE`.
 *   - EN / TE / HI localized copy via `useI18n()`.
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, FileCheck2, History, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, MaskedIdentifierChip, StatusPill, SurfaceCard, type StatusPillTone } from '../ui';

const nonEmptyStr = z.string().check(z.minLength(1));
const safeNonNegInt = z.number().check(z.int(), z.minimum(0));
const safePosInt = z.number().check(z.int(), z.minimum(1));

const evidenceItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  proposalId: z.nullable(nonEmptyStr),
  proposerUserId: z.nullable(nonEmptyStr),
  actorUserId: nonEmptyStr,
  eventKind: nonEmptyStr,
  controlDomain: nonEmptyStr,
  controlRef: nonEmptyStr,
  settingKey: z.nullable(nonEmptyStr),
  appliedValue: z.nullable(z.string()),
  evidenceSha256: nonEmptyStr,
  reason: nonEmptyStr,
  mfaGrantId: z.nullable(nonEmptyStr),
  createdAt: z.string(),
});

const evidenceResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  items: z.array(evidenceItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

const riskItemSchema = z.object({
  id: nonEmptyStr,
  domain: nonEmptyStr,
  severity: z.enum(['HIGH', 'MEDIUM', 'LOW']),
  status: nonEmptyStr,
  observedCount: safeNonNegInt,
  summary: nonEmptyStr,
});

const risksResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  items: z.array(riskItemSchema),
  asOf: nonEmptyStr,
});

const auditItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  kind: nonEmptyStr,
  targetId: nonEmptyStr,
  targetVersion: safePosInt,
  makerUserId: nonEmptyStr,
  checkerUserId: nonEmptyStr,
  decision: nonEmptyStr,
  reason: nonEmptyStr,
  mfaGrantId: z.nullable(nonEmptyStr),
  createdAt: z.string(),
});

const auditResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  items: z.array(auditItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

type EvidenceItem = z.infer<typeof evidenceItemSchema>;
type RiskItem = z.infer<typeof riskItemSchema>;
type AuditItem = z.infer<typeof auditItemSchema>;

export type GovernanceEvidenceTabId = 'evidence' | 'risks' | 'audit';

export interface GovernanceEvidencePanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: GovernanceEvidenceTabId;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface EvidenceCopy {
  title: string;
  subtitle: string;
  adminOnlyTitle: string;
  adminOnlyBody: string;
  tabEvidence: string;
  tabRisks: string;
  tabAudit: string;
  domainLabel: string;
  allDomains: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  emptyEvidence: string;
  emptyAudit: string;
  actorLabel: string;
  shaLabel: string;
  mfaGrantLabel: string;
  makerLabel: string;
  checkerLabel: string;
  observedCountLabel: string;
}

const COPY: Record<SupportedLang, EvidenceCopy> = {
  en: {
    title: 'Governance Evidence & Risk Register',
    subtitle: 'Append-only tenant evidence events, live control risk telemetry, and unified maker-checker approval audit.',
    adminOnlyTitle: 'ADMIN Authorization Required',
    adminOnlyBody: 'Governance evidence, risk telemetry, and audit logs are restricted to verified ADMIN principals.',
    tabEvidence: 'Evidence Log',
    tabRisks: 'Risk Register',
    tabAudit: 'Approval Audit',
    domainLabel: 'Control Domain',
    allDomains: 'All Control Domains',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading live governance telemetry…',
    emptyEvidence: 'No governance evidence events recorded for the selected filter.',
    emptyAudit: 'No unified maker-checker audit decisions recorded yet.',
    actorLabel: 'Actor',
    shaLabel: 'SHA-256',
    mfaGrantLabel: 'MFA Grant',
    makerLabel: 'Maker',
    checkerLabel: 'Checker',
    observedCountLabel: 'Observed Count',
  },
  te: {
    title: 'పరిపాలనా ఆధారాలు మరియు రిస్క్ రిజిస్టర్',
    subtitle: 'మార్పు చేయలేని టెనెంట్ ఆధారాల లాగ్, లైవ్ రిస్క్ సిగ్నల్స్ మరియు మేకర్-చెకర్ ఆడిట్ ట్రయల్.',
    adminOnlyTitle: 'ADMIN అనుమతి అవసరం',
    adminOnlyBody: 'పరిపాలనా ఆధారాలు, రిస్క్ సమాచారం మరియు ఆడిట్ లాగ్‌లు కేవలం ADMIN పాత్రకు మాత్రమే పరిమితం.',
    tabEvidence: 'ఆధారాల లాగ్',
    tabRisks: 'రిస్క్ రిజిస్టర్',
    tabAudit: 'ఆమోద ఆడిట్',
    domainLabel: 'కంట్రోల్ డొమైన్',
    allDomains: 'అన్ని డొమైన్లు',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'లైవ్ పరిపాలనా సమాచారం లోడ్ అవుతోంది…',
    emptyEvidence: 'ఈ ఫిల్టర్ కోసం ఆధారాల సంఘటనలు ఇంకా నమోదు కాలేదు.',
    emptyAudit: 'మేకర్-చెకర్ ఆమోద నిర్ణయాలు ఇంకా నమోదు కాలేదు.',
    actorLabel: 'కారకుడు',
    shaLabel: 'SHA-256',
    mfaGrantLabel: 'MFA గ్రాంట్',
    makerLabel: 'మేకర్',
    checkerLabel: 'చెకర్',
    observedCountLabel: 'గమనించిన సంఖ్య',
  },
  hi: {
    title: 'गवर्नेंस साक्ष्य एवं जोखिम रजिस्टर',
    subtitle: 'अपरिवर्तनीय टेनेंट साक्ष्य लॉग, लाइव नियंत्रण जोखिम संकेत और मेकर-चेकर अनुमोदन ऑडिट।',
    adminOnlyTitle: 'ADMIN अनुमति आवश्यक',
    adminOnlyBody: 'गवर्नेंस साक्ष्य, जोखिम रजिस्टर और ऑडिट लॉग केवल सत्यापित ADMIN भूमिका तक सीमित हैं।',
    tabEvidence: 'साक्ष्य लॉग',
    tabRisks: 'जोखिम रजिस्टर',
    tabAudit: 'अनुमोदन ऑडिट',
    domainLabel: 'नियंत्रण डोमेन',
    allDomains: 'सभी डोमेन',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'लाइव गवर्नेंस डेटा लोड हो रहा है…',
    emptyEvidence: 'चयनित फ़िल्टर के लिए कोई साक्ष्य घटना दर्ज नहीं है।',
    emptyAudit: 'अभी तक कोई मेकर-चेकर अनुमोदन निर्णय दर्ज नहीं हुआ है।',
    actorLabel: 'कर्ता',
    shaLabel: 'SHA-256',
    mfaGrantLabel: 'MFA अनुदान',
    makerLabel: 'मेकर',
    checkerLabel: 'चेकर',
    observedCountLabel: 'देखी गई संख्या',
  },
};

const CONTROL_DOMAINS = [
  'SETTINGS',
  'RBAC',
  'MFA',
  'RLS',
  'DPDP',
  'WEBHOOKS',
  'MESSAGING',
  'PAYMENTS',
  'CLIENTS',
] as const;

const SELECT_CLASS =
  'ao-focus min-h-11 px-3 py-2 text-xs bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] text-[var(--ao-ink)]';

function maskRef(value: string | null | undefined): string {
  const s = (value ?? '').trim();
  if (!s) return '••••';
  if (s.length <= 10) return `${s.slice(0, 3)}••${s.slice(-3)}`;
  return `${s.slice(0, 6)}…${s.slice(-4)}`;
}

function riskTone(severity: RiskItem['severity']): StatusPillTone {
  if (severity === 'HIGH') return 'danger';
  if (severity === 'MEDIUM') return 'warn';
  return 'success';
}

function readServerErr(payload: unknown, status: number): { code: string; message: string } {
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    const code = typeof rec.code === 'string' && rec.code ? rec.code : `HTTP_${status}`;
    const message = typeof rec.error === 'string' && rec.error ? rec.error : `Request failed (${status})`;
    return { code, message };
  }
  return { code: `HTTP_${status}`, message: `Request failed (${status})` };
}

export function GovernanceEvidencePanel({
  authToken,
  authUser,
  initialTab = 'evidence',
  onCurrentSessionRevoked,
}: GovernanceEvidencePanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;
  const domainSelectId = useId();

  const [activeTab, setActiveTab] = useState<GovernanceEvidenceTabId>(initialTab);
  const [domainFilter, setDomainFilter] = useState<string>('ALL');
  const [evidenceItems, setEvidenceItems] = useState<EvidenceItem[]>([]);
  const [evidenceCursor, setEvidenceCursor] = useState<string | null>(null);
  const [riskItems, setRiskItems] = useState<RiskItem[]>([]);
  const [auditItems, setAuditItems] = useState<AuditItem[]>([]);
  const [auditCursor, setAuditCursor] = useState<string | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const isAdmin = Boolean(authUser && authUser.role === 'ADMIN' && (authToken || authUser.sub));

  const fetchTab = useCallback(
    async (opts: { cursor?: string | null; append?: boolean } = {}) => {
      if (!isAdmin) return;
      const append = Boolean(opts.append);
      if (!append) abortRef.current?.abort();
      const controller = new AbortController();
      if (!append) abortRef.current = controller;
      const seq = ++reqSeqRef.current;

      if (append) setLoadingMore(true);
      else {
        setLoading(true);
        setErrorMsg(null);
      }

      try {
        const sp = new URLSearchParams();
        if (activeTab === 'evidence') {
          sp.set('limit', '25');
          if (domainFilter !== 'ALL') sp.set('controlDomain', domainFilter);
          if (opts.cursor) sp.set('cursor', opts.cursor);
        } else if (activeTab === 'audit') {
          sp.set('limit', '25');
          if (opts.cursor) sp.set('cursor', opts.cursor);
        }
        const endpoint =
          activeTab === 'evidence'
            ? `/api/v1/governance-settings/evidence?${sp.toString()}`
            : activeTab === 'risks'
              ? '/api/v1/governance-settings/risks'
              : `/api/v1/governance-settings/audit?${sp.toString()}`;

        const res = await fetch(endpoint, {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
          signal: controller.signal,
        });
        if (!mountedRef.current || controller.signal.aborted || seq !== reqSeqRef.current) return;

        const payload: unknown = await res.json().catch(() => null);
        if (!mountedRef.current || controller.signal.aborted || seq !== reqSeqRef.current) return;

        if (!res.ok) {
          const err = readServerErr(payload, res.status);
          if (shouldClearSessionForAuthError(res.status, err.code)) {
            onCurrentSessionRevoked?.({
              status: res.status,
              code: err.code,
              message: formatReauthBannerMessage(err.code),
            });
            return;
          }
          setErrorMsg(`${err.code}: ${err.message}`);
          return;
        }

        if (activeTab === 'evidence') {
          const parsed = evidenceResponseSchema.safeParse(payload);
          if (!parsed.success) {
            setErrorMsg('SCHEMA_ERROR: Invalid evidence response payload');
            return;
          }
          setEvidenceItems((prev) => (append ? [...prev, ...parsed.data.items] : parsed.data.items));
          setEvidenceCursor(parsed.data.nextCursor);
          setAsOf(parsed.data.asOf);
        } else if (activeTab === 'risks') {
          const parsed = risksResponseSchema.safeParse(payload);
          if (!parsed.success) {
            setErrorMsg('SCHEMA_ERROR: Invalid risks response payload');
            return;
          }
          setRiskItems(parsed.data.items);
          setAsOf(parsed.data.asOf);
        } else {
          const parsed = auditResponseSchema.safeParse(payload);
          if (!parsed.success) {
            setErrorMsg('SCHEMA_ERROR: Invalid audit response payload');
            return;
          }
          setAuditItems((prev) => (append ? [...prev, ...parsed.data.items] : parsed.data.items));
          setAuditCursor(parsed.data.nextCursor);
          setAsOf(parsed.data.asOf);
        }
      } catch (err) {
        if (!mountedRef.current || controller.signal.aborted || seq !== reqSeqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach governance service.');
      } finally {
        if (mountedRef.current && seq === reqSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [activeTab, domainFilter, isAdmin, onCurrentSessionRevoked]
  );

  useEffect(() => {
    if (!isAdmin) {
      setEvidenceItems([]);
      setRiskItems([]);
      setAuditItems([]);
      setEvidenceCursor(null);
      setAuditCursor(null);
      return;
    }
    void fetchTab({ append: false });
  }, [isAdmin, activeTab, domainFilter, fetchTab]);

  if (!isAdmin) {
    return (
      <SurfaceCard tone="soft" elevation={1} padding="md" className="space-y-2">
        <div className="flex items-center gap-2 text-[var(--ao-danger-fg)]">
          <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold">{copy.adminOnlyTitle}</h2>
        </div>
        <p className="text-xs text-[var(--ao-ink-soft)]">{copy.adminOnlyBody}</p>
      </SurfaceCard>
    );
  }

  return (
    <section className="space-y-4" aria-label={copy.title}>
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[var(--ao-ink)]">{copy.title}</h2>
              <StatusPill tone="petrol" label="ADMIN ONLY" mono />
            </div>
            <p className="text-xs text-[var(--ao-muted)]">{copy.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {asOf ? (
              <span className="text-xs text-[var(--ao-muted)] ao-tabular">
                {new Date(asOf).toLocaleString()}
              </span>
            ) : null}
            <Button
              variant="secondary"
              size="md"
              onClick={() => void fetchTab({ append: false })}
              disabled={loading}
              className="min-h-11"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{copy.refreshBtn}</span>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ao-border)] pt-3">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label={copy.title}>
            {(
              [
                { id: 'evidence', label: copy.tabEvidence, icon: FileCheck2 },
                { id: 'risks', label: copy.tabRisks, icon: AlertTriangle },
                { id: 'audit', label: copy.tabAudit, icon: History },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <Button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  variant={selected ? 'primary' : 'secondary'}
                  size="md"
                  className="min-h-11"
                  onClick={() => setActiveTab(tab.id)}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{tab.label}</span>
                </Button>
              );
            })}
          </div>

          {activeTab === 'evidence' ? (
            <div className="flex items-center gap-2">
              <label htmlFor={domainSelectId} className="text-xs font-medium text-[var(--ao-muted)]">
                {copy.domainLabel}
              </label>
              <select
                id={domainSelectId}
                className={SELECT_CLASS}
                value={domainFilter}
                onChange={(e) => setDomainFilter(e.target.value)}
              >
                <option value="ALL">{copy.allDomains}</option>
                {CONTROL_DOMAINS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
      </SurfaceCard>

      {errorMsg ? (
        <SurfaceCard tone="soft" elevation={0} padding="sm" role="alert" className="border-[var(--ao-danger-border)]">
          <div className="flex items-center gap-2 text-xs text-[var(--ao-danger-fg)] font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        </SurfaceCard>
      ) : null}

      {loading ? (
        <SurfaceCard elevation={0} padding="md" role="status">
          <p className="text-xs text-[var(--ao-muted)]">{copy.loadingLabel}</p>
        </SurfaceCard>
      ) : null}

      {!loading && activeTab === 'evidence' ? (
        evidenceItems.length === 0 ? (
          <SurfaceCard elevation={0} padding="md">
            <p className="text-xs text-[var(--ao-muted)]">{copy.emptyEvidence}</p>
          </SurfaceCard>
        ) : (
          <div className="space-y-3">
            {evidenceItems.map((item) => (
              <SurfaceCard key={item.id} elevation={1} padding="md" className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill tone="petrol" label={item.controlDomain} mono />
                    <StatusPill
                      tone={
                        item.eventKind === 'PROPOSAL_APPROVED'
                          ? 'success'
                          : item.eventKind === 'PROPOSAL_REJECTED'
                            ? 'danger'
                            : 'neutral'
                      }
                      label={item.eventKind}
                      mono
                    />
                    <span className="text-xs font-semibold text-[var(--ao-ink)]">{item.controlRef}</span>
                  </div>
                  <span className="text-xs text-[var(--ao-muted)] ao-tabular">
                    {new Date(item.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-xs text-[var(--ao-ink-soft)]">{item.reason}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <MaskedIdentifierChip label={copy.actorLabel} maskedValue={maskRef(item.actorUserId)} />
                  <MaskedIdentifierChip label={copy.shaLabel} maskedValue={maskRef(item.evidenceSha256)} />
                  {item.mfaGrantId ? (
                    <MaskedIdentifierChip label={copy.mfaGrantLabel} maskedValue={maskRef(item.mfaGrantId)} />
                  ) : null}
                </div>
              </SurfaceCard>
            ))}
            {evidenceCursor ? (
              <div className="flex justify-center pt-2">
                <Button
                  variant="secondary"
                  size="md"
                  className="min-h-11"
                  disabled={loadingMore}
                  onClick={() => void fetchTab({ cursor: evidenceCursor, append: true })}
                >
                  {copy.loadMoreBtn}
                </Button>
              </div>
            ) : null}
          </div>
        )
      ) : null}

      {!loading && activeTab === 'risks' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {riskItems.map((risk) => (
            <SurfaceCard key={risk.id} elevation={1} padding="md" className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <StatusPill tone={riskTone(risk.severity)} label={risk.severity} mono />
                  <StatusPill tone="neutral" label={risk.domain} mono />
                </div>
                <StatusPill tone={risk.observedCount > 0 ? 'warn' : 'success'} label={risk.status} mono />
              </div>
              <h3 className="text-xs font-semibold text-[var(--ao-ink)]">{risk.id}</h3>
              <p className="text-xs text-[var(--ao-ink-soft)]">{risk.summary}</p>
              <p className="text-xs font-medium text-[var(--ao-muted)] ao-tabular">
                {copy.observedCountLabel}: <span className="text-[var(--ao-ink)] font-semibold">{risk.observedCount}</span>
              </p>
            </SurfaceCard>
          ))}
        </div>
      ) : null}

      {!loading && activeTab === 'audit' ? (
        auditItems.length === 0 ? (
          <SurfaceCard elevation={0} padding="md">
            <p className="text-xs text-[var(--ao-muted)]">{copy.emptyAudit}</p>
          </SurfaceCard>
        ) : (
          <div className="space-y-3">
            {auditItems.map((row) => (
              <SurfaceCard key={row.id} elevation={1} padding="md" className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill tone="petrol" label={row.kind} mono />
                    <StatusPill tone={row.decision === 'APPROVED' ? 'success' : 'danger'} label={row.decision} mono />
                  </div>
                  <span className="text-xs text-[var(--ao-muted)] ao-tabular">
                    {new Date(row.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-xs text-[var(--ao-ink-soft)]">{row.reason}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <MaskedIdentifierChip label={copy.makerLabel} maskedValue={maskRef(row.makerUserId)} />
                  <MaskedIdentifierChip label={copy.checkerLabel} maskedValue={maskRef(row.checkerUserId)} />
                  {row.mfaGrantId ? (
                    <MaskedIdentifierChip label={copy.mfaGrantLabel} maskedValue={maskRef(row.mfaGrantId)} />
                  ) : null}
                </div>
              </SurfaceCard>
            ))}
            {auditCursor ? (
              <div className="flex justify-center pt-2">
                <Button
                  variant="secondary"
                  size="md"
                  className="min-h-11"
                  disabled={loadingMore}
                  onClick={() => void fetchTab({ cursor: auditCursor, append: true })}
                >
                  {copy.loadMoreBtn}
                </Button>
              </div>
            ) : null}
          </div>
        )
      ) : null}
    </section>
  );
}

export default GovernanceEvidencePanel;
