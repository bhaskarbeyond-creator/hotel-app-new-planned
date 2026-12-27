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
      className="bg-white border border-[#E2E8F0] rounded-lg p-8 text-center text-sm text-[#475569] space-y-2"
    >
      <div className="mx-auto h-5 w-5 rounded-full border-2 border-[#CBD5E1] border-t-[#0F172A] animate-spin" aria-hidden="true" />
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
        <div role="alert" className="m-4 bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-6 text-[#7F1D1D] space-y-3">
          <h2 className="text-base font-semibold">Something went wrong while rendering this view</h2>
          <p className="text-xs font-mono break-words">{this.state.message}</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B]"
          >
            Try Again
          </button>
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
      <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
        {/* Clean 3-zone Top Bar Contract */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E2E8F0]">
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2 lg:gap-4">
            <button
              type="button"
              onClick={() => navigate('executive')}
              className="text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] rounded min-h-11 inline-flex items-center"
            >
              {t('app.brand')}
            </button>

            <nav data-testid="primary-nav" aria-label={t('nav.primaryLabel')} className="hidden md:flex items-center gap-3 lg:gap-4 overflow-x-auto min-w-0">
              {NAV_ITEMS.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] rounded py-1 min-h-11 inline-flex items-center ${
                      active
                        ? 'text-[#1D4ED8] underline underline-offset-8 decoration-2'
                        : 'text-[#475569] hover:text-[#0F172A]'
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
                className="hidden sm:inline-flex items-center rounded-md border border-[#CBD5E1] bg-[#F1F5F9] p-0.5 shrink-0"
              >
                {SUPPORTED_LANGUAGES.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    aria-label={opt.ariaLabel}
                    aria-pressed={lang === opt.code}
                    onClick={() => setLang(opt.code)}
                    className={`min-h-9 px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                      lang === opt.code
                        ? 'bg-[#0F172A] text-white shadow-sm'
                        : 'text-[#475569] hover:text-[#0F172A]'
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
                className="hidden lg:inline-flex items-center rounded-md border border-[#CBD5E1] bg-[#F1F5F9] p-0.5 shrink-0"
              >
                <button
                  type="button"
                  aria-label="Product View"
                  aria-pressed={viewMode === 'product'}
                  onClick={() => setViewMode('product')}
                  className={`min-h-9 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                    viewMode === 'product'
                      ? 'bg-[#0F172A] text-white shadow-sm'
                      : 'text-[#475569] hover:text-[#0F172A]'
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
                  className={`min-h-9 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                    viewMode === 'engineering'
                      ? 'bg-[#1D4ED8] text-white shadow-sm'
                      : 'text-[#475569] hover:text-[#0F172A]'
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
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 min-h-11"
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
                className="md:hidden p-2 text-[#475569] hover:text-[#0F172A] rounded-md min-h-11 min-w-11 inline-flex items-center justify-center"
              >
                {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>

          {mobileMenuOpen && (
            <nav data-testid="mobile-nav" aria-label={t('nav.mobileLabel')} className="md:hidden border-t border-[#E2E8F0] bg-white px-4 py-3 flex flex-col gap-1">
              <div
                role="group"
                aria-label={t('app.langSelectorLabel')}
                className="grid grid-cols-3 gap-1.5 pb-2.5 mb-1 border-b border-[#E2E8F0]"
              >
                {SUPPORTED_LANGUAGES.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    aria-label={opt.ariaLabel}
                    aria-pressed={lang === opt.code}
                    onClick={() => setLang(opt.code)}
                    className={`min-h-11 px-2 py-2 text-xs font-medium rounded border transition-colors ${
                      lang === opt.code
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]'
                    }`}
                  >
                    {opt.nativeLabel}
                  </button>
                ))}
              </div>
              <div
                role="group"
                aria-label="Mobile display mode"
                className="grid grid-cols-2 gap-1.5 pb-2.5 mb-1 border-b border-[#E2E8F0]"
              >
                <button
                  type="button"
                  aria-label="Product View"
                  aria-pressed={viewMode === 'product'}
                  onClick={() => setViewMode('product')}
                  className={`min-h-11 px-3 py-2 text-xs font-medium rounded border transition-colors ${
                    viewMode === 'product'
                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                      : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]'
                  }`}
                >
                  {t('header.mode.product')}
                </button>
                <button
                  type="button"
                  aria-label="Engineering View"
                  aria-pressed={viewMode === 'engineering'}
                  onClick={() => setViewMode('engineering')}
                  className={`min-h-11 px-3 py-2 text-xs font-medium rounded border transition-colors ${
                    viewMode === 'engineering'
                      ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                      : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]'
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
                  className={`text-left py-2.5 min-h-11 text-sm font-medium border-b last:border-b-0 border-[#F1F5F9] ${
                    section === item.id ? 'text-[#1D4ED8]' : 'text-[#334155]'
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
              className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] rounded-lg text-sm"
            >
              <div>
                <strong>Downloaded {zipSummary.filename}</strong> ({zipSummary.fileCount} files,{' '}
                {(zipSummary.sizeBytes / 1024).toFixed(1)} KB). Manifest SHA-256:{' '}
                <span className="font-mono text-xs">{zipSummary.manifestSha256.slice(0, 16)}…</span>
              </div>
              <button
                type="button"
                onClick={() => setZipSummary(null)}
                className="min-h-11 px-2 text-xs font-medium underline whitespace-nowrap self-start sm:self-center"
              >
                {t('action.dismiss')}
              </button>
            </div>
          )}
          {zipError && (
            <div role="alert" className="mb-6 px-4 py-3 bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded-lg text-sm">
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

        <footer className="border-t border-[#E2E8F0] bg-white">
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#64748B]">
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
