/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { Suspense, lazy, useState } from 'react';
import { Download, Menu, X } from 'lucide-react';
import type { ZipBuildSummary } from './utils/zipPackager';
import { I18nProvider, SUPPORTED_LANGUAGES, useI18n, type I18nKey } from './i18n';
import { PWAInstallButton } from './components/PWAInstallButton';
import type { ClientSessionUser } from './domain/productApiClient';
import { BrandMonogram } from './ui/BrandMonogram';

// P1-PERF-01: Route/tab-level code-splitting so entry bundle stays fast on budget Android (<=150 KB gz)
const ExecutiveView = lazy(() =>
  import('./views/ExecutiveView').then((m) => ({ default: m.ExecutiveView }))
);
const AuditView = lazy(() =>
  import('./views/AuditView').then((m) => ({ default: m.AuditView }))
);
const CommercialView = lazy(() =>
  import('./views/CommercialView').then((m) => ({ default: m.CommercialView }))
);
const ArchitectureView = lazy(() =>
  import('./views/ArchitectureView').then((m) => ({ default: m.ArchitectureView }))
);
const PrototypeView = lazy(() =>
  import('./views/PrototypeView').then((m) => ({ default: m.PrototypeView }))
);
const WireframesView = lazy(() =>
  import('./views/WireframesView').then((m) => ({ default: m.WireframesView }))
);
const ProductShellView = lazy(() =>
  import('./views/ProductShellView').then((m) => ({ default: m.ProductShellView }))
);
const EnterpriseHubView = lazy(() =>
  import('./views/EnterpriseHubView').then((m) => ({ default: m.EnterpriseHubView }))
);

function ViewChunkFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] shadow-[var(--ao-elevation-1)] p-6 sm:p-8 text-center text-sm text-[var(--ao-muted)] space-y-2"
    >
      <div
        className="mx-auto h-5 w-5 rounded-full border-2 border-[var(--ao-border-strong)] border-t-[var(--ao-petrol)] animate-spin"
        aria-hidden="true"
      />
      <p>Loading workspace view…</p>
    </div>
  );
}

type TopSection = 'executive' | 'audit' | 'commercial' | 'architecture' | 'prototype' | 'wireframes' | 'hub' | 'live';
export type AppViewMode = 'product' | 'engineering';

const NAV_ITEMS: Array<{ id: TopSection; labelKey: I18nKey }> = [
  { id: 'executive', labelKey: 'nav.executive' },
  { id: 'audit', labelKey: 'nav.audit' },
  { id: 'commercial', labelKey: 'nav.commercial' },
  { id: 'architecture', labelKey: 'nav.architecture' },
  { id: 'prototype', labelKey: 'nav.prototype' },
  { id: 'wireframes', labelKey: 'nav.wireframes' },
  { id: 'hub', labelKey: 'nav.hub' },
  { id: 'live', labelKey: 'nav.live' },
];

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[AtithiOps ErrorBoundary]', {
      name: error?.name ?? 'Error',
      message: error?.message ?? 'Unexpected rendering error',
      componentStack: info?.componentStack?.slice(0, 500) ?? '',
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="m-4 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-card)] shadow-[var(--ao-elevation-2)] p-6 sm:p-8 text-[var(--ao-danger-fg)] flex flex-col sm:flex-row items-start sm:items-center gap-4"
        >
          <BrandMonogram size={48} tone="brass" title="" />
          <div className="space-y-2 min-w-0">
            <h2 className="text-base font-semibold">Something went wrong while rendering this view</h2>
            <p className="text-xs ao-tabular break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 px-4 py-2 text-sm font-semibold rounded-[var(--ao-radius-md)] bg-[var(--ao-petrol)] text-[var(--ao-inverse)] hover:bg-[var(--ao-petrol-dark)]"
            >
              Try Again
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppShell() {
  const { lang, setLang, t } = useI18n();
  const [section, setSection] = useState<TopSection>('executive');
  const [viewMode, setViewMode] = useState<AppViewMode>('product');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [zipLoading, setZipLoading] = useState(false);
  const [zipSummary, setZipSummary] = useState<ZipBuildSummary | null>(null);
  const [zipError, setZipError] = useState('');
  // A51-07 & A511-03: Shared in-memory product session state ONLY (no browser storage APIs).
  const [productAuthToken, setProductAuthToken] = useState<string | null>(null);
  const [productAuthUser, setProductAuthUser] = useState<ClientSessionUser | null>(null);
  const [productSelectedBookingId, setProductSelectedBookingId] = useState<string | null>(null);
  const [productPersistenceMode, setProductPersistenceMode] = useState<string>('memory');
  const [productAudience, setProductAudience] = useState<string>('product-v1');

  const handleProductAuthTokenChange = (next: string | null) => {
    setProductAuthToken(next);
    if (!next) {
      setProductAuthUser(null);
      setProductSelectedBookingId(null);
    }
  };

  const handleDownloadZip = async () => {
    setZipLoading(true);
    setZipError('');
    try {
      const { generateAndDownloadV122Zip } = await import('./utils/zipPackager');
      const summary = await generateAndDownloadV122Zip();
      setZipSummary(summary);
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'ZIP export failed.');
    } finally {
      setZipLoading(false);
    }
  };

  const navigate = (next: TopSection) => {
    setSection(next);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <AppErrorBoundary>
      <div className="min-h-screen flex flex-col bg-[var(--ao-canvas)] text-[var(--ao-ink)]">
        {/* Clean 3-zone Top Bar Contract */}
        <header className="sticky top-0 z-[var(--ao-z-header)] bg-[var(--ao-surface)]/95 backdrop-blur border-b border-[var(--ao-border)] shadow-[var(--ao-elevation-1)]">
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 min-h-16 py-2 flex items-center justify-between gap-2 lg:gap-4">
            <button
              type="button"
              onClick={() => navigate('executive')}
              className="ao-focus text-lg font-bold tracking-tight text-[var(--ao-ink)] whitespace-nowrap shrink-0 rounded-[var(--ao-radius-sm)] min-h-11 inline-flex items-center gap-2 pr-1"
            >
              <BrandMonogram size={28} title="" />
              <span>{t('app.brand')}</span>
            </button>

            <nav data-testid="primary-nav" aria-label={t('nav.primaryLabel')} className="hidden md:flex items-center gap-3 lg:gap-4 overflow-x-auto no-scrollbar min-w-0">
              {NAV_ITEMS.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`ao-focus text-sm font-medium whitespace-nowrap shrink-0 transition-colors rounded-[var(--ao-radius-sm)] py-1 min-h-11 inline-flex items-center ${
                      active
                        ? 'text-[var(--ao-petrol)] underline underline-offset-8 decoration-2'
                        : 'text-[var(--ao-ink-soft)] hover:text-[var(--ao-ink)]'
                    }`}
                  >
                    {t(item.labelKey)}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-2 shrink-0">
              <div
                role="group"
                aria-label={t('app.langSelectorLabel')}
                data-testid="global-lang-toggle"
                className="hidden sm:inline-flex items-center rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-tonal)] p-0.5 shrink-0"
              >
                {SUPPORTED_LANGUAGES.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    aria-label={opt.ariaLabel}
                    aria-pressed={lang === opt.code}
                    onClick={() => setLang(opt.code)}
                    className={`ao-focus min-h-11 min-w-11 px-2 py-1 text-xs font-medium rounded-[var(--ao-radius-sm)] transition-colors whitespace-nowrap ${
                      lang === opt.code
                        ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] shadow-[var(--ao-elevation-1)]'
                        : 'text-[var(--ao-ink-soft)] hover:text-[var(--ao-ink)]'
                    }`}
                  >
                    {opt.nativeLabel}
                  </button>
                ))}
              </div>
              <div
                role="group"
                aria-label="Display mode"
                data-testid="view-mode-toggle"
                className="hidden lg:inline-flex items-center rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-tonal)] p-0.5 shrink-0"
              >
                <button
                  type="button"
                  aria-label="Product View"
                  aria-pressed={viewMode === 'product'}
                  onClick={() => setViewMode('product')}
                  className={`ao-focus min-h-11 px-2.5 py-1 text-xs font-medium rounded-[var(--ao-radius-sm)] transition-colors whitespace-nowrap ${
                    viewMode === 'product'
                      ? 'bg-[var(--ao-ink)] text-[var(--ao-inverse)] shadow-[var(--ao-elevation-1)]'
                      : 'text-[var(--ao-ink-soft)] hover:text-[var(--ao-ink)]'
                  }`}
                >
                  <span className="xl:hidden">{t('header.mode.productShort')}</span>
                  <span className="hidden xl:inline">{t('header.mode.product')}</span>
                </button>
                <button
                  type="button"
                  aria-label="Engineering View"
                  aria-pressed={viewMode === 'engineering'}
                  onClick={() => setViewMode('engineering')}
                  className={`ao-focus min-h-11 px-2.5 py-1 text-xs font-medium rounded-[var(--ao-radius-sm)] transition-colors whitespace-nowrap ${
                    viewMode === 'engineering'
                      ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] shadow-[var(--ao-elevation-1)]'
                      : 'text-[var(--ao-ink-soft)] hover:text-[var(--ao-ink)]'
                  }`}
                >
                  <span className="xl:hidden">{t('header.mode.engineeringShort')}</span>
                  <span className="hidden xl:inline">{t('header.mode.engineering')}</span>
                </button>
              </div>
              <PWAInstallButton />
              <button
                type="button"
                onClick={handleDownloadZip}
                disabled={zipLoading}
                className="ao-focus inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[var(--ao-inverse)] bg-[var(--ao-petrol)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-petrol-dark)] disabled:bg-[var(--ao-disabled-bg)] disabled:text-[var(--ao-disabled-fg)] transition-colors whitespace-nowrap shrink-0 min-h-11 min-w-11"
              >
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">{zipLoading ? t('header.packaging') : t('header.pack')}</span>
                <span className="sm:hidden">{zipLoading ? '...' : t('header.packShort')}</span>
              </button>
              <button
                type="button"
                data-testid="mobile-menu-toggle"
                aria-label={mobileMenuOpen ? t('nav.closeMenu') : t('nav.openMenu')}
                aria-expanded={mobileMenuOpen}
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="ao-focus md:hidden p-2 text-[var(--ao-ink-soft)] hover:text-[var(--ao-ink)] rounded-[var(--ao-radius-md)] min-h-11 min-w-11 inline-flex items-center justify-center"
              >
                {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>

          {mobileMenuOpen && (
            <nav data-testid="mobile-nav" aria-label={t('nav.mobileLabel')} className="md:hidden border-t border-[var(--ao-border)] bg-[var(--ao-surface)] px-4 py-3 flex flex-col gap-1">
              <div
                role="group"
                aria-label={t('app.langSelectorLabel')}
                className="grid grid-cols-3 gap-1.5 pb-2.5 mb-1 border-b border-[var(--ao-border)]"
              >
                {SUPPORTED_LANGUAGES.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    aria-label={opt.ariaLabel}
                    aria-pressed={lang === opt.code}
                    onClick={() => setLang(opt.code)}
                    className={`ao-focus min-h-11 px-2 py-2 text-xs font-medium rounded-[var(--ao-radius-sm)] border transition-colors ${
                      lang === opt.code
                        ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                        : 'bg-[var(--ao-canvas)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)]'
                    }`}
                  >
                    {opt.nativeLabel}
                  </button>
                ))}
              </div>
              <div
                role="group"
                aria-label="Mobile display mode"
                className="grid grid-cols-2 gap-1.5 pb-2.5 mb-1 border-b border-[var(--ao-border)]"
              >
                <button
                  type="button"
                  aria-label="Product View"
                  aria-pressed={viewMode === 'product'}
                  onClick={() => setViewMode('product')}
                  className={`ao-focus min-h-11 px-3 py-2 text-xs font-medium rounded-[var(--ao-radius-sm)] border transition-colors ${
                    viewMode === 'product'
                      ? 'bg-[var(--ao-ink)] text-[var(--ao-inverse)] border-[var(--ao-ink)]'
                      : 'bg-[var(--ao-canvas)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)]'
                  }`}
                >
                  {t('header.mode.product')}
                </button>
                <button
                  type="button"
                  aria-label="Engineering View"
                  aria-pressed={viewMode === 'engineering'}
                  onClick={() => setViewMode('engineering')}
                  className={`ao-focus min-h-11 px-3 py-2 text-xs font-medium rounded-[var(--ao-radius-sm)] border transition-colors ${
                    viewMode === 'engineering'
                      ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                      : 'bg-[var(--ao-canvas)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)]'
                  }`}
                >
                  {t('header.mode.engineering')}
                </button>
              </div>
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`ao-focus text-left py-2.5 min-h-11 text-sm font-medium border-b last:border-b-0 border-[var(--ao-border)] ${
                    section === item.id ? 'text-[var(--ao-petrol)] font-semibold' : 'text-[var(--ao-ink-soft)]'
                  }`}
                >
                  {t(item.labelKey)}
                </button>
              ))}
            </nav>
          )}
        </header>

        <main className="flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-6 py-8">
          {zipSummary && (
            <div
              role="status"
              className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] text-[var(--ao-success-fg)] rounded-[var(--ao-radius-md)] text-sm"
            >
              <div>
                <strong>Downloaded {zipSummary.filename}</strong> ({zipSummary.fileCount} files,{' '}
                {(zipSummary.sizeBytes / 1024).toFixed(1)} KB). Manifest SHA-256:{' '}
                <span className="ao-tabular text-xs">{zipSummary.manifestSha256.slice(0, 16)}…</span>
              </div>
              <button
                type="button"
                onClick={() => setZipSummary(null)}
                className="ao-focus min-h-11 min-w-11 px-2 text-xs font-semibold underline whitespace-nowrap self-start sm:self-center"
              >
                {t('action.dismiss')}
              </button>
            </div>
          )}
          {zipError && (
            <div role="alert" className="mb-6 px-4 py-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] text-sm">
              {zipError}
            </div>
          )}

          <AppErrorBoundary key={section}>
            <Suspense fallback={<ViewChunkFallback />}>
              {section === 'executive' && <ExecutiveView onJumpTo={navigate} />}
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
              {section === 'live' && (
                <ProductShellView
                  authToken={productAuthToken}
                  onAuthTokenChange={handleProductAuthTokenChange}
                  authUser={productAuthUser}
                  onAuthUserChange={setProductAuthUser}
                  onSelectedBookingIdChange={setProductSelectedBookingId}
                  initialPersistenceMode={productPersistenceMode}
                  onPersistenceModeChange={setProductPersistenceMode}
                  initialAudience={productAudience}
                  onAudienceChange={setProductAudience}
                />
              )}
            </Suspense>
          </AppErrorBoundary>
        </main>

        <footer className="border-t border-[var(--ao-border)] bg-[var(--ao-surface)]">
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[var(--ao-muted)]">
            <span>{lang === 'en' ? 'AtithiOps V14.21 · Pre-Production Engineering Baseline (Synthetic Data Only — Not Yet Live)' : t('footer.baseline')}</span>
            <span>{t('footer.gates')}</span>
          </div>
        </footer>
      </div>
    </AppErrorBoundary>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <AppShell />
    </I18nProvider>
  );
}
