import React, { useId, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { FileCheck2 } from 'lucide-react';
import { DataTableShell } from '../../DataTableShell';
import { Button, SurfaceCard } from '../../../ui';
import { usePilotOpsResource } from '../../../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../../../domain/productApiClient';
import { pilotOpsFetch } from '../../../domain/pilotOpsClient';
import {
  complianceDocPageSchema,
  complianceDocRecordSchema,
  fetchComplianceDocs,
  type ComplianceDocRecord,
  type KeysetPage,
} from '../../../domain/waveCClient';
import {
  fetchMarketplaceGates,
  marketplaceGatesResponseSchema,
  type MarketplaceGatesResponse,
} from '../../../domain/waveMClient';
import {
  COMPLIANCE_LIVE_BADGE,
  COMPLIANCE_OFFLINE_BADGE,
  ComplianceErrorBanner,
  ComplianceStatusText,
  ComplianceSummaryCell,
  MaskedRefCell,
  RoleRestrictionBanner,
  SignInRequiredNotice,
  detectRawCompliancePii,
  formatComplianceResourceError,
  sanitizeActionError,
  shortComplianceTs,
} from './complianceShared';

export interface AdminComplianceVendorDocsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

type AdminDocFilter = 'ALL' | 'PENDING' | 'EXPIRING_SOON' | 'EXPIRED' | 'VERIFIED' | 'REJECTED';

export function AdminComplianceVendorDocsPanel({
  authToken,
  authUser,
}: AdminComplianceVendorDocsPanelProps) {
  const headingId = useId();
  const noteInputId = useId();
  const [cursor, setCursor] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<AdminDocFilter>('ALL');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const isAdmin = authUser?.role === 'ADMIN';
  const canQuery = Boolean(authToken && isAdmin);

  const docsRes = usePilotOpsResource<KeysetPage<ComplianceDocRecord>>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-admin-docs|${authUser?.tenantId ?? 'anon'}|${cursor ?? ''}`,
    loader: (tok) => fetchComplianceDocs(tok, { limit: 25, cursor, sort: 'createdAt', dir: 'desc' }),
    schema: complianceDocPageSchema,
    previewData: null,
  });

  const gatesRes = usePilotOpsResource<MarketplaceGatesResponse>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-admin-gates|${authUser?.tenantId ?? 'anon'}`,
    loader: (tok) => fetchMarketplaceGates(tok),
    schema: marketplaceGatesResponseSchema,
    previewData: null,
  });

  const filteredDocs = useMemo(() => {
    const items = docsRes.status === 'live' && docsRes.data ? docsRes.data.items : [];
    if (statusFilter === 'ALL') return items;
    return items.filter((doc) => doc.effectiveStatus === statusFilter || doc.status === statusFilter);
  }, [docsRes.data, docsRes.status, statusFilter]);

  const handleReviewDecision = async (docId: string, decision: 'VERIFIED' | 'REJECTED') => {
    if (!authToken || !isAdmin) return;
    setActionError(null);
    setActionNotice(null);
    const trimmedNote = reviewNote.trim();
    const piiErr = detectRawCompliancePii(trimmedNote);
    if (piiErr) {
      setActionError(piiErr);
      return;
    }

    setReviewBusyId(docId);
    try {
      const res = await pilotOpsFetch(
        `/api/v1/marketplace/compliance-docs/${encodeURIComponent(docId)}/review`,
        complianceDocRecordSchema,
        {
          method: 'POST',
          authToken,
          body: {
            decision,
            reviewNote: trimmedNote || null,
          },
        }
      );
      if (!res.ok) {
        setActionError(sanitizeActionError(res.code, res.error));
        return;
      }
      setReviewNote('');
      setActionNotice(
        `Recorded ${decision.toLowerCase()} maker-checker decision for document ${docId.slice(0, 8)}.`
      );
      docsRes.reload();
      gatesRes.reload();
    } catch {
      setActionError('NETWORK_ERROR: Unable to submit compliance review — check connection and retry.');
    } finally {
      setReviewBusyId(null);
    }
  };

  const columns = useMemo<ColumnDef<ComplianceDocRecord, unknown>[]>(
    () => [
      {
        id: 'docType',
        header: 'Statutory Doc',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium text-[var(--ao-ink)]">
            {row.original.docType.replace(/_/g, ' ')}
          </span>
        ),
      },
      {
        id: 'refMasked',
        header: 'Masked Ref',
        enableSorting: false,
        cell: ({ row }) => <MaskedRefCell label="Ref" value={row.original.refMasked} />,
      },
      {
        id: 'agency',
        header: 'Agency Scope',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--ao-ink-soft)] ao-tabular">
            AGN-{row.original.agencyUserId.slice(0, 6).toUpperCase()}
          </span>
        ),
      },
      {
        id: 'expiryDate',
        header: 'Expiry (IST)',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--ao-ink)] ao-tabular">
            {row.original.expiryDate}
          </span>
        ),
      },
      {
        id: 'effectiveStatus',
        header: 'Effective State',
        enableSorting: false,
        cell: ({ row }) => <ComplianceStatusText status={row.original.effectiveStatus} />,
      },
      {
        id: 'createdAt',
        header: 'Submitted',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--ao-muted)] ao-tabular">
            {shortComplianceTs(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: 'Maker-Checker Review',
        enableSorting: false,
        cell: ({ row }) => {
          const busy = reviewBusyId === row.original.id;
          return (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => void handleReviewDecision(row.original.id, 'VERIFIED')}
                className="min-h-11 px-3 text-xs text-[var(--ao-success-fg)] border-[var(--ao-success-border)]"
              >
                Verify
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => void handleReviewDecision(row.original.id, 'REJECTED')}
                className="min-h-11 px-3 text-xs text-[var(--ao-danger-fg)] border-[var(--ao-danger-border)]"
              >
                Reject
              </Button>
            </div>
          );
        },
      },
    ],
    [reviewBusyId, reviewNote]
  );

  const combinedError =
    formatComplianceResourceError(docsRes) ?? formatComplianceResourceError(gatesRes);

  const retryAll = () => {
    setCursor(null);
    docsRes.reload();
    gatesRes.reload();
  };

  return (
    <section
      aria-labelledby={headingId}
      data-testid="gm25-admin-compliance-vendor-docs"
      className="space-y-4"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 id={headingId} className="text-base font-semibold text-[var(--ao-ink)]">
                Agency Statutory Docs &amp; Maker-Checker Verification
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Destination: admin.compliance.vendor-docs · Masked vendor refs only · Separate checker
              required before marking documents verified.
            </p>
          </div>
          <span
            data-testid="admin-vendor-docs-live-state"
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
            scopeLabel="agency statutory documents"
            testId="admin-vendor-docs-auth-notice"
          />
        )}

        {authToken && !isAdmin && (
          <RoleRestrictionBanner
            allowedRolesLabel="ADMIN"
            currentRole={authUser?.role}
            testId="admin-vendor-docs-role-guard"
          />
        )}

        {combinedError && (
          <ComplianceErrorBanner
            message={combinedError}
            onRetry={retryAll}
            retrying={docsRes.status === 'loading' || gatesRes.status === 'loading'}
            testId="admin-vendor-docs-error-banner"
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <ComplianceSummaryCell
            label="Verified Agency Docs (IST)"
            value={
              gatesRes.status === 'live' && gatesRes.data
                ? String(gatesRes.data.verifiedAgencyDocsCount)
                : '—'
            }
            tone="positive"
          />
          <ComplianceSummaryCell
            label="Expired Agency Docs (IST)"
            value={
              gatesRes.status === 'live' && gatesRes.data
                ? String(gatesRes.data.expiredAgencyDocsCount)
                : '—'
            }
            tone="danger"
          />
          <ComplianceSummaryCell
            label="Loaded Queue Items"
            value={docsRes.status === 'live' && docsRes.data ? String(docsRes.data.items.length) : '—'}
          />
        </div>

        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 border-t border-[var(--ao-border)] pt-4">
          <div className="flex-1 max-w-md space-y-1">
            <label
              htmlFor={noteInputId}
              className="block text-xs font-medium text-[var(--ao-ink-soft)]"
            >
              Checker Review Note (optional, zero raw Aadhaar/PAN/UAN)
            </label>
            <input
              id={noteInputId}
              type="text"
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder="e.g. Verified against sealed PDF certificate"
              maxLength={240}
              className="ao-focus min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-xs text-[var(--ao-ink)]"
            />
          </div>

          <div role="group" aria-label="Filter compliance documents by status" className="flex flex-wrap gap-1.5">
            {(['ALL', 'PENDING', 'EXPIRING_SOON', 'EXPIRED', 'VERIFIED', 'REJECTED'] as const).map(
              (filterId) => (
                <button
                  key={filterId}
                  type="button"
                  aria-pressed={statusFilter === filterId}
                  onClick={() => setStatusFilter(filterId)}
                  className={`ao-focus min-h-11 px-3 rounded-[var(--ao-radius-md)] border text-xs font-medium whitespace-nowrap transition-colors ${
                    statusFilter === filterId
                      ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                      : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                  }`}
                >
                  {filterId.replace(/_/g, ' ')}
                </button>
              )
            )}
          </div>
        </div>

        {actionError && (
          <div
            role="alert"
            className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-3.5 py-2.5 text-xs text-[var(--ao-danger-fg)]"
          >
            {actionError}
          </div>
        )}
        {actionNotice && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-3.5 py-2.5 text-xs text-[var(--ao-success-fg)]"
          >
            {actionNotice}
          </div>
        )}
      </SurfaceCard>

      <DataTableShell
        testId="admin-vendor-docs-table"
        ariaLabel="Agency statutory compliance documents"
        data={filteredDocs}
        columns={columns}
        loading={docsRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No agency statutory compliance records match the active filter.'
            : 'Sign in as ADMIN to inspect vendor compliance records.'
        }
        nextCursor={docsRes.data?.nextCursor ?? null}
        onNextPage={() => docsRes.data?.nextCursor && setCursor(docsRes.data.nextCursor)}
        onRefresh={canQuery ? retryAll : undefined}
      />
    </section>
  );
}

export default AdminComplianceVendorDocsPanel;
