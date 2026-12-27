/**
 * AtithiOps V14.46.1 — Hardened Lazy-Loaded Supervisor Sign-Off Pad (`signature_pad`)
 *
 * Touch/mouse canvas component designed for `React.lazy(...)` import so `signature_pad`
 * never inflates the initial entry JS bundle.
 * - Proportionally scales drawn stroke points on container resize (`ResizeObserver`) and DPR change (`matchMedia`) (A-11, P1-05)
 * - Keeps canvas mounted with CSS `hidden` when toggling to typed attestation so strokes are never lost (A-12)
 * - Monotonic `captureGenRef` guards `finally` + unmount/disabled cancellation resets `capturing = false` cleanly (A-10, P1-06)
 * - Honest disclaimer requiring caller to bind to authenticated session & server timestamp (P2-07)
 * - Accessible typed-name attestation fallback (`method: 'TYPED_ATTESTATION'`) with 44px targets (P2-08)
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import SignaturePad, { type PointGroup } from 'signature_pad';
import { CheckCircle2, Eraser, Keyboard, PenLine } from 'lucide-react';
import { useI18n, type SupportedLang } from '../i18n';

export type SupervisorSignOffCapture =
  | {
      readonly method: 'DRAWN_CANVAS';
      readonly pngDataUrl: string;
      readonly byteSize: number;
      readonly capturedAtIso: string;
      readonly sha256Hex: string;
    }
  | {
      readonly method: 'TYPED_ATTESTATION';
      readonly typedFullName: string;
      readonly attested: true;
      readonly capturedAtIso: string;
      readonly sha256Hex: string;
    };

export interface SupervisorSignOffLabels {
  readonly title: string;
  readonly clearButton: string;
  readonly captureButton: string;
  readonly disclaimer: string;
  readonly canvasAriaLabel: string;
  readonly hashError: string;
  readonly fallbackToggle: string;
  readonly fallbackNameLabel: string;
  readonly fallbackNamePlaceholder: string;
  readonly fallbackAttestationLabel: string;
  readonly fallbackSubmitButton: string;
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
      'Drawn sign-off image & SHA-256 hash — caller must bind to authenticated session & server timestamp on submit (not a cryptographic DSC).',
    canvasAriaLabel: 'Draw supervisor sign-off signature',
    hashError: 'Unable to compute SHA-256 digest in this browser context.',
    fallbackToggle: 'Unable to draw? Type full name + check attestation',
    fallbackNameLabel: 'Full name',
    fallbackNamePlaceholder: 'Enter full legal name',
    fallbackAttestationLabel:
      'I attest that I reviewed this shift record and approve it under my signed-in account.',
    fallbackSubmitButton: 'Submit Typed Attestation',
  },
  te: {
    title: 'సూపర్‌వైజర్ సంతకం',
    clearButton: 'తొలగించు',
    captureButton: 'సంతకం సేవ్ చేయండి',
    disclaimer:
      'గీసిన సంతకం చిత్రం & SHA-256 హ్యాష్ — సమర్పించేటప్పుడు కాలర్ దీనిని ధృవీకరించిన సెషన్ & సర్వర్ సమయానికి అనుసంధానించాలి (ఇది క్రిప్టోగ్రాఫిక్ DSC కాదు).',
    canvasAriaLabel: 'సూపర్‌వైజర్ సంతకాన్ని గీయండి',
    hashError: 'ఈ బ్రౌజర్‌లో SHA-256 హ్యాష్ లెక్కించలేకపోయాము.',
    fallbackToggle: 'గీయలేకపోతున్నారా? పూర్తి పేరు టైప్ చేసి ధృవీకరించండి',
    fallbackNameLabel: 'పూర్తి పేరు',
    fallbackNamePlaceholder: 'పూర్తి పేరు నమోదు చేయండి',
    fallbackAttestationLabel:
      'ఈ షిఫ్ట్ రికార్డును సమీక్షించి, నా ఖాతా ద్వారా ఆమోదిస్తున్నానని ధృవీకరిస్తున్నాను.',
    fallbackSubmitButton: 'టైప్ చేసిన ధృవీకరణను సమర్పించండి',
  },
  hi: {
    title: 'सुपरवाइज़र हस्ताक्षर',
    clearButton: 'साफ़ करें',
    captureButton: 'हस्ताक्षर दर्ज करें',
    disclaimer:
      'हस्तलिखित हस्ताक्षर छवि और SHA-256 हैश — सबमिट करते समय कॉलर को इसे प्रमाणित सत्र और सर्वर समय से जोड़ना होगा (यह क्रिप्टोग्राफ़िक DSC नहीं है)।',
    canvasAriaLabel: 'सुपरवाइज़र हस्ताक्षर यहाँ बनाएं',
    hashError: 'इस ब्राउज़र में SHA-256 हैश गणना उपलब्ध नहीं है।',
    fallbackToggle: 'ड्रॉ नहीं कर सकते? पूरा नाम लिखें और पुष्टि चुनें',
    fallbackNameLabel: 'पूरा नाम',
    fallbackNamePlaceholder: 'अपना पूरा नाम दर्ज करें',
    fallbackAttestationLabel:
      'मैं पुष्टि करता/करती हूँ कि मैंने इस शिफ़्ट रिकॉर्ड की समीक्षा की है और अपने खाते से इसे स्वीकृत करता/करती हूँ।',
    fallbackSubmitButton: 'टाइप की गई पुष्टि दर्ज करें',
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

function scaleStrokeGroups(
  groups: PointGroup[],
  scaleX: number,
  scaleY: number
): PointGroup[] {
  return groups.map((group) => ({
    ...group,
    points: group.points.map((pt) => ({
      ...pt,
      x: pt.x * scaleX,
      y: pt.y * scaleY,
    })),
  }));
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
    fallbackToggle: labelOverrides?.fallbackToggle ?? baseLabels.fallbackToggle,
    fallbackNameLabel: labelOverrides?.fallbackNameLabel ?? baseLabels.fallbackNameLabel,
    fallbackNamePlaceholder:
      labelOverrides?.fallbackNamePlaceholder ?? baseLabels.fallbackNamePlaceholder,
    fallbackAttestationLabel:
      labelOverrides?.fallbackAttestationLabel ?? baseLabels.fallbackAttestationLabel,
    fallbackSubmitButton: labelOverrides?.fallbackSubmitButton ?? baseLabels.fallbackSubmitButton,
  };

  const nameInputId = useId();
  const attestCheckboxId = useId();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const padRef = useRef<SignaturePad | null>(null);
  const mountedRef = useRef(true);
  const disabledRef = useRef(disabled);
  const captureGenRef = useRef(0);
  const lastSizeRef = useRef<{ width: number; height: number; dpr: number }>({
    width: 0,
    height: 0,
    dpr: 0,
  });

  const [hasStroke, setHasStroke] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [useTypedFallback, setUseTypedFallback] = useState(false);
  const [typedFullName, setTypedFullName] = useState('');
  const [attested, setAttested] = useState(false);

  const resizeCanvasPreservingStrokes = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const pad = padRef.current;
    if (!canvas || !container || !pad) return;

    // Skip resizing when canvas container is hidden (`display: none`) so strokes are never squashed (A-12)
    const rawWidth = container.clientWidth || canvas.offsetWidth;
    if (rawWidth <= 0) return;

    const width = Math.round(rawWidth);
    const height = 160;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const prev = lastSizeRef.current;

    if (prev.width === width && prev.height === height && prev.dpr === dpr) {
      return;
    }

    const previousStrokes = pad.toData();
    const shouldScale = prev.width > 0 && prev.height > 0 && previousStrokes.length > 0;
    const scaledStrokes = shouldScale
      ? scaleStrokeGroups(previousStrokes, width / prev.width, height / prev.height)
      : previousStrokes;

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    lastSizeRef.current = { width, height, dpr };
    pad.clear();
    if (scaledStrokes.length > 0) {
      pad.fromData(scaledStrokes);
    }
    setHasStroke(!pad.isEmpty());
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      captureGenRef.current += 1;
    };
  }, []);

  useEffect(() => {
    disabledRef.current = disabled;
    // P1-06: Cancel any in-flight capture and reset capturing so submit never stays stuck disabled
    captureGenRef.current += 1;
    setCapturing(false);
    const pad = padRef.current;
    if (!pad) return;
    if (disabled) {
      pad.off();
    } else {
      pad.on();
    }
  }, [disabled]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const pad = new SignaturePad(canvas, {
      backgroundColor: '#FFFFFF',
      penColor: '#0F172A',
      minWidth: 1.2,
      maxWidth: 2.8,
    });
    padRef.current = pad;
    lastSizeRef.current = { width: 0, height: 0, dpr: 0 };
    resizeCanvasPreservingStrokes();

    if (disabledRef.current) {
      pad.off();
    }

    const handleEndStroke = () => {
      if (!mountedRef.current) return;
      setHasStroke(!pad.isEmpty());
      setErrorText(null);
    };
    pad.addEventListener('endStroke', handleEndStroke);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        resizeCanvasPreservingStrokes();
      });
      observer.observe(container);
    }

    // A-11: Re-arm matchMedia listener whenever devicePixelRatio changes (e.g. zoom / monitor move)
    let dprMediaQuery: MediaQueryList | null = null;
    let dprListener: (() => void) | null = null;
    const listenForDprChange = () => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
      if (dprMediaQuery && dprListener) {
        dprMediaQuery.removeEventListener('change', dprListener);
      }
      const currentDpr = window.devicePixelRatio || 1;
      dprMediaQuery = window.matchMedia(`(resolution: ${currentDpr}dppx)`);
      dprListener = () => {
        resizeCanvasPreservingStrokes();
        listenForDprChange();
      };
      dprMediaQuery.addEventListener('change', dprListener);
    };
    listenForDprChange();

    return () => {
      if (dprMediaQuery && dprListener) {
        dprMediaQuery.removeEventListener('change', dprListener);
      }
      observer?.disconnect();
      pad.removeEventListener('endStroke', handleEndStroke);
      pad.off();
      padRef.current = null;
    };
  }, [resizeCanvasPreservingStrokes]);

  useEffect(() => {
    if (!useTypedFallback) {
      resizeCanvasPreservingStrokes();
    }
  }, [resizeCanvasPreservingStrokes, useTypedFallback]);

  const handleClear = useCallback(() => {
    captureGenRef.current += 1;
    setCapturing(false);
    padRef.current?.clear();
    setHasStroke(false);
    setErrorText(null);
  }, []);

  const handleCaptureDrawn = useCallback(async () => {
    const pad = padRef.current;
    if (!pad || pad.isEmpty() || disabledRef.current) return;
    const gen = ++captureGenRef.current;
    setCapturing(true);
    setErrorText(null);
    try {
      const pngDataUrl = pad.toDataURL('image/png');
      const bytes = decodeDataUrlBytes(pngDataUrl);
      const sha256Hex = await computeSha256Hex(bytes);
      if (!mountedRef.current || disabledRef.current || captureGenRef.current !== gen) {
        return;
      }
      onCapture({
        method: 'DRAWN_CANVAS',
        pngDataUrl,
        byteSize: bytes.byteLength,
        capturedAtIso: new Date().toISOString(),
        sha256Hex,
      });
    } catch {
      if (mountedRef.current && captureGenRef.current === gen) {
        setErrorText(labels.hashError);
      }
    } finally {
      if (mountedRef.current && captureGenRef.current === gen) {
        setCapturing(false);
      }
    }
  }, [labels.hashError, onCapture]);

  const handleCaptureTyped = useCallback(async () => {
    const cleanName = typedFullName.trim();
    if (cleanName.length < 2 || !attested || disabledRef.current) return;
    const gen = ++captureGenRef.current;
    const capturedAtIso = new Date().toISOString();
    setCapturing(true);
    setErrorText(null);
    try {
      const payload = new TextEncoder().encode(`${cleanName}|${capturedAtIso}|TYPED_ATTESTATION`);
      const sha256Hex = await computeSha256Hex(payload);
      if (!mountedRef.current || disabledRef.current || captureGenRef.current !== gen) {
        return;
      }
      onCapture({
        method: 'TYPED_ATTESTATION',
        typedFullName: cleanName,
        attested: true,
        capturedAtIso,
        sha256Hex,
      });
    } catch {
      if (mountedRef.current && captureGenRef.current === gen) {
        setErrorText(labels.hashError);
      }
    } finally {
      if (mountedRef.current && captureGenRef.current === gen) {
        setCapturing(false);
      }
    }
  }, [attested, labels.hashError, onCapture, typedFullName]);

  const canSubmitTyped = typedFullName.trim().length >= 2 && attested && !disabled && !capturing;

  return (
    <section
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
      aria-label={labels.title}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {useTypedFallback ? (
            <Keyboard className="h-4 w-4 text-slate-700" aria-hidden="true" />
          ) : (
            <PenLine className="h-4 w-4 text-slate-700" aria-hidden="true" />
          )}
          <h3 className="text-sm font-semibold text-slate-900">{labels.title}</h3>
        </div>
        {signerLabel && (
          <span className="text-xs font-medium text-slate-600">{signerLabel}</span>
        )}
      </div>

      {/* A-12: Keep canvas mounted and hide via CSS so toggling typed mode never destroys strokes */}
      <div
        ref={containerRef}
        aria-hidden={useTypedFallback}
        className={
          useTypedFallback
            ? 'hidden'
            : 'overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white'
        }
      >
        <canvas
          ref={canvasRef}
          className="block h-40 w-full touch-none"
          aria-label={labels.canvasAriaLabel}
        />
      </div>

      {useTypedFallback && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div>
            <label
              htmlFor={nameInputId}
              className="mb-1 block text-xs font-semibold text-slate-800"
            >
              {labels.fallbackNameLabel}
            </label>
            <input
              id={nameInputId}
              type="text"
              value={typedFullName}
              onChange={(e) => setTypedFullName(e.target.value)}
              placeholder={labels.fallbackNamePlaceholder}
              disabled={disabled || capturing}
              autoComplete="name"
              className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-300 disabled:opacity-50"
            />
          </div>
          <label
            htmlFor={attestCheckboxId}
            className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs leading-relaxed text-slate-800"
          >
            <input
              id={attestCheckboxId}
              type="checkbox"
              checked={attested}
              onChange={(e) => setAttested(e.target.checked)}
              disabled={disabled || capturing}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-400 text-slate-900 focus:ring-slate-500"
            />
            <span>{labels.fallbackAttestationLabel}</span>
          </label>
        </div>
      )}

      <p className="mt-2 text-xs leading-relaxed text-slate-600">{labels.disclaimer}</p>

      {errorText && (
        <p role="alert" className="mt-2 text-xs font-medium text-red-700">
          {errorText}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            captureGenRef.current += 1;
            setCapturing(false);
            setErrorText(null);
            setUseTypedFallback((prev) => !prev);
          }}
          disabled={disabled || capturing}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-slate-700 underline underline-offset-2 transition-colors hover:text-slate-950 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
          {labels.fallbackToggle}
        </button>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {!useTypedFallback ? (
            <>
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
                onClick={handleCaptureDrawn}
                disabled={disabled || capturing || !hasStroke}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {labels.captureButton}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleCaptureTyped}
              disabled={!canSubmitTyped}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {labels.fallbackSubmitButton}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
