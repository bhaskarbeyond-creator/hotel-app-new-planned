/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Download, Menu, X } from 'lucide-react';
import type { ZipBuildSummary } from './utils/zipPackager';
import { I18nProvider, SUPPORTED_LANGUAGES, useI18n, type I18nKey } from './i18n';
import type { ClientSessionUser } from './domain/productApiClient';
import { BrandMonogram } from './ui/BrandMonogram';

// P1-PERF-01 & P0-05: Workbench-only views live behind inline import.meta.env.DEV so prod builds tree-shake sqlSchema.ts
const ExecutiveView = import.meta.env.DEV
  ? lazy(() => import('./views/ExecutiveView').then((m) => ({ default: m.ExecutiveView })))
  : null;
const AuditView = import.meta.env.DEV
  ? lazy(() => import('./views/AuditView').then((m) => ({ default: m.AuditView })))
  : null;
const CommercialView = import.meta.env.DEV
  ? lazy(() => import('./views/CommercialView').then((m) => ({ default: m.CommercialView })))
  : null;
const ArchitectureView = import.meta.env.DEV
  ? lazy(() => import('./views/ArchitectureView').then((m) => ({ default: m.ArchitectureView })))
  : null;
const PrototypeView = import.meta.env.DEV
  ? lazy(() => import('./views/PrototypeView').then((m) => ({ default: m.PrototypeView })))
  : null;
const WireframesView = import.meta.env.DEV
  ? lazy(() => import('./views/WireframesView').then((m) => ({ default: m.WireframesView })))
  : null;
const ProductShellView = lazy(() =>
  import('./views/ProductShellView').then((m) => ({ default: m.ProductShellView }))
);
const EnterpriseHubView = import.meta.env.DEV
  ? lazy(() => import('./views/EnterpriseHubView').then((m) => ({ default: m.EnterpriseHubView })))
  : null;
const loadZipPackager = import.meta.env.DEV ? () => import('./utils/zipPackager') : null;
const LandingPage = lazy(() =>
  import('./views/LandingPage').then((m) => ({ default: m.LandingPage }))
);
const PWAInstallButton = lazy(() =>
  import('./components/PWAInstallButton').then((m) => ({ default: m.PWAInstallButton }))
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
type AppRoute = { mode: 'landing' | 'standalone' | 'workbench'; roleHint?: ClientSessionUser['role'] };

const parseAppRoute = (p: string, s: string): AppRoute => {
  if (import.meta.env.DEV && (/^\/dev(\/|$)/i.test(p) || /[?&]workbench=1\b/.test(s))) {
    return { mode: 'workbench' };
  }
  if (/^\/(admin|hq)\/?$/i.test(p)) return { mode: 'standalone', roleHint: 'ADMIN' };
  if (/^\/buyer\/?$/i.test(p)) return { mode: 'standalone', roleHint: 'BUYER' };
  if (/^\/agency\/?$/i.test(p)) return { mode: 'standalone', roleHint: 'AGENCY' };
  if (/^\/worker\/?$/i.test(p)) return { mode: 'standalone', roleHint: 'WORKER' };
  return /^\/login\/?$/i.test(p) ? { mode: 'standalone' } : { mode: 'landing' };
};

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
    console.error('[AtithiOps]', error?.message, info?.componentStack?.slice(0, 500));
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
  const [route, setRoute] = useState<AppRoute>(() => parseAppRoute(location.pathname, location.search));
  const [section, setSection] = useState<TopSection>('executive');
  const [viewMode, setViewMode] = useState<AppViewMode>('product');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [zipLoading, setZipLoading] = useState(false);
  const [zipSummary, setZipSummary] = useState<ZipBuildSummary | null>(null);
  const [zipError, setZipError] = useState('');
  // A51-07 & A511-03: Shared in-memory product session state ONLY (non-secret cookie marker + profile; zero raw tokens/storage).
  const [productAuthToken, setProductAuthToken] = useState<string | null>(null);
  const [productAuthUser, setProductAuthUser] = useState<ClientSessionUser | null>(null);
  const [productSelectedBookingId, setProductSelectedBookingId] = useState<string | null>(null);
  const [productPersistenceMode, setProductPersistenceMode] = useState<string>('memory');
  const [productAudience, setProductAudience] = useState<string>('product-v1');

  const handleProductAuthTokenChange = (next: string | null) => {
    setProductAuthToken(next);
    if (!next) {
      void import('./domain/productApiClient').then((m) => m.clearClientCsrfToken());
      setProductAuthUser(null);
      setProductSelectedBookingId(null);
    }
  };

  const handleDownloadZip = async () => {
    if (!import.meta.env.DEV || !loadZipPackager) return;
    setZipLoading(true);
    setZipError('');
    try {
      const { generateAndDownloadV122Zip } = await loadZipPackager();
      const summary = await generateAndDownloadV122Zip();
      setZipSummary(summary);
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'ZIP export failed.');
    } finally {
      setZipLoading(false);
    }
  };

  useEffect(() => {
    const onPop = () => setRoute(parseAppRoute(location.pathname, location.search));
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  const navigatePath = (path: string) => {
    if (location.pathname + location.search !== path) history.pushState(null, '', path);
    setRoute(parseAppRoute(location.pathname, location.search));
    setMobileMenuOpen(false);
    scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navigate = (next: TopSection) => {
    setSection(next);
    setMobileMenuOpen(false);
    scrollTo({ top: 0, behavior: 'smooth' });
  };

  const productProps = {
    authToken: productAuthToken,
    onAuthTokenChange: handleProductAuthTokenChange,
    authUser: productAuthUser,
    onAuthUserChange: setProductAuthUser,
    onSelectedBookingIdChange: setProductSelectedBookingId,
    initialPersistenceMode: productPersistenceMode,
    onPersistenceModeChange: setProductPersistenceMode,
    initialAudience: productAudience,
    onAudienceChange: setProductAudience,
  };

  if (!import.meta.env.DEV || route.mode !== 'workbench') {
    return (
      <AppErrorBoundary key={route.mode}>
        <Suspense fallback={<ViewChunkFallback />}>
          {route.mode === 'landing' ? (
            <LandingPage onNavigate={navigatePath} />
          ) : (
            <ProductShellView
              standalone
              onNavigate={navigatePath}
              initialRoleHint={route.roleHint}
              {...productProps}
            />
          )}
        </Suspense>
      </AppErrorBoundary>
    );
  }

  return (
    <AppErrorBoundary>
      <div className="min-h-screen flex flex-col bg-[var(--ao-canvas)] text-[var(--ao-ink)]">
        {/* Clean 3-zone Top Bar Contract */}
        <header className="sticky top-0 z-[var(--ao-z-header)] bg-[var(--ao-surface)]/95 backdrop-blur border-b border-[var(--ao-border)] shadow-[var(--ao-elevation-1)]">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-5 min-h-16 py-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => navigate('executive')}
              className="ao-focus text-base font-bold tracking-tight text-[var(--ao-ink)] whitespace-nowrap shrink-0 rounded-[var(--ao-radius-sm)] min-h-11 inline-flex items-center gap-2 pr-1"
            >
              <BrandMonogram size={28} title="" />
              <span>{t('app.brand')}</span>
            </button>

            <nav data-testid="primary-nav" aria-label={t('nav.primaryLabel')} className="hidden md:flex items-center gap-2 overflow-x-auto no-scrollbar min-w-0">
              {NAV_ITEMS.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`ao-focus text-xs font-medium whitespace-nowrap shrink-0 transition-colors rounded-[var(--ao-radius-sm)] px-1 min-h-11 inline-flex items-center ${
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

            <div className="flex items-center gap-1.5 shrink-0">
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
                    className={`ao-focus min-h-11 min-w-11 px-1.5 text-xs font-medium rounded-[var(--ao-radius-sm)] transition-colors whitespace-nowrap ${
                      lang === opt.code
                        ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)]'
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
                {(['product', 'engineering'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-label={m === 'product' ? 'Product View' : 'Engineering View'}
                    aria-pressed={viewMode === m}
                    onClick={() => setViewMode(m)}
                    className={`ao-focus min-h-11 px-2.5 text-xs font-medium rounded-[var(--ao-radius-sm)] transition-colors whitespace-nowrap shrink-0 ${
                      viewMode === m
                        ? `${m === 'product' ? 'bg-[var(--ao-ink)]' : 'bg-[var(--ao-petrol)]'} text-[var(--ao-inverse)]`
                        : 'text-[var(--ao-ink-soft)] hover:text-[var(--ao-ink)]'
                    }`}
                  >
                    {t(m === 'product' ? 'header.mode.product' : 'header.mode.engineering')}
                  </button>
                ))}
              </div>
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
                {(['product', 'engineering'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-label={m === 'product' ? 'Product View' : 'Engineering View'}
                    aria-pressed={viewMode === m}
                    onClick={() => setViewMode(m)}
                    className={`ao-focus min-h-11 px-3 py-2 text-xs font-medium rounded-[var(--ao-radius-sm)] border transition-colors ${
                      viewMode === m
                        ? m === 'product'
                          ? 'bg-[var(--ao-ink)] text-[var(--ao-inverse)] border-[var(--ao-ink)]'
                          : 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                        : 'bg-[var(--ao-canvas)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)]'
                    }`}
                  >
                    {t(m === 'product' ? 'header.mode.product' : 'header.mode.engineering')}
                  </button>
                ))}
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
              {import.meta.env.DEV && ExecutiveView && section === 'executive' && (
                <ExecutiveView onJumpTo={navigate} />
              )}
              {import.meta.env.DEV && AuditView && section === 'audit' && <AuditView />}
              {import.meta.env.DEV && CommercialView && section === 'commercial' && <CommercialView />}
              {import.meta.env.DEV && ArchitectureView && section === 'architecture' && <ArchitectureView />}
              {import.meta.env.DEV && PrototypeView && section === 'prototype' && <PrototypeView />}
              {import.meta.env.DEV && WireframesView && section === 'wireframes' && (
                <WireframesView viewMode={viewMode} />
              )}
              {import.meta.env.DEV && EnterpriseHubView && section === 'hub' && (
                <EnterpriseHubView
                  authToken={productAuthToken}
                  currentUserId={productAuthUser?.sub ?? null}
                  authUser={productAuthUser}
                  authoritativeShiftId={productSelectedBookingId}
                />
              )}
              {section === 'live' && <ProductShellView {...productProps} />}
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
