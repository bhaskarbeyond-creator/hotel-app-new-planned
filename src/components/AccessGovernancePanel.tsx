/**
 * AtithiOps V15.08 — Read-Only Access Governance (4-Role RBAC) & Client Hygiene Panel
 *
 * Security & UI Invariants:
 *   - Light Mode `--ao-*` CSS tokens ONLY (zero raw hexes, zero dark classes, zero banned utilities).
 *   - Strictly read-only 4-role RBAC matrix (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`):
 *     NO runtime RBAC editor, NO `SUPER_ADMIN` break-glass.
 *   - Zero browser storage APIs; zero fake fallback data; EN / TE / HI copy via `useI18n()`.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Lock, MonitorSmartphone, RefreshCw, ShieldAlert, Users } from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, StatusPill, SurfaceCard } from '../ui';

const nonEmptyStr = z.string().check(z.minLength(1));
const safeNonNegInt = z.number().check(z.int(), z.minimum(0));

const rbacRoleSchema = z.object({
  role: z.enum(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']),
  tenantScoped: z.boolean(),
  mfaRequired: z.boolean(),
  summary: nonEmptyStr,
  capabilities: z.array(nonEmptyStr),
  prohibited: z.array(nonEmptyStr),
  activeContextCount: safeNonNegInt,
});

const rbacResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  runtimeRbacEditorEnabled: z.literal(false),
  superAdminEnabled: z.literal(false),
  strictFourRolesOnly: z.literal(true),
  roles: z.array(rbacRoleSchema),
  asOf: nonEmptyStr,
});

const clientSessionMetricSchema = z.object({
  roleCode: nonEmptyStr,
  activeSessions: safeNonNegInt,
});

const clientErrorItemSchema = z.object({
  id: nonEmptyStr,
  errorRef: nonEmptyStr,
  routeKey: nonEmptyStr,
  errorCode: nonEmptyStr,
  scrubbedMessage: nonEmptyStr,
  userAgentFamily: nonEmptyStr,
  createdAt: z.string(),
});

const clientsResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  activeSessionsByRole: z.array(clientSessionMetricSchema),
  items: z.array(clientErrorItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export type AccessGovernanceTabId = 'rbac' | 'clients';

export interface AccessGovernancePanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: AccessGovernanceTabId;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface AccessCopy {
  title: string;
  subtitle: string;
  adminOnlyTitle: string;
  adminOnlyBody: string;
  tabRbac: string;
  tabClients: string;
  readOnlyBanner: string;
  noSuperAdminBadge: string;
  noEditorBadge: string;
  activeContextsLabel: string;
  capabilitiesLabel: string;
  prohibitedLabel: string;
  mfaRequiredLabel: string;
  activeSessionsLabel: string;
  clientErrorsTitle: string;
  emptyClientErrors: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
}

const COPY: Record<SupportedLang, AccessCopy> = {
  en: {
    title: 'Access Governance & Client Hygiene',
    subtitle: 'Immutable 4-role tenant-isolated RBAC policy matrix and scrubbed client session/error telemetry.',
    adminOnlyTitle: 'ADMIN Authorization Required',
    adminOnlyBody: 'Access governance matrices and tenant session hygiene are restricted to verified ADMIN principals.',
    tabRbac: '4-Role RBAC Matrix',
    tabClients: 'Client Errors & Sessions',
    readOnlyBanner: 'Read-Only Constitutional Policy: Runtime RBAC editing and SUPER_ADMIN break-glass accounts are permanently disabled.',
    noSuperAdminBadge: 'No SUPER_ADMIN',
    noEditorBadge: 'No Runtime RBAC Editor',
    activeContextsLabel: 'Active Contexts',
    capabilitiesLabel: 'Permitted Scopes',
    prohibitedLabel: 'Explicitly Blocked',
    mfaRequiredLabel: 'MFA Enforced',
    activeSessionsLabel: 'Active Sessions by Role',
    clientErrorsTitle: 'Scrubbed Client Error Reports',
    emptyClientErrors: 'No scrubbed client runtime error reports recorded.',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading access governance state…',
  },
  te: {
    title: 'యాక్సెస్ పరిపాలన మరియు క్లయింట్ పరిశుభ్రత',
    subtitle: 'మార్చలేని 4-పాత్రల RBAC విధానం మరియు స్క్రబ్ చేయబడిన క్లయింట్ సెషన్/లోపాల వివరాలు.',
    adminOnlyTitle: 'ADMIN అనుమతి అవసరం',
    adminOnlyBody: 'యాక్సెస్ విధానాలు మరియు సెషన్ వివరాలు కేవలం ADMIN వినియోగదారులకు మాత్రమే అందుబాటులో ఉంటాయి.',
    tabRbac: '4-పాత్రల RBAC పట్టిక',
    tabClients: 'క్లయింట్ లోపాలు & సెషన్లు',
    readOnlyBanner: 'చదవడానికి మాత్రమే విధానం: రన్‌టైమ్ RBAC ఎడిటర్ మరియు SUPER_ADMIN బ్రేక్-గ్లాస్ శాశ్వతంగా నిలిపివేయబడ్డాయి.',
    noSuperAdminBadge: 'SUPER_ADMIN లేదు',
    noEditorBadge: 'రన్‌టైమ్ ఎడిటర్ లేదు',
    activeContextsLabel: 'క్రియాశీల సందర్భాలు',
    capabilitiesLabel: 'అనుమతించబడిన పరిధులు',
    prohibitedLabel: 'నిరోధించబడినవి',
    mfaRequiredLabel: 'MFA తప్పనిసరి',
    activeSessionsLabel: 'పాత్రల వారీగా క్రియాశీల సెషన్లు',
    clientErrorsTitle: 'స్క్రబ్ చేయబడిన క్లయింట్ లోపాల నివేదికలు',
    emptyClientErrors: 'క్లయింట్ రన్‌టైమ్ లోపాల నివేదికలు లేవు.',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'యాక్సెస్ పరిపాలన వివరాలు లోడ్ అవుతున్నాయి…',
  },
  hi: {
    title: 'एक्सेस गवर्नेंस एवं क्लाइंट स्वच्छता',
    subtitle: 'अपरिवर्तनीय 4-भूमिका RBAC नीति मैट्रिक्स और स्क्रब किए गए क्लाइंट सत्र/त्रुटि लॉग।',
    adminOnlyTitle: 'ADMIN अनुमति आवश्यक',
    adminOnlyBody: 'एक्सेस गवर्नेंस मैट्रिक्स और सत्र स्वच्छता केवल सत्यापित ADMIN उपयोगकर्ताओं तक सीमित हैं।',
    tabRbac: '4-भूमिका RBAC मैट्रिक्स',
    tabClients: 'क्लाइंट त्रुटियाँ एवं सत्र',
    readOnlyBanner: 'केवल पढ़ने के लिए नीति: रनटाइम RBAC संपादन और SUPER_ADMIN ब्रेक-ग्लास खाते स्थायी रूप से अक्षम हैं।',
    noSuperAdminBadge: 'कोई SUPER_ADMIN नहीं',
    noEditorBadge: 'कोई रनटाइम RBAC संपादक नहीं',
    activeContextsLabel: 'सक्रिय संदर्भ',
    capabilitiesLabel: 'अनुमत दायरे',
    prohibitedLabel: 'स्पष्ट रूप से अवरुद्ध',
    mfaRequiredLabel: 'MFA अनिवार्य',
    activeSessionsLabel: 'भूमिका के अनुसार सक्रिय सत्र',
    clientErrorsTitle: 'स्क्रब की गई क्लाइंट त्रुटि रिपोर्ट',
    emptyClientErrors: 'कोई क्लाइंट रनटाइम त्रुटि रिपोर्ट दर्ज नहीं है।',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'एक्सेस गवर्नेंस स्थिति लोड हो रही है…',
  },
};

function readServerErr(payload: unknown, status: number): { code: string; message: string } {
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    return {
      code: typeof rec.code === 'string' && rec.code ? rec.code : `HTTP_${status}`,
      message: typeof rec.error === 'string' && rec.error ? rec.error : `Request failed (${status})`,
    };
  }
  return { code: `HTTP_${status}`, message: `Request failed (${status})` };
}

export function AccessGovernancePanel({
  authToken,
  authUser,
  initialTab = 'rbac',
  onCurrentSessionRevoked,
}: AccessGovernancePanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;

  const [activeTab, setActiveTab] = useState<AccessGovernanceTabId>(initialTab);
  const [rbacData, setRbacData] = useState<z.infer<typeof rbacResponseSchema> | null>(null);
  const [sessionMetrics, setSessionMetrics] = useState<z.infer<typeof clientSessionMetricSchema>[]>([]);
  const [clientErrors, setClientErrors] = useState<z.infer<typeof clientErrorItemSchema>[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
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
        const sp = new URLSearchParams({ limit: '25' });
        if (opts.cursor) sp.set('cursor', opts.cursor);
        const url =
          activeTab === 'rbac'
            ? '/api/v1/governance-settings/rbac'
            : `/api/v1/governance-settings/clients?${sp.toString()}`;

        const res = await fetch(url, {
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

        if (activeTab === 'rbac') {
          const parsed = rbacResponseSchema.safeParse(payload);
          if (!parsed.success) {
            setErrorMsg('SCHEMA_ERROR: Invalid RBAC matrix payload');
            return;
          }
          setRbacData(parsed.data);
        } else {
          const parsed = clientsResponseSchema.safeParse(payload);
          if (!parsed.success) {
            setErrorMsg('SCHEMA_ERROR: Invalid clients hygiene payload');
            return;
          }
          setSessionMetrics(parsed.data.activeSessionsByRole);
          setClientErrors((prev) => (append ? [...prev, ...parsed.data.items] : parsed.data.items));
          setNextCursor(parsed.data.nextCursor);
        }
      } catch (err) {
        if (!mountedRef.current || controller.signal.aborted || seq !== reqSeqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach access governance service.');
      } finally {
        if (mountedRef.current && seq === reqSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [activeTab, isAdmin, onCurrentSessionRevoked]
  );

  useEffect(() => {
    if (!isAdmin) {
      setRbacData(null);
      setSessionMetrics([]);
      setClientErrors([]);
      setNextCursor(null);
      return;
    }
    void fetchTab({ append: false });
  }, [isAdmin, activeTab, fetchTab]);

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
      <SurfaceCard elevation={1} padding="md" className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Users className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[var(--ao-ink)]">{copy.title}</h2>
              <StatusPill tone="neutral" label={copy.noSuperAdminBadge} mono />
              <StatusPill tone="neutral" label={copy.noEditorBadge} mono />
            </div>
            <p className="text-xs text-[var(--ao-muted)]">{copy.subtitle}</p>
          </div>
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

        <SurfaceCard tone="soft" elevation={0} padding="sm" className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
          <span className="text-xs text-[var(--ao-ink-soft)]">{copy.readOnlyBanner}</span>
        </SurfaceCard>

        <div className="flex flex-wrap gap-2 border-t border-[var(--ao-border)] pt-3" role="tablist">
          {(
            [
              { id: 'rbac', label: copy.tabRbac, icon: Users },
              { id: 'clients', label: copy.tabClients, icon: MonitorSmartphone },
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

      {!loading && activeTab === 'rbac' && rbacData ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {rbacData.roles.map((r) => (
            <SurfaceCard key={r.role} elevation={1} padding="md" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill tone="petrol" label={r.role} mono />
                  {r.mfaRequired ? <StatusPill tone="success" label={copy.mfaRequiredLabel} mono /> : null}
                </div>
                <span className="text-xs font-medium text-[var(--ao-muted)] ao-tabular">
                  {copy.activeContextsLabel}: <strong className="text-[var(--ao-ink)]">{r.activeContextCount}</strong>
                </span>
              </div>
              <p className="text-xs text-[var(--ao-ink-soft)]">{r.summary}</p>
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[var(--ao-ink)]">{copy.capabilitiesLabel}</p>
                <div className="flex flex-wrap gap-1.5">
                  {r.capabilities.map((cap) => (
                    <StatusPill key={cap} tone="success" label={cap} mono />
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[var(--ao-ink)]">{copy.prohibitedLabel}</p>
                <div className="flex flex-wrap gap-1.5">
                  {r.prohibited.map((pro) => (
                    <StatusPill key={pro} tone="danger" label={pro} mono />
                  ))}
                </div>
              </div>
            </SurfaceCard>
          ))}
        </div>
      ) : null}

      {!loading && activeTab === 'clients' ? (
        <div className="space-y-3">
          <SurfaceCard elevation={1} padding="md" className="space-y-2">
            <h3 className="text-xs font-semibold text-[var(--ao-ink)]">{copy.activeSessionsLabel}</h3>
            <div className="flex flex-wrap gap-2">
              {sessionMetrics.length === 0 ? (
                <StatusPill tone="neutral" label="0 active sessions recorded" mono />
              ) : (
                sessionMetrics.map((m) => (
                  <StatusPill
                    key={m.roleCode}
                    tone="petrol"
                    label={`${m.roleCode}: ${m.activeSessions}`}
                    mono
                  />
                ))
              )}
            </div>
          </SurfaceCard>

          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.clientErrorsTitle}</h3>
          {clientErrors.length === 0 ? (
            <SurfaceCard elevation={0} padding="md">
              <p className="text-xs text-[var(--ao-muted)]">{copy.emptyClientErrors}</p>
            </SurfaceCard>
          ) : (
            clientErrors.map((err) => (
              <SurfaceCard key={err.id} elevation={1} padding="md" className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill tone="warn" label={err.errorCode} mono />
                    <span className="text-xs font-semibold text-[var(--ao-ink)] ao-tabular">{err.errorRef}</span>
                    <StatusPill tone="neutral" label={err.routeKey} mono />
                  </div>
                  <span className="text-xs text-[var(--ao-muted)] ao-tabular">
                    {err.userAgentFamily} · {new Date(err.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-xs text-[var(--ao-ink-soft)]">{err.scrubbedMessage}</p>
              </SurfaceCard>
            ))
          )}
          {nextCursor ? (
            <div className="flex justify-center pt-2">
              <Button
                variant="secondary"
                size="md"
                className="min-h-11"
                disabled={loadingMore}
                onClick={() => void fetchTab({ cursor: nextCursor, append: true })}
              >
                {copy.loadMoreBtn}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export default AccessGovernancePanel;
