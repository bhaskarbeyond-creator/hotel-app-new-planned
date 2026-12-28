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
import { useI18n } from '../i18n';
import { Button, StatusPill, SurfaceCard } from '../ui';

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
  const { t } = useI18n();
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
          : t('qrScan.cameraErrorDefault');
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
      setCameraError(t('qrScan.emptyTokenError'));
      return;
    }
    setCameraError(null);
    await onSubmitSignedToken(assignmentId, token, purpose);
  };

  return (
    <SurfaceCard
      as="div"
      role="region"
      aria-label={t('qrScan.ariaLabel')}
      elevation={1}
      padding="sm"
      className="border-2 border-[var(--ao-petrol)] space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ao-border)] pb-2">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--ao-ink)]">
          <QrCode className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
          <span>{t('qrScan.title')}</span>
          <StatusPill
            tone={online ? 'petrol' : 'warn'}
            label={purpose}
            showDot={false}
            mono
          />
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            stopCamera();
            onClose();
          }}
        >
          {t('qrScan.closeBtn')}
        </Button>
      </div>

      {!online && (
        <div
          role="status"
          className="flex items-start gap-2 text-xs text-[var(--ao-warn-fg)] bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-md px-3 py-2"
        >
          <WifiOff className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{t('qrScan.offlineNote')}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="qr-scan-purpose" className="text-xs font-medium text-[var(--ao-ink-soft)]">
          {t('qrScan.actionLabel')}
        </label>
        <select
          id="qr-scan-purpose"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value as ClientQrPurpose)}
          className="ao-focus min-h-11 px-2.5 text-xs font-mono text-[var(--ao-ink)] border border-[var(--ao-border-control)] rounded-md bg-[var(--ao-surface)]"
        >
          <option value="CHECK_IN">CHECK_IN</option>
          <option value="CHECK_OUT">CHECK_OUT</option>
        </select>

        {!cameraActive ? (
          <Button
            variant="primary"
            onClick={() => void startCamera()}
            leftIcon={<Camera className="h-4 w-4" />}
          >
            {t('qrScan.startBtn')}
          </Button>
        ) : (
          <Button
            variant="danger"
            onClick={stopCamera}
            leftIcon={<CameraOff className="h-4 w-4" />}
          >
            {t('qrScan.stopBtn')}
          </Button>
        )}

        {cameraActive && hasFlash && (
          <Button
            variant="accent"
            onClick={() => void handleToggleFlash()}
            leftIcon={
              flashOn ? (
                <FlashlightOff className="h-4 w-4" />
              ) : (
                <Flashlight className="h-4 w-4" />
              )
            }
          >
            {flashOn ? t('qrScan.torchOff') : t('qrScan.torchOn')}
          </Button>
        )}
      </div>

      <div
        className={
          cameraActive
            ? 'block rounded-md overflow-hidden border border-[var(--ao-border-strong)] bg-[var(--ao-ink)]'
            : 'hidden'
        }
      >
        <video
          ref={videoRef}
          muted
          playsInline
          className="w-full max-h-56 object-cover"
        />
      </div>

      {cameraError && (
        <p
          role="alert"
          className="text-xs text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-md px-3 py-2"
        >
          {cameraError}
        </p>
      )}

      {lastScanned && (
        <p className="text-xs font-mono text-[var(--ao-success-fg)] bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] rounded-md px-3 py-2 break-all">
          {t('qrScan.capturedLocal')} {lastScanned.slice(0, 48)}
          {lastScanned.length > 48 ? '…' : ''}
        </p>
      )}

      <form onSubmit={(e) => void handleRedeem(e)} className="space-y-2">
        <label
          htmlFor={`qr-manual-token-${assignmentId}`}
          className="block text-xs font-medium text-[var(--ao-ink-soft)]"
        >
          {t('qrScan.manualLabel')}
        </label>
        <input
          id={`qr-manual-token-${assignmentId}`}
          type="text"
          value={manualToken}
          onChange={(e) => setManualToken(e.target.value)}
          placeholder={t('qrScan.manualPlaceholder')}
          className="ao-focus w-full min-h-11 px-3 text-xs font-mono text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
        />
        <Button
          type="submit"
          variant="primary"
          disabled={busy || !manualToken.trim()}
          loading={busy}
        >
          {online ? `${t('qrScan.submitOnline')} (${purpose})` : `${t('qrScan.submitOffline')} · ${purpose}`}
        </Button>
      </form>
    </SurfaceCard>
  );
}
