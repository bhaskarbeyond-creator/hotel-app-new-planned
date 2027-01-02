/** Central UI i18n: English is eager; the four Indic dictionaries are lazy. */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { en, type I18nDictionary, type I18nKey } from './en';
import { isUiLocale, legacyLocale, loadedDictionary, loadLocale, translate, type SupportedLang, type UiLocale } from './localeLoader';

export { SUPPORTED_LANGUAGES, isLegacyLocale, isUiLocale, loadLocale, translate } from './localeLoader';
export type { SupportedLang, UiLocale };
export type { I18nKey, I18nDictionary };
export { en };

const STORAGE_KEY = 'atithiops.lang';

function readStoredLang(): UiLocale {
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(STORAGE_KEY);
    return isUiLocale(raw) ? raw : 'en';
  } catch (err) {
    console.warn('[i18n] readStoredLang skipped:', err instanceof Error ? err.name : 'unknown');
    return 'en';
  }
}

function writeStoredLang(locale: UiLocale): void {
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(STORAGE_KEY, locale);
  } catch (err) {
    // Storage may be blocked; the current in-memory language remains usable.
    console.warn('[i18n] writeStoredLang skipped:', err instanceof Error ? err.name : 'unknown');
  }
}

export interface I18nContextValue {
  /** Compatibility locale for existing EN/TE/HI screen-specific/API contracts. */
  lang: SupportedLang;
  /** Actual five-language UI preference. Use this for selectors and five-locale surfaces. */
  locale: UiLocale;
  pendingLocale: UiLocale | null;
  failedLocale: UiLocale | null;
  /** True only if the requested locale was activated (not failed or superseded). */
  setLang: (next: UiLocale) => Promise<boolean>;
  t: (key: I18nKey) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'en', locale: 'en', pendingLocale: null, failedLocale: null,
  setLang: async () => false,
  t: (key) => en[key] ?? key,
});

export function I18nProvider({ children, initialLang }: {
  children: React.ReactNode;
  initialLang?: UiLocale;
}) {
  const [preferred] = useState(() => initialLang ?? readStoredLang());
  // Never suspend boot. Keep the currently rendered language until the next chunk is ready.
  const [locale, setLocale] = useState<UiLocale>(() => loadedDictionary(preferred) ? preferred : 'en');
  const [pendingLocale, setPending] = useState<UiLocale | null>(null);
  const [failedLocale, setFailed] = useState<UiLocale | null>(null);
  const generation = useRef(0);

  const setLang = useCallback(async (next: UiLocale) => {
    const request = ++generation.current;
    setFailed(null);
    if (!loadedDictionary(next)) {
      setPending(next);
      try {
        await loadLocale(next);
      } catch (err) {
        console.warn('[i18n] locale load failed:', err instanceof Error ? err.name : 'unknown');
        if (request === generation.current) {
          setPending(null);
          setFailed(next);
        }
        return false;
      }
    }
    if (request !== generation.current) return false;
    setLocale(next);
    setPending(null);
    writeStoredLang(next);
    return true;
  }, []);

  useEffect(() => {
    void setLang(preferred);
    return () => { generation.current++; };
  }, [preferred, setLang]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const t = useCallback((key: I18nKey) => translate(locale, key), [locale]);
  const value = useMemo<I18nContextValue>(() => ({
    lang: legacyLocale(locale), locale, pendingLocale, failedLocale, setLang, t,
  }), [locale, pendingLocale, failedLocale, setLang, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
