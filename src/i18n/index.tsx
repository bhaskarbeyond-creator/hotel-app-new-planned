/**
 * AtithiOps V14.30 — Centralized i18n Provider & Hook (EN / TE / HI)
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { en, type I18nDictionary, type I18nKey } from './en';
import { te } from './te';
import { hi } from './hi';

export type SupportedLang = 'en' | 'te' | 'hi';

export const SUPPORTED_LANGUAGES: ReadonlyArray<{ code: SupportedLang; nativeLabel: string; ariaLabel: string }> = [
  { code: 'en', nativeLabel: 'EN', ariaLabel: 'English' },
  { code: 'te', nativeLabel: 'తె', ariaLabel: 'Telugu' },
  { code: 'hi', nativeLabel: 'हि', ariaLabel: 'Hindi' },
];

export const I18N_DICTIONARIES: Record<SupportedLang, I18nDictionary> = {
  en,
  te,
  hi,
};

const STORAGE_KEY = 'atithiops.lang';

function readStoredLang(): SupportedLang {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'en';
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'en' || raw === 'te' || raw === 'hi') return raw;
  } catch (err: unknown) {
    console.warn(
      '[i18n] Unable to read language preference from localStorage; defaulting to "en".',
      err instanceof Error ? err.message : String(err)
    );
  }
  return 'en';
}

function writeStoredLang(lang: SupportedLang): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch (err: unknown) {
    console.warn(
      '[i18n] Unable to persist language preference to localStorage.',
      err instanceof Error ? err.message : String(err)
    );
  }
}

export function translate(lang: SupportedLang, key: I18nKey): string {
  const dict = I18N_DICTIONARIES[lang];
  const localized = dict?.[key];
  if (typeof localized === 'string' && localized.trim().length > 0) {
    return localized;
  }
  return en[key] ?? key;
}

export interface I18nContextValue {
  lang: SupportedLang;
  setLang: (next: SupportedLang) => void;
  t: (key: I18nKey) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'en',
  setLang: () => {},
  t: (key) => en[key] ?? key,
});

export function I18nProvider({
  children,
  initialLang,
}: {
  children: React.ReactNode;
  initialLang?: SupportedLang;
}) {
  const [lang, setLangState] = useState<SupportedLang>(() => initialLang ?? readStoredLang());

  useEffect(() => {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const setLang = useCallback((next: SupportedLang) => {
    setLangState(next);
    writeStoredLang(next);
  }, []);

  const t = useCallback((key: I18nKey) => translate(lang, key), [lang]);

  const value = useMemo<I18nContextValue>(() => ({ lang, setLang, t }), [lang, setLang, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export type { I18nKey, I18nDictionary };
export { en, te, hi };
