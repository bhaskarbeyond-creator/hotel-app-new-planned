/**
 * AtithiOps V14.40 — Lightweight Core Web Vitals Reporter (LCP, INP, CLS)
 *
 * Zero paid SaaS, zero network beacons, zero PII.
 * Lazily imports `web-vitals` so the entry JS bundle stays lean, and logs
 * metrics to console only when running in development mode.
 */

export type WebVitalName = 'LCP' | 'INP' | 'CLS';

export interface WebVitalSample {
  name: WebVitalName;
  value: number;
  rating: 'good' | 'needs-improvement' | 'poor';
}

export async function startWebVitalsReporting(
  onSample?: (sample: WebVitalSample) => void
): Promise<void> {
  if (typeof window === 'undefined') return;
  const isDev = Boolean(import.meta.env?.DEV);
  const { onCLS, onINP, onLCP } = await import('web-vitals');

  const emit = (metric: { name: string; value: number; rating: WebVitalSample['rating'] }) => {
    const sample: WebVitalSample = {
      name: metric.name as WebVitalName,
      value: metric.value,
      rating: metric.rating,
    };
    if (onSample) {
      onSample(sample);
    } else if (isDev) {
      console.info(`[web-vitals] ${sample.name}=${sample.value.toFixed(sample.name === 'CLS' ? 3 : 0)} (${sample.rating})`);
    }
  };

  onLCP(emit);
  onINP(emit);
  onCLS(emit);
}
