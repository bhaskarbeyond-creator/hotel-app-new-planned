/**
 * AtithiOps V14.35 — P1-11 Offline-Safe Real QR Code & Paper Backup Code Card
 *
 * Generates a real ISO-standard camera-scannable QR code completely offline in
 * the browser via `qrcode` (`QRCode.toDataURL`), paired with a high-contrast
 * copyable 6-character unambiguous paper backup code derived from the minted
 * token `jti` for low-signal basement banquet halls. Clearly states that local
 * display does NOT confirm server attendance until verified online.
 */

import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, QrCode, WifiOff } from 'lucide-react';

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
 * Derives a readable, unambiguous 6-character paper backup code from a token `jti`.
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

/** Builds a deterministic high-contrast boolean matrix helper (kept exported for legacy tests). */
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

/** Generates a real ISO-standard QR code data URL completely offline in the browser. */
export async function generateOfflineQrDataUrl(payload: string): Promise<string> {
  const safePayload = payload.trim();
  if (!safePayload) {
    throw new Error('Cannot generate QR code for an empty payload.');
  }
  return QRCode.toDataURL(safePayload, {
    width: 176,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
}

export function OfflineQrTokenCard({
  jti,
  purpose,
}: {
  jti: string;
  purpose: 'CHECK_IN' | 'CHECK_OUT';
}) {
  const [copied, setCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const backupCode = useMemo(() => derivePaperBackupCode(jti), [jti]);
  const formattedCode = `${backupCode.slice(0, 3)}-${backupCode.slice(3, 6)}`;

  useEffect(() => {
    let active = true;
    setQrDataUrl(null);
    setQrError(null);
    generateOfflineQrDataUrl(jti)
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrError('QR render unavailable; use the 6-char paper backup code.');
      });
    return () => {
      active = false;
    };
  }, [jti]);

  const handleCopy = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(backupCode);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be blocked in restricted iframes; user can still read code visually
      setCopied(false);
    }
  };

  return (
    <div
      role="region"
      aria-label={`Active ${purpose} QR token and paper backup code`}
      className="bg-white border-2 border-[#0F172A] rounded-lg p-3.5 text-[#0F172A] space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <QrCode className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Active {purpose} Token Card</span>
        </div>
        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-2 py-0.5 bg-[#FFFBEB] text-[#78350F] border border-[#FCD34D] rounded">
          <WifiOff className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Basement Backup Ready</span>
        </span>
      </div>

      <div className="flex flex-col sm:flex-row gap-3.5 items-start sm:items-center">
        {/* Real ISO-standard camera-scannable QR code rendered completely offline */}
        <div className="bg-white border-2 border-[#0F172A] p-1.5 rounded shrink-0 flex items-center justify-center w-[104px] h-[104px]">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              width={88}
              height={88}
              alt={`Scannable ${purpose} QR code for token ${jti}`}
              className="block w-[88px] h-[88px]"
            />
          ) : qrError ? (
            <span className="text-[10px] text-center text-[#9A3412] leading-tight px-1">
              {qrError}
            </span>
          ) : (
            <span className="text-[10px] font-mono text-[#64748B]">Rendering…</span>
          )}
        </div>

        <div className="space-y-2 flex-1 min-w-0">
          <div>
            <div className="text-[10px] uppercase tracking-wider font-semibold text-[#475569]">
              6-Char Paper Backup Code
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <span
                data-testid="paper-backup-code"
                className="font-mono text-lg font-bold tracking-[0.18em] px-2.5 py-1 bg-[#F8FAFC] border border-[#0F172A] rounded select-all"
              >
                {formattedCode}
              </span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 min-h-11 px-3 py-1.5 text-xs font-medium bg-[#0F172A] text-white rounded hover:bg-[#1E293B]"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Copied locally</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Copy Code</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="text-[10px] font-mono text-[#475569] break-all">
            jti: {jti} (single-use; CHECK_OUT requires prior CHECK_IN)
          </div>
          <p className="text-[11px] text-[#334155] leading-relaxed">
            Low-signal basement banquet hall fallback: scan this offline-rendered QR code or show the 6-char code to the gate supervisor for manual log entry. Display alone does not confirm server attendance.
          </p>
        </div>
      </div>
    </div>
  );
}
