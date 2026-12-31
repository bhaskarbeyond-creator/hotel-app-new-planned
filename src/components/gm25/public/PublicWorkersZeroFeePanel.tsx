import React, { useId } from 'react';
import { Banknote, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../../../ui';
import type { PublicApiError, PublicNetworkStatus } from './PublicHomeLandingPanel';

export interface WorkerProtectionAuditRecord {
  auditId: string;
  controlName: string;
  verifiedStatus: 'ACTIVE' | 'UNVERIFIED';
  detail: string;
}

export interface PublicWorkersZeroFeePanelProps {
  protectionAudits?: WorkerProtectionAuditRecord[];
  loading?: boolean;
  networkStatus?: PublicNetworkStatus;
  httpError?: PublicApiError | null;
  onRefresh?: () => void;
  onOpenSupport?: () => void;
}

const WORKER_GUARANTEES: { title: string; copy: string }[] = [
  {
    title: 'Zero Worker Fee Forever (₹0)',
    copy: 'Every shift computation enforces workerFeePaise === 0n. Workers never pay registration, platform, or payout processing fees.',
  },
  {
    title: 'Direct Bank DBT Only — Zero Stored-Value Wallet',
    copy: 'Verified shift earnings route strictly to the worker bank account or bank-linked UPI via IMPS/NEFT/UPI without custodian wallet holdbacks.',
  },
  {
    title: 'Preserved Earned Wages on Mid-Event Swaps',
    copy: 'If a worker hands off mid-shift due to an emergency, verified minutes served before handoff remain immutably protected.',
  },
  {
    title: 'Explicit Consent & Masked Identity Chips',
    copy: 'Shift communications never expose raw Aadhaar, PAN, phone numbers, or continuous background GPS coordinates.',
  },
];

/**
 * Public Workers Zero-Fee Charter (`public.overview.zero-fee`):
 * Pan-India worker protection charter reinforcing ₹0 fees and zero worker wallet custody.
 */
export function PublicWorkersZeroFeePanel({
  protectionAudits = [],
  loading = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onRefresh,
  onOpenSupport,
}: PublicWorkersZeroFeePanelProps) {
  const titleId = useId();
  const descId = useId();

  return (
    <section
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="public-workers-zero-fee-panel"
      data-destination="public.overview.zero-fee"
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[var(--ao-brass)] shrink-0" aria-hidden="true" />
              <h1 id={titleId} className="text-xl font-bold text-[var(--ao-ink)]">
                Worker Protection &amp; Zero-Fee Payout Charter
              </h1>
              <ZeroFeeTrustShield />
            </div>
            <p id={descId} className="text-xs text-[var(--ao-ink-soft)]">
              Applies equally to stewards, culinary assistants, housekeeping staff, and event captains across India.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {onRefresh && (
              <Button
                type="button"
                variant="secondary"
                loading={loading}
                onClick={onRefresh}
                leftIcon={<RefreshCw className="h-4 w-4" />}
              >
                Check Guarantees
              </Button>
            )}
            {onOpenSupport && (
              <Button type="button" variant="accent" onClick={onOpenSupport}>
                Worker Support Desk
              </Button>
            )}
          </div>
        </header>

        {(httpError || networkStatus === 'OFFLINE') && (
          <div
            role="alert"
            className="p-4 rounded-lg border border-[var(--ao-border-strong)] bg-[var(--ao-brass-tint)] text-xs text-[var(--ao-ink)]"
          >
            {networkStatus === 'OFFLINE'
              ? 'Offline mode — live payout rail status unavailable; ₹0 Worker Fee guarantee remains in effect.'
              : `Verification service unavailable (${httpError?.code ?? `HTTP_${httpError?.status}`}): ${httpError?.message ?? ''}`}
          </div>
        )}
      </SurfaceCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {WORKER_GUARANTEES.map((item) => (
          <SurfaceCard key={item.title} elevation={1} padding="md" className="space-y-2">
            <div className="flex items-center gap-2">
              <Banknote className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[var(--ao-ink)]">{item.title}</h2>
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">{item.copy}</p>
          </SurfaceCard>
        ))}
      </div>

      <SurfaceCard elevation={0} tone="soft" padding="md" className="space-y-2">
        <h2 className="text-sm font-semibold text-[var(--ao-ink)]">Live Protection Policy Checks</h2>
        {protectionAudits.length === 0 ? (
          <p className="text-xs text-[var(--ao-muted)]" data-testid="public-workers-empty">
            No live audit records queried. Connect to inspect active payout-rail and zero-fee enforcement telemetry.
          </p>
        ) : (
          <ul className="space-y-2">
            {protectionAudits.map((row) => (
              <li
                key={row.auditId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-[var(--ao-border)] bg-[var(--ao-surface)]"
              >
                <div>
                  <div className="text-xs font-bold text-[var(--ao-ink)]">{row.controlName}</div>
                  <div className="text-xs text-[var(--ao-ink-soft)]">{row.detail}</div>
                </div>
                <StatusPill
                  tone={row.verifiedStatus === 'ACTIVE' ? 'success' : 'warn'}
                  label={row.verifiedStatus}
                />
              </li>
            ))}
          </ul>
        )}
      </SurfaceCard>
    </section>
  );
}
