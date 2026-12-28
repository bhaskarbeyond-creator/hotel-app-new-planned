export type ArrivalRingTone = 'success' | 'warn' | 'danger' | 'neutral';

export interface ArrivalRingMetrics {
  checkedIn: number;
  committed: number;
  remaining: number;
  percent: number;
  clampedPercent: number;
  tone: ArrivalRingTone;
}

/**
 * Pure arrival-rate calculation with zero division guards and bounded arc clamping.
 * Allows percent > 100 for standby over-fill while clamping the SVG stroke arc to [0, 100].
 */
export function computeArrivalRingMetrics(
  checkedInInput: number,
  committedInput: number
): ArrivalRingMetrics {
  const checkedIn = Math.max(0, Math.floor(Number.isFinite(checkedInInput) ? checkedInInput : 0));
  const committed = Math.max(0, Math.floor(Number.isFinite(committedInput) ? committedInput : 0));

  if (committed === 0) {
    return {
      checkedIn,
      committed: 0,
      remaining: 0,
      percent: 0,
      clampedPercent: 0,
      tone: 'neutral',
    };
  }

  const percent = Math.round((checkedIn / committed) * 1000) / 10;
  const clampedPercent = Math.min(100, Math.max(0, percent));
  const remaining = Math.max(0, committed - checkedIn);
  const tone: ArrivalRingTone =
    percent >= 90 ? 'success' : percent >= 70 ? 'warn' : 'danger';

  return { checkedIn, committed, remaining, percent, clampedPercent, tone };
}

const STROKE_VAR: Record<ArrivalRingTone, string> = {
  success: 'var(--ao-success-fg)',
  warn: 'var(--ao-warn-fg)',
  danger: 'var(--ao-danger-fg)',
  neutral: 'var(--ao-muted)',
};

const TEXT_CLASS: Record<ArrivalRingTone, string> = {
  success: 'text-[var(--ao-success-fg)]',
  warn: 'text-[var(--ao-warn-fg)]',
  danger: 'text-[var(--ao-danger-fg)]',
  neutral: 'text-[var(--ao-muted)]',
};

export interface ArrivalRadialRingProps {
  checkedIn: number;
  committed: number;
  label?: string;
  size?: number;
  strokeWidth?: number;
  unavailable?: boolean;
  className?: string;
}

/**
 * SVG radial arrival gauge displaying exact checked-in / committed counts and percentage.
 */
export function ArrivalRadialRing({
  checkedIn,
  committed,
  label = 'Crew arrival rate',
  size = 136,
  strokeWidth = 12,
  unavailable = false,
  className = '',
}: ArrivalRadialRingProps) {
  const m = computeArrivalRingMetrics(checkedIn, committed);
  const radius = Math.max(10, (size - strokeWidth) / 2 - 4);
  const circumference = 2 * Math.PI * radius;
  const dashOffset = unavailable ? circumference : circumference * (1 - m.clampedPercent / 100);
  const pctDisplay = unavailable
    ? '—'
    : Number.isInteger(m.percent)
      ? `${m.percent}%`
      : `${m.percent.toFixed(1)}%`;
  const effectiveTone: ArrivalRingTone = unavailable ? 'neutral' : m.tone;

  return (
    <figure className={`inline-flex flex-col items-center gap-2 ${className}`.trim()}>
      <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={
            unavailable
              ? `${label}: Data unavailable`
              : `${label}: ${m.checkedIn} of ${m.committed} checked in (${pctDisplay})`
          }
          
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--ao-border)"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={STROKE_VAR[effectiveTone]}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
          <span className={`text-xl font-bold font-mono tabular-nums tracking-tight ${TEXT_CLASS[effectiveTone]}`}>
            {pctDisplay}
          </span>
          <span className="text-xs font-semibold font-mono tabular-nums text-[var(--ao-ink)]">
            {unavailable ? '— / —' : `${m.checkedIn}/${m.committed}`}
          </span>
        </div>
      </div>
      <figcaption className="text-xs font-medium text-[var(--ao-muted)] text-center">
        {label}
        {!unavailable && m.remaining > 0 && (
          <span className="ml-1 font-mono tabular-nums text-[var(--ao-ink-soft)]">
            ({m.remaining} pending)
          </span>
        )}
      </figcaption>
    </figure>
  );
}
