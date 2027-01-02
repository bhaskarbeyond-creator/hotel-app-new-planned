/**
 * AtithiOps V4 — Bulk WIRED cohort (E1–E6) shared panel shell.
 *
 * Styling policy for this cohort: compose ONLY primitives that already exist in `src/ui`,
 * `src/components/DataTableShell`, and `src/components/gm25/payments/paymentsShared`, and reuse
 * class strings already emitted elsewhere in the bundle. No new stylesheet, no new utility class,
 * no raw hex — `scripts/check-ui-rollout-gates.mjs` ratchets `bundle.initialCssGzBytes`
 * non-increasing, so `+0 B` production CSS is a hard gate rather than a preference.
 *
 * Tap targets come from the shared `Button` (`min-h-11` = 44px), satisfying the 375px contract.
 * Light mode only: every colour resolves through an existing `--ao-*` design token.
 */
import React, { useId } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { RefreshCw } from 'lucide-react';
import { DataTableShell } from '../DataTableShell';
import { Button, SurfaceCard } from '../../ui';
import {
  PaymentSummaryCell,
  PaymentsErrorBanner,
  PaymentsRoleGuardBanner,
  PaymentsSignInNotice,
  ZeroFeeDbtInvariantStrip,
} from '../gm25/payments/paymentsShared';
import { useBulkWiredCopy, type BulkWiredCopyKey } from '../../i18n/bulkWiredCopy';
import type { BulkWiredResourceState } from './useBulkWiredResource';

export interface BulkWiredSummaryCell {
  readonly label: string;
  readonly value: string;
  readonly tone?: 'default' | 'positive' | 'warning' | 'danger';
}

export interface BulkWiredPanelShellProps<Row extends object> {
  readonly destinationId: string;
  readonly icon: React.ReactNode;
  readonly titleKey: BulkWiredCopyKey;
  readonly subtitleKey: BulkWiredCopyKey;
  readonly columns: ColumnDef<Row, unknown>[];
  readonly rows: readonly Row[];
  readonly state: BulkWiredResourceState<unknown>;
  readonly authed: boolean;
  readonly roleAllowed: boolean;
  readonly allowedRolesLabel: string;
  readonly currentRole?: string | null;
  readonly hasMore: boolean;
  readonly appending: boolean;
  readonly onRefresh: () => void;
  readonly onLoadMore: () => void;
  readonly emptyMessageKey?: BulkWiredCopyKey;
  /** False for the metric destination (E4), which carries no monetary claim to disclaim. */
  readonly showZeroFeeStrip?: boolean;
  readonly scopeLabelKey?: BulkWiredCopyKey;
  readonly notices?: readonly React.ReactNode[];
  readonly summary?: readonly BulkWiredSummaryCell[];
}

export function BulkWiredPanelShell<Row extends object>({
  destinationId,
  icon,
  titleKey,
  subtitleKey,
  columns,
  rows,
  state,
  authed,
  roleAllowed,
  allowedRolesLabel,
  currentRole,
  hasMore,
  appending,
  onRefresh,
  onLoadMore,
  emptyMessageKey = 'common.empty',
  showZeroFeeStrip = true,
  scopeLabelKey = 'common.records',
  notices,
  summary,
}: BulkWiredPanelShellProps<Row>) {
  const headingId = useId();
  const { t } = useBulkWiredCopy();

  const loading = state.phase === 'loading';
  const failure = state.phase === 'error' ? state.failure : null;
  const gated = !authed || !roleAllowed;

  return (
    <section aria-labelledby={headingId} data-destination-id={destinationId} className="space-y-4">
      <SurfaceCard>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ao-ink-soft)]" aria-hidden="true">
              {icon}
            </span>
            <div className="min-w-0">
              <h3 id={headingId} className="text-sm font-semibold text-[var(--ao-ink)]">
                {t(titleKey)}
              </h3>
              <p className="mt-1 text-xs text-[var(--ao-ink-soft)]">{t(subtitleKey)}</p>
            </div>
          </div>
          <span
            className={`font-mono text-xs font-semibold whitespace-nowrap ${
              gated ? 'text-[var(--ao-warn-fg)]' : 'text-[var(--ao-success-fg)]'
            }`}
          >
            {gated ? t('common.offlineBadge') : t('common.liveBadge')}
          </span>
        </div>
      </SurfaceCard>

      {!authed ? <PaymentsSignInNotice scopeLabel={t(scopeLabelKey)} onRetry={onRefresh} /> : null}
      {authed && !roleAllowed ? (
        <PaymentsRoleGuardBanner allowedRolesLabel={allowedRolesLabel} currentRole={currentRole} />
      ) : null}

      {showZeroFeeStrip && !gated ? (
        <ZeroFeeDbtInvariantStrip pendingProviderNote={t('common.noWorkerWallet')} />
      ) : null}

      {notices && notices.length > 0 ? <div className="space-y-3">{notices}</div> : null}

      {failure ? (
        <PaymentsErrorBanner
          message={failure.kind === 'SERVICE_UNAVAILABLE' ? t('common.unavailable') : t('common.invalid')}
          onRetry={onRefresh}
          retrying={false}
        />
      ) : null}

      {summary && summary.length > 0 ? (
        <div className="flex flex-wrap gap-3">
          {summary.map((item) => (
            <div key={item.label} className="min-w-[9rem] flex-1">
              <PaymentSummaryCell label={item.label} value={item.value} tone={item.tone} />
            </div>
          ))}
        </div>
      ) : null}

      <DataTableShell<Row>
        ariaLabel={t(titleKey)}
        data={[...rows]}
        columns={columns}
        loading={loading}
        error={null}
        emptyMessage={gated ? t('common.signIn') : t(emptyMessageKey)}
        nextCursor={hasMore ? '' : null}
        onNextPage={onLoadMore}
        onRefresh={onRefresh}
        testId={`bulk-wired-${destinationId}`}
      />

      {hasMore ? (
        <Button
          type="button"
          variant="secondary"
          onClick={onLoadMore}
          disabled={appending}
          className="min-h-11 text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${appending ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{t('common.loadMore')}</span>
        </Button>
      ) : null}
    </section>
  );
}
