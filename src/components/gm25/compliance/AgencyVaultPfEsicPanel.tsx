import React, { useEffect, useId, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Landmark } from 'lucide-react';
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
  COMPLIANCE_LIVE_BADGE,
  COMPLIANCE_OFFLINE_BADGE,
  ComplianceErrorBanner,
  ComplianceStatusText,
  ComplianceSummaryCell,
  MaskedRefCell,
  RoleRestrictionBanner,
  SignInRequiredNotice,
  formatComplianceResourceError,
} from './complianceShared';
import {
  agencyVaultResourceKey,
  agencyVaultSessionScope,
  evaluateMaskedRefInput,
} from './agencyVaultPrivacy';

export interface AgencyVaultPfEsicPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const MASKED_PF_ESIC_TAIL_RE = /^(?:UAN|ESI|EPF)-[0-9A-F]{4}$/;

export function AgencyVaultPfEsicPanel({ authToken, authUser }: AgencyVaultPfEsicPanelProps) {
  const headingId = useId();
  const maskedInputId = useId();
  const [cursor, setCursor] = useState<string | null>(null);
  const [maskedTagInput, setMaskedTagInput] = useState('');
  const [guardMessage, setGuardMessage] = useState<string | null>(null);
  const [guardValid, setGuardValid] = useState<boolean>(false);

  const isAllowed = authUser?.role === 'AGENCY' || authUser?.role === 'ADMIN';
  const canQuery = Boolean(authToken && isAllowed);

  // CPO #008 P0 (2): the resource cache key is scoped by the authenticated user id
  // AND role (plus tenant), so two identities inside one tenant never reuse each
  // other's cached compliance rows.
  const sessionScope = useMemo(() => agencyVaultSessionScope(authUser), [authUser]);

  // CPO #008 P0 (3): shared-device handover must not leave stale pagination or
  // form state behind for the next identity that signs in on this device.
  useEffect(() => {
    setCursor(null);
    setMaskedTagInput('');
    setGuardMessage(null);
    setGuardValid(false);
  }, [authToken, authUser?.sub, authUser?.tenantId, authUser?.role]);

  const vaultRes = usePilotOpsResource<PendingAgencyVaultPage>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: agencyVaultResourceKey(sessionScope, 'gm25-agency-pf-esic', cursor),
    // Destination-scoped route: the PF/ESIC doc_type allowlist is bound server-side, so an empty
    // bucket renders as an empty bucket instead of borrowing another bucket's documents.
    loader: (tok) => fetchPendingAgencyVault(tok, 'pf-esic', { limit: 25, cursor }),
    schema: pendingAgencyVaultPageSchema,
    previewData: null,
  });

  const vaultItems = useMemo(
    () => (vaultRes.status === 'live' && vaultRes.data ? vaultRes.data.items : []),
    [vaultRes.data, vaultRes.status]
  );

  const handleCheckMaskedReference = (raw: string) => {
    // CPO #008 P0 (1): the raw PII guard runs BEFORE any controlled-state update.
    // Rejected input is replaced by an empty value, so a raw UAN/Aadhaar/PAN/phone
    // can never reach `<input value>` — not even for a single render.
    const guard = evaluateMaskedRefInput(raw, {
      formatPattern: MASKED_PF_ESIC_TAIL_RE,
      formatErrorMessage:
        'Format must be UAN-XXXX, EPF-XXXX, or ESI-XXXX (masked 4-char tail only).',
      successMessage:
        'Masked tail format verified locally. EPFO/ESIC challan verification remains PENDING backend integration.',
    });
    setMaskedTagInput(guard.value);
    setGuardValid(guard.valid);
    setGuardMessage(guard.message);
  };

  const columns = useMemo<ColumnDef<PendingAgencyVaultItem, unknown>[]>(
    () => [
      {
        id: 'docType',
        header: 'Linked Vault Doc',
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
        cell: ({ row }) => <MaskedRefCell label="Vault" value={row.original.refMasked} />,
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
        id: 'verificationStatus',
        header: 'Verification State',
        enableSorting: false,
        cell: ({ row }) => <ComplianceStatusText status={row.original.verificationStatus} />,
      },
    ],
    []
  );

  const errorBannerMsg = formatComplianceResourceError(vaultRes);

  return (
    <section
      aria-labelledby={headingId}
      data-testid="gm25-agency-vault-pf-esic"
      className="space-y-4"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Landmark className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 id={headingId} className="text-base font-semibold text-[var(--ao-ink)]">
                PF &amp; ESIC Monthly Statutory Deposit Pack
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Destination: agency.vault.pf-esic · Masked UAN/ESIC tail check only · Raw 12-digit UAN,
              Aadhaar, and PAN numbers are strictly blocked.
            </p>
          </div>
          <span
            data-testid="agency-pf-esic-live-state"
            className={`font-mono text-xs font-semibold whitespace-nowrap ${
              vaultRes.status === 'live'
                ? 'text-[var(--ao-success-fg)]'
                : 'text-[var(--ao-warn-fg)]'
            }`}
          >
            {vaultRes.status === 'live' ? COMPLIANCE_LIVE_BADGE : COMPLIANCE_OFFLINE_BADGE}
          </span>
        </div>

        {!authToken && (
          <SignInRequiredNotice
            scopeLabel="PF & ESIC compliance readiness"
            testId="agency-pf-esic-auth-notice"
          />
        )}

        {authToken && !isAllowed && (
          <RoleRestrictionBanner
            allowedRolesLabel="AGENCY or ADMIN"
            currentRole={authUser?.role}
            testId="agency-pf-esic-role-guard"
          />
        )}

        {errorBannerMsg && (
          <ComplianceErrorBanner
            message={errorBannerMsg}
            onRetry={() => {
              setCursor(null);
              vaultRes.reload();
            }}
            retrying={vaultRes.status === 'loading'}
            testId="agency-pf-esic-error-banner"
          />
        )}

        <div
          role="status"
          data-testid="agency-pf-esic-honest-disclosure"
          className="rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] px-4 py-3 text-xs text-[var(--ao-warn-fg)] space-y-1"
        >
          <p className="font-semibold">
            Automated EPFO ECR &amp; ESIC Challan Verification: PENDING BACKEND INTEGRATION
          </p>
          <p>
            No synthetic ECR deposit rows are shown. Monthly TRRN / ESIC challan verification remains
            unverified until dedicated server verification routes are wired and CA-reviewed.
          </p>
        </div>

        {vaultRes.status === 'live' && vaultItems.length === 0 && (
          <div
            role="status"
            data-testid="agency-pf-esic-empty-state"
            className="rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] px-4 py-3 text-xs text-[var(--ao-warn-fg)]"
          >
            PF/ESIC verification pending — no live EPFO/ESIC feed connected. No PF/ESIC statutory
            document types are wired into the agency vault, so this list is intentionally empty
            rather than populated from labour-licence or GST records.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <ComplianceSummaryCell
            label="EPFO ECR Sync Status"
            value="PENDING REVIEW"
            tone="warning"
          />
          <ComplianceSummaryCell
            label="ESIC Challan Sync Status"
            value="PENDING REVIEW"
            tone="warning"
          />
          <ComplianceSummaryCell
            label="Linked Vault Baseline Docs"
            value={vaultRes.status === 'live' ? String(vaultItems.length) : '—'}
          />
        </div>

        <div className="border-t border-[var(--ao-border)] pt-4 space-y-2">
          <label
            htmlFor={maskedInputId}
            className="block text-xs font-medium text-[var(--ao-ink-soft)]"
          >
            Masked UAN / ESIC Reference Preflight Check (Format: UAN-1A2B or ESI-9C4D — raw 12-digit
            UAN/Aadhaar rejected)
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id={maskedInputId}
              type="text"
              value={maskedTagInput}
              onChange={(e) => handleCheckMaskedReference(e.target.value)}
              placeholder="UAN-1A2B"
              maxLength={14}
              className="ao-focus min-h-11 flex-1 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 font-mono text-xs text-[var(--ao-ink)]"
            />
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setMaskedTagInput('');
                setGuardMessage(null);
                setGuardValid(false);
              }}
              className="min-h-11 text-xs shrink-0"
            >
              Clear Check
            </Button>
          </div>
          {guardMessage && (
            <p
              role={guardValid ? 'status' : 'alert'}
              className={`text-xs font-medium ${
                guardValid ? 'text-[var(--ao-warn-fg)]' : 'text-[var(--ao-danger-fg)]'
              }`}
            >
              {guardMessage}
            </p>
          )}
        </div>
      </SurfaceCard>

      <DataTableShell
        testId="agency-pf-esic-vault-table"
        ariaLabel="Agency compliance vault baseline records"
        data={vaultItems}
        columns={columns}
        loading={vaultRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No baseline compliance vault records found for this agency.'
            : 'Sign in as AGENCY to verify vault baseline linkage.'
        }
        nextCursor={vaultRes.data?.nextCursor ?? null}
        onNextPage={() => vaultRes.data?.nextCursor && setCursor(vaultRes.data.nextCursor)}
        onRefresh={
          canQuery
            ? () => {
                setCursor(null);
                vaultRes.reload();
              }
            : undefined
        }
      />
    </section>
  );
}

export default AgencyVaultPfEsicPanel;
