/**
 * AtithiOps V15.08 — V4-09A-ISOLATED: Worker Pay Statements & Rs.0 Fee Guarantee Panel
 * Covers: `worker.earnings.statements`, `worker.earnings.overtime`,
 *         `worker.earnings.zero-fee`, `worker.earnings.history`.
 *
 * Security & Economic Invariants:
 *   - Light Mode `--ao-*` tokens ONLY; zero raw hexes, zero dark classes, zero banned utilities.
 *   - Zero browser web-storage; React state only.
 *   - Strictly Rs. 0 worker platform fee forever (`workerFeePaise = '0'`), Direct Bank DBT ONLY.
 *   - ZERO worker wallet balances, ZERO wallet top-ups/withdrawals, ZERO fake masked defaults.
 *   - EN / TE / HI localized copy via `useI18n()`.
 */
import { useFeatureText, useFeatureCopy } from '../i18n/useFeatureText';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Calendar, Clock, Receipt, RefreshCw, ShieldCheck } from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, MaskedIdentifierChip, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';

const nonEmptyStr = z.string().check(z.minLength(1));
const bigintPaiseStr = z.string().check(z.regex(/^[0-9]+$/));

const workerStatementSchema = z.object({
  id: nonEmptyStr,
  workerId: nonEmptyStr,
  bookingId: z.nullable(nonEmptyStr),
  fyCode: nonEmptyStr,
  periodMonth: nonEmptyStr,
  basePayPaise: bigintPaiseStr,
  overtimePaise: bigintPaiseStr,
  bonusPaise: bigintPaiseStr,
  workerFeePaise: z.literal('0'),
  grossPayablePaise: bigintPaiseStr,
  netDbtPaise: bigintPaiseStr,
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  approvedOvertimeMinutes: z.number(),
  bankRefMasked: z.nullable(z.string()),
  createdAt: nonEmptyStr,
});

const monthlySummarySchema = z.object({
  periodMonth: nonEmptyStr,
  shiftCount: z.number(),
  grossPayablePaise: bigintPaiseStr,
  overtimePaise: bigintPaiseStr,
  workerFeePaise: z.literal('0'),
});

const workerStatementsResponseSchema = z.object({
  ok: z.literal(true),
  workerFeePaise: z.literal('0'),
  zeroWorkerFee: z.literal(true),
  walletSupported: z.literal(false),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  items: z.array(workerStatementSchema),
  monthlySummary: z.array(monthlySummarySchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export type WorkerPayStatementsTab = 'statements' | 'overtime' | 'zero-fee' | 'history';

export interface WorkerPayStatementsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: WorkerPayStatementsTab;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface WorkerCopy {
  title: string;
  subtitle: string;
  zeroFeeLabel: string;
  authTitle: string;
  authBody: string;
  tabStatements: string;
  tabOvertime: string;
  tabZeroFee: string;
  tabHistory: string;
  refreshBtn: string;
  loadingLabel: string;
  emptyStatements: string;
  emptyOvertime: string;
  guaranteeHeadline: string;
  guaranteeBody: string;
}

const COPY: Record<SupportedLang, WorkerCopy> = {
  en: {
    title: 'Worker Shift Statements & ₹0 Fee Direct Bank DBT',
    subtitle: 'Transparent shift-by-shift earnings, approved overtime minutes, and direct bank DBT settlement with ₹0 worker fee forever.',
    zeroFeeLabel: '₹0 Worker Fee Forever · Direct Bank DBT',
    authTitle: 'WORKER or ADMIN Access Required',
    authBody: 'Worker pay statements are strictly scoped to the verified worker own-profile or ADMIN review.',
    tabStatements: 'Shift Statements',
    tabOvertime: 'Approved Overtime',
    tabZeroFee: '₹0 Fee Guarantee',
    tabHistory: 'Monthly Summary',
    refreshBtn: 'Refresh',
    loadingLabel: 'Loading shift pay statements…',
    emptyStatements: 'No completed shift pay statements recorded yet.',
    emptyOvertime: 'No approved overtime minutes logged yet.',
    guaranteeHeadline: '₹0 Platform Fee Forever · Direct Bank Transfer Only',
    guaranteeBody: 'Workers receive 100% of gross shift pay and approved overtime directly in their bank account via DBT. AtithiOps operates strictly with ₹0 worker deductions and maintains no held balances.',
  },
  te: {
    title: 'కార్మికుల షిఫ్ట్ స్టేట్‌మెంట్లు & ₹0 ఫీజు డైరెక్ట్ బ్యాంక్ DBT',
    subtitle: 'షిఫ్ట్ వారీ వేతనం, ఆమోదిత ఓవర్‌టైమ్ నిమిషాలు మరియు ₹0 ఫీజుతో నేరుగా బ్యాంక్ DBT వివరాలు.',
    zeroFeeLabel: '₹0 కార్మిక రుసుము · నేరుగా బ్యాంక్ DBT',
    authTitle: 'WORKER లేదా ADMIN అనుమతి అవసరం',
    authBody: 'కార్మికుల వేతన వివరాలు సంబంధిత WORKER లేదా ADMIN ఖాతాకు మాత్రమే.',
    tabStatements: 'షిఫ్ట్ స్టేట్‌మెంట్లు',
    tabOvertime: 'ఆమోదిత ఓవర్‌టైమ్',
    tabZeroFee: '₹0 ఫీజు హామీ',
    tabHistory: 'నెలవారీ సారాంశం',
    refreshBtn: 'రిఫ్రెష్',
    loadingLabel: 'వేతన స్టేట్‌మెంట్లు లోడ్ అవుతున్నాయి…',
    emptyStatements: 'పూర్తయిన షిఫ్ట్ వేతన స్టేట్‌మెంట్లు ఇంకా లేవు.',
    emptyOvertime: 'ఆమోదిత ఓవర్‌టైమ్ నిమిషాలు ఇంకా నమోదు కాలేదు.',
    guaranteeHeadline: '₹0 ప్లాట్‌ఫారమ్ ఫీజు · నేరుగా బ్యాంక్ ఖాతాలోకి DBT',
    guaranteeBody: 'కార్మికులకు షిఫ్ట్ వేతనం మరియు ఓవర్‌టైమ్ మొత్తం ₹0 తగ్గింపుతో 100% నేరుగా బ్యాంక్ DBT ద్వారా జమ అవుతుంది.',
  },
  hi: {
    title: 'वर्कर शिफ्ट स्टेटमेंट एवं ₹0 शुल्क डायरेक्ट बैंक DBT',
    subtitle: 'शिफ्ट-वार वेतन, स्वीकृत ओवरटाइम मिनट और ₹0 वर्कर शुल्क के साथ सीधा बैंक DBT विवरण।',
    zeroFeeLabel: '₹0 वर्कर शुल्क सदैव · डायरेक्ट बैंक DBT',
    authTitle: 'WORKER या ADMIN अनुमति आवश्यक',
    authBody: 'वर्कर वेतन विवरण केवल संबंधित सत्यापित WORKER या ADMIN खाते के लिए उपलब्ध हैं।',
    tabStatements: 'शिफ्ट स्टेटमेंट',
    tabOvertime: 'स्वीकृत ओवरटाइम',
    tabZeroFee: '₹0 शुल्क गारंटी',
    tabHistory: 'मासिक सारांश',
    refreshBtn: 'रीफ्रेश करें',
    loadingLabel: 'वेतन स्टेटमेंट लोड हो रहे हैं…',
    emptyStatements: 'अभी तक कोई पूर्ण शिफ्ट वेतन विवरण दर्ज नहीं है।',
    emptyOvertime: 'अभी तक कोई स्वीकृत ओवरटाइम मिनट दर्ज नहीं है।',
    guaranteeHeadline: '₹0 प्लेटफ़ॉर्म शुल्क सदैव · केवल डायरेक्ट बैंक DBT',
    guaranteeBody: 'कर्मियों को पूरा सकल वेतन और स्वीकृत ओवरटाइम ₹0 कटौती के साथ सीधे उनके बैंक खाते में DBT द्वारा मिलता है।',
  },
};

function formatBigIntPaise(paiseStr: string): string {
  const n = BigInt(paiseStr);
  const rupees = n / 100n;
  const rem = (n % 100n).toString(10).padStart(2, '0');
  const grouped = rupees.toString(10).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `₹${grouped}.${rem}`;
}

function readErr(payload: unknown, status: number): { code: string; message: string } {
  if (payload && typeof payload === 'object') {
    const r = payload as Record<string, unknown>;
    return {
      code: typeof r.code === 'string' && r.code ? r.code : `HTTP_${status}`,
      message: typeof r.error === 'string' && r.error ? r.error : `Request failed (${status})`,
    };
  }
  return { code: `HTTP_${status}`, message: `Request failed (${status})` };
}

export function WorkerPayStatementsPanel({
  authToken,
  authUser,
  initialTab = 'statements',
  onCurrentSessionRevoked,
}: WorkerPayStatementsPanelProps) {
  const ft = useFeatureText();
  const { lang } = useI18n();
  const copy = useFeatureCopy('workerPayStatements.copy', COPY[lang] ?? COPY.en);

  const [activeTab, setActiveTab] = useState<WorkerPayStatementsTab>(initialTab);
  const [data, setData] = useState<z.infer<typeof workerStatementsResponseSchema> | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const isAuthorized = Boolean(
    authUser && (authUser.role === 'WORKER' || authUser.role === 'ADMIN')
  );

  const loadData = useCallback(async () => {
    if (!isAuthorized) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/finance-controls/worker-statements?limit=25', {
        method: 'GET',
        credentials: 'same-origin',
        headers: buildCookieRequestHeaders({
          method: 'GET',
          ...(authToken ? { extraHeaders: { Authorization: `Bearer ${authToken}` } } : {}),
        }),
        signal: ctrl.signal,
      });
      const json: unknown = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!res.ok) {
        const err = readErr(json, res.status);
        if (shouldClearSessionForAuthError(res.status, err.code)) {
          onCurrentSessionRevoked?.({
            status: res.status,
            code: err.code,
            message: formatReauthBannerMessage(err.code),
          });
        }
        setErrorMsg(`${err.code}: ${err.message}`);
        return;
      }
      const parsed = workerStatementsResponseSchema.safeParse(json);
      if (!parsed.success) {
        setErrorMsg('INVALID_RESPONSE: Invalid worker pay statements payload');
        return;
      }
      setData(parsed.data);
    } catch (e) {
      if (!mountedRef.current) return;
      if (e instanceof Error && e.name === 'AbortError') return;
      setErrorMsg('NETWORK_ERROR: Failed to fetch worker pay statements');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [authToken, isAuthorized, onCurrentSessionRevoked]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!isAuthorized) {
    return (
      <SurfaceCard elevation={1} padding="lg" className="min-w-0 max-w-full [overflow-wrap:anywhere] space-y-2">
        <div className="flex items-center gap-2 text-[var(--ao-ink)]">
          <AlertTriangle className="h-5 w-5 text-[var(--ao-warn-fg)]" aria-hidden="true" />
          <h2 className="text-lg font-semibold">{copy.authTitle}</h2>
        </div>
        <p className="text-sm text-[var(--ao-ink-muted)]">{copy.authBody}</p>
      </SurfaceCard>
    );
  }

  const items = data?.items ?? [];
  const overtimeItems = items.filter((s) => s.approvedOvertimeMinutes > 0 || BigInt(s.overtimePaise) > 0n);

  return (
    <SurfaceCard elevation={1} padding="md" className="min-w-0 max-w-full [overflow-wrap:anywhere] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-[var(--ao-ink)]">{copy.title}</h2>
          <p className="text-sm text-[var(--ao-ink-muted)]">{copy.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ZeroFeeTrustShield label={copy.zeroFeeLabel} compact />
          <Button
            variant="secondary"
            size="md"
            className="min-h-11"
            onClick={() => void loadData()}
            disabled={loading}
          >
            <RefreshCw className="h-4 w-4 mr-1.5" aria-hidden="true" />
            {copy.refreshBtn}
          </Button>
        </div>
      </div>

      <div
        role="tablist"
        aria-label={copy.title}
        className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3"
      >
        {(
          [
            { id: 'statements', label: copy.tabStatements, icon: <Receipt className="h-4 w-4" /> },
            { id: 'overtime', label: copy.tabOvertime, icon: <Clock className="h-4 w-4" /> },
            { id: 'zero-fee', label: copy.tabZeroFee, icon: <ShieldCheck className="h-4 w-4" /> },
            { id: 'history', label: copy.tabHistory, icon: <Calendar className="h-4 w-4" /> },
          ] as const
        ).map((t) => {
          const selected = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-11 min-w-11 max-w-full rounded-[var(--ao-radius-button)] text-sm font-medium border whitespace-normal ${
                selected
                  ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] border-[var(--ao-border)] text-[var(--ao-ink-soft)]'
              }`}
            >
              <span aria-hidden="true">{t.icon}</span>
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] text-sm"
        >
          {errorMsg}
        </div>
      )}

      {errorMsg && !data ? null : loading && !data ? (
        <p role="status" aria-live="polite" className="text-sm text-[var(--ao-ink-muted)] py-6">{copy.loadingLabel}</p>
      ) : activeTab === 'zero-fee' ? (
        <div className="p-4 rounded-[var(--ao-radius-card)] border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] space-y-2">
          <div className="flex items-center gap-2 font-semibold text-[var(--ao-ink)]">
            <ShieldCheck className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
            <span>{copy.guaranteeHeadline}</span>
          </div>
          <p className="text-sm text-[var(--ao-ink-soft)]">{copy.guaranteeBody}</p>
          <div className="flex flex-wrap gap-2 pt-1">
            <StatusPill tone="success" label={ft("workerPayStatements.workerFee000", "WORKER FEE: ₹0.00")} mono />
            <StatusPill tone="petrol" label={ft("workerPayStatements.channelDirectBankDbt", "CHANNEL: DIRECT_BANK_DBT")} mono />
          </div>
        </div>
      ) : activeTab === 'overtime' ? (
        overtimeItems.length === 0 ? (
          <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyOvertime}</p>
        ) : (
          <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                <tr>
                  <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.period", "Period")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.approvedExtraMinutes", "Approved Extra Minutes")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.overtimePay", "Overtime Pay")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.workerFee", "Worker Fee")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ao-border)]">
                {overtimeItems.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-2.5 ao-tabular font-medium">{s.periodMonth}</td>
                    <td className="px-3 py-2.5 ao-tabular">{s.approvedOvertimeMinutes} min</td>
                    <td className="px-3 py-2.5 ao-tabular font-semibold">{formatBigIntPaise(s.overtimePaise)}</td>
                    <td className="px-3 py-2.5 ao-tabular">₹0.00</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : activeTab === 'history' ? (
        (data?.monthlySummary.length ?? 0) === 0 ? (
          <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyStatements}</p>
        ) : (
          <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                <tr>
                  <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.month", "Month")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.shifts", "Shifts")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.grossDbtPay", "Gross DBT Pay")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.feeDeduction", "Fee Deduction")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ao-border)]">
                {data?.monthlySummary.map((m) => (
                  <tr key={m.periodMonth}>
                    <td className="px-3 py-2.5 ao-tabular font-medium">{m.periodMonth}</td>
                    <td className="px-3 py-2.5 ao-tabular">{m.shiftCount}</td>
                    <td className="px-3 py-2.5 ao-tabular font-semibold">{formatBigIntPaise(m.grossPayablePaise)}</td>
                    <td className="px-3 py-2.5 ao-tabular">₹0.00</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : items.length === 0 ? (
        <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyStatements}</p>
      ) : (
        <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
              <tr>
                <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.periodRef", "Period / Ref")}</th>
                <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.baseOtBonus", "Base + OT + Bonus")}</th>
                <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.fee", "Fee")}</th>
                <th className="px-3 py-2.5 font-medium">{ft("workerPayStatements.netDirectBankDbt", "Net Direct Bank DBT")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ao-border)]">
              {items.map((s) => (
                <tr key={s.id}>
                  <td className="px-3 py-2.5 space-y-1">
                    <div className="ao-tabular font-medium text-[var(--ao-ink)]">{s.periodMonth}</div>
                    {s.bankRefMasked && <MaskedIdentifierChip label={ft("workerPayStatements.bank", "Bank")} maskedValue={s.bankRefMasked} />}
                  </td>
                  <td className="px-3 py-2.5 ao-tabular text-[var(--ao-ink-soft)]">
                    {formatBigIntPaise(s.basePayPaise)} + {formatBigIntPaise(s.overtimePaise)} + {formatBigIntPaise(s.bonusPaise)}
                  </td>
                  <td className="px-3 py-2.5 ao-tabular">₹0.00</td>
                  <td className="px-3 py-2.5 ao-tabular font-semibold text-[var(--ao-ink)]">
                    {formatBigIntPaise(s.netDbtPaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SurfaceCard>
  );
}

export default WorkerPayStatementsPanel;
