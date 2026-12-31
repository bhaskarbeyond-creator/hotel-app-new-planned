import React, { useId } from 'react';
import { Lock, RefreshCw, Shield } from 'lucide-react';
import { Button, StatusPill, SurfaceCard } from '../../../ui';
import type { PublicApiError, PublicNetworkStatus } from './PublicHomeLandingPanel';

export interface SecurityPostureControl {
  controlId: string;
  controlName: string;
  enforced: boolean;
  lastCheckedAt: string | null;
}

export interface PublicTrustSecurityPanelProps {
  controls?: SecurityPostureControl[];
  loading?: boolean;
  networkStatus?: PublicNetworkStatus;
  httpError?: PublicApiError | null;
  onRefresh?: () => void;
}

const SECURITY_INVARIANTS: { title: string; summary: string }[] = [
  {
    title: 'httpOnly Cookie Sessions + CSRF Protection',
    summary: 'Browser views never store bearer JWTs in local web storage; all mutating requests enforce X-CSRF-Token and idle timeouts.',
  },
  {
    title: 'Non-Weakening 15-Minute Gate QR Expiry',
    summary: 'Autonomous QR tokens expire strictly at 15 minutes. Basement signal outages past 15 minutes route exclusively to supervised captain fallback.',
  },
  {
    title: 'BigInt Paise Ledger & Replay Protection',
    summary: 'Financial calculations use exact integer paise (zero float drift) paired with CSPRNG Idempotency-Key and UTR replay rejection.',
  },
  {
    title: 'Coarse Zone Privacy & PII Scrubbing',
    summary: 'Client and server boundary guards scrub raw Aadhaar, PAN, phone numbers, OTPs, and raw GPS coordinates from notes and errors.',
  },
];

/**
 * Public Trust Security (`public.security.architecture`):
 * Transparent security engineering invariants with zero fabricated uptime SLAs or mock audit badges.
 */
export function PublicTrustSecurityPanel({
  controls = [],
  loading = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onRefresh,
}: PublicTrustSecurityPanelProps) {
  const titleId = useId();
  const descId = useId();

  return (
    <section
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="public-trust-security-panel"
      data-destination="public.security.architecture"
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Shield className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h1 id={titleId} className="text-xl font-bold text-[var(--ao-ink)]">
                Security Architecture &amp; Fail-Closed Controls
              </h1>
              <StatusPill tone="petrol" label="Fail-Closed Engineering" />
            </div>
            <p id={descId} className="text-xs text-[var(--ao-ink-soft)]">
              Proposed architectural safeguards governing session isolation, offline attendance recovery, and financial disbursement across pan-India hospitality deployments.
            </p>
          </div>
          {onRefresh && (
            <Button
              type="button"
              variant="secondary"
              loading={loading}
              onClick={onRefresh}
              leftIcon={<RefreshCw className="h-4 w-4" />}
            >
              Verify Security Posture
            </Button>
          )}
        </header>

        {(httpError || networkStatus === 'OFFLINE') && (
          <div
            role="alert"
            className="p-4 rounded-lg border border-[var(--ao-border-strong)] bg-[var(--ao-brass-tint)] text-xs text-[var(--ao-ink)]"
          >
            {networkStatus === 'OFFLINE'
              ? 'Offline connection — live security health probe cannot be queried right now.'
              : `Security status probe unavailable (${httpError?.code ?? `HTTP_${httpError?.status}`}): ${httpError?.message ?? ''}`}
          </div>
        )}
      </SurfaceCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {SECURITY_INVARIANTS.map((item) => (
          <SurfaceCard key={item.title} elevation={1} padding="md" className="space-y-2">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[var(--ao-ink)]">{item.title}</h2>
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">{item.summary}</p>
          </SurfaceCard>
        ))}
      </div>

      <SurfaceCard elevation={0} tone="soft" padding="md" className="space-y-2">
        <h2 className="text-sm font-semibold text-[var(--ao-ink)]">Live Runtime Security Checks</h2>
        {controls.length === 0 ? (
          <p className="text-xs text-[var(--ao-muted)]" data-testid="public-security-empty">
            No live runtime security probe data loaded. Run authenticated health verification to inspect live check timestamps.
          </p>
        ) : (
          <ul className="space-y-2">
            {controls.map((ctrl) => (
              <li
                key={ctrl.controlId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-[var(--ao-border)] bg-[var(--ao-surface)]"
              >
                <span className="text-xs font-bold text-[var(--ao-ink)]">{ctrl.controlName}</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[var(--ao-muted)]">
                    {ctrl.lastCheckedAt ?? 'Pending check'}
                  </span>
                  <StatusPill
                    tone={ctrl.enforced ? 'success' : 'danger'}
                    label={ctrl.enforced ? 'Enforced' : 'Blocked / Unconfigured'}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </SurfaceCard>
    </section>
  );
}
