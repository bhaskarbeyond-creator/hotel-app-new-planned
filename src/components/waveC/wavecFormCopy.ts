import type { WaveCLocale } from '../../navigation/waveC/contracts';
import type { Gm25ApiFailure } from '../../domain/gm25/gm25HttpCore';

// Shell-only copy: the global locale catalogs are outside this lane. Never present
// an HTTP status/code or a provider's raw error message to a customer.
type FormCopy = Readonly<Record<keyof typeof import('./WaveCPolishLocale-en').default,string>>;
// Immutable translation-only cache: load precisely the selected language alongside the registry copy.
// No credentials, request data or session state are retained here.
const loaders = {
 en: () => import('./WaveCPolishLocale-en'),
 te: () => import('./WaveCPolishLocale-te'),
 hi: () => import('./WaveCPolishLocale-hi'),
 ta: () => import('./WaveCPolishLocale-ta'),
 kn: () => import('./WaveCPolishLocale-kn'),
} satisfies Record<WaveCLocale,()=>Promise<{default:FormCopy}>>;
const formDictionaries=new Map<WaveCLocale,FormCopy>();
export async function loadWaveCFormCopy(locale:WaveCLocale) {
 if(!formDictionaries.has(locale))formDictionaries.set(locale,(await loaders[locale]()).default);
}
export const formCopy = (locale: WaveCLocale):FormCopy => {
 const loaded=formDictionaries.get(locale);
 if(!loaded)throw new Error('Wave C shell locale has not loaded');
 return loaded;
};
export function formFailure(r: Gm25ApiFailure, locale: WaveCLocale, t: (key:string)=>string, stalePolicy = false) {
  const c = formCopy(locale);
  if (r.status === 409) return stalePolicy && r.code === 'STALE_VERSION' ? c.stale : c.conflict;
  if (r.status === 422) return c.serverValidation;
  if (r.status === 503) return r.code === 'PROVIDER_UNAVAILABLE' ? c.provider : c.unavailable;
  if (r.status === 401) return t('session');
  if (r.status === 403) return c.forbidden;
  if (r.kind === 'OFFLINE' || r.kind === 'INVALID_RESPONSE' || r.status >= 500) return c.uncertain;
  return `${t('error')}. ${t('retry')}`;
}
const receiptKeys = {
  SAVED:'saved', OPENED:'opened', OPEN:'open', LOGGED:'logged', ACCEPTED:'accepted',
  PENDING_REVIEW:'pendingReview', PENDING_PROVIDER:'pendingProvider', REVOKED:'revoked', ACTIVE:'active',
  SUBMITTED:'submitted', UNDER_REVIEW:'underReview', RESOLVED:'resolved', REJECTED:'rejected', CLOSED:'closed',
} as const;
export function receiptText(status: string, locale: WaveCLocale) {
  return Object.hasOwn(receiptKeys, status) ? formCopy(locale)[receiptKeys[status as keyof typeof receiptKeys]] : status;
}
