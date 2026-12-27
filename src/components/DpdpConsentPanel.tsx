/**
 * L1 — DPDP Rule 3 Privacy Notice & Granular Consent (Live-First PG16 / Honest Offline Fallback)
 * A51-09: Uses atomic batch POST and reconciles `ALL_OPTIONAL_PURPOSES` withdrawals on load.
 * A51-10: Clears prior-session state immediately on `authToken` change and drops stale responses.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Download, Info, ShieldCheck, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  LIVE_BADGE_LABEL,
  OFFLINE_BADGE_LABEL,
  createDpdpConsent,
  createDpdpConsentBatch,
  listDpdpConsents,
  reconcileConsentStateFromHistory,
  type DpdpConsentRecord,
  type DpdpConsentWriteItem,
  type PilotOpsMode,
} from '../domain/pilotOpsClient';

export interface DpdpConsentPanelProps {
  authToken?: string | null;
  currentUserId?: string | null;
}

interface ConsentState {
  whatsappAlerts: boolean;
  qrAttendance: boolean;
  payoutProcessing: boolean;
}

const INITIAL_CONSENTS: ConsentState = {
  whatsappAlerts: false,
  qrAttendance: false,
  payoutProcessing: false,
};

const POLICY_VERSION = 'dpdp-r3-v1';

const PURPOSE_MAP: Record<keyof ConsentState, string> = {
  whatsappAlerts: 'WHATSAPP_ALERTS',
  qrAttendance: 'QR_ATTENDANCE',
  payoutProcessing: 'PAYOUT_PROCESSING',
};

export function DpdpConsentPanel({ authToken, currentUserId }: DpdpConsentPanelProps = {}) {
  const { t, lang } = useI18n();
  const [consents, setConsents] = useState<ConsentState>(INITIAL_CONSENTS);
  const [mode, setMode] = useState<PilotOpsMode>('OFFLINE');
  const [history, setHistory] = useState<DpdpConsentRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const sessionGenRef = useRef(0);

  const safeLocale: 'en' | 'te' | 'hi' = lang === 'te' || lang === 'hi' ? lang : 'en';

  const filterToCurrentUser = (rows: readonly DpdpConsentRecord[]): DpdpConsentRecord[] => {
    const normalized = typeof currentUserId === 'string' ? currentUserId.trim().toLowerCase() : '';
    if (!normalized) return [];
    return rows.filter((r) => r.userId.trim().toLowerCase() === normalized);
  };

  useEffect(() => {
    const gen = ++sessionGenRef.current;
    // A51-10: Immediately clear previous-session state when authToken or currentUserId changes
    setConsents(INITIAL_CONSENTS);
    setHistory([]);
    setBusy(false);
    setStatusMessage(null);
    setErrorMessage(null);

    if (!authToken || !currentUserId) {
      setMode('OFFLINE');
      return;
    }

    const normalizedUser = currentUserId.trim().toLowerCase();
    void (async () => {
      const res = await listDpdpConsents(authToken);
      if (sessionGenRef.current !== gen) return;
      if (res.ok) {
        const ownRows = res.data.filter((r) => r.userId.trim().toLowerCase() === normalizedUser);
        setMode('LIVE');
        setHistory(ownRows);
        setConsents(reconcileConsentStateFromHistory(ownRows, normalizedUser));
      } else {
        setMode('OFFLINE');
        if (res.mode === 'ERROR') setErrorMessage(res.error);
      }
    })();
  }, [authToken, currentUserId]);

  const selectedCount =
    Number(consents.whatsappAlerts) +
    Number(consents.qrAttendance) +
    Number(consents.payoutProcessing);

  const handleToggle = (key: keyof ConsentState) => {
    setConsents((prev) => ({ ...prev, [key]: !prev[key] }));
    setStatusMessage(null);
    setErrorMessage(null);
  };

  const handleSave = async () => {
    const gen = sessionGenRef.current;
    setErrorMessage(null);
    setStatusMessage(null);
    if (!authToken) {
      setMode('OFFLINE');
      setStatusMessage(`${OFFLINE_BADGE_LABEL} — ${t('dpdp.statusSaved')}`);
      return;
    }
    setBusy(true);
    try {
      const entries = Object.keys(PURPOSE_MAP) as Array<keyof ConsentState>;
      const batch: DpdpConsentWriteItem[] = entries.map((key) => ({
        purpose: PURPOSE_MAP[key],
        granted: consents[key],
        requestType: consents[key] ? 'CONSENT' : 'WITHDRAW',
        locale: safeLocale,
        policyVersion: POLICY_VERSION,
      }));
      const res = await createDpdpConsentBatch(batch, authToken);
      if (sessionGenRef.current !== gen) return;
      if (!res.ok) {
        if (res.mode === 'OFFLINE') {
          setMode('OFFLINE');
          setStatusMessage(`${OFFLINE_BADGE_LABEL} — ${res.error}`);
        } else {
          setErrorMessage(res.error);
        }
        return;
      }
      setMode('LIVE');
      const ownInserted = filterToCurrentUser(res.data);
      setHistory((prev) => {
        const next = [...[...ownInserted].reverse(), ...prev].slice(0, 20);
        setConsents(reconcileConsentStateFromHistory(next, currentUserId ?? ''));
        return next;
      });
      setStatusMessage(`Saved atomically to PostgreSQL (${ownInserted.length} consent log entries).`);
    } finally {
      if (sessionGenRef.current === gen) setBusy(false);
    }
  };

  const handleExportRequest = async () => {
    const gen = sessionGenRef.current;
    setErrorMessage(null);
    setStatusMessage(null);
    if (!authToken) {
      setMode('OFFLINE');
      setStatusMessage(`${OFFLINE_BADGE_LABEL} — ${t('dpdp.statusExported')}`);
      return;
    }
    setBusy(true);
    try {
      const res = await createDpdpConsent(
        {
          purpose: 'DATA_EXPORT',
          granted: true,
          requestType: 'EXPORT',
          locale: safeLocale,
          policyVersion: POLICY_VERSION,
        },
        authToken
      );
      if (sessionGenRef.current !== gen) return;
      if (!res.ok) {
        if (res.mode === 'OFFLINE') {
          setMode('OFFLINE');
          setStatusMessage(`${OFFLINE_BADGE_LABEL} — ${res.error}`);
        } else {
          setErrorMessage(res.error);
        }
        return;
      }
      setMode('LIVE');
      const ownExport = filterToCurrentUser([res.data]);
      if (ownExport.length > 0) {
        setHistory((prev) => [...ownExport, ...prev].slice(0, 20));
      }
      setStatusMessage(`Data export request recorded in PostgreSQL (ref: ${res.data.id.slice(0, 8)}).`);
    } finally {
      if (sessionGenRef.current === gen) setBusy(false);
    }
  };

  const handleWithdrawAll = async () => {
    const gen = sessionGenRef.current;
    setConsents(INITIAL_CONSENTS);
    setErrorMessage(null);
    setStatusMessage(null);
    if (!authToken) {
      setMode('OFFLINE');
      setStatusMessage(`${OFFLINE_BADGE_LABEL} — ${t('dpdp.statusWithdrawn')}`);
      return;
    }
    setBusy(true);
    try {
      const res = await createDpdpConsent(
        {
          purpose: 'ALL_OPTIONAL_PURPOSES',
          granted: false,
          requestType: 'WITHDRAW',
          locale: safeLocale,
          policyVersion: POLICY_VERSION,
        },
        authToken
      );
      if (sessionGenRef.current !== gen) return;
      if (!res.ok) {
        if (res.mode === 'OFFLINE') {
          setMode('OFFLINE');
          setStatusMessage(`${OFFLINE_BADGE_LABEL} — ${res.error}`);
        } else {
          setErrorMessage(res.error);
        }
        return;
      }
      setMode('LIVE');
      const ownWithdrawal = filterToCurrentUser([res.data]);
      setHistory((prev) => {
        const next = [...ownWithdrawal, ...prev].slice(0, 20);
        setConsents(reconcileConsentStateFromHistory(next, currentUserId ?? ''));
        return next;
      });
      setStatusMessage(`Withdrawal recorded in PostgreSQL (ref: ${res.data.id.slice(0, 8)}).`);
    } finally {
      if (sessionGenRef.current === gen) setBusy(false);
    }
  };

  const items: Array<{
    key: keyof ConsentState;
    id: string;
    title: string;
    desc: string;
  }> = [
    {
      key: 'whatsappAlerts',
      id: 'dpdp-toggle-whatsapp',
      title: t('dpdp.toggleWhatsappTitle'),
      desc: t('dpdp.toggleWhatsappDesc'),
    },
    {
      key: 'qrAttendance',
      id: 'dpdp-toggle-qr',
      title: t('dpdp.toggleQrTitle'),
      desc: t('dpdp.toggleQrDesc'),
    },
    {
      key: 'payoutProcessing',
      id: 'dpdp-toggle-payout',
      title: t('dpdp.togglePayoutTitle'),
      desc: t('dpdp.togglePayoutDesc'),
    },
  ];

  return (
    <section
      data-testid="dpdp-consent-panel"
      aria-labelledby="dpdp-panel-title"
      className="space-y-4"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-6 space-y-5">
        <header className="space-y-1.5 border-b border-[#E2E8F0] pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2
              id="dpdp-panel-title"
              className="text-lg font-semibold text-[#0F172A] flex items-center gap-2"
            >
              <ShieldCheck className="h-5 w-5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <span>{t('dpdp.title')}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="dpdp-mode-badge"
                className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                  mode === 'LIVE'
                    ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
                    : 'bg-[#FFFBEB] border-[#FDE68A] text-[#78350F]'
                }`}
              >
                {mode === 'LIVE' ? LIVE_BADGE_LABEL : OFFLINE_BADGE_LABEL}
              </span>
              <span className="text-xs font-mono text-[#475569] tabular-nums">
                L1 · {t('dpdp.selectedCount')}: {selectedCount}/3
              </span>
            </div>
          </div>
          <p className="text-sm text-[#475569]">{t('dpdp.subtitle')}</p>
        </header>

        {mode === 'OFFLINE' && (
          <div
            role="note"
            className="flex items-start gap-2.5 px-4 py-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-md text-xs text-[#1E3A8A]"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{t('dpdp.previewNotice')}</span>
          </div>
        )}

        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-[#0F172A]">{t('dpdp.noticeHeading')}</h3>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md space-y-1">
              <dt className="text-xs font-medium text-[#475569]">{t('dpdp.purposeLabel')}</dt>
              <dd className="text-xs text-[#0F172A] leading-relaxed">{t('dpdp.purposeValue')}</dd>
            </div>
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md space-y-1">
              <dt className="text-xs font-medium text-[#475569]">{t('dpdp.retentionLabel')}</dt>
              <dd className="text-xs text-[#0F172A] leading-relaxed">{t('dpdp.retentionValue')}</dd>
            </div>
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md space-y-1">
              <dt className="text-xs font-medium text-[#475569]">{t('dpdp.grievanceLabel')}</dt>
              <dd className="text-xs font-mono text-[#0F172A] break-all">{t('dpdp.grievanceValue')}</dd>
            </div>
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md space-y-1">
              <dt className="text-xs font-medium text-[#475569]">{t('dpdp.rightsLabel')}</dt>
              <dd className="text-xs text-[#0F172A] leading-relaxed">{t('dpdp.rightsValue')}</dd>
            </div>
          </dl>
        </div>

        <div className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-[#0F172A]">{t('dpdp.togglesHeading')}</h3>
            <p className="text-xs text-[#475569] mt-0.5">{t('dpdp.togglesHint')}</p>
          </div>
          <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-md">
            {items.map((item) => (
              <label
                key={item.key}
                htmlFor={item.id}
                className="flex items-start gap-3 p-3.5 min-h-11 cursor-pointer hover:bg-[#F8FAFC] transition-colors"
              >
                <input
                  id={item.id}
                  type="checkbox"
                  checked={consents[item.key]}
                  onChange={() => handleToggle(item.key)}
                  className="mt-0.5 h-5 w-5 rounded border-[#94A3B8] text-[#1D4ED8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] shrink-0"
                />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium text-[#0F172A]">{item.title}</span>
                  <span className="block text-xs text-[#475569]">{item.desc}</span>
                </span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSave()}
            className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
          >
            {t('dpdp.saveBtn')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportRequest()}
            className="min-h-11 px-4 py-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('dpdp.exportBtn')}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleWithdrawAll()}
            className="min-h-11 px-4 py-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] rounded-md hover:bg-[#FEE2E2] disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C]"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('dpdp.withdrawBtn')}</span>
          </button>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="px-4 py-3 bg-[#FEF2F2] border border-[#FECACA] rounded-md text-xs text-[#7F1D1D]"
          >
            {errorMessage}
          </div>
        )}

        {statusMessage && (
          <div
            role="status"
            data-testid="dpdp-status-banner"
            className="px-4 py-3 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-xs text-[#0F172A]"
          >
            {statusMessage}
          </div>
        )}

        {mode === 'LIVE' && history.length > 0 && (
          <div className="space-y-2 border-t border-[#E2E8F0] pt-4">
            <h3 className="text-xs font-semibold text-[#0F172A]">Recent Append-Only Consent Log</h3>
            <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-md text-xs">
              {history.slice(0, 6).map((item) => (
                <li key={item.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[#0F172A]">
                    {item.requestType} · {item.purpose} ({item.granted ? 'GRANTED' : 'DENIED'})
                  </span>
                  <span className="font-mono text-[#475569] tabular-nums">
                    {item.locale.toUpperCase()} · {item.createdAt.slice(0, 19).replace('T', ' ')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

export default DpdpConsentPanel;
