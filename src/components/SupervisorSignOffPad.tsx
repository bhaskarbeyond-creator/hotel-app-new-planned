/**
 * AtithiOps V14.45 — Strictly Lazy-Loaded Supervisor Sign-Off Pad (`signature_pad`)
 *
 * Touch/mouse canvas component designed for `React.lazy(...)` import so `signature_pad`
 * never inflates the initial entry JS bundle.
 * Honest disclosure: Drawn sign-off is bound to the authenticated session & timestamp,
 * and is NOT a cryptographic Digital Signature Certificate (DSC).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import SignaturePad from 'signature_pad';
import { CheckCircle2, Eraser, PenLine } from 'lucide-react';
import { useI18n, type SupportedLang } from '../i18n';

export interface SupervisorSignOffCapture {
  readonly pngDataUrl: string;
  readonly byteSize: number;
  readonly capturedAtIso: string;
  readonly sha256Hex: string;
}

export interface SupervisorSignOffLabels {
  readonly title: string;
  readonly clearButton: string;
  readonly captureButton: string;
  readonly disclaimer: string;
  readonly canvasAriaLabel: string;
  readonly hashError: string;
}

export interface SupervisorSignOffPadProps {
  readonly onCapture: (capture: SupervisorSignOffCapture) => void;
  readonly signerLabel?: string;
  readonly disabled?: boolean;
  readonly labels?: Partial<SupervisorSignOffLabels>;
}

const DEFAULT_LABELS: Record<SupportedLang, SupervisorSignOffLabels> = {
  en: {
    title: 'Supervisor Sign-Off',
    clearButton: 'Clear',
    captureButton: 'Capture Sign-Off',
    disclaimer:
      'Drawn sign-off — bound to authenticated session & timestamp, not a cryptographic DSC',
    canvasAriaLabel: 'Draw supervisor sign-off signature',
    hashError: 'Unable to compute SHA-256 digest in this browser context.',
  },
  te: {
    title: 'సూపర్‌వైజర్ సంతకం',
    clearButton: 'తొలగించు',
    captureButton: 'సంతకం సేవ్ చేయండి',
    disclaimer:
      'గీసిన సంతకం — ధృవీకరించబడిన సెషన్ & సమయానికి మాత్రమే అనుసంధానించబడింది, ఇది క్రిప్టోగ్రాఫిక్ DSC కాదు',
    canvasAriaLabel: 'సూపర్‌వైజర్ సంతకాన్ని గీయండి',
    hashError: 'ఈ బ్రౌజర్‌లో SHA-256 హ్యాష్ లెక్కించలేకపోయాము.',
  },
  hi: {
    title: 'सुपरवाइज़र हस्ताक्षर',
    clearButton: 'साफ़ करें',
    captureButton: 'हस्ताक्षर दर्ज करें',
    disclaimer:
      'हस्तलिखित हस्ताक्षर — प्रमाणित सत्र और समय से जुड़ा है, यह क्रिप्टोग्राफ़िक DSC नहीं है',
    canvasAriaLabel: 'सुपरवाइज़र हस्ताक्षर यहाँ बनाएं',
    hashError: 'इस ब्राउज़र में SHA-256 हैश गणना उपलब्ध नहीं है।',
  },
};

function decodeDataUrlBytes(dataUrl: string): Uint8Array {
  const base64Index = dataUrl.indexOf(',');
  const base64 = base64Index >= 0 ? dataUrl.slice(base64Index + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('WEB_CRYPTO_UNAVAILABLE');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export default function SupervisorSignOffPad({
  onCapture,
  signerLabel,
  disabled = false,
  labels: labelOverrides,
}: SupervisorSignOffPadProps) {
  const { lang } = useI18n();
  const baseLabels = DEFAULT_LABELS[lang] ?? DEFAULT_LABELS.en;
  const labels: SupervisorSignOffLabels = {
    title: labelOverrides?.title ?? baseLabels.title,
    clearButton: labelOverrides?.clearButton ?? baseLabels.clearButton,
    captureButton: labelOverrides?.captureButton ?? baseLabels.captureButton,
    disclaimer: labelOverrides?.disclaimer ?? baseLabels.disclaimer,
    canvasAriaLabel: labelOverrides?.canvasAriaLabel ?? baseLabels.canvasAriaLabel,
    hashError: labelOverrides?.hashError ?? baseLabels.hashError,
  };

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const padRef = useRef<SignaturePad | null>(null);
  const [hasStroke, setHasStroke] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const resizeCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const pad = padRef.current;
    if (!canvas || !pad) return;
    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    const width = Math.max(canvas.offsetWidth, 280);
    const height = 160;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    pad.clear();
    setHasStroke(false);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pad = new SignaturePad(canvas, {
      backgroundColor: '#FFFFFF',
      penColor: '#0F172A',
      minWidth: 1.2,
      maxWidth: 2.8,
    });
    padRef.current = pad;
    resizeCanvas();

    const handleEndStroke = () => {
      setHasStroke(!pad.isEmpty());
      setErrorText(null);
    };
    pad.addEventListener('endStroke', handleEndStroke);

    const handleResize = () => resizeCanvas();
    window.addEventListener('resize', handleResize);

    return () => {
      pad.removeEventListener('endStroke', handleEndStroke);
      window.removeEventListener('resize', handleResize);
      pad.off();
      padRef.current = null;
    };
  }, [resizeCanvas]);

  useEffect(() => {
    const pad = padRef.current;
    if (!pad) return;
    if (disabled) {
      pad.off();
    } else {
      pad.on();
    }
  }, [disabled]);

  const handleClear = useCallback(() => {
    padRef.current?.clear();
    setHasStroke(false);
    setErrorText(null);
  }, []);

  const handleCapture = useCallback(async () => {
    const pad = padRef.current;
    if (!pad || pad.isEmpty() || disabled) return;
    setCapturing(true);
    setErrorText(null);
    try {
      const pngDataUrl = pad.toDataURL('image/png');
      const bytes = decodeDataUrlBytes(pngDataUrl);
      const sha256Hex = await computeSha256Hex(bytes);
      onCapture({
        pngDataUrl,
        byteSize: bytes.byteLength,
        capturedAtIso: new Date().toISOString(),
        sha256Hex,
      });
    } catch {
      setErrorText(labels.hashError);
    } finally {
      setCapturing(false);
    }
  }, [disabled, labels.hashError, onCapture]);

  return (
    <section
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
      aria-label={labels.title}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PenLine className="h-4 w-4 text-slate-700" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900">{labels.title}</h3>
        </div>
        {signerLabel && (
          <span className="text-xs font-medium text-slate-600">{signerLabel}</span>
        )}
      </div>

      <div className="overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white">
        <canvas
          ref={canvasRef}
          className="block h-40 w-full touch-none"
          aria-label={labels.canvasAriaLabel}
        />
      </div>

      <p className="mt-2 text-xs leading-relaxed text-slate-600">{labels.disclaimer}</p>

      {errorText && (
        <p role="alert" className="mt-2 text-xs font-medium text-red-700">
          {errorText}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={handleClear}
          disabled={disabled || capturing || !hasStroke}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Eraser className="h-4 w-4" aria-hidden="true" />
          {labels.clearButton}
        </button>
        <button
          type="button"
          onClick={handleCapture}
          disabled={disabled || capturing || !hasStroke}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          {labels.captureButton}
        </button>
      </div>
    </section>
  );
}
