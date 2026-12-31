/**
 * AtithiOps V15.10 — Wave V4-09C/D-BATCH3: Worker Trust, Rights & Support Panel (EN / తె / हि)
 * Covers 4 destinations:
 *   - worker.trust.badges    (Verified Badges)
 *   - worker.trust.conduct   (Rights & Conduct)
 *   - worker.trust.support   (Help & Escalation)
 *   - worker.appeals.rights  (Fairness Policy)
 */
import React, { useCallback, useEffect, useId, useState } from 'react';
import { Award, HeartHandshake, MessageSquare, RefreshCw, ShieldCheck } from 'lucide-react';
import { useI18n, type SupportedLang } from '../i18n';
import { buildCookieRequestHeaders, type ClientSessionUser } from '../domain/productApiClient';
import {
  assertZeroWorkerFeePayload,
  buildSafeAuthHeaders,
  classifyAgencyWorkerApiFailure,
  deriveDeterministicTicketRef,
  deriveStableMutationKey,
  validateSafeWorkerFreeText,
} from '../domain/v4AgencyWorkerGuards';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';

export type WorkerTrustOpsSection = 'badges' | 'conduct' | 'support' | 'appeals.rights';

export interface V4WorkerTrustOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialSection?: WorkerTrustOpsSection;
}

interface QualificationItem {
  id: string;
  recordKind: string;
  code: string;
  locale: string;
  status: string;
  milestoneCount: number;
  createdAt: string;
}

interface SupportTicketItem {
  id: string;
  ticketRef: string;
  category: string;
  eventKind: string;
  safeSummary: string;
  feePaise: number;
  createdAt: string;
}

const SECTIONS: readonly WorkerTrustOpsSection[] = [
  'badges',
  'conduct',
  'support',
  'appeals.rights',
];

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    zeroFeeBadge: string;
    unauthMsg: string;
    dbUnavailable: string;
    refreshBtn: string;
    tabs: Record<WorkerTrustOpsSection, string>;
    badgesTitle: string;
    badgesDesc: string;
    noBadges: string;
    conductTitle: string;
    conductRules: readonly string[];
    conductAckBtn: string;
    supportTitle: string;
    supportDesc: string;
    supportLabel: string;
    supportBtn: string;
    noTickets: string;
    rightsTitle: string;
    rightsPoints: readonly string[];
    rightsAckBtn: string;
  }
> = {
  en: {
    title: 'Trust, Conduct & Fairness Rights',
    subtitle: 'Verified skill badges, safe-work rules, ₹0 support escalation desk, and worker fairness rights.',
    zeroFeeBadge: '₹0 Worker Fee · No Wallet · Direct Bank DBT',
    unauthMsg: 'Sign in with a verified WORKER session to inspect badges and raise support tickets.',
    dbUnavailable: 'PostgreSQL persistence unavailable (503 DB_UNAVAILABLE). No unverified claim shown.',
    refreshBtn: 'Refresh',
    tabs: {
      badges: 'Verified Badges',
      conduct: 'Rights & Conduct',
      support: 'Help & Escalation',
      'appeals.rights': 'Fairness Policy',
    },
    badgesTitle: 'Admin-Verified Role Skill Badges',
    badgesDesc: 'Badges are granted strictly by verified shift completion and ADMIN oversight.',
    noBadges: 'No verified milestone records stored yet.',
    conductTitle: 'Worker Rights & Safe Conduct Charter',
    conductRules: [
      '₹0 platform fees on every shift, appeal, and support request forever.',
      'No worker wallet or credit locks — compensation routes via direct bank DBT.',
      'Right to safe working conditions, clean drinking water, scheduled rest breaks, and zero harassment.',
    ],
    conductAckBtn: 'Acknowledge Conduct Charter',
    supportTitle: 'Worker Support & Escalation Desk',
    supportDesc: 'Log safe, zero-fee support tickets tracked cleanly in PG16.',
    supportLabel: 'Support Summary (3–280 safe characters, zero PII)',
    supportBtn: 'Open ₹0 Support Ticket',
    noTickets: 'No support tickets opened yet.',
    rightsTitle: 'Worker Fairness Appeals Policy',
    rightsPoints: [
      'Submit attendance or no-show flag appeals at ₹0 fee with zero retaliation.',
      'Every terminal admin appeal ruling enforces Maker != Checker + MFA step-up audit.',
      'Masked evidence notes never expose Aadhaar, PAN, personal phone numbers, or GPS coordinates.',
    ],
    rightsAckBtn: 'Acknowledge Fairness Policy',
  },
  te: {
    title: 'విశ్వాసం, ప్రవర్తన & న్యాయ హక్కులు',
    subtitle: 'ధృవీకరించబడిన నైపుణ్య బ్యాడ్జీలు, హక్కులు, ₹0 సహాయ డెస్క్ మరియు న్యాయ విధానం.',
    zeroFeeBadge: '₹0 కార్మిక రుసుము · వాలెట్ లేదు · నేరుగా బ్యాంక్ DBT',
    unauthMsg: 'బ్యాడ్జీలు మరియు సహాయ టికెట్ల కోసం WORKER ఖాతాతో సైన్ ఇన్ చేయండి.',
    dbUnavailable: 'PostgreSQL డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    refreshBtn: 'రిఫ్రెష్',
    tabs: {
      badges: 'ధృవీకరించబడిన బ్యాడ్జీలు',
      conduct: 'హక్కులు & ప్రవర్తన',
      support: 'సహాయం & ఎస్కలేషన్',
      'appeals.rights': 'న్యాయ విధానం',
    },
    badgesTitle: 'నైపుణ్య మరియు మైలురాయి బ్యాడ్జీలు',
    badgesDesc: 'బ్యాడ్జీలు కేవలం ADMIN ధృవీకరణ ద్వారా మాత్రమే జారీ చేయబడతాయి.',
    noBadges: 'ఇంకా ధృవీకరించబడిన బ్యాడ్జీలు లేవు.',
    conductTitle: 'కార్మిక హక్కులు & సురక్షిత పని చార్టర్',
    conductRules: [
      'ప్రతి షిఫ్ట్ మరియు అప్పీల్‌కు ఎప్పటికీ ₹0 ప్లాట్‌ఫారమ్ రుసుము.',
      'వాలెట్ నిల్వలు లేవు — నేరుగా బ్యాంక్ DBT ద్వారా చెల్లింపు.',
      'గౌరవప్రదమైన మరియు సురక్షితమైన పని పరిస్థితులు మీ హక్కు.',
    ],
    conductAckBtn: 'ప్రవర్తన చార్టర్‌ను అంగీకరించండి',
    supportTitle: 'కార్మిక సహాయ & ఎస్కలేషన్ డెస్క్',
    supportDesc: '₹0 రుసుముతో సురక్షిత సహాయ టికెట్‌ను నమోదు చేయండి.',
    supportLabel: 'సహాయ సారాంశం (PII వద్దు)',
    supportBtn: '₹0 సహాయ టికెట్ తెరవండి',
    noTickets: 'ఇంకా సహాయ టికెట్లు లేవు.',
    rightsTitle: 'కార్మిక న్యాయ అప్పీల్ విధానం',
    rightsPoints: [
      'హాజరు లేదా రేటింగ్ వివాదాలపై ₹0 రుసుముతో అప్పీల్ చేయవచ్చు.',
      'అన్ని తుది నిర్ణయాలకు Maker != Checker మరియు MFA ఆడిట్ వర్తిస్తుంది.',
      'ఆధార్, పాన్, ఫోన్ లేదా GPS వివరాలు సేకరించబడవు.',
    ],
    rightsAckBtn: 'న్యాయ విధానాన్ని అంగీకరించండి',
  },
  hi: {
    title: 'विश्वास, आचरण और निष्पक्षता अधिकार',
    subtitle: 'सत्यापित कौशल बैज, कार्य अधिकार, ₹0 सहायता डेस्क और निष्पक्षता नीति।',
    zeroFeeBadge: '₹0 वर्कर शुल्क · कोई वॉलेट नहीं · सीधा बैंक DBT',
    unauthMsg: 'बैज देखने और सहायता टिकट खोलने के लिए WORKER खाते से साइन इन करें।',
    dbUnavailable: 'PostgreSQL डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    refreshBtn: 'रीफ्रेश',
    tabs: {
      badges: 'सत्यापित बैज',
      conduct: 'अधिकार और आचरण',
      support: 'सहायता डेस्क',
      'appeals.rights': 'निष्पक्षता नीति',
    },
    badgesTitle: 'सत्यापित भूमिका कौशल बैज',
    badgesDesc: 'कौशल बैज केवल ADMIN सत्यापन के बाद ही जारी किए जाते हैं।',
    noBadges: 'अभी तक कोई सत्यापित बैज रिकॉर्ड नहीं है।',
    conductTitle: 'वर्कर अधिकार और सुरक्षित कार्य चार्टर',
    conductRules: [
      'हर शिफ्ट, अपील और सहायता टिकट पर हमेशा ₹0 वर्कर शुल्क।',
      'कोई वर्कर वॉलेट नहीं — भुगतान सीधे बैंक DBT से होता है।',
      'सम्मानजनक और सुरक्षित कार्य वातावरण आपका अधिकार है।',
    ],
    conductAckBtn: 'आचरण चार्टर स्वीकार करें',
    supportTitle: 'वर्कर सहायता और एस्केलेशन डेस्क',
    supportDesc: '₹0 शुल्क पर सुरक्षित सहायता टिकट दर्ज करें।',
    supportLabel: 'सहायता विवरण (3–280 अक्षर, बिना PII)',
    supportBtn: '₹0 सहायता टिकट खोलें',
    noTickets: 'अभी तक कोई सहायता टिकट नहीं है।',
    rightsTitle: 'वर्कर निष्पक्षता अपील नीति',
    rightsPoints: [
      'हाजिरी या नो-शो फ्लैग पर ₹0 शुल्क में अपील करें।',
      'सभी अंतिम निर्णयों पर Maker != Checker और MFA लागू होता है।',
      'कोई आधार, पैन, निजी फोन या सटीक GPS एकत्र नहीं होता।',
    ],
    rightsAckBtn: 'निष्पक्षता नीति स्वीकार करें',
  },
};

export function V4WorkerTrustOpsPanel({
  authToken,
  authUser,
  initialSection = 'badges',
}: V4WorkerTrustOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const uid = useId();
  const [section, setSection] = useState<WorkerTrustOpsSection>(initialSection);
  const [quals, setQuals] = useState<QualificationItem[]>([]);
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [qualAttempt, setQualAttempt] = useState(1);
  const [ticketAttempt, setTicketAttempt] = useState(1);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [supportSummary, setSupportSummary] = useState('Requesting clarification on completed shift reporting verification.');

  const isAuthorized = Boolean(authUser && (authUser.role === 'WORKER' || authUser.role === 'ADMIN'));

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const buildHeaders = useCallback(
    (method: 'GET' | 'POST') => buildSafeAuthHeaders(method, authToken, buildCookieRequestHeaders),
    [authToken]
  );

  const loadData = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [qRes, tRes] = await Promise.all([
        fetch('/api/v1/final-ops/worker/qualifications?limit=25', {
          method: 'GET',
          credentials: 'include',
          headers: buildHeaders('GET'),
        }),
        fetch('/api/v1/final-ops/worker/support-tickets?limit=25', {
          method: 'GET',
          credentials: 'include',
          headers: buildHeaders('GET'),
        }),
      ]);
      const qJson = (await qRes.json().catch(() => null)) as { ok?: boolean; items?: QualificationItem[]; code?: string; error?: string } | null;
      const tJson = (await tRes.json().catch(() => null)) as { ok?: boolean; items?: SupportTicketItem[]; code?: string; error?: string } | null;
      if (!qRes.ok || !qJson?.ok) {
        setQuals([]);
        setErrorMsg(
          classifyAgencyWorkerApiFailure(qRes.status, qJson, copy.dbUnavailable, 'Unable to load qualifications')
        );
      } else {
        setQuals(Array.isArray(qJson.items) ? qJson.items : []);
      }
      if (!tRes.ok || !tJson?.ok) {
        setTickets([]);
        if (qRes.ok && qJson?.ok) {
          setErrorMsg(
            classifyAgencyWorkerApiFailure(tRes.status, tJson, copy.dbUnavailable, 'Unable to load tickets')
          );
        }
      } else {
        setTickets(Array.isArray(tJson.items) ? tJson.items : []);
      }
    } catch (err) {
      setQuals([]);
      setTickets([]);
      setErrorMsg(err instanceof Error && err.message ? err.message : copy.dbUnavailable);
    } finally {
      setLoading(false);
    }
  }, [buildHeaders, copy.dbUnavailable, isAuthorized]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const acknowledgeQual = async (recordKind: 'CONDUCT_CHARTER_ACK' | 'RIGHTS_ACK', code: string) => {
    if (!isAuthorized || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const bodyPayload = {
        recordKind,
        code,
        locale: lang,
        status: 'ACKNOWLEDGED',
        idempotencyKey: deriveStableMutationKey(
          'trust-qual',
          [recordKind, code, lang],
          qualAttempt
        ),
      };
      assertZeroWorkerFeePayload(bodyPayload, authUser?.role);
      const res = await fetch('/api/v1/final-ops/worker/qualifications', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders('POST'),
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; item?: QualificationItem; code?: string; error?: string }
        | null;
      if (!res.ok || !data?.ok || !data.item) {
        setErrorMsg(
          classifyAgencyWorkerApiFailure(res.status, data, copy.dbUnavailable, 'Action failed')
        );
        return;
      }
      setQualAttempt((prev) => prev + 1);
      setNoticeMsg(`${data.item.recordKind}: ${data.item.status}`);
      setQuals((prev) => [data.item!, ...prev].slice(0, 25));
    } catch (err) {
      setErrorMsg(err instanceof Error && err.message ? err.message : 'Network error submitting acknowledgement.');
    } finally {
      setBusy(false);
    }
  };

  const openTicket = async () => {
    if (!isAuthorized || busy) return;
    const safeCheck = validateSafeWorkerFreeText(supportSummary, { minLen: 3, maxLen: 280 });
    if (!safeCheck.ok) {
      setErrorMsg(safeCheck.message);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const ticketRef = deriveDeterministicTicketRef('TRUST', safeCheck.text, ticketAttempt);
      const bodyPayload = {
        ticketRef,
        category: 'TRUST_ESCALATION',
        eventKind: 'OPENED',
        safeSummary: safeCheck.text,
        feePaise: 0,
        idempotencyKey: deriveStableMutationKey('trust-sup', [safeCheck.text], ticketAttempt),
      };
      assertZeroWorkerFeePayload(bodyPayload, authUser?.role);
      const res = await fetch('/api/v1/final-ops/worker/support-tickets', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders('POST'),
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; item?: SupportTicketItem; code?: string; error?: string }
        | null;
      if (!res.ok || !data?.ok || !data.item) {
        setErrorMsg(
          classifyAgencyWorkerApiFailure(res.status, data, copy.dbUnavailable, 'Ticket creation failed')
        );
        return;
      }
      setTicketAttempt((prev) => prev + 1);
      setNoticeMsg(`${data.item.ticketRef} (₹0)`);
      setTickets((prev) => [data.item!, ...prev].slice(0, 25));
    } catch (err) {
      setErrorMsg(err instanceof Error && err.message ? err.message : 'Network error opening support ticket.');
    } finally {
      setBusy(false);
    }
  };

  if (!isAuthorized) {
    return (
      <SurfaceCard elevation={1} padding="md" data-testid="v4-worker-trust-ops-unauth">
        <p className="text-sm text-[var(--ao-muted)]">{copy.unauthMsg}</p>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-4 min-w-0" data-testid="v4-worker-trust-ops-panel">
      <SurfaceCard elevation={1} padding="md" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">{copy.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ZeroFeeTrustShield compact label={copy.zeroFeeBadge} />
            <Button
              type="button"
              variant="secondary"
              disabled={loading}
              onClick={() => void loadData()}
              leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />}
              className="min-h-11 text-xs"
            >
              {copy.refreshBtn}
            </Button>
          </div>
        </div>

        <div role="tablist" aria-label={copy.title} className="flex flex-wrap gap-2 border-t border-[var(--ao-border)] pt-3">
          {SECTIONS.map((sec) => {
            const active = section === sec;
            return (
              <button
                key={sec}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`trust-ops-tab-${sec}`}
                onClick={() => setSection(sec)}
                className={`ao-focus min-h-11 px-3 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border ${
                  active
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)]'
                }`}
              >
                {copy.tabs[sec]}
              </button>
            );
          })}
        </div>
      </SurfaceCard>

      {errorMsg && (
        <div role="alert" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-4 py-3 text-xs text-[var(--ao-danger-fg)]">
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div role="status" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-4 py-3 text-xs text-[var(--ao-success-fg)]">
          {noticeMsg}
        </div>
      )}

      {section === 'badges' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-2" data-testid="trust-section-badges">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.badgesTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.badgesDesc}</p>
          {quals.length === 0 ? (
            <p className="text-xs text-[var(--ao-muted)]">{copy.noBadges}</p>
          ) : (
            <ul className="divide-y divide-[var(--ao-border)]">
              {quals.map((q) => (
                <li key={q.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-[var(--ao-ink)]">{q.code}</span>
                  <StatusPill tone="neutral" label={q.status} mono showDot={false} />
                </li>
              ))}
            </ul>
          )}
        </SurfaceCard>
      )}

      {section === 'conduct' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="trust-section-conduct">
          <div className="flex items-center gap-2">
            <HeartHandshake className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.conductTitle}</h3>
          </div>
          <ul className="list-disc pl-5 space-y-1 text-xs text-[var(--ao-ink-soft)]">
            {copy.conductRules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => void acknowledgeQual('CONDUCT_CHARTER_ACK', 'CONDUCT_V1')}
            className="min-h-11 text-xs"
          >
            {copy.conductAckBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'support' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="trust-section-support">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.supportTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.supportDesc}</p>
          <div className="space-y-1">
            <label htmlFor={`${uid}-sup`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {copy.supportLabel}
            </label>
            <input
              id={`${uid}-sup`}
              type="text"
              value={supportSummary}
              onChange={(e) => setSupportSummary(e.target.value)}
              className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
            />
          </div>
          <Button type="button" variant="primary" disabled={busy} onClick={() => void openTicket()} className="min-h-11 text-xs">
            {copy.supportBtn}
          </Button>
          {tickets.length === 0 ? (
            <p className="text-xs text-[var(--ao-muted)]">{copy.noTickets}</p>
          ) : (
            <ul className="divide-y divide-[var(--ao-border)]">
              {tickets.map((t) => (
                <li key={t.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-[var(--ao-ink)]">{t.ticketRef} · {t.safeSummary}</span>
                  <StatusPill tone="success" label="₹0 Fee" mono showDot={false} />
                </li>
              ))}
            </ul>
          )}
        </SurfaceCard>
      )}

      {section === 'appeals.rights' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="trust-section-appeals-rights">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.rightsTitle}</h3>
          <ul className="list-disc pl-5 space-y-1 text-xs text-[var(--ao-ink-soft)]">
            {copy.rightsPoints.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => void acknowledgeQual('RIGHTS_ACK', 'FAIRNESS_POLICY_V1')}
            className="min-h-11 text-xs"
          >
            {copy.rightsAckBtn}
          </Button>
        </SurfaceCard>
      )}
    </div>
  );
}

export default V4WorkerTrustOpsPanel;
