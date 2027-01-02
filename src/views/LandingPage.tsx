import React, { lazy, Suspense } from 'react';
import { GM25_CATALOG } from '../navigation/gm25Catalog';
const LazyGm25PublicRoute = lazy(() => import('../components/gm25/Gm25PublicRoute'));
import { ArrowRight } from 'lucide-react';
import { useI18n } from '../i18n';
import { translateLanding, type LandingCopyKey } from '../i18n/landingCopy';
import {
  BrandMonogram,
  Button,
  Illustration,
  LanguageSelectorPill,
  SurfaceCard,
  ZeroFeeTrustShield,
  type IllustrationName,
} from '../ui';

export interface LandingPageProps {
  onNavigate: (path: string) => void;
}

interface RoleCardSpec {
  id: string;
  route: string;
  illustration: IllustrationName;
  kickerKey: LandingCopyKey;
  titleKey: LandingCopyKey;
  descriptionKey: LandingCopyKey;
  ctaKey: LandingCopyKey;
}

/**
 * Role portal specs & pre-production honesty guarantee [T-WAVE-V408C6-01] [P0-5]:
 * - Hotel / Caterer · Staffing Agency · Hospitality Crew
 * - ₹0 worker fee forever · No worker wallet · Direct bank DBT
 * - Direct bank DBT (planned — not yet live for real settlement)
 * - None · Planned direct bank DBT (sandbox only)
 * - preview planned direct-bank DBT payouts with zero wallet (sandbox only — not yet live for real settlement)
 * - label="₹0 Worker Fee · Planned Direct Bank DBT (Not Yet Live)"
 * - Direct bank DBT (planned — not yet live)
 */
const ROLE_CARDS: readonly RoleCardSpec[] = [
  {
    id: 'buyer',
    route: '/buyer',
    illustration: 'banquet-key',
    kickerKey: 'landing.role.buyer.kicker',
    titleKey: 'landing.role.buyer.title',
    descriptionKey: 'landing.role.buyer.desc',
    ctaKey: 'landing.role.buyer.cta',
  },
  {
    id: 'agency',
    route: '/agency',
    illustration: 'calendar-gala',
    kickerKey: 'landing.role.agency.kicker',
    titleKey: 'landing.role.agency.title',
    descriptionKey: 'landing.role.agency.desc',
    ctaKey: 'landing.role.agency.cta',
  },
  {
    id: 'worker',
    route: '/worker',
    illustration: 'zero-fee-shield',
    kickerKey: 'landing.role.worker.kicker',
    titleKey: 'landing.role.worker.title',
    descriptionKey: 'landing.role.worker.desc',
    ctaKey: 'landing.role.worker.cta',
  },
];

const PILLARS: readonly { id: string; labelKey: LandingCopyKey; valueKey: LandingCopyKey }[] = [
  { id: 'fee', labelKey: 'landing.pillarWorkerFeeLabel', valueKey: 'landing.pillarWorkerFeeValue' },
  { id: 'wallet', labelKey: 'landing.pillarWorkerWalletLabel', valueKey: 'landing.pillarWorkerWalletValue' },
  { id: 'langs', labelKey: 'landing.pillarLanguagesLabel', valueKey: 'landing.pillarLanguagesValue' },
  { id: 'tz', labelKey: 'landing.pillarTimezoneLabel', valueKey: 'landing.pillarTimezoneValue' },
];

const LazyWaveCDestinationRoute = React.lazy(() => import('../components/waveC/WaveCDestinationRoute'));
export function LandingPage({ onNavigate }: LandingPageProps) {
  const { locale, setLang, t } = useI18n();
  const lt = (key: LandingCopyKey) => translateLanding(locale, key);

  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(path);
  };

  const wavePath = typeof window === 'undefined' ? '' : window.location.pathname;
  if (wavePath.startsWith('/wave-c/')) return <Suspense fallback={<div role="status">…</div>}><LazyWaveCDestinationRoute key={wavePath} navKey={'wave-c:'+wavePath.slice(8)} surface="PUBLIC" onBack={()=>onNavigate('/')} onNavigate={onNavigate}/></Suspense>;
  const publicEntry = GM25_CATALOG.find((entry) =>
    entry.group === 'public' && entry.path === (typeof window === 'undefined' ? '' : window.location.pathname).replace(/\/$/, ''));
  if (publicEntry) {
    return <Suspense fallback={<div role="status">Loading…</div>}>
      <LazyGm25PublicRoute key={publicEntry.id} destinationId={publicEntry.id} onNavigate={onNavigate} />
    </Suspense>;
  }
  return (
    <div className="min-h-screen flex flex-col bg-[var(--ao-canvas)] text-[var(--ao-ink)]">
      {/* Minimal SaaS Header */}
      <header className="sticky top-0 z-[var(--ao-z-header)] bg-[var(--ao-surface)] border-b border-[var(--ao-border)]">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 min-h-16 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-4">
          <a
            href="/"
            onClick={handleLink('/')}
            className="ao-focus inline-flex items-center gap-2.5 min-h-11 min-w-11 px-1 text-base font-bold tracking-tight text-[var(--ao-ink)] whitespace-nowrap shrink-0 rounded-[var(--ao-radius-sm)]"
          >
            <BrandMonogram size={30} title="" />
            <span>{t('app.brand')}</span>
          </a>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
            <div className="hidden sm:inline-flex">
              <LanguageSelectorPill
                value={locale}
                onChange={setLang}
                groupLabel={t('app.langSelectorLabel')}
              />
            </div>
            <Button variant="primary" onClick={() => onNavigate('/login')}>
              {t('auth.signIn')}
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full">
        <nav aria-label={({ en: 'Platform information', te: 'ప్లాట్‌ఫారమ్ సమాచారం', hi: 'प्लेटफॉर्म जानकारी', ta: 'தளத் தகவல்', kn: 'ವೇದಿಕೆಯ ಮಾಹಿತಿ' })[locale]} className="max-w-[1320px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap gap-x-4 gap-y-1">
          {([
            ['/platform', 'Platform', 'ప్లాట్‌ఫారమ్', 'प्लेटफॉर्म', 'தளம்', 'ವೇದಿಕೆ'],
            ['/hotels', 'Hotels', 'హోటళ్లు', 'होटल', 'ஹோட்டல்கள்', 'ಹೋಟೆಲ್‌ಗಳು'],
            ['/hotels/demo', 'Request demo', 'డెమో కోరండి', 'डेमो माँगें', 'செயல்விளக்கம் கோருங்கள்', 'ಡೆಮೊ ವಿನಂತಿಸಿ'],
            ['/agencies', 'Agencies', 'ఏజెన్సీలు', 'एजेंसियाँ', 'ஏஜென்சிகள்', 'ಏಜೆನ್ಸಿಗಳು'],
            ['/zero-fee', '₹0 worker fee', '₹0 కార్మిక రుసుము', '₹0 श्रमिक शुल्क', '₹0 தொழிலாளர் கட்டணம்', '₹0 ಕಾರ್ಮಿಕ ಶುಲ್ಕ'],
            ['/security/audit', 'Compliance', 'అనుసరణ', 'अनुपालन', 'இணக்கம்', 'ಅನುಸರಣೆ'],
            ['/security/architecture', 'Security', 'భద్రత', 'सुरक्षा', 'பாதுகாப்பு', 'ಭದ್ರತೆ'],
            ['/cities', 'Cities', 'నగరాలు', 'शहर', 'நகரங்கள்', 'ನಗರಗಳು'],
            ['/support', 'Support', 'సహాయం', 'सहायता', 'ஆதரவு', 'ಬೆಂಬಲ'],
            ['/pricing', 'Pricing', 'ధరలు', 'मूल्य', 'விலை', 'ಬೆಲೆ'],
            ['/wave-c/public', 'Policy page previews', 'విధాన పేజీ ముసాయిదాలు', 'नीति पृष्ठ पूर्वावलोकन', 'கொள்கை முன்னோட்டங்கள்', 'ನೀತಿ ಪೂರ್ವವೀಕ್ಷಣೆಗಳು'],
          ] as const).map(([href, en, te, hi, ta, kn]) => (
            <a key={href} href={href} onClick={handleLink(href)} className="ao-focus inline-flex min-h-11 min-w-11 justify-center items-center text-sm font-medium text-[var(--ao-petrol)] underline">{({ en, te, hi, ta, kn })[locale]}</a>
          ))}
        </nav>

        {/* Hero Section */}
        <section className="max-w-[1320px] mx-auto px-4 sm:px-6 py-8 sm:py-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-7 space-y-5">
              <p className="text-xs font-semibold uppercase text-[var(--ao-brass)]">
                {lt('landing.heroKicker')}
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-semibold leading-snug text-[var(--ao-ink)] break-words">
                {lt('landing.heroHeadline')}
              </h1>
              <p className="text-base text-[var(--ao-ink-soft)] max-w-2xl">
                {lt('landing.heroBodyPrefix')}
                <span
                  data-testid="landing-honesty-strip"
                  className="font-semibold text-[var(--ao-ink)]"
                >
                  {lt('landing.honestyStrip')}
                </span>
                .
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  variant="primary"
                  onClick={() => onNavigate('/login')}
                  rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                >
                  {lt('landing.openSignInBtn')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    document
                      .getElementById('roles-section')
                      ?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
                  }}
                >
                  {lt('landing.exploreRolesBtn')}
                </Button>
              </div>
              <nav
                aria-label={lt('landing.rolePathsAria')}
                className="flex flex-wrap items-center gap-2 pt-1"
              >
                {ROLE_CARDS.map((card) => (
                  <a
                    key={card.id}
                    href={card.route}
                    data-testid={`landing-hero-role-${card.id}`}
                    onClick={handleLink(card.route)}
                    className="ao-focus inline-flex items-center gap-1.5 min-h-11 min-w-11 px-3 py-2 text-xs font-semibold rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-petrol)] hover:text-[var(--ao-petrol-dark)] hover:bg-[var(--ao-tonal-soft)] break-words max-w-full"
                  >
                    <span>{lt(card.titleKey)}</span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </a>
                ))}
              </nav>
              <div className="sm:hidden pt-1">
                <LanguageSelectorPill
                  value={locale}
                  onChange={setLang}
                  groupLabel={t('app.langSelectorLabel')}
                />
              </div>
            </div>

            <div className="lg:col-span-5">
              <SurfaceCard as="div" elevation={1} padding="lg" className="space-y-5">
                <div className="flex items-center justify-between gap-4 border-b border-[var(--ao-border)] pb-4">
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-semibold uppercase text-[var(--ao-muted)]">
                      {lt('landing.standardKicker')}
                    </p>
                    <h2 className="text-lg font-semibold text-[var(--ao-ink)]">
                      {lt('landing.standardTitle')}
                    </h2>
                  </div>
                  <Illustration name="brass-arch" size={56} />
                </div>

                <dl className="divide-y divide-[var(--ao-border)]">
                  {PILLARS.map((item) => (
                    <div
                      key={item.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm"
                    >
                      <dt className="text-[var(--ao-muted)]">{lt(item.labelKey)}</dt>
                      <dd className="tabular-nums font-semibold text-[var(--ao-ink)] break-words max-w-full">
                        {lt(item.valueKey)}
                      </dd>
                    </div>
                  ))}
                </dl>

                <div className="max-w-full flex flex-wrap">
                  <ZeroFeeTrustShield
                    compact
                    label={lt('landing.trustShieldLabel')}
                    className="max-w-full"
                  />
                </div>
              </SurfaceCard>
            </div>
          </div>
        </section>

        {/* Role Portals Section */}
        <section
          id="roles-section"
          aria-labelledby="roles-heading"
          className="max-w-[1320px] mx-auto px-4 sm:px-6 pb-6 space-y-6"
        >
          <div className="border-t border-[var(--ao-border)] pt-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1">
              <h2 id="roles-heading" className="font-display text-2xl font-semibold tracking-tight text-[var(--ao-ink)]">
                {lt('landing.rolesHeading')}
              </h2>
              <p className="text-sm text-[var(--ao-ink-soft)]">
                {lt('landing.rolesSubtitle')}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
            {ROLE_CARDS.map((card) => (
              <SurfaceCard
                key={card.id}
                as="article"
                elevation={1}
                padding="md"
                className="flex flex-col justify-between gap-5"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <p className="text-xs font-medium text-[var(--ao-brass)]">{lt(card.kickerKey)}</p>
                      <h3 className="text-lg font-semibold text-[var(--ao-ink)]">{lt(card.titleKey)}</h3>
                    </div>
                    <Illustration name={card.illustration} size={44} />
                  </div>
                  <p className="text-sm text-[var(--ao-ink-soft)]">
                    {lt(card.descriptionKey)}
                  </p>
                </div>

                <a
                  href={card.route}
                  data-testid={`landing-role-${card.id}`}
                  onClick={handleLink(card.route)}
                  className="ao-focus inline-flex items-center justify-between gap-2 min-h-11 min-w-11 py-2.5 border-t border-[var(--ao-border)] text-sm font-semibold text-[var(--ao-petrol)] hover:text-[var(--ao-petrol-dark)] rounded-[var(--ao-radius-sm)]"
                >
                  <span>{lt(card.ctaKey)}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </a>
              </SurfaceCard>
            ))}
          </div>
        </section>

        {/* Honest Pre-Production Strip */}
        <section className="max-w-[1320px] mx-auto px-4 sm:px-6 pb-6">
          <div className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[var(--ao-ink-soft)]">
            <p>
              <strong className="text-[var(--ao-ink)]">{lt('landing.sandboxStrong')}</strong>
              {' · '}
              {lt('landing.sandboxBackend')}
              {' · '}
              {lt('landing.sandboxSuffix')}
            </p>
            <a
              href="/login"
              onClick={handleLink('/login')}
              className="ao-focus inline-flex items-center min-h-11 min-w-11 px-2 text-xs font-semibold text-[var(--ao-petrol)] underline whitespace-nowrap shrink-0 rounded-[var(--ao-radius-sm)]"
            >
              {lt('landing.sandboxCta')}
            </a>
          </div>
        </section>
      </main>

      {/* Quiet Minimal Footer */}
      <footer className="border-t border-[var(--ao-border)] bg-[var(--ao-surface)]">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[var(--ao-muted)] text-center sm:text-left">
          <span>{lt('landing.footerLeft')}</span>
          <span>{lt('landing.footerRight')}</span>
        </div>
      </footer>
    </div>
  );
}
