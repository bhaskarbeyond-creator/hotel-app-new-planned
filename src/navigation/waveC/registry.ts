import { ADMIN_WAVE_C } from './admin';
import { BUYER_WAVE_C } from './buyer';
import { AGENCY_WAVE_C } from './agency';
import { WORKER_WAVE_C } from './worker';
import { PUBLIC_WAVE_C } from './public';
import type { WaveCContract, WaveCDictionary, WaveCLocale } from './contracts';

export const WAVE_C_REGISTRY: readonly WaveCContract[] = Object.freeze([
  ...ADMIN_WAVE_C, ...BUYER_WAVE_C, ...AGENCY_WAVE_C, ...WORKER_WAVE_C, ...PUBLIC_WAVE_C,
]);
const byId = new Map(WAVE_C_REGISTRY.map((entry) => [entry.id, entry]));
export function getWaveCContract(id: string): WaveCContract | undefined { return byId.get(id); }
const localeLoaders: Readonly<Record<WaveCLocale, () => Promise<{default: WaveCDictionary}>>> = {
  en: () => import('../../i18n/waveC.en'),
  te: () => import('../../i18n/waveC.te'),
  hi: () => import('../../i18n/waveC.hi'),
  ta: () => import('../../i18n/waveC.ta'),
  kn: () => import('../../i18n/waveC.kn'),
};
export async function loadWaveCDictionary(locale: WaveCLocale): Promise<WaveCDictionary> {
  const loader = localeLoaders[locale];
  if (!loader) throw new Error('Unsupported Wave C locale');
  const {default: dictionary} = await loader();
  const missing = WAVE_C_REGISTRY.some((d) => !dictionary[d.id]?.title || !dictionary[d.id]?.description);
  if (missing) throw new Error('Incomplete Wave C locale');
  return dictionary;
}

// Candidate artifact integrity key — not an owner/legal approval signature.
export const WAVE_C_CONTENT_PUBLIC_KEY = "MCowBQYDK2VwAyEAphbwk4zNTvXlmspEggbP/qeDXV8w4GhUODzPnRh8K80=";
