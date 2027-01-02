/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { I18nProvider, SUPPORTED_LANGUAGES, useI18n, type I18nKey } from './i18n';
import type { ClientSessionUser } from './domain/productApiClient';
import { BrandMonogram } from './ui/BrandMonogram';
import type { DevWorkbenchSection } from './components/DevWorkbenchView';

const ProductShellView = lazy(() =>
  import('./views/ProductShellView').then((m) => ({ default: m.ProductShellView }))
);
const LandingPage = lazy(() =>
  import('./views/LandingPage').then((m) => ({ default: m.LandingPage }))
);
const DevWorkbenchView = import.meta.env.DEV
  ? lazy(() => import('./components/DevWorkbenchView').then((m) => ({ default: m.DevWorkbenchView })))
  : null;
const DevWorkbenchHeaderActions = import.meta.env.DEV
  ? lazy(() =>
      import('./components/DevWorkbenchView').then((m) => ({ default: m.DevWorkbenchHeaderActions }))
    )
  : null;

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

type TopSection = DevWorkbenchSection;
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
  const { locale, setLang, t } = useI18n();
  const [route, setRoute] = useState<AppRoute>(() => parseAppRoute(location.pathname, location.search));
  const [section, setSection] = useState<TopSection>('executive');
  const [viewMode, setViewMode] = useState<AppViewMode>('product');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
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

  if (import.meta.env.DEV && DevWorkbenchView && DevWorkbenchHeaderActions && route.mode === 'workbench') {
    return (
      <AppErrorBoundary>
        <div className="min-h-screen flex flex-col bg-[var(--ao-canvas)] text-[var(--ao-ink)]">
          {/* Clean 3-zone Top Bar Contract (DEV workbench only) */}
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
                  className="hidden md:inline-flex items-center rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-tonal)] p-0.5 shrink-0"
                >
                  {SUPPORTED_LANGUAGES.map((opt) => (
                    <button
                      key={opt.code}
                      type="button"
                      aria-label={`${opt.nativeLabel} — ${opt.ariaLabel}`}
                      lang={opt.code}
                      aria-pressed={locale === opt.code}
                      onClick={() => setLang(opt.code)}
                      className={`ao-focus min-h-11 min-w-11 px-1.5 text-xs font-medium rounded-[var(--ao-radius-sm)] transition-colors whitespace-nowrap ${
                        locale === opt.code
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
                      aria-label={t(m === 'product' ? 'header.mode.product' : 'header.mode.engineering')}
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
                  <DevWorkbenchHeaderActions />
                </Suspense>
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
                  className="grid grid-cols-5 gap-1.5 pb-2.5 mb-1 border-b border-[var(--ao-border)]"
                >
                  {SUPPORTED_LANGUAGES.map((opt) => (
                    <button
                      key={opt.code}
                      type="button"
                      aria-label={`${opt.nativeLabel} — ${opt.ariaLabel}`}
                      lang={opt.code}
                      aria-pressed={locale === opt.code}
                      onClick={() => setLang(opt.code)}
                      className={`ao-focus min-h-11 min-w-11 px-2 py-2 text-xs leading-normal font-medium rounded-[var(--ao-radius-sm)] border transition-colors ${
                        locale === opt.code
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
                      aria-label={t(m === 'product' ? 'header.mode.product' : 'header.mode.engineering')}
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
            <AppErrorBoundary key={section}>
              <Suspense fallback={<ViewChunkFallback />}>
                <DevWorkbenchView
                  section={section}
                  viewMode={viewMode}
                  onJumpTo={navigate}
                  productAuthToken={productAuthToken}
                  productAuthUser={productAuthUser}
                  productSelectedBookingId={productSelectedBookingId}
                  productProps={productProps}
                />
              </Suspense>
            </AppErrorBoundary>
          </main>

          <footer className="border-t border-[var(--ao-border)] bg-[var(--ao-surface)]">
            <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[var(--ao-muted)]">
              <span>{t('footer.baseline')}</span>
              <span>{t('footer.gates')}</span>
            </div>
          </footer>
        </div>
      </AppErrorBoundary>
    );
  }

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

function LocaleNotice() {
  const { locale, pendingLocale, failedLocale } = useI18n();
  const name = SUPPORTED_LANGUAGES.find(item => item.code === (failedLocale ?? pendingLocale ?? locale))?.ariaLabel;
  const message = failedLocale
    ? `Could not load ${name}. Current language retained. Choose the language again or reload to retry.`
    : pendingLocale
      ? `Loading ${name}… Current language remains available.`
      : locale === 'ta' || locale === 'kn'
        ? `${name} preview · Native review pending. Some older screens remain in English.`
        : '';
  return <div lang="en" role="status" aria-live="polite" className={message ? 'px-4 py-2 text-xs leading-relaxed text-[var(--ao-ink-soft)] bg-[var(--ao-tonal-soft)] break-words' : 'sr-only'}>{message}
    {!failedLocale && !pendingLocale && locale === 'ta' && <span lang="ta"> தமிழ் முன்னோட்டம் · மொழிபெயர்ப்பு சரிபார்ப்பு நிலுவையில் உள்ளது.</span>}
    {!failedLocale && !pendingLocale && locale === 'kn' && <span lang="kn"> ಕನ್ನಡ ಪೂರ್ವವೀಕ್ಷಣೆ · ಭಾಷಾ ಪರಿಶೀಲನೆ ಬಾಕಿಯಿದೆ.</span>}
  </div>;
}

export default function App() {
  return (
    <I18nProvider>
      <LocaleNotice />
      <AppShell />
    </I18nProvider>
  );
}
