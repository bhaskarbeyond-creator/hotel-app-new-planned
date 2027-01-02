import { useCallback, useMemo } from 'react';
import { useI18n } from './index';
import { featureText, featureCopy } from './featureLocales';

export function useFeatureText() {
  const { locale } = useI18n();
  return useCallback((key: string, english: string, fields?: Readonly<Record<string, string | number>>) =>
    featureText(locale, key, english, fields), [locale]);
}

export function useFeatureCopy<T extends object>(prefix: string, base: T): T {
  const { locale } = useI18n();
  return useMemo(() => featureCopy(locale, prefix, base), [locale, prefix, base]);
}
