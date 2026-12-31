import React, { useId, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ShieldCheck } from 'lucide-react';
import { DataTableShell } from '../../DataTableShell';
import { SurfaceCard } from '../../../ui';
import { usePilotOpsResource } from '../../../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../../../domain/productApiClient';
import { pilotOpsFetch } from '../../../domain/pilotOpsClient';
import { buildKeysetQueryString } from '../../../domain/waveCClient';
import {
  agencyReliabilityResponseSchema,
  fetchBuyerAgencyReliability,
  type AgencyReliabilityItem,
  type AgencyReliabilityResponse,
} from '../../../domain/waveKClient';
import {
  COMPLIANCE_LIVE_BADGE,
  COMPLIANCE_OFFLINE_BADGE,
  ComplianceErrorBanner,
  ComplianceStatusText,
  ComplianceSummaryCell,
  RoleRestrictionBanner,
  SignInRequiredNotice,
  buyerComplianceDocPageSchema,
  formatComplianceResourceError,
  type BuyerComplianceDocItem,
  type BuyerComplianceDocPage,
} from './complianceShared';

export interface BuyerComplianceRecordsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

export function BuyerComplianceRecordsPanel({
  authToken,
  authUser,
}: BuyerComplianceRecordsPanelProps) {
  const headingId = useId();
  const [cursor, setCursor] = useState<string | null>(null);
  const [docTypeFilter, setDocTypeFilter] = useState<string>('ALL');

  const isAllowed = authUser?.role === 'BUYER' || authUser?.role === 'ADMIN';
  const canQuery = Boolean(authToken && isAllowed);

  const docsRes = usePilotOpsResource<BuyerComplianceDocPage>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-buyer-docs|${authUser?.tenantId ?? 'anon'}|${cursor ?? ''}`,
    loader: (tok) =>
      pilotOpsFetch(
        `/api/v1/marketplace/compliance-docs${buildKeysetQueryString({ limit: 25, cursor, dir: 'desc' })}`,
        buyerComplianceDocPageSchema,
        { authToken: tok }
      ),
    schema: buyerComplianceDocPageSchema,
    previewData: null,
  });

  const reliabilityRes = usePilotOpsResource<AgencyReliabilityResponse>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-buyer-reliability|${authUser?.tenantId ?? 'anon'}`,
    loader: (tok) => fetchBuyerAgencyReliability(tok),
    schema: agencyReliabilityResponseSchema,
    previewData: null,
  });

  const filteredDocs = useMemo(() => {
    const rows = docsRes.status === 'live' && docsRes.data ? docsRes.data.items : [];
    if (docTypeFilter === 'ALL') return rows;
    return rows.filter((r) => r.docType === docTypeFilter);
  }, [docTypeFilter, docsRes.data, docsRes.status]);

  const counts = useMemo(() => {
    const rows = docsRes.status === 'live' && docsRes.data ? docsRes.data.items : [];
    return {
      verified: rows.filter((r) => r.effectiveStatus === 'VERIFIED').length,
      pending: rows.filter((r) => r.effectiveStatus === 'PENDING').length,
      attention: rows.filter(
        (r) =>
          r.effectiveStatus === 'EXPIRING_SOON' ||
          r.effectiveStatus === 'EXPIRED' ||
          r.effectiveStatus === 'REJECTED'
      ).length,
    };
  }, [docsRes.data, docsRes.status]);

  const docColumns = useMemo<ColumnDef<BuyerComplianceDocItem, unknown>[]>(
    () => [
      {
        id: 'docType',
        header: 'Statutory Category',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium text-[var(--ao-ink)]">
            {row.original.docType.replace(/_/g, ' ')}
          </span>
        ),
      },
      {
        id: 'expiryDate',
        header: 'Validity End (IST)',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--ao-ink)] ao-tabular">
            {row.original.expiryDate}
          </span>
        ),
      },
      {
        id: 'reviewState',
        header: 'Verification State',
        enableSorting: false,
        cell: ({ row }) => <ComplianceStatusText status={row.original.status} />,
      },
      {
        id: 'effectiveState',
        header: 'Effective Gate',
        enableSorting: false,
        cell: ({ row }) => <ComplianceStatusText status={row.original.effectiveStatus} />,
      },
    ],
    []
  );

  const partnerColumns = useMemo<ColumnDef<AgencyReliabilityItem, unknown>[]>(
    () => [
      {
        id: 'agency',
        header: 'Deployed Agency',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-xs font-medium text-[var(--ao-ink)]">
            {row.original.agencyDisplayName}
          </span>
        ),
      },
      {
        id: 'acceptedQuotesCount',
        header: 'Accepted Quotes',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink)]">
            {row.original.acceptedQuotesCount}
          </span>
        ),
      },
      {
        id: 'activeConfirmedAssignmentsCount',
        header: 'Confirmed Shifts',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink)]">
            {row.original.activeConfirmedAssignmentsCount}
          </span>
        ),
      },
      {
        id: 'openDisputesCount',
        header: 'Open Disputes',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-warn-fg)]">
            {row.original.openDisputesCount}
          </span>
        ),
      },
    ],
    []
  );

  const combinedError =
    formatComplianceResourceError(docsRes) ?? formatComplianceResourceError(reliabilityRes);

  const retryAll = () => {
    setCursor(null);
    docsRes.reload();
    reliabilityRes.reload();
  };

  return (
    <section
      aria-labelledby={headingId}
      data-testid="gm25-buyer-compliance-records"
      className="space-y-4"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 id={headingId} className="text-base font-semibold text-[var(--ao-ink)]">
                Property Principal-Employer Compliance Pack
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Destination: buyer.compliance.records · Property-scoped readiness statuses only · Raw
              worker Aadhaar, PAN, and UAN numbers are withheld by privacy policy.
            </p>
          </div>
          <span
            data-testid="buyer-compliance-live-state"
            className={`font-mono text-xs font-semibold whitespace-nowrap ${
              docsRes.status === 'live'
                ? 'text-[var(--ao-success-fg)]'
                : 'text-[var(--ao-warn-fg)]'
            }`}
          >
            {docsRes.status === 'live' ? COMPLIANCE_LIVE_BADGE : COMPLIANCE_OFFLINE_BADGE}
          </span>
        </div>

        {!authToken && (
          <SignInRequiredNotice
            scopeLabel="property compliance readiness"
            testId="buyer-compliance-auth-notice"
          />
        )}

        {authToken && !isAllowed && (
          <RoleRestrictionBanner
            allowedRolesLabel="BUYER or ADMIN"
            currentRole={authUser?.role}
            testId="buyer-compliance-role-guard"
          />
        )}

        {combinedError && (
          <ComplianceErrorBanner
            message={combinedError}
            onRetry={retryAll}
            retrying={docsRes.status === 'loading' || reliabilityRes.status === 'loading'}
            testId="buyer-compliance-error-banner"
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <ComplianceSummaryCell
            label="Verified Statutory Docs"
            value={docsRes.status === 'live' ? String(counts.verified) : '—'}
            tone="positive"
          />
          <ComplianceSummaryCell
            label="Pending Verification"
            value={docsRes.status === 'live' ? String(counts.pending) : '—'}
            tone="warning"
          />
          <ComplianceSummaryCell
            label="Expiring / Expired / Rejected"
            value={docsRes.status === 'live' ? String(counts.attention) : '—'}
            tone="danger"
          />
        </div>

        <div
          role="group"
          aria-label="Filter compliance pack by statutory document type"
          className="flex flex-wrap gap-1.5 border-t border-[var(--ao-border)] pt-3"
        >
          {(['ALL', 'LABOUR_LICENSE', 'FSSAI', 'GST_REG', 'POLICE_VERIFICATION', 'INSURANCE'] as const).map(
            (typeCode) => (
              <button
                key={typeCode}
                type="button"
                aria-pressed={docTypeFilter === typeCode}
                onClick={() => setDocTypeFilter(typeCode)}
                className={`ao-focus min-h-11 px-3 rounded-[var(--ao-radius-md)] border text-xs font-medium whitespace-nowrap transition-colors ${
                  docTypeFilter === typeCode
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                }`}
              >
                {typeCode.replace(/_/g, ' ')}
              </button>
            )
          )}
        </div>
      </SurfaceCard>

      <DataTableShell
        testId="buyer-compliance-docs-table"
        ariaLabel="Deployed agency statutory readiness records"
        data={filteredDocs}
        columns={docColumns}
        loading={docsRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No property-scoped agency compliance records found yet.'
            : 'Sign in as a property Buyer to inspect deployed agency readiness.'
        }
        nextCursor={docsRes.data?.nextCursor ?? null}
        onNextPage={() => docsRes.data?.nextCursor && setCursor(docsRes.data.nextCursor)}
        onRefresh={canQuery ? retryAll : undefined}
      />

      <DataTableShell
        testId="buyer-compliance-partners-table"
        ariaLabel="Property deployed staffing agencies"
        data={
          reliabilityRes.status === 'live' && reliabilityRes.data ? reliabilityRes.data.items : []
        }
        columns={partnerColumns}
        loading={reliabilityRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No staffing partner activity recorded for this property yet.'
            : 'Partner operational totals appear once signed in.'
        }
        onRefresh={canQuery ? retryAll : undefined}
      />
    </section>
  );
}

export default BuyerComplianceRecordsPanel;
