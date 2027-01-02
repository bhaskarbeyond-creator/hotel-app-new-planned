import React, { useEffect, useId, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Shield } from 'lucide-react';
import { DataTableShell } from '../../DataTableShell';
import { Button, SurfaceCard } from '../../../ui';
import { usePilotOpsResource } from '../../../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../../../domain/productApiClient';
import { pilotOpsFetch } from '../../../domain/pilotOpsClient';
import {
  fetchPendingAgencyVault,
  pendingAgencyVaultPageSchema,
  type PendingAgencyVaultItem,
  type PendingAgencyVaultPage,
} from '../../../domain/waveMClient';
import {
  complianceDocPageSchema,
  complianceDocRecordSchema,
  type ComplianceDocRecord,
  type KeysetPage,
} from '../../../domain/waveCClient';
import {
  COMPLIANCE_LIVE_BADGE,
  COMPLIANCE_OFFLINE_BADGE,
  ComplianceErrorBanner,
  ComplianceStatusText,
  ComplianceSummaryCell,
  ISO_EXPIRY_DATE_RE,
  MASKED_DOC_REF_HINT,
  MASKED_DOC_REF_RE,
  MaskedRefCell,
  RoleRestrictionBanner,
  SignInRequiredNotice,
  detectRawCompliancePii,
  formatComplianceResourceError,
  sanitizeActionError,
  shortComplianceTs,
} from './complianceShared';
import {
  agencyVaultResourceKey,
  agencyVaultSessionScope,
  evaluateMaskedRefInput,
} from './agencyVaultPrivacy';

export interface AgencyVaultInsurancePanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

export function AgencyVaultInsurancePanel({
  authToken,
  authUser,
}: AgencyVaultInsurancePanelProps) {
  const headingId = useId();
  const refInputId = useId();
  const expiryInputId = useId();

  const [cursor, setCursor] = useState<string | null>(null);
  const [policyRefMasked, setPolicyRefMasked] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formNotice, setFormNotice] = useState<string | null>(null);

  const isAllowed = authUser?.role === 'AGENCY' || authUser?.role === 'ADMIN';
  const canQuery = Boolean(authToken && isAllowed);

  // CPO #008 P0 (2): the resource cache key is scoped by the authenticated user id
  // AND role (plus tenant), so two identities inside one tenant never reuse each
  // other's cached compliance rows.
  const sessionScope = useMemo(() => agencyVaultSessionScope(authUser), [authUser]);

  // CPO #008 P0 (3): shared-device handover must not leave stale pagination, form
  // input, notice or error state behind for the next identity on this device.
  useEffect(() => {
    setCursor(null);
    setPolicyRefMasked('');
    setExpiryDate('');
    setFormError(null);
    setFormNotice(null);
  }, [authToken, authUser?.sub, authUser?.tenantId, authUser?.role]);

  const docsRes = usePilotOpsResource<PendingAgencyVaultPage>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: agencyVaultResourceKey(sessionScope, 'gm25-agency-insurance', cursor),
    loader: (tok) => fetchPendingAgencyVault(tok, 'insurance', { limit: 25, cursor }),
    schema: pendingAgencyVaultPageSchema,
    previewData: null,
  });

  // No client-side doc_type filter: the insurance route binds ['INSURANCE'] server-side.
  const insuranceDocs = useMemo(
    () => (docsRes.status === 'live' && docsRes.data ? docsRes.data.items : []),
    [docsRes.data, docsRes.status]
  );

  const handleRefChange = (nextRaw: string) => {
    // CPO #008 P0 (1): the raw PII guard runs BEFORE any controlled-state update.
    // Rejected input is replaced by an empty value, so a raw UAN/Aadhaar/PAN/phone
    // can never reach `<input value>` — not even for a single render.
    const guard = evaluateMaskedRefInput(nextRaw, {
      formatPattern: MASKED_DOC_REF_RE,
      formatErrorMessage: `Masked policy ref must match ${MASKED_DOC_REF_HINT} (e.g. INS-4B8E).`,
    });
    // Format feedback stays on submit for this form; only a PII block is surfaced live.
    setFormError(guard.piiBlocked ? guard.message : null);
    setPolicyRefMasked(guard.value);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isAllowed) return;
    setFormError(null);
    setFormNotice(null);

    const normalizedRef = policyRefMasked.trim().toUpperCase();
    const piiErr = detectRawCompliancePii(normalizedRef);
    if (piiErr) {
      setFormError(piiErr);
      return;
    }
    if (!MASKED_DOC_REF_RE.test(normalizedRef)) {
      setFormError(`Masked policy ref must match ${MASKED_DOC_REF_HINT} (e.g. INS-4B8E).`);
      return;
    }
    if (!ISO_EXPIRY_DATE_RE.test(expiryDate.trim())) {
      setFormError('Policy expiry date must be a valid YYYY-MM-DD date.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await pilotOpsFetch('/api/v1/marketplace/compliance-docs', complianceDocRecordSchema, {
        method: 'POST',
        authToken,
        body: {
          ...(authUser?.role === 'ADMIN' ? { agencyUserId: authUser.sub } : {}),
          docType: 'INSURANCE',
          refMasked: normalizedRef,
          expiryDate: expiryDate.trim(),
        },
      });
      if (!res.ok) {
        setFormError(sanitizeActionError(res.code, res.error));
        return;
      }
      setPolicyRefMasked('');
      setExpiryDate('');
      setFormNotice(
        'Submitted liability cover certificate metadata as PENDING verification (checker review required).'
      );
      docsRes.reload();
    } catch {
      setFormError('NETWORK_ERROR: Unable to submit liability cover metadata — check connection and retry.');
    } finally {
      setSubmitting(false);
    }
  };

  const columns = useMemo<ColumnDef<PendingAgencyVaultItem, unknown>[]>(
    () => [
      {
        id: 'refMasked',
        header: 'Masked Policy Ref',
        enableSorting: false,
        cell: ({ row }) => <MaskedRefCell label="Cover" value={row.original.refMasked} />,
      },
      {
        id: 'expiryDate',
        header: 'Cover Expiry (IST)',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink)]">
            {row.original.expiryDate}
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Submission State',
        enableSorting: false,
        cell: ({ row }) => <ComplianceStatusText status={row.original.status} />,
      },
      {
        id: 'effectiveStatus',
        header: 'Effective Gate',
        enableSorting: false,
        cell: ({ row }) => <ComplianceStatusText status={row.original.effectiveStatus} />,
      },
      {
        id: 'createdAt',
        header: 'Recorded',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-muted)]">
            {shortComplianceTs(row.original.createdAt)}
          </span>
        ),
      },
    ],
    []
  );

  const errorBannerMsg = formatComplianceResourceError(docsRes);

  return (
    <section
      aria-labelledby={headingId}
      data-testid="gm25-agency-vault-insurance"
      className="space-y-4"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 id={headingId} className="text-base font-semibold text-[var(--ao-ink)]">
                Group Accident &amp; Venue Liability Cover
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Destination: agency.vault.insurance · Masked policy references only · Newly submitted
              policies remain PENDING until verified by an independent checker.
            </p>
          </div>
          <span
            data-testid="agency-insurance-live-state"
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
            scopeLabel="liability insurance cover records"
            testId="agency-insurance-auth-notice"
          />
        )}

        {authToken && !isAllowed && (
          <RoleRestrictionBanner
            allowedRolesLabel="AGENCY or ADMIN"
            currentRole={authUser?.role}
            testId="agency-insurance-role-guard"
          />
        )}

        {errorBannerMsg && (
          <ComplianceErrorBanner
            message={errorBannerMsg}
            onRetry={() => {
              setCursor(null);
              docsRes.reload();
            }}
            retrying={docsRes.status === 'loading'}
            testId="agency-insurance-error-banner"
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <ComplianceSummaryCell
            label="Verified Cover Policies"
            value={
              docsRes.status === 'live'
                ? String(insuranceDocs.filter((d) => d.effectiveStatus === 'VERIFIED').length)
                : '—'
            }
            tone="positive"
          />
          <ComplianceSummaryCell
            label="Pending Verification"
            value={
              docsRes.status === 'live'
                ? String(insuranceDocs.filter((d) => d.effectiveStatus === 'PENDING').length)
                : '—'
            }
            tone="warning"
          />
          <ComplianceSummaryCell
            label="Expiring / Expired"
            value={
              docsRes.status === 'live'
                ? String(
                    insuranceDocs.filter(
                      (d) =>
                        d.effectiveStatus === 'EXPIRING_SOON' || d.effectiveStatus === 'EXPIRED'
                    ).length
                  )
                : '—'
            }
            tone="danger"
          />
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="border-t border-[var(--ao-border)] pt-4 space-y-3">
          <h3 className="text-xs font-semibold text-[var(--ao-ink)]">
            Submit Masked Liability Certificate (Starts Pending Verification)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor={refInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Masked Policy Ref ({MASKED_DOC_REF_HINT})
              </label>
              <input
                id={refInputId}
                type="text"
                value={policyRefMasked}
                onChange={(e) => handleRefChange(e.target.value)}
                placeholder="INS-4B8E9A"
                maxLength={14}
                className="ao-focus min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 font-mono text-xs text-[var(--ao-ink)]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor={expiryInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Policy Expiry Date (YYYY-MM-DD)
              </label>
              <input
                id={expiryInputId}
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="ao-focus min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 font-mono text-xs text-[var(--ao-ink)]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[var(--ao-muted)]">
              Zero raw Aadhaar, PAN, UAN, or personal policy holder phone digits allowed.
            </p>
            <Button
              type="submit"
              variant="primary"
              disabled={!canQuery || submitting}
              className="min-h-11 text-xs"
            >
              {submitting ? 'Submitting…' : 'Submit Liability Cover'}
            </Button>
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-3.5 py-2.5 text-xs text-[var(--ao-danger-fg)]"
            >
              {formError}
            </div>
          )}
          {formNotice && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-3.5 py-2.5 text-xs text-[var(--ao-success-fg)]"
            >
              {formNotice}
            </div>
          )}
        </form>
      </SurfaceCard>

      <DataTableShell
        testId="agency-insurance-table"
        ariaLabel="Agency liability cover certificates"
        data={insuranceDocs}
        columns={columns}
        loading={docsRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No insurance certificates recorded for this agency yet.'
            : 'Sign in as AGENCY to inspect active liability certificates.'
        }
        nextCursor={docsRes.data?.nextCursor ?? null}
        onNextPage={() => docsRes.data?.nextCursor && setCursor(docsRes.data.nextCursor)}
        onRefresh={
          canQuery
            ? () => {
                setCursor(null);
                docsRes.reload();
              }
            : undefined
        }
      />
    </section>
  );
}

export default AgencyVaultInsurancePanel;
