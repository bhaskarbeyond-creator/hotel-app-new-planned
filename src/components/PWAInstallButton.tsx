/**
 * AtithiOps V14.37 — Progressive Web App Install Prompt (`usePWAInstall` + Button)
 *
 * Handles Chromium/Edge `beforeinstallprompt` natively, auto-hides when already
 * running in standalone installed mode, and provides an honest iOS Safari
 * Share -> Add to Home Screen guide modal.
 */

import { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIsInstalled(Boolean(standalone));

    const ua = window.navigator.userAgent || '';
    const iosDevice = /iPad|iPhone|iPod/.test(ua) && !('MSStream' in window);
    setIsIOS(iosDevice);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const promptInstall = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPrompt) return 'unavailable';
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        setIsInstalled(true);
      }
      return outcome;
    } catch {
      setDeferredPrompt(null);
      return 'dismissed';
    }
  };

  return {
    canPrompt: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    promptInstall,
  };
}

export function PWAInstallButton() {
  const { canPrompt, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);

  if (isInstalled || (!canPrompt && !isIOS)) {
    return null;
  }

  const handleClick = async () => {
    if (canPrompt) {
      await promptInstall();
      return;
    }
    if (isIOS) {
      setShowIosGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className="ao-focus hidden sm:inline-flex items-center gap-1.5 min-h-11 px-3 py-2 text-xs font-medium text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-hover-tint)] transition-colors whitespace-nowrap shrink-0"
        title="Install AtithiOps for fast home-screen launch"
      >
        <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Install App</span>
      </button>

      {showIosGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Install AtithiOps on iPhone or iPad"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-card)] max-w-sm w-full p-5 space-y-4 shadow-[var(--ao-elevation-3)] text-[var(--ao-ink)]">
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-sm font-semibold">Install on iOS Safari</h2>
              <button
                type="button"
                aria-label="Close install guide"
                onClick={() => setShowIosGuide(false)}
                className="ao-focus min-h-11 min-w-11 inline-flex items-center justify-center rounded-[var(--ao-radius-md)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-hover-tint)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <ol className="text-xs text-[var(--ao-ink-soft)] space-y-2 list-decimal list-inside">
              <li>
                Tap the <Share className="inline h-3.5 w-3.5 mx-0.5 align-text-bottom" aria-hidden="true" />{' '}
                <strong>Share</strong> button in Safari&apos;s toolbar.
              </li>
              <li>
                Scroll and tap <strong>Add to Home Screen</strong>.
              </li>
              <li>
                Tap <strong>Add</strong> to launch AtithiOps in standalone mode.
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="ao-focus w-full min-h-11 px-4 py-2 text-xs font-medium text-[var(--ao-inverse)] bg-[var(--ao-petrol)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-petrol-dark)]"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
