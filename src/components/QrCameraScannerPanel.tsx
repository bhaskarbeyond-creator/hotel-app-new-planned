/**
 * AtithiOps V14.36 — Lazy-Loaded Camera QR Scanner (`qr-scanner`)
 *
 * Loaded via `React.lazy` inside ProductShellView so camera scanning code stays
 * in a separate async chunk. Provides:
 *  - Camera start/stop with guaranteed stream cleanup on close/unmount
 *  - Torch toggle when the device camera supports flash
 *  - Manual signed-token paste fallback (for denied camera permissions / desktop)
 *  - Real submission callback into the frozen `/api/v1/assignments/:id/clock` flow
 *  - Honest "Pending verification" offline state (ZERO fake server confirmation)
 */

import React, { useEffect, useRef, useState } from 'react';
import QrScanner from 'qr-scanner';
import { Camera, CameraOff, Flashlight, FlashlightOff, QrCode, WifiOff } from 'lucide-react';
import type { ClientQrPurpose } from '../domain/productApiClient';

export interface QrCameraScannerPanelProps {
  assignmentId: string;
  defaultPurpose: ClientQrPurpose;
  online: boolean;
  busy: boolean;
  onSubmitSignedToken: (
    assignmentId: string,
    signedToken: string,
    purpose: ClientQrPurpose
  ) => Promise<void>;
  onClose: () => void;
}

export default function QrCameraScannerPanel({
  assignmentId,
  defaultPurpose,
  online,
  busy,
  onSubmitSignedToken,
  onClose,
}: QrCameraScannerPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scannerRef = useRef<QrScanner | null>(null);
  const startupGenRef = useRef(0);

  const [purpose, setPurpose] = useState<ClientQrPurpose>(defaultPurpose);
  const [cameraActive, setCameraActive] = useState(false);
  const [hasFlash, setHasFlash] = useState(false);
  const [flashOn, setFlashOn] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualToken, setManualToken] = useState('');
  const [lastScanned, setLastScanned] = useState<string | null>(null);

  const stopCamera = () => {
    // P2-QR-04: Invalidate any in-flight camera initialization so stale tracks are stopped immediately
    startupGenRef.current += 1;
    const active = scannerRef.current;
    scannerRef.current = null;
    if (active) {
      active.stop();
      active.destroy();
    }
    setCameraActive(false);
    setHasFlash(false);
    setFlashOn(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const startCamera = async () => {
    setCameraError(null);
    const videoEl = videoRef.current;
    if (!videoEl) return;
    stopCamera();
    const myGen = ++startupGenRef.current;
    let scanner: QrScanner | null = null;
    try {
      scanner = new QrScanner(
        videoEl,
        (result) => {
          // P2-QR-04: Ignore stale decode callbacks after close, stop, or unmount
          if (startupGenRef.current !== myGen || scannerRef.current !== scanner) {
            return;
          }
          const decoded = (typeof result === 'string' ? result : result.data).trim();
          if (!decoded) return;
          setLastScanned(decoded);
          setManualToken(decoded);
          stopCamera();
        },
        {
          returnDetailedScanResult: true,
          highlightScanRegion: true,
          highlightCodeOutline: true,
          preferredCamera: 'environment',
        }
      );
      scannerRef.current = scanner;
      await scanner.start();
      if (startupGenRef.current !== myGen || scannerRef.current !== scanner) {
        // Component closed or unmounted mid-startup — stop & destroy acquired track immediately
        scanner.stop();
        scanner.destroy();
        if (scannerRef.current === scanner) {
          scannerRef.current = null;
        }
        return;
      }
      setCameraActive(true);
      try {
        const flashSupported = await scanner.hasFlash();
        if (startupGenRef.current !== myGen || scannerRef.current !== scanner) return;
        setHasFlash(flashSupported);
      } catch {
        if (startupGenRef.current !== myGen || scannerRef.current !== scanner) return;
        setHasFlash(false);
      }
    } catch (err) {
      if (scanner && startupGenRef.current !== myGen) {
        scanner.stop();
        scanner.destroy();
        return;
      }
      stopCamera();
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Camera unavailable or permission denied. Use the manual token paste field below.';
      setCameraError(message);
    }
  };

  const handleToggleFlash = async () => {
    const scanner = scannerRef.current;
    const activeGen = startupGenRef.current;
    if (!scanner || !hasFlash) return;
    try {
      await scanner.toggleFlash();
      if (startupGenRef.current !== activeGen || scannerRef.current !== scanner) return;
      setFlashOn(scanner.isFlashOn());
    } catch {
      if (startupGenRef.current !== activeGen || scannerRef.current !== scanner) return;
      setHasFlash(false);
      setFlashOn(false);
    }
  };

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = manualToken.trim();
    if (!token) {
      setCameraError('Scan a QR code or paste a signed gate token first.');
      return;
    }
    setCameraError(null);
    await onSubmitSignedToken(assignmentId, token, purpose);
  };

  return (
    <div
      role="region"
      aria-label="Camera QR scanner and manual signed-token verification"
      className="bg-white border-2 border-[#1D4ED8] rounded-lg p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
          <QrCode className="h-4 w-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
          <span>Gate QR Scanner ({purpose})</span>
        </div>
        <button
          type="button"
          onClick={() => {
            stopCamera();
            onClose();
          }}
          className="min-h-11 px-3 py-1.5 text-xs font-medium text-[#334155] border border-[#CBD5E1] rounded hover:bg-[#F8FAFC]"
        >
          Close Scanner
        </button>
      </div>

      {!online && (
        <div
          role="status"
          className="flex items-start gap-2 text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FCD34D] rounded-md px-3 py-2"
        >
          <WifiOff className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Offline — scanned tokens are queued locally as <strong>Pending verification</strong> and do NOT confirm server attendance until synced online.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="qr-scan-purpose" className="text-[11px] font-medium text-[#334155]">
          Action:
        </label>
        <select
          id="qr-scan-purpose"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value as ClientQrPurpose)}
          className="min-h-11 px-2.5 text-xs font-mono border border-[#CBD5E1] rounded-md bg-white"
        >
          <option value="CHECK_IN">CHECK_IN</option>
          <option value="CHECK_OUT">CHECK_OUT</option>
        </select>

        {!cameraActive ? (
          <button
            type="button"
            onClick={() => void startCamera()}
            className="inline-flex items-center gap-1.5 min-h-11 px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF]"
          >
            <Camera className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Start Camera Scan</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={stopCamera}
            className="inline-flex items-center gap-1.5 min-h-11 px-3 py-1.5 text-xs font-medium text-white bg-[#B91C1C] rounded-md hover:bg-[#991B1B]"
          >
            <CameraOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Stop Camera</span>
          </button>
        )}

        {cameraActive && hasFlash && (
          <button
            type="button"
            onClick={() => void handleToggleFlash()}
            className="inline-flex items-center gap-1.5 min-h-11 px-3 py-1.5 text-xs font-medium bg-[#FFFBEB] text-[#92400E] border border-[#FCD34D] rounded-md"
          >
            {flashOn ? (
              <>
                <FlashlightOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Torch Off</span>
              </>
            ) : (
              <>
                <Flashlight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Torch On</span>
              </>
            )}
          </button>
        )}
      </div>

      <div className={cameraActive ? 'block rounded-md overflow-hidden border border-[#CBD5E1] bg-[#0F172A]' : 'hidden'}>
        <video
          ref={videoRef}
          muted
          playsInline
          className="w-full max-h-56 object-cover"
        />
      </div>

      {cameraError && (
        <p role="alert" className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-md px-3 py-2">
          {cameraError}
        </p>
      )}

      {lastScanned && (
        <p className="text-[11px] font-mono text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded px-2.5 py-1.5 break-all">
          Captured locally (not yet verified by server): {lastScanned.slice(0, 48)}
          {lastScanned.length > 48 ? '…' : ''}
        </p>
      )}

      <form onSubmit={(e) => void handleRedeem(e)} className="space-y-2">
        <label htmlFor={`qr-manual-token-${assignmentId}`} className="block text-[11px] font-medium text-[#334155]">
          Manual Signed Gate Token Paste Fallback
        </label>
        <input
          id={`qr-manual-token-${assignmentId}`}
          type="text"
          value={manualToken}
          onChange={(e) => setManualToken(e.target.value)}
          placeholder="Paste signed QR token from supervisor or scanned output"
          className="w-full min-h-11 px-2.5 text-xs font-mono border border-[#CBD5E1] rounded-md"
        />
        <button
          type="submit"
          disabled={busy || !manualToken.trim()}
          className="min-h-11 px-3 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-60"
        >
          {online ? `Submit ${purpose} to Server` : `Queue ${purpose} (Pending verification)`}
        </button>
      </form>
    </div>
  );
}
