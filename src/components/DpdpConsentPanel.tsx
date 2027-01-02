/**
 * L1 — DPDP Rule 3 Privacy Notice & Granular Consent (Live-First PG16 / Honest Offline Fallback)
 * A51-09: Uses atomic batch POST and reconciles `ALL_OPTIONAL_PURPOSES` withdrawals on load.
 * A51-10: Clears prior-session state immediately on `authToken` change and drops stale responses.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Download, Info, ShieldCheck, Trash2 } from 'lucide-react';
import { Button, StatusPill, SurfaceCard } from '../ui';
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
      <SurfaceCard padding="md" elevation={1} className="space-y-5">
        <header className="space-y-1.5 border-b border-[var(--ao-border)] pb-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div className="space-y-0.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
                DPDP Privacy · Append-Only Consent Ledger
              </span>
              <h2
                id="dpdp-panel-title"
                className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)] flex items-center gap-2"
              >
                <ShieldCheck className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                <span>{t('dpdp.title')}</span>
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span data-testid="dpdp-mode-badge" className="inline-flex">
                <StatusPill
                  tone={mode === 'LIVE' ? 'success' : 'warn'}
                  label={mode === 'LIVE' ? LIVE_BADGE_LABEL : OFFLINE_BADGE_LABEL}
                  showDot
                  mono
                />
              </span>
              <StatusPill
                tone="petrol"
                label={`${t('dpdp.selectedCount')}: ${selectedCount}/3`}
                mono
              />
            </div>
          </div>
          <p className="text-sm text-[var(--ao-muted)]">{t('dpdp.subtitle')}</p>
        </header>

        {mode === 'OFFLINE' && (
          <div
            role="note"
            className="flex items-start gap-2.5 px-4 py-3 bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-petrol-dark)]"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{t('dpdp.previewNotice')}</span>
          </div>
        )}

        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{t('dpdp.noticeHeading')}</h3>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] space-y-1">
              <dt className="text-xs font-medium text-[var(--ao-muted)]">{t('dpdp.purposeLabel')}</dt>
              <dd className="text-xs text-[var(--ao-ink)]">{t('dpdp.purposeValue')}</dd>
            </div>
            <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] space-y-1">
              <dt className="text-xs font-medium text-[var(--ao-muted)]">{t('dpdp.retentionLabel')}</dt>
              <dd className="text-xs text-[var(--ao-ink)] tabular-nums">{t('dpdp.retentionValue')}</dd>
            </div>
            <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] space-y-1">
              <dt className="text-xs font-medium text-[var(--ao-muted)]">{t('dpdp.grievanceLabel')}</dt>
              <dd className="text-xs font-mono text-[var(--ao-ink)] break-all">{t('dpdp.grievanceValue')}</dd>
            </div>
            <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] space-y-1">
              <dt className="text-xs font-medium text-[var(--ao-muted)]">{t('dpdp.rightsLabel')}</dt>
              <dd className="text-xs text-[var(--ao-ink)]">{t('dpdp.rightsValue')}</dd>
            </div>
          </dl>
        </div>

        <div className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{t('dpdp.togglesHeading')}</h3>
            <p className="text-xs text-[var(--ao-muted)] mt-0.5">{t('dpdp.togglesHint')}</p>
          </div>
          <div className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)]">
            {items.map((item) => (
              <label
                key={item.key}
                htmlFor={item.id}
                className="flex items-start gap-3 p-3.5 min-h-11 cursor-pointer hover:bg-[var(--ao-hover-tint)] transition-colors"
              >
                <input
                  id={item.id}
                  type="checkbox"
                  checked={consents[item.key]}
                  onChange={() => handleToggle(item.key)}
                  className="ao-focus mt-0.5 h-5 w-5 rounded border-[var(--ao-border-control)] shrink-0"
                />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium text-[var(--ao-ink)]">{item.title}</span>
                  <span className="block text-xs text-[var(--ao-muted)]">{item.desc}</span>
                </span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => void handleSave()}
            className="text-xs whitespace-normal break-words max-w-full"
          >
            {t('dpdp.saveBtn')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => void handleExportRequest()}
            leftIcon={<Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
            className="text-xs whitespace-normal break-words max-w-full"
          >
            {t('dpdp.exportBtn')}
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={busy}
            onClick={() => void handleWithdrawAll()}
            leftIcon={<Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
            className="text-xs whitespace-normal break-words max-w-full"
          >
            {t('dpdp.withdrawBtn')}
          </Button>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="px-4 py-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
          >
            {errorMessage}
          </div>
        )}

        {statusMessage && (
          <div
            role="status"
            data-testid="dpdp-status-banner"
            className="px-4 py-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink)]"
          >
            {statusMessage}
          </div>
        )}

        {mode === 'LIVE' && history.length > 0 && (
          <div className="space-y-2 border-t border-[var(--ao-border)] pt-4">
            <h3 className="text-xs font-semibold text-[var(--ao-ink)]">Recent Append-Only Consent Log</h3>
            <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] text-xs">
              {history.slice(0, 6).map((item) => (
                <li key={item.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[var(--ao-ink)]">
                    {item.requestType} · {item.purpose} ({item.granted ? 'GRANTED' : 'DENIED'})
                  </span>
                  <span className="font-mono text-[var(--ao-muted)] tabular-nums">
                    {item.locale.toUpperCase()} · {item.createdAt.slice(0, 19).replace('T', ' ')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default DpdpConsentPanel;
