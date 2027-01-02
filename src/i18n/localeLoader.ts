import { loadFeatureLocale } from './featureLocales';
import { en, type I18nDictionary, type I18nKey } from './en';

/** Legacy feature/API locale contract (several server schemas still accept only these three). */
export type SupportedLang = 'en' | 'te' | 'hi';
/** Main UI preference; independent of the legacy server preference contract. */
export type UiLocale = SupportedLang | 'ta' | 'kn';

export const SUPPORTED_LANGUAGES = [
  { code: 'en', nativeLabel: 'EN', ariaLabel: 'English' },
  { code: 'te', nativeLabel: 'తె', ariaLabel: 'Telugu' },
  { code: 'hi', nativeLabel: 'हि', ariaLabel: 'Hindi' },
  { code: 'ta', nativeLabel: 'த', ariaLabel: 'Tamil' },
  { code: 'kn', nativeLabel: 'ಕ', ariaLabel: 'Kannada' },
] as const satisfies ReadonlyArray<{ code: UiLocale; nativeLabel: string; ariaLabel: string }>;

export function isUiLocale(value: unknown): value is UiLocale {
  return SUPPORTED_LANGUAGES.some(({ code }) => code === value);
}

export function isLegacyLocale(locale: UiLocale): locale is SupportedLang {
  return locale === 'en' || locale === 'te' || locale === 'hi';
}

export function legacyLocale(locale: UiLocale): SupportedLang {
  return isLegacyLocale(locale) ? locale : 'en';
}

const loaders: Record<Exclude<UiLocale, 'en'>, () => Promise<I18nDictionary>> = {
  te: () => import('./te').then(m => m.te),
  hi: () => import('./hi').then(m => m.hi),
  ta: () => import('./ta').then(m => m.ta),
  kn: () => import('./kn').then(m => m.kn),
};

const cache: Partial<Record<UiLocale, I18nDictionary>> = { en };
const inFlight = new Map<UiLocale, Promise<I18nDictionary>>();

export function loadedDictionary(locale: UiLocale): I18nDictionary | undefined {
  return cache[locale];
}

/** One lazy request per locale; failures are never cached as success. */
export function loadLocale(locale: UiLocale): Promise<I18nDictionary> {
  const loaded = cache[locale];
  if (loaded) return Promise.resolve(loaded);
  const existing = inFlight.get(locale);
  if (existing) return existing;
  const indicLocale = locale as Exclude<UiLocale, 'en'>;
  const pending = Promise.all([loaders[indicLocale](), loadFeatureLocale(indicLocale)]).then(([dict]) => {
    cache[locale] = dict;
    return dict;
  }).finally(() => inFlight.delete(locale));
  inFlight.set(locale, pending);
  return pending;
}

export function translate(locale: UiLocale, key: I18nKey): string {
  const value = cache[locale]?.[key];
  return typeof value === 'string' && value.trim() ? value : en[key] ?? key;
}
