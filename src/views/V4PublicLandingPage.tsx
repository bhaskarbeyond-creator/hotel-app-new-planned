/**
 * AtithiOps — Wave V4-09B: Lazy Public Overview Page (`/`)
 *
 * Renders the Light Mode public landing overview with:
 *   - Complete EN / TE / HI localization via `src/i18n/v4PublicCopy.ts` & `useI18n()`
 *   - Core proof chain (`attendance -> replacement -> reconciliation -> immutable evidence`)
 *   - ₹0 worker fee pledge paired consistently with honest pre-production settlement notice
 *   - Interactive directory across all 33 PUBLIC `/` guides (filtered by 7 modules)
 *   - Strictly zero `/dev`, `/admin`, raw SQL, or internal identifier leaks
 *   - 375px mobile safe + 44px (`min-h-11`) touch targets
 */
import React, { useMemo, useState } from 'react';
import { ArrowRight, BookOpen, ShieldCheck } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  PUBLIC_CHROME_COPY,
  V4_PUBLIC_DESTINATIONS,
  type PublicDestinationId,
  type PublicLang,
  type PublicModuleId,
} from '../i18n/v4PublicCopy';
import {
  BrandMonogram,
  Button,
  LanguageSelectorPill,
  SurfaceCard,
  ZeroFeeTrustShield,
} from '../ui';

export interface V4PublicLandingPageProps {
  onNavigate: (path: string) => void;
  onSelectDestination?: (destinationId: PublicDestinationId, slug: string) => void;
}

const MODULE_ORDER: readonly PublicModuleId[] = [
  'public-overview',
  'public-hotels',
  'public-agencies',
  'public-workers',
  'public-security',
  'public-pricing',
  'public-access',
];

export function V4PublicLandingPage({
  onNavigate,
  onSelectDestination,
}: V4PublicLandingPageProps) {
  const { lang, locale, setLang, t } = useI18n();
  const publicLang: PublicLang = lang === 'te' || lang === 'hi' ? lang : 'en';
  const chrome = PUBLIC_CHROME_COPY[publicLang];
  const [selectedModule, setSelectedModule] = useState<PublicModuleId | 'ALL'>('ALL');

  const visibleDestinations = useMemo(() => {
    if (selectedModule === 'ALL') return V4_PUBLIC_DESTINATIONS;
    return V4_PUBLIC_DESTINATIONS.filter((item) => item.moduleId === selectedModule);
  }, [selectedModule]);

  const handleNavClick = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    onNavigate(path);
  };

  const openGuide = (id: PublicDestinationId, slug: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    if (onSelectDestination) {
      onSelectDestination(id, slug);
      return;
    }
    onNavigate(slug);
  };

  return (
    <div
      data-testid="v4-public-landing-page"
      className="min-h-screen flex flex-col bg-[var(--ao-canvas)] text-[var(--ao-ink)] overflow-x-hidden"
    >
      {/* Clean 3-Zone Top Bar */}
      <header className="bg-[var(--ao-surface)] border-b border-[var(--ao-border)]">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 min-h-16 py-2 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="/"
            onClick={handleNavClick('/')}
            className="ao-focus inline-flex items-center gap-2.5 min-h-11 text-base font-bold tracking-tight text-[var(--ao-ink)] whitespace-nowrap shrink-0 rounded-[var(--ao-radius-sm)]"
          >
            <BrandMonogram size={28} title="" />
            <span>{chrome.brandName}</span>
          </a>

          <nav
            aria-label="Public overview sections"
            className="hidden md:flex items-center gap-5 text-sm font-medium text-[var(--ao-ink-soft)]"
          >
            <a
              href="/hotels"
              onClick={openGuide('public.hotels.overview', '/hotels')}
              className="ao-focus min-h-11 inline-flex items-center hover:text-[var(--ao-ink)] whitespace-nowrap shrink-0"
            >
              {chrome.moduleLabels['public-hotels']}
            </a>
            <a
              href="/agencies"
              onClick={openGuide('public.agencies.overview', '/agencies')}
              className="ao-focus min-h-11 inline-flex items-center hover:text-[var(--ao-ink)] whitespace-nowrap shrink-0"
            >
              {chrome.moduleLabels['public-agencies']}
            </a>
            <a
              href="/workers"
              onClick={openGuide('public.workers.overview', '/workers')}
              className="ao-focus min-h-11 inline-flex items-center hover:text-[var(--ao-ink)] whitespace-nowrap shrink-0"
            >
              {chrome.moduleLabels['public-workers']}
            </a>
            <a
              href="/pricing"
              onClick={openGuide('public.pricing.overview', '/pricing')}
              className="ao-focus min-h-11 inline-flex items-center hover:text-[var(--ao-ink)] whitespace-nowrap shrink-0"
            >
              {chrome.moduleLabels['public-pricing']}
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <Button variant="primary" onClick={() => onNavigate('/login')}>
              {chrome.signInCta}
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full">
        {/* Hero Proposition */}
        <section className="max-w-[1320px] mx-auto px-4 sm:px-6 py-6 sm:py-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-7 space-y-4 min-w-0">
              <p className="text-xs font-semibold text-[var(--ao-brass)]">
                {chrome.overviewEyebrow}
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--ao-ink)] text-balance">
                {chrome.heroHeadline}
              </h1>
              <p className="text-sm sm:text-base text-[var(--ao-ink-soft)] max-w-2xl leading-relaxed">
                {chrome.heroBody}
              </p>
              <div className="pt-1 flex flex-wrap items-center gap-3">
                <Button
                  variant="primary"
                  onClick={() => onNavigate('/login')}
                  rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                >
                  {chrome.signInCta}
                </Button>
                <LanguageSelectorPill
                  value={locale}
                  onChange={setLang}
                  groupLabel={t('app.langSelectorLabel')}
                />
              </div>
              <p
                data-testid="v4-public-zero-fee-pledge"
                className="text-xs font-semibold text-[var(--ao-petrol)] pt-1"
              >
                {chrome.zeroFeePledge}
              </p>
            </div>

            <div className="lg:col-span-5 min-w-0">
              <SurfaceCard elevation={1} padding="lg" className="h-full flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[var(--ao-muted)]">
                    {chrome.moatTitle}
                  </p>
                  <p className="text-xs sm:text-sm font-semibold text-[var(--ao-petrol)]">
                    {chrome.moatChainLabel}
                  </p>
                </div>
                <ol className="divide-y divide-[var(--ao-border)] text-xs sm:text-sm">
                  {chrome.moatSteps.map((s) => (
                    <li key={s.step} className="py-2.5 flex items-start gap-3">
                      <span className="font-mono tabular-nums font-semibold text-[var(--ao-brass)] shrink-0">
                        {s.step}
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--ao-ink)]">{s.title}</div>
                        <div className="text-xs text-[var(--ao-ink-soft)]">{s.detail}</div>
                      </div>
                    </li>
                  ))}
                </ol>
                <ZeroFeeTrustShield compact label="₹0 Worker Fee · No Wallet" />
              </SurfaceCard>
            </div>
          </div>
        </section>

        {/* Honest Pre-Production Settlement Notice */}
        <section className="max-w-[1320px] mx-auto px-4 sm:px-6 pb-6">
          <div
            data-testid="v4-public-settlement-disclosure"
            className="rounded-[var(--ao-radius-card)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] px-4 py-3.5 text-xs sm:text-sm text-[var(--ao-ink-soft)] flex items-start gap-2.5"
          >
            <ShieldCheck className="h-4 w-4 text-[var(--ao-petrol)] shrink-0 mt-0.5" aria-hidden="true" />
            <span>{chrome.settlementDisclosure}</span>
          </div>
        </section>

        {/* Role-Scoped Portals (Strictly buyer / agency / worker — ZERO /dev or /admin) */}
        <section className="max-w-[1320px] mx-auto px-4 sm:px-6 pb-8 space-y-4">
          <h2 className="font-display text-xl sm:text-2xl font-semibold text-[var(--ao-ink)]">
            {chrome.roleSignInHeading}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {chrome.roleLinks.map((role) => (
              <SurfaceCard
                key={role.path}
                as="article"
                elevation={1}
                padding="md"
                className="flex flex-col justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <h3 className="text-base font-semibold text-[var(--ao-ink)]">{role.title}</h3>
                  <p className="text-xs sm:text-sm text-[var(--ao-ink-soft)] leading-relaxed">
                    {role.subtitle}
                  </p>
                </div>
                <a
                  href={role.path}
                  onClick={handleNavClick(role.path)}
                  className="ao-focus inline-flex items-center justify-between gap-2 min-h-11 pt-3 border-t border-[var(--ao-border)] text-sm font-semibold text-[var(--ao-petrol)] hover:text-[var(--ao-petrol-dark)]"
                >
                  <span>{chrome.signInCta}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </a>
              </SurfaceCard>
            ))}
          </div>
        </section>

        {/* 33 Public Guides Directory */}
        <section className="max-w-[1320px] mx-auto px-4 sm:px-6 pb-10 space-y-4">
          <div className="border-t border-[var(--ao-border)] pt-6 space-y-2">
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-[var(--ao-ink)]">
              {chrome.directoryTitle}
            </h2>
            <p className="text-sm text-[var(--ao-ink-soft)] max-w-2xl">
              {chrome.directorySubtitle}
            </p>
          </div>

          <div className="flex flex-wrap gap-2" role="tablist" aria-label={chrome.directoryTitle}>
            <button
              type="button"
              role="tab"
              aria-selected={selectedModule === 'ALL'}
              onClick={() => setSelectedModule('ALL')}
              className={`ao-focus min-h-11 px-3.5 py-2 text-xs font-semibold rounded-[var(--ao-radius-sm)] border transition-colors whitespace-nowrap ${
                selectedModule === 'ALL'
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-ink)] border-[var(--ao-border)] hover:bg-[var(--ao-tonal-soft)]'
              }`}
            >
              All ({V4_PUBLIC_DESTINATIONS.length})
            </button>
            {MODULE_ORDER.map((mod) => {
              const active = selectedModule === mod;
              return (
                <button
                  key={mod}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedModule(mod)}
                  className={`ao-focus min-h-11 px-3.5 py-2 text-xs font-semibold rounded-[var(--ao-radius-sm)] border transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                      : 'bg-[var(--ao-surface)] text-[var(--ao-ink)] border-[var(--ao-border)] hover:bg-[var(--ao-tonal-soft)]'
                  }`}
                >
                  {chrome.moduleLabels[mod]}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleDestinations.map((dest) => {
              const art = dest.copy[publicLang];
              return (
                <SurfaceCard
                  key={dest.id}
                  as="article"
                  elevation={1}
                  padding="md"
                  className="flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="text-xs font-medium text-[var(--ao-muted)]">
                      {chrome.moduleLabels[dest.moduleId]}
                    </div>
                    <h3 className="text-base font-semibold text-[var(--ao-ink)] break-words">
                      {art.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-[var(--ao-ink-soft)] leading-relaxed">
                      {art.summary}
                    </p>
                  </div>
                  <a
                    href={dest.slug}
                    data-testid={`public-guide-link-${dest.id}`}
                    onClick={openGuide(dest.id, dest.slug)}
                    className="ao-focus inline-flex items-center justify-between gap-2 min-h-11 pt-2.5 border-t border-[var(--ao-border)] text-xs sm:text-sm font-semibold text-[var(--ao-petrol)] hover:text-[var(--ao-petrol-dark)]"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{chrome.exploreTopicLabel}</span>
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </a>
                </SurfaceCard>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--ao-border)] bg-[var(--ao-surface)]">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[var(--ao-muted)] text-center sm:text-left">
          <span>{chrome.footerLeft}</span>
          <span>{chrome.footerRight}</span>
        </div>
      </footer>
    </div>
  );
}

export default V4PublicLandingPage;
