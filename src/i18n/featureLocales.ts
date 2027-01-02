import type { UiLocale } from './localeLoader';

export type FeatureDictionary = Readonly<Record<string, string>>;
type Fields = Readonly<Record<string, string | number>>;

// The locale provider activates a language only after its shell and feature packs
// are ready. No Indic feature copy is in the English entry graph.
const loaders = {
  te: () => import('./feature.te').then(m => m.featureTe),
  hi: () => import('./feature.hi').then(m => m.featureHi),
  ta: () => import('./feature.ta').then(m => m.featureTa),
  kn: () => import('./feature.kn').then(m => m.featureKn),
};
const cache: Partial<Record<UiLocale, FeatureDictionary>> = {};

export async function loadFeatureLocale(locale: Exclude<UiLocale, 'en'>): Promise<FeatureDictionary> {
  const loaded = cache[locale];
  if (loaded) return loaded;
  const dictionary = await loaders[locale]();
  cache[locale] = dictionary;
  return dictionary;
}

export function loadedFeatureDictionary(locale: UiLocale): FeatureDictionary | undefined {
  return cache[locale];
}

export function featureText(locale: UiLocale, key: string, english: string, fields: Fields = {}): string {
  const template = cache[locale]?.[key] || english;
  return template.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (_token, name: string) =>
    Object.hasOwn(fields, name) ? String(fields[name]) : "—");
}

// Existing EN/TE/HI typed copy is unchanged; only the new preview languages
// overlay its presentation fields. Data values, enums, and API locale stay unchanged.
export function featureCopy<T extends object>(locale: UiLocale, prefix: string, base: T): T {
  if (locale !== 'ta' && locale !== 'kn') return base;
  const dictionary = cache[locale];
  if (!dictionary) return base;
  const walk = (value: unknown, path: string): unknown => {
    if (typeof value === 'string') return dictionary[path] || value;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) =>
      [key, walk(child, `${path}.${key}`)]));
  };
  return walk(base, prefix) as T;
}
