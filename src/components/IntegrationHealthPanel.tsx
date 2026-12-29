/**
 * AtithiOps V15.08 — Integration Health, Webhooks, Messaging & Payout Telemetry Panel
 *
 * Security & UI Invariants:
 *   - Light Mode `--ao-*` CSS tokens ONLY (zero raw hexes, zero dark classes, zero banned utilities).
 *   - Honest configuration states (`NOT_CONFIGURED` / `CONFIGURED_UNVERIFIED` — never claims live handshake).
 *   - Zero secret values rendered or requested; Rs. 0 worker fee explicitly verified on payout trackers.
 *   - Zero fake fallback data; EN / TE / HI localized copy via `useI18n()`.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, AlertTriangle, CreditCard, MessageSquare, RefreshCw, ShieldAlert, Webhook } from 'lucide-react';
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

const configStatusSchema = z.enum(['NOT_CONFIGURED', 'CONFIGURED_UNVERIFIED']);

const healthIntegrationSchema = z.object({
  provider: nonEmptyStr,
  category: nonEmptyStr,
  status: configStatusSchema,
  configuredCount: safeNonNegInt,
  requiredCount: safeNonNegInt,
  checks: z.record(z.string(), z.boolean()),
  liveVerificationExecuted: z.literal(false),
});

const healthResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  db: z.object({
    status: nonEmptyStr,
    forceRlsEnforced: z.boolean(),
    restrictedRoleVerified: z.boolean(),
    webhookEventsCount: safeNonNegInt,
    outboxTotalCount: safeNonNegInt,
    payoutTrackersCount: safeNonNegInt,
    clientErrorsCount: safeNonNegInt,
  }),
  integrations: z.array(healthIntegrationSchema),
  rawSecretsExposed: z.literal(false),
  asOf: nonEmptyStr,
});

const webhookItemSchema = z.object({
  id: nonEmptyStr,
  provider: nonEmptyStr,
  accountHash: nonEmptyStr,
  eventKey: nonEmptyStr,
  eventType: nonEmptyStr,
  payloadSha256: nonEmptyStr,
  signatureVerified: z.boolean(),
  latestAttemptNo: safeNonNegInt,
  latestStatus: nonEmptyStr,
  latestReasonCode: z.nullable(z.string()),
  receivedAt: z.string(),
});

const webhooksResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  rawPayloadsStored: z.literal(false),
  items: z.array(webhookItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

const messagingItemSchema = z.object({
  id: nonEmptyStr,
  templateKey: nonEmptyStr,
  purpose: nonEmptyStr,
  locale: nonEmptyStr,
  status: nonEmptyStr,
  attempts: safeNonNegInt,
  maxAttempts: safeNonNegInt,
  createdAt: z.string(),
});

const messagingResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  summary: z.object({
    whatsappStatus: configStatusSchema,
    totalTemplates: safeNonNegInt,
    approvedTemplates: safeNonNegInt,
    pendingOutboxCount: safeNonNegInt,
    failedOutboxCount: safeNonNegInt,
  }),
  items: z.array(messagingItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

const paymentItemSchema = z.object({
  id: nonEmptyStr,
  workerId: nonEmptyStr,
  bankAccountMasked: nonEmptyStr,
  upiHandleMasked: z.nullable(z.string()),
  grossAmountPaise: safeNonNegInt,
  workerFeePaise: z.literal(0),
  status: nonEmptyStr,
  utrMasked: z.nullable(z.string()),
  createdAt: z.string(),
});

const paymentsResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  liveSettlementEnabled: z.boolean(),
  workerFeePaise: z.literal(0),
  razorpayStatus: configStatusSchema,
  razorpayXStatus: configStatusSchema,
  items: z.array(paymentItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export type IntegrationHealthTabId = 'health' | 'webhooks' | 'messaging' | 'payments';

export interface IntegrationHealthPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: IntegrationHealthTabId;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface HealthCopy {
  title: string;
  subtitle: string;
  adminOnlyTitle: string;
  adminOnlyBody: string;
  tabHealth: string;
  tabWebhooks: string;
  tabMessaging: string;
  tabPayments: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  honestNotice: string;
  notConfigured: string;
  configuredUnverified: string;
  dbRestrictedLabel: string;
  envPresentLabel: string;
  emptyWebhooks: string;
  emptyMessaging: string;
  emptyPayments: string;
  zeroFeeBadge: string;
  sandboxSettlementBadge: string;
}

const COPY: Record<SupportedLang, HealthCopy> = {
  en: {
    title: 'Integration Health & Connector Telemetry',
    subtitle: 'Honest env-flag readiness, metadata-only webhook delivery, messaging outbox, and sandbox payout trackers.',
    adminOnlyTitle: 'ADMIN Authorization Required',
    adminOnlyBody: 'Integration health, webhook receipts, and connector telemetry are restricted to ADMIN users.',
    tabHealth: 'Health Matrix',
    tabWebhooks: 'Webhooks',
    tabMessaging: 'Messaging',
    tabPayments: 'Payments',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading integration telemetry…',
    honestNotice: 'No live outbound provider ping executed. Status reflects env configuration presence only; secrets are never read or returned.',
    notConfigured: 'NOT_CONFIGURED',
    configuredUnverified: 'CONFIGURED_UNVERIFIED',
    dbRestrictedLabel: 'PG16 Restricted Role + FORCE RLS',
    envPresentLabel: 'Env Vars Present',
    emptyWebhooks: 'No sanitized webhook metadata events recorded.',
    emptyMessaging: 'No messaging outbox entries recorded.',
    emptyPayments: 'No worker payout tracker records available.',
    zeroFeeBadge: 'Rs. 0 Worker Fee',
    sandboxSettlementBadge: 'Sandbox Settlement Only',
  },
  te: {
    title: 'ఇంటిగ్రేషన్ హెల్త్ మరియు కనెక్టర్ టెలిమెట్రీ',
    subtitle: 'నిజమైన ఎన్విరాన్మెంట్ స్థితి, మెటాడేటా వెబ్‌హుక్‌లు, మెసేజింగ్ అవుట్‌బాక్స్ మరియు పేఅవుట్ ట్రాకర్లు.',
    adminOnlyTitle: 'ADMIN అనుమతి అవసరం',
    adminOnlyBody: 'కనెక్టర్ ఆరోగ్యం మరియు వెబ్‌హుక్ వివరాలు కేవలం ADMIN వినియోగదారులకు మాత్రమే అందుబాటులో ఉంటాయి.',
    tabHealth: 'ఆరోగ్య పట్టిక',
    tabWebhooks: 'వెబ్‌హుక్‌లు',
    tabMessaging: 'మెసేజింగ్',
    tabPayments: 'చెల్లింపులు',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'కనెక్టర్ వివరాలు లోడ్ అవుతున్నాయి…',
    honestNotice: 'లైవ్ ప్రొవైడర్ పింగ్ అమలు కాలేదు. స్థితి కేవలం కాన్ఫిగరేషన్ ఉనికిని మాత్రమే చూపుతుంది; రహస్య కీలు ఎప్పుడూ బహిర్గతం కావు.',
    notConfigured: 'NOT_CONFIGURED',
    configuredUnverified: 'CONFIGURED_UNVERIFIED',
    dbRestrictedLabel: 'PG16 పరిమిత రోల్ + FORCE RLS',
    envPresentLabel: 'ఎన్విరాన్మెంట్ వేరియబుల్స్',
    emptyWebhooks: 'వెబ్‌హుక్ మెటాడేటా సంఘటనలు లేవు.',
    emptyMessaging: 'మెసేజింగ్ అవుట్‌బాక్స్ నమోదులు లేవు.',
    emptyPayments: 'వర్కర్ పేఅవుట్ ట్రాకర్ రికార్డులు లేవు.',
    zeroFeeBadge: 'రూ. 0 వర్కర్ ఫీజు',
    sandboxSettlementBadge: 'శాండ్‌బాక్స్ సెటిల్‌మెంట్ మాత్రమే',
  },
  hi: {
    title: 'इंटीग्रेशन स्वास्थ्य एवं कनेक्टर टेलीमेट्री',
    subtitle: 'ईमानदार कॉन्फ़िगरेशन स्थिति, मेटाडेटा-आधारित वेबहुक, मैसेजिंग आउटबॉक्स और भुगतान ट्रैकर।',
    adminOnlyTitle: 'ADMIN अनुमति आवश्यक',
    adminOnlyBody: 'इंटीग्रेशन स्वास्थ्य और वेबहुक लॉग केवल ADMIN उपयोगकर्ताओं के लिए हैं।',
    tabHealth: 'स्वास्थ्य मैट्रिक्स',
    tabWebhooks: 'वेबहुक',
    tabMessaging: 'मैसेजिंग',
    tabPayments: 'भुगतान',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'कनेक्टर टेलीमेट्री लोड हो रही है…',
    honestNotice: 'कोई लाइव बाहरी पिंग निष्पादित नहीं किया गया है। स्थिति केवल env कुंजी की उपस्थिति दर्शाती है; कोई सीक्रेट मान प्रदर्शित नहीं होता।',
    notConfigured: 'NOT_CONFIGURED',
    configuredUnverified: 'CONFIGURED_UNVERIFIED',
    dbRestrictedLabel: 'PG16 सीमित भूमिका + FORCE RLS',
    envPresentLabel: 'पर्यावरण कुंजियाँ उपलब्ध',
    emptyWebhooks: 'कोई वेबहुक मेटाडेटा घटना दर्ज नहीं है।',
    emptyMessaging: 'कोई मैसेजिंग आउटबॉक्स प्रविष्टि नहीं है।',
    emptyPayments: 'कोई भुगतान ट्रैकर रिकॉर्ड उपलब्ध नहीं है।',
    zeroFeeBadge: '₹0 वर्कर शुल्क',
    sandboxSettlementBadge: 'केवल सैंडबॉक्स सेटलमेंट',
  },
};

function configTone(status: 'NOT_CONFIGURED' | 'CONFIGURED_UNVERIFIED'): StatusPillTone {
  return status === 'CONFIGURED_UNVERIFIED' ? 'warn' : 'neutral';
}

function maskHash(raw: string): string {
  const s = raw.trim();
  return s.length > 12 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s || '••••';
}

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

export function IntegrationHealthPanel({
  authToken,
  authUser,
  initialTab = 'health',
  onCurrentSessionRevoked,
}: IntegrationHealthPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;

  const [activeTab, setActiveTab] = useState<IntegrationHealthTabId>(initialTab);
  const [healthData, setHealthData] = useState<z.infer<typeof healthResponseSchema> | null>(null);
  const [webhooks, setWebhooks] = useState<z.infer<typeof webhookItemSchema>[]>([]);
  const [webhooksCursor, setWebhooksCursor] = useState<string | null>(null);
  const [messagingData, setMessagingData] = useState<z.infer<typeof messagingResponseSchema> | null>(null);
  const [messagingItems, setMessagingItems] = useState<z.infer<typeof messagingItemSchema>[]>([]);
  const [messagingCursor, setMessagingCursor] = useState<string | null>(null);
  const [paymentsData, setPaymentsData] = useState<z.infer<typeof paymentsResponseSchema> | null>(null);
  const [paymentItems, setPaymentItems] = useState<z.infer<typeof paymentItemSchema>[]>([]);
  const [paymentsCursor, setPaymentsCursor] = useState<string | null>(null);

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
          activeTab === 'health'
            ? '/api/v1/governance-settings/health'
            : activeTab === 'webhooks'
              ? `/api/v1/governance-settings/webhooks?${sp.toString()}`
              : activeTab === 'messaging'
                ? `/api/v1/governance-settings/messaging?${sp.toString()}`
                : `/api/v1/governance-settings/payments?${sp.toString()}`;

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

        if (activeTab === 'health') {
          const parsed = healthResponseSchema.safeParse(payload);
          if (!parsed.success) {
            setErrorMsg('SCHEMA_ERROR: Invalid health response');
            return;
          }
          setHealthData(parsed.data);
        } else if (activeTab === 'webhooks') {
          const parsed = webhooksResponseSchema.safeParse(payload);
          if (!parsed.success) {
            setErrorMsg('SCHEMA_ERROR: Invalid webhooks response');
            return;
          }
          setWebhooks((prev) => (append ? [...prev, ...parsed.data.items] : parsed.data.items));
          setWebhooksCursor(parsed.data.nextCursor);
        } else if (activeTab === 'messaging') {
          const parsed = messagingResponseSchema.safeParse(payload);
          if (!parsed.success) {
            setErrorMsg('SCHEMA_ERROR: Invalid messaging response');
            return;
          }
          setMessagingData(parsed.data);
          setMessagingItems((prev) => (append ? [...prev, ...parsed.data.items] : parsed.data.items));
          setMessagingCursor(parsed.data.nextCursor);
        } else {
          const parsed = paymentsResponseSchema.safeParse(payload);
          if (!parsed.success) {
            setErrorMsg('SCHEMA_ERROR: Invalid payments response');
            return;
          }
          setPaymentsData(parsed.data);
          setPaymentItems((prev) => (append ? [...prev, ...parsed.data.items] : parsed.data.items));
          setPaymentsCursor(parsed.data.nextCursor);
        }
      } catch (err) {
        if (!mountedRef.current || controller.signal.aborted || seq !== reqSeqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach integration health service.');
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
    if (!isAdmin) return;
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
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Activity className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[var(--ao-ink)]">{copy.title}</h2>
              <StatusPill tone="petrol" label={copy.zeroFeeBadge} />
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

        <div className="flex flex-wrap gap-2 border-t border-[var(--ao-border)] pt-3" role="tablist">
          {(
            [
              { id: 'health', label: copy.tabHealth, icon: Activity },
              { id: 'webhooks', label: copy.tabWebhooks, icon: Webhook },
              { id: 'messaging', label: copy.tabMessaging, icon: MessageSquare },
              { id: 'payments', label: copy.tabPayments, icon: CreditCard },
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

      {!loading && activeTab === 'health' && healthData ? (
        <div className="space-y-3">
          <SurfaceCard tone="petrol-tint" elevation={0} padding="sm">
            <p className="text-xs text-[var(--ao-ink-soft)]">{copy.honestNotice}</p>
          </SurfaceCard>

          <SurfaceCard elevation={1} padding="md" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--ao-ink)]">{copy.dbRestrictedLabel}</span>
              <StatusPill tone="success" label={healthData.db.status} mono />
            </div>
            <div className="flex flex-wrap gap-2 text-xs text-[var(--ao-muted)] ao-tabular">
              <span>Webhooks: {healthData.db.webhookEventsCount}</span>
              <span>Outbox: {healthData.db.outboxTotalCount}</span>
              <span>Payouts: {healthData.db.payoutTrackersCount}</span>
              <span>Client Errors: {healthData.db.clientErrorsCount}</span>
            </div>
          </SurfaceCard>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {healthData.integrations.map((item) => (
              <SurfaceCard key={item.provider} elevation={1} padding="md" className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-[var(--ao-ink)]">{item.provider}</h3>
                    <p className="text-xs text-[var(--ao-muted)]">{item.category}</p>
                  </div>
                  <StatusPill
                    tone={configTone(item.status)}
                    label={item.status === 'CONFIGURED_UNVERIFIED' ? copy.configuredUnverified : copy.notConfigured}
                    mono
                  />
                </div>
                <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                  {copy.envPresentLabel}: {item.configuredCount} / {item.requiredCount}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(item.checks).map(([envName, present]) => (
                    <StatusPill
                      key={envName}
                      tone={present ? 'petrol' : 'neutral'}
                      label={`${envName}: ${present ? 'SET' : 'UNSET'}`}
                      mono
                    />
                  ))}
                </div>
              </SurfaceCard>
            ))}
          </div>
        </div>
      ) : null}

      {!loading && activeTab === 'webhooks' ? (
        webhooks.length === 0 ? (
          <SurfaceCard elevation={0} padding="md">
            <p className="text-xs text-[var(--ao-muted)]">{copy.emptyWebhooks}</p>
          </SurfaceCard>
        ) : (
          <div className="space-y-3">
            {webhooks.map((w) => (
              <SurfaceCard key={w.id} elevation={1} padding="md" className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill tone="petrol" label={w.provider} mono />
                    <StatusPill
                      tone={w.latestStatus === 'PROCESSED' ? 'success' : w.latestStatus === 'DEAD_LETTER' ? 'danger' : 'warn'}
                      label={w.latestStatus}
                      mono
                    />
                    <span className="text-xs font-semibold text-[var(--ao-ink)]">{w.eventType}</span>
                  </div>
                  <span className="text-xs text-[var(--ao-muted)] ao-tabular">
                    {new Date(w.receivedAt).toLocaleString()}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <MaskedIdentifierChip label="Key" maskedValue={maskHash(w.eventKey)} />
                  <MaskedIdentifierChip label="SHA-256" maskedValue={maskHash(w.payloadSha256)} />
                  <StatusPill
                    tone={w.signatureVerified ? 'success' : 'danger'}
                    label={w.signatureVerified ? 'SIG_VERIFIED' : 'SIG_UNVERIFIED'}
                    mono
                  />
                </div>
              </SurfaceCard>
            ))}
            {webhooksCursor ? (
              <div className="flex justify-center pt-2">
                <Button
                  variant="secondary"
                  size="md"
                  className="min-h-11"
                  disabled={loadingMore}
                  onClick={() => void fetchTab({ cursor: webhooksCursor, append: true })}
                >
                  {copy.loadMoreBtn}
                </Button>
              </div>
            ) : null}
          </div>
        )
      ) : null}

      {!loading && activeTab === 'messaging' && messagingData ? (
        <div className="space-y-3">
          <SurfaceCard elevation={1} padding="md" className="flex flex-wrap items-center gap-2">
            <StatusPill
              tone={configTone(messagingData.summary.whatsappStatus)}
              label={`WHATSAPP: ${messagingData.summary.whatsappStatus}`}
              mono
            />
            <StatusPill
              tone="petrol"
              label={`Templates: ${messagingData.summary.approvedTemplates}/${messagingData.summary.totalTemplates}`}
              mono
            />
            <StatusPill tone="neutral" label={`Pending: ${messagingData.summary.pendingOutboxCount}`} mono />
            <StatusPill
              tone={messagingData.summary.failedOutboxCount > 0 ? 'danger' : 'success'}
              label={`Failed: ${messagingData.summary.failedOutboxCount}`}
              mono
            />
          </SurfaceCard>
          {messagingItems.length === 0 ? (
            <SurfaceCard elevation={0} padding="md">
              <p className="text-xs text-[var(--ao-muted)]">{copy.emptyMessaging}</p>
            </SurfaceCard>
          ) : (
            messagingItems.map((m) => (
              <SurfaceCard key={m.id} elevation={1} padding="md" className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill tone="petrol" label={m.locale.toUpperCase()} mono />
                  <span className="text-xs font-semibold text-[var(--ao-ink)]">{m.templateKey}</span>
                  <span className="text-xs text-[var(--ao-muted)]">{m.purpose}</span>
                </div>
                <div className="flex items-center gap-2">
                  <StatusPill tone={m.status === 'SENT' ? 'success' : m.status === 'DEAD_LETTER' ? 'danger' : 'warn'} label={m.status} mono />
                  <span className="text-xs text-[var(--ao-muted)] ao-tabular">
                    {m.attempts}/{m.maxAttempts}
                  </span>
                </div>
              </SurfaceCard>
            ))
          )}
          {messagingCursor ? (
            <div className="flex justify-center pt-2">
              <Button
                variant="secondary"
                size="md"
                className="min-h-11"
                disabled={loadingMore}
                onClick={() => void fetchTab({ cursor: messagingCursor, append: true })}
              >
                {copy.loadMoreBtn}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {!loading && activeTab === 'payments' && paymentsData ? (
        <div className="space-y-3">
          <SurfaceCard elevation={1} padding="md" className="flex flex-wrap items-center gap-2">
            <StatusPill tone={configTone(paymentsData.razorpayStatus)} label={`RAZORPAY: ${paymentsData.razorpayStatus}`} mono />
            <StatusPill tone={configTone(paymentsData.razorpayXStatus)} label={`RAZORPAYX: ${paymentsData.razorpayXStatus}`} mono />
            <StatusPill tone="success" label={copy.zeroFeeBadge} mono />
            <StatusPill tone="neutral" label={copy.sandboxSettlementBadge} mono />
          </SurfaceCard>
          {paymentItems.length === 0 ? (
            <SurfaceCard elevation={0} padding="md">
              <p className="text-xs text-[var(--ao-muted)]">{copy.emptyPayments}</p>
            </SurfaceCard>
          ) : (
            paymentItems.map((p) => (
              <SurfaceCard key={p.id} elevation={1} padding="md" className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <MaskedIdentifierChip label="Acct" maskedValue={p.bankAccountMasked} />
                  {p.utrMasked ? <MaskedIdentifierChip label="UTR" maskedValue={p.utrMasked} /> : null}
                  <StatusPill tone={p.status === 'PAID' ? 'success' : p.status === 'FAILED' ? 'danger' : 'petrol'} label={p.status} mono />
                </div>
                <span className="text-xs font-semibold text-[var(--ao-ink)] ao-tabular">
                  {(p.grossAmountPaise / 100).toFixed(2)} INR · Fee: 0
                </span>
              </SurfaceCard>
            ))
          )}
          {paymentsCursor ? (
            <div className="flex justify-center pt-2">
              <Button
                variant="secondary"
                size="md"
                className="min-h-11"
                disabled={loadingMore}
                onClick={() => void fetchTab({ cursor: paymentsCursor, append: true })}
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

export default IntegrationHealthPanel;
