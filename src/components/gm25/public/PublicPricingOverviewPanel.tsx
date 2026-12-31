import React, { useId } from 'react';
import { ReceiptIndianRupee, RefreshCw } from 'lucide-react';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../../../ui';
import type { PublicApiError, PublicNetworkStatus } from './PublicHomeLandingPanel';

export interface LivePricingTierSummary {
  tierId: string;
  tierName: string;
  formattedRateLabel: string;
  gstNote: string;
}

export interface PublicPricingOverviewPanelProps {
  liveRateTiers?: LivePricingTierSummary[];
  loading?: boolean;
  networkStatus?: PublicNetworkStatus;
  httpError?: PublicApiError | null;
  onRefresh?: () => void;
  onRequestQuoteDemo?: () => void;
}

const COMMERCIAL_PRINCIPLES: { title: string; copy: string }[] = [
  {
    title: 'Zero Worker Deduction (₹0 Forever)',
    copy: 'Workers never pay registration fees, withdrawal fees, or platform commissions — 100% of verified shift earnings route via direct bank DBT.',
  },
  {
    title: 'Transparent Agency & Buyer Line Items',
    copy: 'Shift wage, agency markup, and buyer platform fee appear as separate audited line items in integer BigInt paise.',
  },
  {
    title: 'State-Aware GST & Contractor TDS',
    copy: 'Intra-state (CGST + SGST) or inter-state (IGST) tax computes deterministically, with applicable 194C/194J contractor TDS deducted strictly on taxable base.',
  },
  {
    title: 'Zero Hidden Wallet Float',
    copy: 'Settlements disburse directly through authorized bank rails without holding worker wages in proprietary stored-value wallets.',
  },
];

/**
 * Public Pricing Overview (`public.pricing.overview`):
 * States commercial mechanics honestly across India with zero fabricated prices or discount claims;
 * live rate tiers render strictly from props when connected.
 */
export function PublicPricingOverviewPanel({
  liveRateTiers = [],
  loading = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onRefresh,
  onRequestQuoteDemo,
}: PublicPricingOverviewPanelProps) {
  const titleId = useId();
  const descId = useId();

  return (
    <section
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="public-pricing-overview-panel"
      data-destination="public.pricing.overview"
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ReceiptIndianRupee className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h1 id={titleId} className="text-xl font-bold text-[var(--ao-ink)]">
                Transparent Commercial &amp; GST Architecture
              </h1>
              <ZeroFeeTrustShield compact />
            </div>
            <p id={descId} className="text-xs text-[var(--ao-ink-soft)]">
              Clear separation between protected worker wages, agency markups, platform fees, and state GST/TDS obligations across India.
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
                Refresh Rate Cards
              </Button>
            )}
            {onRequestQuoteDemo && (
              <Button type="button" variant="primary" onClick={onRequestQuoteDemo}>
                Request Custom Quote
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
              ? 'Offline connection — live contracted rate cards cannot load until online.'
              : `Pricing catalog unavailable (${httpError?.code ?? `HTTP_${httpError?.status}`}): ${httpError?.message ?? ''}`}
          </div>
        )}
      </SurfaceCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {COMMERCIAL_PRINCIPLES.map((item) => (
          <SurfaceCard key={item.title} elevation={1} padding="md" className="space-y-2">
            <h2 className="text-sm font-bold text-[var(--ao-ink)]">{item.title}</h2>
            <p className="text-xs text-[var(--ao-ink-soft)]">{item.copy}</p>
          </SurfaceCard>
        ))}
      </div>

      <SurfaceCard elevation={0} tone="soft" padding="md" className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-[var(--ao-ink)]">Contracted Venue Rate Cards</h2>
          <StatusPill tone="neutral" label="CA-Confirmed State Schedules" showDot={false} />
        </div>
        {liveRateTiers.length === 0 ? (
          <p className="text-xs text-[var(--ao-muted)]" data-testid="public-pricing-empty">
            No live rate cards connected in this view. Sign in or request a venue walkthrough to receive side-by-side agency quotes in exact BigInt paise.
          </p>
        ) : (
          <ul className="space-y-2">
            {liveRateTiers.map((tier) => (
              <li
                key={tier.tierId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-[var(--ao-border)] bg-[var(--ao-surface)]"
              >
                <div>
                  <div className="text-xs font-bold text-[var(--ao-ink)]">{tier.tierName}</div>
                  <div className="text-xs text-[var(--ao-ink-soft)]">{tier.gstNote}</div>
                </div>
                <span className="text-xs font-bold text-[var(--ao-petrol)]">{tier.formattedRateLabel}</span>
              </li>
            ))}
          </ul>
        )}
      </SurfaceCard>
    </section>
  );
}
