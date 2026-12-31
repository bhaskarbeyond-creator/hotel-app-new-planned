import React, { useId } from 'react';
import { FileText, RefreshCw, Scale } from 'lucide-react';
import { Button, StatusPill, SurfaceCard } from '../../../ui';
import type { PublicApiError, PublicNetworkStatus } from './PublicHomeLandingPanel';

export interface ComplianceJurisdictionRecord {
  recordId: string;
  stateLabel: string;
  gstStateCode: string;
  caSignOffStatus: 'CONFIRMED' | 'PENDING_COUNSEL';
  labourScopeNote: string;
}

export interface PublicTrustCompliancePanelProps {
  records?: ComplianceJurisdictionRecord[];
  loading?: boolean;
  networkStatus?: PublicNetworkStatus;
  httpError?: PublicApiError | null;
  onRefresh?: () => void;
}

const COMPLIANCE_FRAMEWORKS: { title: string; detail: string }[] = [
  {
    title: 'DPDP Act Consent & Purpose Isolation',
    detail: 'Explicit worker consent logging with right-to-withdraw history and masked PII display chips.',
  },
  {
    title: 'State-by-State GST & Section 194C / 194J Alignment',
    detail: 'Intra-state CGST/SGST vs inter-state IGST calculation alongside taxable-base TDS tracking per state policy pack.',
  },
  {
    title: 'Maker-Checker Dual Control Governance',
    detail: 'Manual overtime, billing adjustments, and settlement overrides strictly prohibit self-approval (Maker !== Checker).',
  },
  {
    title: 'Labour & Shops & Establishments Traceability',
    detail: 'City-by-city statutory activation gates verify legal sign-off before unlocking commercial shifts.',
  },
];

/**
 * Public Trust Compliance (`public.trust.compliance`):
 * Honest statutory alignment overview across India with zero fabricated certifications or mock statuses.
 */
export function PublicTrustCompliancePanel({
  records = [],
  loading = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onRefresh,
}: PublicTrustCompliancePanelProps) {
  const titleId = useId();
  const descId = useId();

  return (
    <section
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="public-trust-compliance-panel"
      data-destination="public.trust.compliance"
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Scale className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h1 id={titleId} className="text-xl font-bold text-[var(--ao-ink)]">
                Statutory Compliance &amp; DPDP Trust Registry
              </h1>
              <StatusPill tone="petrol" label="India Tax & Labour Gates" />
            </div>
            <p id={descId} className="text-xs text-[var(--ao-ink-soft)]">
              Statutory readiness is tracked honestly per Indian state jurisdiction — pending legal/CA counsel gates are never masked as verified.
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
              Refresh Registry
            </Button>
          )}
        </header>

        {(httpError || networkStatus === 'OFFLINE') && (
          <div
            role="alert"
            className="p-4 rounded-lg border border-[var(--ao-border-strong)] bg-[var(--ao-brass-tint)] text-xs text-[var(--ao-ink)]"
          >
            {networkStatus === 'OFFLINE'
              ? 'Offline mode active — state-level CA & DPDP counsel statuses require live connectivity.'
              : `Compliance registry unavailable (${httpError?.code ?? `HTTP_${httpError?.status}`}): ${httpError?.message ?? ''}`}
          </div>
        )}
      </SurfaceCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {COMPLIANCE_FRAMEWORKS.map((item) => (
          <SurfaceCard key={item.title} elevation={1} padding="md" className="space-y-2">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[var(--ao-ink)]">{item.title}</h2>
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">{item.detail}</p>
          </SurfaceCard>
        ))}
      </div>

      <SurfaceCard elevation={0} tone="soft" padding="md" className="space-y-2">
        <h2 className="text-sm font-semibold text-[var(--ao-ink)]">State Jurisdiction Counsel Status</h2>
        {records.length === 0 ? (
          <p className="text-xs text-[var(--ao-muted)]" data-testid="public-compliance-empty">
            No live jurisdiction attestations loaded yet. Connect to inspect state-by-state GST and labour policy pack readiness.
          </p>
        ) : (
          <ul className="space-y-2">
            {records.map((rec) => (
              <li
                key={rec.recordId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-[var(--ao-border)] bg-[var(--ao-surface)]"
              >
                <div>
                  <div className="text-xs font-bold text-[var(--ao-ink)]">
                    {rec.stateLabel} (GST {rec.gstStateCode})
                  </div>
                  <div className="text-xs text-[var(--ao-ink-soft)]">{rec.labourScopeNote}</div>
                </div>
                <StatusPill
                  tone={rec.caSignOffStatus === 'CONFIRMED' ? 'success' : 'warn'}
                  label={rec.caSignOffStatus === 'CONFIRMED' ? 'CA Confirmed' : 'Pending Counsel'}
                />
              </li>
            ))}
          </ul>
        )}
      </SurfaceCard>
    </section>
  );
}
