/**
 * AtithiOps V14.36 — P1-11 Offline-Safe Crisp SVG QR Code & Manual Contingency Card
 *
 * Uses `qrcode.react` (`QRCodeSVG`) for crisp, printable, zero-latency vector
 * QR rendering completely offline in the browser, paired with a high-contrast
 * 6-character unambiguous manual contingency code derived from the minted token
 * `jti`. Never fakes clipboard success (`P2-QR-01`) and never claims server
 * attendance verification from local display alone (does not confirm server attendance).
 */

import { useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { AlertCircle, Check, Copy, QrCode, WifiOff } from 'lucide-react';
import { useI18n } from '../i18n';
import { StatusPill } from '../ui';

const BACKUP_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // Omits ambiguous 0/O/1/I

/** Deterministic 32-bit FNV-1a hash used only for backup code derivation & matrix helper. */
function fnv1a32(input: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Derives a readable, unambiguous 6-character manual contingency code from a token `jti`.
 * Format: `XXXXXX` (e.g., `K7M4PR`).
 */
export function derivePaperBackupCode(jti: string): string {
  const source = jti.trim() || 'UNSET';
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    const h = fnv1a32(`${source}:${i}`, 0x811c9dc5 + i * 0x9e3779b1);
    out += BACKUP_ALPHABET[h % BACKUP_ALPHABET.length];
  }
  return out;
}

/** Builds a deterministic high-contrast boolean matrix helper (kept exported for tests). */
export function buildTokenPreviewMatrix(jti: string, size = 11): boolean[][] {
  const grid: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const paintFinder = (ox: number, oy: number) => {
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 3; c += 1) {
        if (ox + c < size && oy + r < size) {
          grid[oy + r][ox + c] = true;
        }
      }
    }
  };
  paintFinder(0, 0);
  paintFinder(size - 3, 0);
  paintFinder(0, size - 3);

  const source = jti.trim() || 'UNSET';
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const inTopLeft = r < 4 && c < 4;
      const inTopRight = r < 4 && c >= size - 4;
      const inBottomLeft = r >= size - 4 && c < 4;
      if (inTopLeft || inTopRight || inBottomLeft) continue;
      const h = fnv1a32(`${source}:${r}:${c}`);
      grid[r][c] = (h & 1) === 1;
    }
  }
  return grid;
}

/**
 * Pure helper for `P2-QR-01`: returns true ONLY when clipboard write actually
 * exists and resolves without error. Never fabricates copy success.
 */
export async function copyBackupCodeSafely(
  text: string,
  clipboard?: { writeText?: (value: string) => Promise<void> } | null
): Promise<boolean> {
  if (!clipboard || typeof clipboard.writeText !== 'function') {
    return false;
  }
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export type QrTokenLifecycleStatus = 'ACTIVE' | 'REDEEMED' | 'EXPIRED';

export function OfflineQrTokenCard({
  jti,
  signedToken,
  purpose,
  lifecycleStatus = 'ACTIVE',
  expiresAtMs,
}: {
  jti: string;
  /** Signed gate token required to render a scannable QR; never falls back to bare `jti`. */
  signedToken?: string;
  purpose: 'CHECK_IN' | 'CHECK_OUT';
  /** Optional lifecycle status so redeemed/expired QRs are clearly hidden from re-scanning. */
  lifecycleStatus?: QrTokenLifecycleStatus;
  /** Optional epoch ms expiry timestamp shown alongside the token card. */
  expiresAtMs?: number;
}) {
  const { t } = useI18n();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const backupCode = useMemo(() => derivePaperBackupCode(jti), [jti]);
  const formattedCode = `${backupCode.slice(0, 3)}-${backupCode.slice(3, 6)}`;
  const trimmedSignedToken = signedToken?.trim() ?? '';
  const hasSignedToken = trimmedSignedToken.length > 0;
  const isScannable = lifecycleStatus === 'ACTIVE' && hasSignedToken;

  const expiryLabel =
    typeof expiresAtMs === 'number' && Number.isFinite(expiresAtMs)
      ? new Date(expiresAtMs).toLocaleTimeString()
      : null;

  const handleCopy = async () => {
    const ok = await copyBackupCodeSafely(
      backupCode,
      typeof navigator !== 'undefined' ? navigator.clipboard : null
    );
    if (ok) {
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 2000);
    } else {
      setCopyState('failed');
    }
  };

  return (
    <div
      role="region"
      aria-label={`${lifecycleStatus} ${purpose} QR token and manual contingency code`}
      className="bg-[var(--ao-surface)] border-2 border-[var(--ao-ink)] rounded-[var(--ao-radius-card)] p-3.5 text-[var(--ao-ink)] space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ao-border)] pb-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <QrCode className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {lifecycleStatus === 'REDEEMED'
              ? `${t('qrCard.redeemedTitle')} (${purpose})`
              : lifecycleStatus === 'EXPIRED'
                ? `${t('qrCard.expiredTitle')} (${purpose})`
                : `${t('qrCard.activeTitle')} (${purpose})`}
          </span>
        </div>
        <StatusPill
          tone={
            lifecycleStatus === 'REDEEMED'
              ? 'success'
              : lifecycleStatus === 'EXPIRED'
                ? 'danger'
                : 'warn'
          }
          mono
          icon={<WifiOff className="h-3 w-3 shrink-0" />}
          label={
            lifecycleStatus === 'REDEEMED'
              ? t('qrCard.badgeRedeemed')
              : lifecycleStatus === 'EXPIRED'
                ? t('qrCard.badgeExpired')
                : t('qrCard.badgeActive')
          }
        />
      </div>

      {lifecycleStatus === 'REDEEMED' ? (
        <div
          role="status"
          className="text-xs text-[var(--ao-success-fg)] bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] rounded-[var(--ao-radius-md)] px-3 py-2.5"
        >
          {t('qrCard.redeemedBody')} (<span className="font-mono">{purpose} · jti: {jti}</span>)
        </div>
      ) : lifecycleStatus === 'EXPIRED' ? (
        <div
          role="alert"
          className="text-xs text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] px-3 py-2.5"
        >
          {t('qrCard.expiredBody')} ({purpose}{expiryLabel ? ` · ${expiryLabel}` : ''})
        </div>
      ) : !hasSignedToken ? (
        <div
          role="alert"
          className="flex items-start gap-2 text-xs text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] px-3 py-2.5"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{t('qrCard.missingToken')}</span>
        </div>
      ) : (
        <div className="flex flex-col md:flex-row gap-4 items-start md:items-center">
          {/* P2-QR-02: Crisp 220px SVG QR with marginSize=4 quiet zone (never encodes bare jti) */}
          <div className="bg-[var(--ao-surface)] border-2 border-[var(--ao-ink)] p-2 rounded-[var(--ao-radius-sm)] shrink-0 flex items-center justify-center">
            {isScannable && (
              <QRCodeSVG
                value={trimmedSignedToken}
                size={220}
                marginSize={4}
                level="M"
                fgColor="#0F172A"
                bgColor="#FFFFFF"
                title={`Scannable ${purpose} QR code for token ${jti}`}
              />
            )}
          </div>

          <div className="space-y-2 flex-1 min-w-0">
            <div>
              <div className="text-[10px] uppercase tracking-wider font-semibold text-[var(--ao-muted)]">
                {t('qrCard.backupCodeLabel')}
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <span
                  data-testid="paper-backup-code"
                  className="font-mono ao-tabular text-lg font-bold tracking-[0.18em] px-2.5 py-1 bg-[var(--ao-tonal-soft)] border border-[var(--ao-ink)] rounded-[var(--ao-radius-sm)] select-all"
                >
                  {formattedCode}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="ao-focus inline-flex items-center gap-1.5 min-h-11 px-3 py-1.5 text-xs font-medium bg-[var(--ao-ink)] text-[var(--ao-inverse)] rounded-[var(--ao-radius-sm)] hover:bg-[var(--ao-petrol-dark)]"
                >
                  {copyState === 'copied' ? (
                    <>
                      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('qrCard.copiedLocal')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('qrCard.copyBtn')}</span>
                    </>
                  )}
                </button>
              </div>
              {copyState === 'failed' && (
                <p
                  role="alert"
                  className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--ao-danger-fg)]"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('qrCard.copyFailed')} {formattedCode}</span>
                </p>
              )}
            </div>

            <div className="text-[10px] font-mono ao-tabular text-[var(--ao-muted)] break-all">
              jti: {jti} ({t('qrCard.jtiNote')})
              {expiryLabel && <> · {t('qrCard.expiresLabel')}: {expiryLabel}</>}
            </div>
            <p className="text-[11px] text-[var(--ao-ink-soft)]">
              {t('qrCard.disclaimer')}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
