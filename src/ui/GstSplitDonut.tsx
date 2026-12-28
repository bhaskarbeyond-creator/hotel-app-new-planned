import { formatInrFromPaise } from './SettlementWaterfall';

export interface GstSplitPaiseResult {
  taxableAmountPaise: number;
  gstRateBps: number;
  cgstRateBps: number;
  sgstRateBps: number;
  totalGstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  grandTotalPaise: number;
}

/**
 * Computes exact intra-state GST split (default 18% = 9% CGST + 9% SGST) in integer paise.
 * Any odd-paisa rounding remainder is assigned deterministically to SGST so
 * cgstPaise + sgstPaise === totalGstPaise ALWAYS holds.
 */
export function computeGstSplitPaise(
  taxableAmountPaise: number,
  gstRateBps = 1800
): GstSplitPaiseResult {
  if (!Number.isSafeInteger(taxableAmountPaise) || taxableAmountPaise < 0) {
    throw new RangeError('taxableAmountPaise must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(gstRateBps) || gstRateBps < 0) {
    throw new RangeError('gstRateBps must be a non-negative safe integer');
  }

  const totalGstPaise = Math.round((taxableAmountPaise * gstRateBps) / 10000);
  const cgstPaise = Math.floor(totalGstPaise / 2);
  const sgstPaise = totalGstPaise - cgstPaise;
  const cgstRateBps = Math.floor(gstRateBps / 2);
  const sgstRateBps = gstRateBps - cgstRateBps;

  return {
    taxableAmountPaise,
    gstRateBps,
    cgstRateBps,
    sgstRateBps,
    totalGstPaise,
    cgstPaise,
    sgstPaise,
    grandTotalPaise: taxableAmountPaise + totalGstPaise,
  };
}

export interface GstSplitDonutProps {
  taxableAmountPaise: number;
  gstRateBps?: number;
  label?: string;
  illustrative?: boolean;
  size?: number;
  strokeWidth?: number;
  className?: string;
}

/**
 * SVG 18% GST split ring (CGST 9% in --ao-petrol, SGST 9% in --ao-brass-chart).
 */
export function GstSplitDonut({
  taxableAmountPaise,
  gstRateBps = 1800,
  label = 'GST split (CGST / SGST)',
  illustrative = true,
  size = 136,
  strokeWidth = 14,
  className = '',
}: GstSplitDonutProps) {
  const split = computeGstSplitPaise(taxableAmountPaise, gstRateBps);
  const radius = Math.max(10, (size - strokeWidth) / 2 - 4);
  const circumference = 2 * Math.PI * radius;

  const cgstFraction = split.totalGstPaise === 0 ? 0 : split.cgstPaise / split.totalGstPaise;
  const sgstFraction = split.totalGstPaise === 0 ? 0 : split.sgstPaise / split.totalGstPaise;
  const cgstDash = circumference * cgstFraction;
  const sgstDash = circumference * sgstFraction;
  const cgstPctLabel = `${(split.cgstRateBps / 100).toFixed(split.cgstRateBps % 100 === 0 ? 0 : 1)}%`;
  const sgstPctLabel = `${(split.sgstRateBps / 100).toFixed(split.sgstRateBps % 100 === 0 ? 0 : 1)}%`;

  return (
    <section
      aria-label={label}
      className={`rounded-[var(--ao-radius-card)] bg-[var(--ao-surface)] border border-[var(--ao-border)] p-4 sm:p-5 flex flex-col sm:flex-row items-center gap-5 ${className}`.trim()}
    >
      <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={`${label}: Total GST ${formatInrFromPaise(split.totalGstPaise)}, CGST ${cgstPctLabel} ${formatInrFromPaise(split.cgstPaise)}, SGST ${sgstPctLabel} ${formatInrFromPaise(split.sgstPaise)}`}
          
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--ao-border)"
            strokeWidth={strokeWidth}
          />
          {split.totalGstPaise > 0 && (
            <>
              <circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke="var(--ao-petrol)"
                strokeWidth={strokeWidth}
                strokeDasharray={`${cgstDash} ${circumference}`}
                strokeDashoffset={0}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                
              />
              <circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke="var(--ao-brass-chart)"
                strokeWidth={strokeWidth}
                strokeDasharray={`${sgstDash} ${circumference}`}
                strokeDashoffset={-cgstDash}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                
              />
            </>
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
          <span className="text-[10px] font-semibold uppercase text-[var(--ao-muted)]">
            Total GST
          </span>
          <span className="text-sm font-bold font-mono tabular-nums text-[var(--ao-ink)]">
            {formatInrFromPaise(split.totalGstPaise)}
          </span>
        </div>
      </div>

      <div className="w-full min-w-0 space-y-2.5">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{label}</h3>
          {illustrative && (
            <p className="text-[11px] text-[var(--ao-muted)]">
              Illustrative {cgstPctLabel} / {sgstPctLabel} split — authoritative server CGST/SGST breakdown pending.
            </p>
          )}
        </div>
        <dl className="space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <dt className="inline-flex items-center gap-2 text-[var(--ao-ink-soft)]">
              <span className="h-3 w-3 rounded-full bg-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <span>CGST ({cgstPctLabel})</span>
            </dt>
            <dd className="font-mono tabular-nums font-semibold text-[var(--ao-ink)]">
              {formatInrFromPaise(split.cgstPaise)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="inline-flex items-center gap-2 text-[var(--ao-ink-soft)]">
              <span className="h-3 w-3 rounded-full bg-brass-chart shrink-0" aria-hidden="true" />
              <span>SGST ({sgstPctLabel})</span>
            </dt>
            <dd className="font-mono tabular-nums font-semibold text-[var(--ao-ink)]">
              {formatInrFromPaise(split.sgstPaise)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--ao-border)]">
            <dt className="text-[var(--ao-muted)]">Taxable base</dt>
            <dd className="font-mono tabular-nums text-[var(--ao-ink-soft)]">
              {formatInrFromPaise(split.taxableAmountPaise)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 font-semibold">
            <dt className="text-[var(--ao-ink)]">Grand total</dt>
            <dd className="font-mono tabular-nums text-[var(--ao-ink)]">
              {formatInrFromPaise(split.grandTotalPaise)}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
