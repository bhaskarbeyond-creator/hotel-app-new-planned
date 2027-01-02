import React, { useEffect, useId, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Award } from 'lucide-react';
import { DataTableShell } from '../../DataTableShell';
import { Button, SurfaceCard } from '../../../ui';
import { usePilotOpsResource } from '../../../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../../../domain/productApiClient';
import {
  fetchPendingAgencyVault,
  pendingAgencyVaultPageSchema,
  type PendingAgencyVaultItem,
  type PendingAgencyVaultPage,
} from '../../../domain/waveMClient';
import {
  createSpecialistLicence,
  fetchSpecialistLicences,
  specialistLicenceListResponseSchema,
  type SpecialistLicence,
  type SpecialistLicenceListResponse,
} from '../../../domain/waveOClient';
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
} from './complianceShared';
import {
  agencyVaultResourceKey,
  agencyVaultSessionScope,
  evaluateMaskedRefInput,
} from './agencyVaultPrivacy';

export interface AgencyVaultLicencesPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

type LicenceCategory = 'BARTENDER' | 'FSSAI_FOOD' | 'FIRE_SAFETY' | 'FIRST_AID';

export function AgencyVaultLicencesPanel({
  authToken,
  authUser,
}: AgencyVaultLicencesPanelProps) {
  const headingId = useId();
  const categoryId = useId();
  const refInputId = useId();
  const expiryInputId = useId();

  const [cursor, setCursor] = useState<string | null>(null);
  const [licenceCategory, setLicenceCategory] = useState<LicenceCategory>('FSSAI_FOOD');
  const [refMasked, setRefMasked] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formNotice, setFormNotice] = useState<string | null>(null);

  const isAllowed = authUser?.role === 'AGENCY' || authUser?.role === 'ADMIN';
  const canQuery = Boolean(authToken && isAllowed);

  // CPO #008 P0 (2): BOTH compliance resources (statutory vault + specialist
  // licences) are scoped by the authenticated user id AND role (plus tenant).
  const sessionScope = useMemo(() => agencyVaultSessionScope(authUser), [authUser]);

  // CPO #008 P0 (3): shared-device handover must not leave stale pagination, form
  // input, notice or error state behind for the next identity on this device.
  useEffect(() => {
    setCursor(null);
    setLicenceCategory('FSSAI_FOOD');
    setRefMasked('');
    setExpiryDate('');
    setFormError(null);
    setFormNotice(null);
  }, [authToken, authUser?.sub, authUser?.tenantId, authUser?.role]);

  const vaultRes = usePilotOpsResource<PendingAgencyVaultPage>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: agencyVaultResourceKey(sessionScope, 'gm25-agency-vault-lic', cursor),
    // Destination-scoped route: the licences doc_type allowlist is bound server-side, so no
    // client-side filter (and no post-pagination truncation of real licences) is needed or allowed.
    loader: (tok) => fetchPendingAgencyVault(tok, 'licences', { limit: 25, cursor }),
    schema: pendingAgencyVaultPageSchema,
    previewData: null,
  });

  const specialistRes = usePilotOpsResource<SpecialistLicenceListResponse>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: agencyVaultResourceKey(sessionScope, 'gm25-agency-specialist-lic'),
    loader: (tok) => fetchSpecialistLicences(tok, { limit: 25, dir: 'desc' }),
    schema: specialistLicenceListResponseSchema,
    previewData: null,
  });

  const statutoryLicences = useMemo(
    () => (vaultRes.status === 'live' && vaultRes.data ? vaultRes.data.items : []),
    [vaultRes.data, vaultRes.status]
  );

  const specialistLicences = useMemo(
    () => (specialistRes.status === 'live' && specialistRes.data ? specialistRes.data.items : []),
    [specialistRes.data, specialistRes.status]
  );

  const handleRefChange = (nextRaw: string) => {
    // CPO #008 P0 (1): the raw PII guard runs BEFORE any controlled-state update.
    // Rejected input is replaced by an empty value, so a raw UAN/Aadhaar/PAN/phone
    // can never reach `<input value>` — not even for a single render.
    const guard = evaluateMaskedRefInput(nextRaw, {
      formatPattern: MASKED_DOC_REF_RE,
      formatErrorMessage: `Masked reference must match ${MASKED_DOC_REF_HINT}.`,
    });
    // Format feedback stays on submit for this form; only a PII block is surfaced live.
    setFormError(guard.piiBlocked ? guard.message : null);
    setRefMasked(guard.value);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isAllowed) return;
    setFormError(null);
    setFormNotice(null);

    const normalizedRef = refMasked.trim().toUpperCase();
    const piiErr = detectRawCompliancePii(normalizedRef);
    if (piiErr) {
      setFormError(piiErr);
      return;
    }
    if (!MASKED_DOC_REF_RE.test(normalizedRef)) {
      setFormError(`Masked reference must match ${MASKED_DOC_REF_HINT}.`);
      return;
    }
    if (!ISO_EXPIRY_DATE_RE.test(expiryDate.trim())) {
      setFormError('Expiry date must be a valid YYYY-MM-DD calendar date.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await createSpecialistLicence(authToken, {
        licenceCategory,
        refMasked: normalizedRef,
        expiryDate: expiryDate.trim(),
      });
      if (!res.ok) {
        setFormError(sanitizeActionError(res.code, res.error));
        return;
      }
      setRefMasked('');
      setExpiryDate('');
      setFormNotice(
        `Submitted ${res.data.licence.licenceCategory.replace(/_/g, ' ')} metadata as PENDING external review.`
      );
      specialistRes.reload();
    } catch {
      setFormError('NETWORK_ERROR: Unable to submit licence metadata — check connection and retry.');
    } finally {
      setSubmitting(false);
    }
  };

  const vaultCols = useMemo<ColumnDef<PendingAgencyVaultItem, unknown>[]>(
    () => [
      {
        id: 'docType',
        header: 'Statutory Registration',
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
        cell: ({ row }) => <MaskedRefCell label="Licence" value={row.original.refMasked} />,
      },
      {
        id: 'expiryDate',
        header: 'Expiry (IST)',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink)]">
            {row.original.expiryDate}
          </span>
        ),
      },
      {
        id: 'istStatus',
        header: 'IST Window',
        enableSorting: false,
        cell: ({ row }) => <ComplianceStatusText status={row.original.istStatus} />,
      },
      {
        id: 'verificationStatus',
        header: 'Verification',
        enableSorting: false,
        cell: ({ row }) => <ComplianceStatusText status={row.original.verificationStatus} />,
      },
    ],
    []
  );

  const specialistCols = useMemo<ColumnDef<SpecialistLicence, unknown>[]>(
    () => [
      {
        id: 'category',
        header: 'Specialist Category',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium text-[var(--ao-ink)]">
            {row.original.licenceCategory.replace(/_/g, ' ')}
          </span>
        ),
      },
      {
        id: 'refMasked',
        header: 'Masked Ref',
        enableSorting: false,
        cell: ({ row }) => <MaskedRefCell label="Cert" value={row.original.refMasked} />,
      },
      {
        id: 'expiryDate',
        header: 'Expiry (IST)',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink)]">
            {row.original.expiryDate}
          </span>
        ),
      },
      {
        id: 'istStatus',
        header: 'IST Window',
        enableSorting: false,
        cell: ({ row }) => <ComplianceStatusText status={row.original.istStatus} />,
      },
      {
        id: 'status',
        header: 'Approval Status',
        enableSorting: false,
        cell: ({ row }) => <ComplianceStatusText status={row.original.status} />,
      },
    ],
    []
  );

  const combinedError =
    formatComplianceResourceError(vaultRes) ?? formatComplianceResourceError(specialistRes);

  const retryAll = () => {
    setCursor(null);
    vaultRes.reload();
    specialistRes.reload();
  };

  return (
    <section
      aria-labelledby={headingId}
      data-testid="gm25-agency-vault-licences"
      className="space-y-4"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Award className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 id={headingId} className="text-base font-semibold text-[var(--ao-ink)]">
                Labour &amp; Hospitality Specialist Licences
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Destination: agency.vault.licences · Masked licence references only · Newly submitted
              licences remain PENDING until independent admin review.
            </p>
          </div>
          <span
            data-testid="agency-licences-live-state"
            className={`font-mono text-xs font-semibold whitespace-nowrap ${
              vaultRes.status === 'live' || specialistRes.status === 'live'
                ? 'text-[var(--ao-success-fg)]'
                : 'text-[var(--ao-warn-fg)]'
            }`}
          >
            {vaultRes.status === 'live' || specialistRes.status === 'live'
              ? COMPLIANCE_LIVE_BADGE
              : COMPLIANCE_OFFLINE_BADGE}
          </span>
        </div>

        {!authToken && (
          <SignInRequiredNotice
            scopeLabel="agency labour & specialist licences"
            testId="agency-licences-auth-notice"
          />
        )}

        {authToken && !isAllowed && (
          <RoleRestrictionBanner
            allowedRolesLabel="AGENCY or ADMIN"
            currentRole={authUser?.role}
            testId="agency-licences-role-guard"
          />
        )}

        {combinedError && (
          <ComplianceErrorBanner
            message={combinedError}
            onRetry={retryAll}
            retrying={vaultRes.status === 'loading' || specialistRes.status === 'loading'}
            testId="agency-licences-error-banner"
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <ComplianceSummaryCell
            label="Statutory Registrations"
            value={vaultRes.status === 'live' ? String(statutoryLicences.length) : '—'}
          />
          <ComplianceSummaryCell
            label="Specialist Certs"
            value={specialistRes.status === 'live' ? String(specialistLicences.length) : '—'}
          />
          <ComplianceSummaryCell
            label="Expiring Soon / Expired"
            value={
              vaultRes.status === 'live'
                ? String(statutoryLicences.filter((i) => i.istStatus !== 'VALID').length)
                : '—'
            }
            tone="warning"
          />
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="border-t border-[var(--ao-border)] pt-4 space-y-3">
          <h3 className="text-xs font-semibold text-[var(--ao-ink)]">
            Register Masked Specialist Licence (Always Starts Pending Verification)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label htmlFor={categoryId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Licence Category
              </label>
              <select
                id={categoryId}
                value={licenceCategory}
                onChange={(e) => setLicenceCategory(e.target.value as LicenceCategory)}
                className="ao-focus min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-xs text-[var(--ao-ink)]"
              >
                <option value="FSSAI_FOOD">FSSAI Food Handler</option>
                <option value="BARTENDER">Bartender / Bar Permit</option>
                <option value="FIRE_SAFETY">Fire Safety</option>
                <option value="FIRST_AID">First Aid</option>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor={refInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Masked Licence Ref ({MASKED_DOC_REF_HINT})
              </label>
              <input
                id={refInputId}
                type="text"
                value={refMasked}
                onChange={(e) => handleRefChange(e.target.value)}
                placeholder="FSS-1A2B3C"
                maxLength={14}
                className="ao-focus min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 font-mono text-xs text-[var(--ao-ink)]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor={expiryInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Expiry Date (YYYY-MM-DD)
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
              Never enter full Aadhaar, PAN, UAN, or phone numbers.
            </p>
            <Button
              type="submit"
              variant="primary"
              disabled={!canQuery || submitting}
              className="min-h-11 text-xs"
            >
              {submitting ? 'Submitting…' : 'Submit Masked Licence'}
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
        testId="agency-licences-vault-table"
        ariaLabel="Agency statutory registrations"
        data={statutoryLicences}
        columns={vaultCols}
        loading={vaultRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No statutory registrations recorded in your agency vault yet.'
            : 'Sign in as AGENCY to view statutory registration validity.'
        }
        nextCursor={vaultRes.data?.nextCursor ?? null}
        onNextPage={() => vaultRes.data?.nextCursor && setCursor(vaultRes.data.nextCursor)}
        onRefresh={canQuery ? retryAll : undefined}
      />

      <DataTableShell
        testId="agency-licences-specialist-table"
        ariaLabel="Hospitality specialist licences"
        data={specialistLicences}
        columns={specialistCols}
        loading={specialistRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No specialist licences registered yet.'
            : 'Specialist certificates appear after signing in.'
        }
        onRefresh={canQuery ? retryAll : undefined}
      />
    </section>
  );
}

export default AgencyVaultLicencesPanel;
