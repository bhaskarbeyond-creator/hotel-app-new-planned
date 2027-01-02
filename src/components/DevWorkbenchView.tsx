/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { Suspense, lazy, useState } from 'react';
import { Download } from 'lucide-react';
import type { ZipBuildSummary } from '../utils/zipPackager';
import { useI18n } from '../i18n';
import type { ClientSessionUser } from '../domain/productApiClient';
// Phase 0: DEV-only utilities live in this lazy stylesheet (see .gitignore).
import './devWorkbench.css';

const ExecutiveView = lazy(() =>
  import('../views/ExecutiveView').then((m) => ({ default: m.ExecutiveView }))
);
const AuditView = lazy(() =>
  import('../views/AuditView').then((m) => ({ default: m.AuditView }))
);
const CommercialView = lazy(() =>
  import('../views/CommercialView').then((m) => ({ default: m.CommercialView }))
);
const ArchitectureView = lazy(() =>
  import('../views/ArchitectureView').then((m) => ({ default: m.ArchitectureView }))
);
const PrototypeView = lazy(() =>
  import('../views/PrototypeView').then((m) => ({ default: m.PrototypeView }))
);
const WireframesView = lazy(() =>
  import('../views/WireframesView').then((m) => ({ default: m.WireframesView }))
);
const ProductShellView = lazy(() =>
  import('../views/ProductShellView').then((m) => ({ default: m.ProductShellView }))
);
const EnterpriseHubView = lazy(() =>
  import('../views/EnterpriseHubView').then((m) => ({ default: m.EnterpriseHubView }))
);
const PWAInstallButton = lazy(() =>
  import('./PWAInstallButton').then((m) => ({ default: m.PWAInstallButton }))
);

export type DevWorkbenchSection =
  | 'executive'
  | 'audit'
  | 'commercial'
  | 'architecture'
  | 'prototype'
  | 'wireframes'
  | 'hub'
  | 'live';

export interface DevWorkbenchProductProps {
  authToken: string | null;
  onAuthTokenChange: (next: string | null) => void;
  authUser: ClientSessionUser | null;
  onAuthUserChange: (next: ClientSessionUser | null) => void;
  onSelectedBookingIdChange: (next: string | null) => void;
  initialPersistenceMode: string;
  onPersistenceModeChange: (next: string) => void;
  initialAudience: string;
  onAudienceChange: (next: string) => void;
}

export interface DevWorkbenchViewProps {
  section: DevWorkbenchSection;
  viewMode: 'product' | 'engineering';
  onJumpTo: (next: DevWorkbenchSection) => void;
  productAuthToken: string | null;
  productAuthUser: ClientSessionUser | null;
  productSelectedBookingId: string | null;
  productProps: DevWorkbenchProductProps;
}

export function DevWorkbenchHeaderActions() {
  const { t } = useI18n();
  const [zipLoading, setZipLoading] = useState(false);
  const [zipSummary, setZipSummary] = useState<ZipBuildSummary | null>(null);
  const [zipError, setZipError] = useState('');

  const handleDownloadZip = async () => {
    setZipLoading(true);
    setZipError('');
    try {
      const { generateAndDownloadV122Zip } = await import('../utils/zipPackager');
      const summary = await generateAndDownloadV122Zip();
      setZipSummary(summary);
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'ZIP export failed.');
    } finally {
      setZipLoading(false);
    }
  };

  return (
    <>
      <Suspense fallback={null}>
        <PWAInstallButton />
      </Suspense>
      <button
        type="button"
        onClick={handleDownloadZip}
        disabled={zipLoading}
        className="ao-focus inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-[var(--ao-inverse)] bg-[var(--ao-petrol)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-petrol-dark)] disabled:bg-[var(--ao-disabled-bg)] disabled:text-[var(--ao-disabled-fg)] transition-colors whitespace-nowrap shrink-0 min-h-11 min-w-11"
      >
        <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">{zipLoading ? t('header.packaging') : t('header.pack')}</span>
        <span className="sm:hidden">{zipLoading ? '...' : t('header.packShort')}</span>
      </button>
      {zipSummary && (
        <div
          role="status"
          className="fixed top-0 right-2 z-[var(--ao-z-header)] flex items-center justify-between gap-2 px-4 py-3 bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] text-[var(--ao-success-fg)] rounded-[var(--ao-radius-md)] text-sm shadow-[var(--ao-elevation-2)]"
        >
          <div>
            <strong>Downloaded {zipSummary.filename}</strong> ({zipSummary.fileCount} files,{' '}
            {(zipSummary.sizeBytes / 1024).toFixed(1)} KB). Manifest SHA-256:{' '}
            <span className="ao-tabular text-xs">{zipSummary.manifestSha256.slice(0, 16)}…</span>
          </div>
          <button
            type="button"
            onClick={() => setZipSummary(null)}
            className="ao-focus min-h-11 min-w-11 px-2 text-xs font-semibold underline whitespace-nowrap"
          >
            {t('action.dismiss')}
          </button>
        </div>
      )}
      {zipError && (
        <div
          role="alert"
          className="fixed top-0 right-2 z-[var(--ao-z-header)] px-4 py-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] text-sm shadow-[var(--ao-elevation-2)]"
        >
          {zipError}
        </div>
      )}
    </>
  );
}

export function DevWorkbenchView({
  section,
  viewMode,
  onJumpTo,
  productAuthToken,
  productAuthUser,
  productSelectedBookingId,
  productProps,
}: DevWorkbenchViewProps) {
  return (
    <>
      {section === 'executive' && <ExecutiveView onJumpTo={onJumpTo} />}
      {section === 'audit' && <AuditView />}
      {section === 'commercial' && <CommercialView />}
      {section === 'architecture' && <ArchitectureView />}
      {section === 'prototype' && <PrototypeView />}
      {section === 'wireframes' && <WireframesView viewMode={viewMode} />}
      {section === 'hub' && (
        <EnterpriseHubView
          authToken={productAuthToken}
          currentUserId={productAuthUser?.sub ?? null}
          authUser={productAuthUser}
          authoritativeShiftId={productSelectedBookingId}
        />
      )}
      {section === 'live' && <ProductShellView {...productProps} />}
    </>
  );
}

export default DevWorkbenchView;
