import React from 'react';
import { ArrowRight } from 'lucide-react';
import { useI18n } from '../i18n';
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
  kicker: string;
  title: string;
  description: string;
  ctaLabel: string;
}

const ROLE_CARDS: readonly RoleCardSpec[] = [
  {
    id: 'buyer',
    route: '/buyer',
    illustration: 'banquet-key',
    kicker: 'Hotels & Caterers',
    title: 'Hotel / Caterer',
    description:
      'Post banquet staffing needs, verify arrival headcount with offline-resilient gate QR, approve overtime cleanly, and archive GST-ready invoices.',
    ctaLabel: 'Sign In as Hotel / Caterer',
  },
  {
    id: 'agency',
    route: '/agency',
    illustration: 'calendar-gala',
    kicker: 'Staffing Partners',
    title: 'Staffing Agency',
    description:
      'Confirm venue bookings, assign masked crew rosters, handle standby replacements before service starts, and track repeat property performance.',
    ctaLabel: 'Sign In as Staffing Agency',
  },
  {
    id: 'worker',
    route: '/worker',
    illustration: 'zero-fee-shield',
    kicker: '₹0 Worker Fee Forever',
    title: 'Hospitality Crew',
    description:
      'View upcoming shifts in English, Telugu, or Hindi, scan gate QR even in low-signal basements, and preview planned direct-bank DBT payouts with zero wallet (sandbox only — not yet live for real settlement).',
    ctaLabel: 'Sign In as Hospitality Crew',
  },
];

const PILLARS: readonly { label: string; value: string }[] = [
  { label: 'Worker fee deduction', value: '₹0 forever' },
  { label: 'Worker wallet', value: 'None · Planned direct bank DBT (sandbox only)' },
  { label: 'Languages', value: 'EN · తె · हि' },
  { label: 'Timezone & currency', value: 'INR · Asia/Kolkata' },
];

export function LandingPage({ onNavigate }: LandingPageProps) {
  const { lang, setLang, t } = useI18n();

  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--ao-canvas)] text-[var(--ao-ink)]">
      {/* Minimal SaaS Header */}
      <header className="sticky top-0 z-[var(--ao-z-header)] bg-[var(--ao-surface)] border-b border-[var(--ao-border)]">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 min-h-16 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-4">
          <a
            href="/"
            onClick={handleLink('/')}
            className="ao-focus inline-flex items-center gap-2.5 min-h-11 text-base font-bold tracking-tight text-[var(--ao-ink)] whitespace-nowrap shrink-0 rounded-[var(--ao-radius-sm)]"
          >
            <BrandMonogram size={30} title="" />
            <span>AtithiOps</span>
          </a>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
            <div className="hidden sm:inline-flex">
              <LanguageSelectorPill
                value={lang}
                onChange={setLang}
                groupLabel={t('app.langSelectorLabel')}
              />
            </div>
            <Button variant="primary" onClick={() => onNavigate('/login')}>
              Sign In
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full">
        {/* Hero Section */}
        <section className="max-w-[1320px] mx-auto px-4 sm:px-6 py-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-7 space-y-5">
              <p className="text-xs font-semibold uppercase text-[var(--ao-brass)]">
                Indian Banquet &amp; Event Staffing Trust OS
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--ao-ink)]">
                Run every banquet shift with verified crew and clean GST close.
              </h1>
              <p className="text-base text-[var(--ao-ink-soft)] max-w-2xl">
                Coordinate hotel managers, staffing agencies, and hospitality crew from gate QR
                check-in to reconciled invoices — built for low-signal banquet basements with{' '}
                <span
                  data-testid="landing-honesty-strip"
                  className="font-semibold text-[var(--ao-ink)]"
                >
                  ₹0 worker fee forever · No worker wallet · Direct bank DBT (planned — not yet live for real settlement)
                </span>.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  variant="primary"
                  onClick={() => onNavigate('/login')}
                  rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                >
                  Open Sign-In
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    document
                      .getElementById('roles-section')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                >
                  Explore Roles
                </Button>
              </div>
              <nav
                aria-label="Role-specific sign-in paths"
                className="flex flex-wrap items-center gap-2 pt-1"
              >
                {ROLE_CARDS.map((card) => (
                  <a
                    key={card.id}
                    href={card.route}
                    data-testid={`landing-hero-role-${card.id}`}
                    onClick={handleLink(card.route)}
                    className="ao-focus inline-flex items-center gap-1.5 min-h-11 px-3 text-xs font-semibold rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-petrol)] hover:text-[var(--ao-petrol-dark)] hover:bg-[var(--ao-tonal-soft)] whitespace-nowrap"
                  >
                    <span>{card.title}</span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </a>
                ))}
              </nav>
              <div className="sm:hidden pt-1">
                <LanguageSelectorPill
                  value={lang}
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
                      Operating Standard
                    </p>
                    <h2 className="text-lg font-semibold text-[var(--ao-ink)]">
                      Hospitality Intelligence
                    </h2>
                  </div>
                  <Illustration name="brass-arch" size={56} />
                </div>

                <dl className="divide-y divide-[var(--ao-border)]">
                  {PILLARS.map((item) => (
                    <div
                      key={item.label}
                      className="py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm"
                    >
                      <dt className="text-[var(--ao-muted)]">{item.label}</dt>
                      <dd className="font-mono tabular-nums font-semibold text-[var(--ao-ink)] text-right">
                        {item.value}
                      </dd>
                    </div>
                  ))}
                </dl>

                <div className="max-w-full flex flex-wrap">
                  <ZeroFeeTrustShield
                    compact
                    label="₹0 Worker Fee · Planned Direct Bank DBT (Not Yet Live)"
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
                Dedicated workspaces for every shift role
              </h2>
              <p className="text-sm text-[var(--ao-ink-soft)]">
                Sign in with your assigned role to open only the tools and records scoped to your tenant.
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
                      <p className="text-xs font-medium text-[var(--ao-brass)]">{card.kicker}</p>
                      <h3 className="text-lg font-semibold text-[var(--ao-ink)]">{card.title}</h3>
                    </div>
                    <Illustration name={card.illustration} size={44} />
                  </div>
                  <p className="text-sm text-[var(--ao-ink-soft)]">
                    {card.description}
                  </p>
                </div>

                <a
                  href={card.route}
                  data-testid={`landing-role-${card.id}`}
                  onClick={handleLink(card.route)}
                  className="ao-focus inline-flex items-center justify-between gap-2 min-h-11 pt-3 border-t border-[var(--ao-border)] text-sm font-semibold text-[var(--ao-petrol)] hover:text-[var(--ao-petrol-dark)] rounded-[var(--ao-radius-sm)]"
                >
                  <span>{card.ctaLabel}</span>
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
              <strong className="text-[var(--ao-ink)]">Interactive Sandbox</strong>
              {' · '}
              Live PostgreSQL Forced-RLS Backend
              {' · '}
              INR · Asia/Kolkata (synthetic pilot data only; not yet live for real settlement)
            </p>
            <a
              href="/login"
              onClick={handleLink('/login')}
              className="ao-focus inline-flex items-center min-h-11 text-xs font-semibold text-[var(--ao-petrol)] underline whitespace-nowrap shrink-0 rounded-[var(--ao-radius-sm)]"
            >
              Sign in to sandbox
            </a>
          </div>
        </section>
      </main>

      {/* Quiet Minimal Footer */}
      <footer className="border-t border-[var(--ao-border)] bg-[var(--ao-surface)]">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[var(--ao-muted)] text-center sm:text-left">
          <span>AtithiOps · Banquet &amp; Event Staffing Trust OS · INR · Asia/Kolkata</span>
          <span>₹0 worker fee forever · No worker wallet · Direct bank DBT (planned — not yet live)</span>
        </div>
      </footer>
    </div>
  );
}
