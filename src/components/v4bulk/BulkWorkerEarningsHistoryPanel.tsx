/**
 * [E4] worker.earnings.history — live panel over
 * GET /api/v1/wave-c-bindings/worker/earnings/history (server/waveCBatch2Api.ts `readBatch2Metric`).
 *
 * This destination is a k-anonymity-banded metric, not a ledger. `readBatch2Metric` returns
 * `SUPPRESSED` whenever the cohort is below the anonymity floor, and the band enum is closed:
 * the panel therefore renders a band and never fabricates a rupee figure or a raw count.
 * That honesty constraint is the reason this row is `WIRED` and not `VERIFIED`.
 */
import React, { useCallback, useId, useMemo } from 'react';
import { History, RefreshCw } from 'lucide-react';
import { Button, SurfaceCard } from '../../ui';
import { PaymentSummaryCell, PaymentsErrorBanner, PaymentsRoleGuardBanner, PaymentsSignInNotice } from '../gm25/payments/paymentsShared';
import type { ClientSessionUser } from '../../domain/productApiClient';
import { fetchWorkerEarningsHistory, type WorkerEarningsHistoryMetric } from '../../domain/v4bulk/bulkWiredClients';
import { useBulkWiredCopy } from '../../i18n/bulkWiredCopy';
import { useBulkWiredResource } from './useBulkWiredResource';

export interface BulkWorkerEarningsHistoryPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const ALLOWED_ROLES = ['WORKER'] as const;
const DESTINATION_ID = 'worker.earnings.history';

export function BulkWorkerEarningsHistoryPanel({
  authToken,
  authUser,
}: BulkWorkerEarningsHistoryPanelProps) {
  const headingId = useId();
  const { t } = useBulkWiredCopy();
  const authed = Boolean(authToken);
  const roleAllowed = Boolean(
    authUser?.role && ALLOWED_ROLES.includes(authUser.role as (typeof ALLOWED_ROLES)[number])
  );
  const canQuery = authed && roleAllowed;

  const fetcher = useCallback(
    (context: Parameters<typeof fetchWorkerEarningsHistory>[0]) => fetchWorkerEarningsHistory(context),
    []
  );

  const { state, refresh } = useBulkWiredResource<WorkerEarningsHistoryMetric>({
    enabled: canQuery,
    fetcher,
  });

  const metric = state.phase === 'live' ? state.data : null;
  const failure = state.phase === 'error' ? state.failure : null;
  const gated = !authed || !roleAllowed;

  const bandTone = useMemo(
    () =>
      !metric
        ? 'default'
        : metric.band === 'SUPPRESSED' || metric.band === 'UNKNOWN'
          ? 'warning'
          : 'positive',
    [metric]
  );

  return (
    <section aria-labelledby={headingId} data-destination-id={DESTINATION_ID} className="space-y-4">
      <SurfaceCard>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ao-ink-soft)]" aria-hidden="true">
              <History className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 id={headingId} className="text-sm font-semibold text-[var(--ao-ink)]">
                {t('workerHistory.title')}
              </h3>
              <p className="mt-1 text-xs text-[var(--ao-ink-soft)]">{t('workerHistory.subtitle')}</p>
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

      {!authed ? <PaymentsSignInNotice scopeLabel={t('common.records')} onRetry={refresh} /> : null}
      {authed && !roleAllowed ? (
        <PaymentsRoleGuardBanner allowedRolesLabel={ALLOWED_ROLES.join(' / ')} currentRole={authUser?.role ?? null} />
      ) : null}

      {failure ? (
        <PaymentsErrorBanner
          message={failure.kind === 'SERVICE_UNAVAILABLE' ? t('common.unavailable') : t('common.invalid')}
          onRetry={refresh}
        />
      ) : null}

      {metric ? (
        <div className="flex flex-wrap gap-3">
          <div className="min-w-[9rem] flex-1">
            <PaymentSummaryCell label={t('workerHistory.band')} value={metric.band} tone={bandTone} />
          </div>
          <div className="min-w-[9rem] flex-1">
            <PaymentSummaryCell
              label={t('workerHistory.asOf')}
              value={metric.asOf.slice(0, 10)}
            />
          </div>
        </div>
      ) : null}

      {metric && (metric.band === 'SUPPRESSED' || metric.band === 'UNKNOWN') ? (
        <p role="status" className="text-xs text-[var(--ao-warn-fg)]">
          {t('workerHistory.suppressed')}
        </p>
      ) : null}

      {metric ? <p className="text-xs text-[var(--ao-ink-soft)]">{t('workerHistory.noMoney')}</p> : null}

      {!gated && !failure && !metric && state.phase !== 'loading' ? (
        <p role="status" className="text-xs text-[var(--ao-ink-soft)]">
          {t('common.empty')}
        </p>
      ) : null}

      {!gated ? (
        <Button type="button" variant="secondary" onClick={refresh} className="min-h-11 text-xs">
          <RefreshCw className={`h-3.5 w-3.5 ${state.phase === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{t('common.refresh')}</span>
        </Button>
      ) : null}
    </section>
  );
}
