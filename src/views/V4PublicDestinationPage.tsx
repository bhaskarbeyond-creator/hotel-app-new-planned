/**
 * AtithiOps — Wave V4-09B: Lazy Public Destination Route View
 *
 * Renders any of the 33 `PUBLIC` `/` guides in Light Mode (EN / TE / HI):
 *   - Resolves strictly by `destinationId` or `slug` against `V4_PUBLIC_DESTINATIONS`
 *   - 375px mobile safe (`overflow-x-hidden`, 44px `min-h-11` interactive targets)
 *   - Zero `/dev` or `/admin` entry links; zero raw SQL or internal dev identifiers
 *   - Consistent ₹0 worker fee & honest "not yet live for real settlement" notice
 */
import React, { useMemo } from 'react';
import { ArrowLeft, ArrowRight, ShieldCheck } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  PUBLIC_CHROME_COPY,
  V4_PUBLIC_BY_ID,
  V4_PUBLIC_BY_SLUG,
  V4_PUBLIC_DESTINATIONS,
  type PublicDestinationId,
  type PublicLang,
} from '../i18n/v4PublicCopy';
import {
  BrandMonogram,
  Button,
  LanguageSelectorPill,
  SurfaceCard,
  ZeroFeeTrustShield,
} from '../ui';

export interface V4PublicDestinationPageProps {
  destinationId?: PublicDestinationId;
  slug?: string;
  onNavigate: (path: string) => void;
  onSelectDestination?: (destinationId: PublicDestinationId, slug: string) => void;
}

export function V4PublicDestinationPage({
  destinationId,
  slug,
  onNavigate,
  onSelectDestination,
}: V4PublicDestinationPageProps) {
  const { lang, locale, setLang, t } = useI18n();
  const publicLang: PublicLang = lang === 'te' || lang === 'hi' ? lang : 'en';
  const chrome = PUBLIC_CHROME_COPY[publicLang];

  const resolved = useMemo(() => {
    if (destinationId && V4_PUBLIC_BY_ID[destinationId]) {
      return V4_PUBLIC_BY_ID[destinationId];
    }
    if (slug && V4_PUBLIC_BY_SLUG[slug]) {
      return V4_PUBLIC_BY_SLUG[slug];
    }
    return V4_PUBLIC_DESTINATIONS[0];
  }, [destinationId, slug]);

  const article = resolved.copy[publicLang];

  const related = useMemo(
    () =>
      V4_PUBLIC_DESTINATIONS.filter(
        (item) => item.moduleId === resolved.moduleId && item.id !== resolved.id
      ),
    [resolved.id, resolved.moduleId]
  );

  const handleNavClick = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    onNavigate(path);
  };

  const openGuide = (id: PublicDestinationId, targetSlug: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    if (onSelectDestination) {
      onSelectDestination(id, targetSlug);
      return;
    }
    onNavigate(targetSlug);
  };

  return (
    <div
      data-testid="v4-public-destination-page"
      data-destination-id={resolved.id}
      className="min-h-screen flex flex-col bg-[var(--ao-canvas)] text-[var(--ao-ink)] overflow-x-hidden"
    >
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
            aria-label="Primary sections"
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
              href="/security/architecture"
              onClick={openGuide('public.security.architecture', '/security/architecture')}
              className="ao-focus min-h-11 inline-flex items-center hover:text-[var(--ao-ink)] whitespace-nowrap shrink-0"
            >
              {chrome.moduleLabels['public-security']}
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <Button variant="primary" onClick={() => onNavigate(resolved.ctaPath)}>
              {chrome.signInCta}
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1040px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <a
            href="/"
            onClick={handleNavClick('/')}
            className="ao-focus inline-flex items-center gap-1.5 min-h-11 px-3 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-xs sm:text-sm font-semibold text-[var(--ao-petrol)] hover:bg-[var(--ao-tonal-soft)]"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{chrome.backHomeLabel}</span>
          </a>

          <LanguageSelectorPill
            value={locale}
            onChange={setLang}
            groupLabel={t('app.langSelectorLabel')}
          />
        </div>

        <SurfaceCard elevation={1} padding="lg" className="space-y-5">
          <div className="space-y-2 border-b border-[var(--ao-border)] pb-4">
            <p className="text-xs font-semibold text-[var(--ao-brass)]">
              {chrome.moduleLabels[resolved.moduleId]}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--ao-ink)] text-balance">
              {article.title}
            </h1>
            <p className="text-sm sm:text-base text-[var(--ao-ink-soft)] leading-relaxed">
              {article.summary}
            </p>
          </div>

          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-[var(--ao-ink)]">
              {chrome.mechanismHeading}
            </h2>
            <p className="text-sm text-[var(--ao-ink-soft)] leading-relaxed">
              {article.mechanism}
            </p>
          </div>

          <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-4 space-y-2">
            <h2 className="text-xs sm:text-sm font-semibold text-[var(--ao-ink)] flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <span>{chrome.honestyHeading}</span>
            </h2>
            <p className="text-xs sm:text-sm text-[var(--ao-ink-soft)] leading-relaxed">
              {article.proofNote}
            </p>
            <p className="text-xs text-[var(--ao-muted)]">{chrome.settlementDisclosure}</p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--ao-border)]">
            <ZeroFeeTrustShield compact label="₹0 Worker Fee · No Wallet" />
            <Button
              variant="primary"
              onClick={() => onNavigate(resolved.ctaPath)}
              rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
            >
              {article.ctaLabel}
            </Button>
          </div>
        </SurfaceCard>

        {related.length > 0 ? (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-[var(--ao-ink)]">
              {chrome.relatedHeading}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {related.map((item) => {
                const relArt = item.copy[publicLang];
                return (
                  <SurfaceCard key={item.id} elevation={1} padding="md" className="space-y-2">
                    <div className="text-sm font-semibold text-[var(--ao-ink)]">{relArt.title}</div>
                    <p className="text-xs text-[var(--ao-ink-soft)]">{relArt.summary}</p>
                    <a
                      href={item.slug}
                      onClick={openGuide(item.id, item.slug)}
                      className="ao-focus inline-flex items-center gap-1.5 min-h-11 text-xs font-semibold text-[var(--ao-petrol)] hover:text-[var(--ao-petrol-dark)]"
                    >
                      <span>{chrome.exploreTopicLabel}</span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </a>
                  </SurfaceCard>
                );
              })}
            </div>
          </section>
        ) : null}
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

export default V4PublicDestinationPage;
