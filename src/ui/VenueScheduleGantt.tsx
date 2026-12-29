export type GanttBarTone = 'petrol' | 'brass' | 'success' | 'warn';

export interface GanttShiftBarInput {
  id: string;
  roleLabel: string;
  crewCount?: number | null;
  startMin: number;
  endMin: number;
  tone?: GanttBarTone;
}

export interface GanttBarLayout {
  leftPct: number;
  widthPct: number;
  clampedStartMin: number;
  clampedEndMin: number;
  clippedStart: boolean;
  clippedEnd: boolean;
  visible: boolean;
}

/** Default banquet window: 4:00 PM (960 min) to 12:00 AM midnight (1440 min) IST. */
export const DEFAULT_GANTT_WINDOW_START_MIN = 16 * 60;
export const DEFAULT_GANTT_WINDOW_END_MIN = 24 * 60;

/**
 * Pure Gantt bar layout clamping shift intervals into the display window.
 */
export function computeGanttBarLayout(
  shiftStartMin: number,
  shiftEndMin: number,
  windowStartMin = DEFAULT_GANTT_WINDOW_START_MIN,
  windowEndMin = DEFAULT_GANTT_WINDOW_END_MIN
): GanttBarLayout {
  const span = windowEndMin - windowStartMin;
  if (
    !Number.isFinite(shiftStartMin) ||
    !Number.isFinite(shiftEndMin) ||
    !Number.isFinite(span) ||
    span <= 0 ||
    shiftEndMin <= shiftStartMin ||
    shiftEndMin <= windowStartMin ||
    shiftStartMin >= windowEndMin
  ) {
    return {
      leftPct: 0,
      widthPct: 0,
      clampedStartMin: windowStartMin,
      clampedEndMin: windowStartMin,
      clippedStart: false,
      clippedEnd: false,
      visible: false,
    };
  }

  const clampedStartMin = Math.max(windowStartMin, shiftStartMin);
  const clampedEndMin = Math.min(windowEndMin, shiftEndMin);
  const leftPct = Math.round(((clampedStartMin - windowStartMin) / span) * 10000) / 100;
  const widthPct = Math.round(((clampedEndMin - clampedStartMin) / span) * 10000) / 100;

  return {
    leftPct,
    widthPct,
    clampedStartMin,
    clampedEndMin,
    clippedStart: shiftStartMin < windowStartMin,
    clippedEnd: shiftEndMin > windowEndMin,
    visible: widthPct > 0,
  };
}

/**
 * Formats minutes since midnight (supports 1440 as "12:00 AM").
 */
export function formatIstMinuteLabel(totalMinutes: number): string {
  const normalized = ((Math.trunc(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(normalized / 60);
  const m = normalized % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatGanttCrewLabel(crewCount: number | null | undefined): string {
  if (typeof crewCount === 'number' && Number.isFinite(crewCount) && crewCount >= 0) {
    return `${crewCount} crew`;
  }
  return 'Suppressed (k < 5)';
}

export function formatGanttCrewShort(crewCount: number | null | undefined): string {
  if (typeof crewCount === 'number' && Number.isFinite(crewCount) && crewCount >= 0) {
    return String(crewCount);
  }
  return '<5';
}

const BAR_TONE_CLASS: Record<GanttBarTone, string> = {
  petrol: 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)]',
  brass: 'bg-brass-chart text-[var(--ao-inverse)]',
  success: 'bg-[var(--ao-success-fg)] text-[var(--ao-inverse)]',
  warn: 'bg-[var(--ao-warn-fg)] text-[var(--ao-inverse)]',
};

export interface VenueScheduleGanttProps {
  rows: readonly GanttShiftBarInput[];
  windowStartMin?: number;
  windowEndMin?: number;
  title?: string;
  className?: string;
}

/**
 * Time-based 4 PM to 12 AM IST crew coverage timeline bar chart.
 */
export function VenueScheduleGantt({
  rows,
  windowStartMin = DEFAULT_GANTT_WINDOW_START_MIN,
  windowEndMin = DEFAULT_GANTT_WINDOW_END_MIN,
  title = 'Venue crew coverage (4 PM – 12 AM IST)',
  className = '',
}: VenueScheduleGanttProps) {
  const span = Math.max(60, windowEndMin - windowStartMin);
  const tickCount = 4;
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) =>
    Math.round(windowStartMin + (span * i) / tickCount)
  );

  return (
    <section
      aria-label={title}
      className={`rounded-[var(--ao-radius-card)] bg-[var(--ao-surface)] border border-[var(--ao-border)] p-4 sm:p-5 space-y-4 ${className}`.trim()}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{title}</h3>
        <span className="text-xs font-mono tabular-nums text-[var(--ao-muted)]">
          {formatIstMinuteLabel(windowStartMin)} – {formatIstMinuteLabel(windowEndMin)} IST
        </span>
      </header>

      <div className="space-y-2.5 overflow-x-auto" tabIndex={0}>
        <div className="min-w-[640px] space-y-2">
          <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-[var(--ao-muted)]">
            <span className="w-32 shrink-0">Crew Role</span>
            <div className="flex-1 flex items-center justify-between">
              {ticks.map((tick) => (
                <span key={tick}>{formatIstMinuteLabel(tick).replace(':00 ', ' ')}</span>
              ))}
            </div>
          </div>

          {rows.length === 0 ? (
            <p className="text-xs text-[var(--ao-muted)] py-2">No scheduled crew windows.</p>
          ) : (
            <ul className="space-y-2">
              {rows.map((row) => {
                const layout = computeGanttBarLayout(
                  row.startMin,
                  row.endMin,
                  windowStartMin,
                  windowEndMin
                );
                const tone = row.tone ?? 'petrol';
                const rangeLabel = `${formatIstMinuteLabel(row.startMin)}–${formatIstMinuteLabel(row.endMin)}`;
                const crewLabel = formatGanttCrewLabel(row.crewCount);
                const crewShort = formatGanttCrewShort(row.crewCount);
                return (
                  <li
                    key={row.id}
                    className="flex items-center gap-3"
                  >
                    <div className="w-32 shrink-0 min-w-0">
                      <div className="text-xs font-medium text-[var(--ao-ink)] truncate">
                        {row.roleLabel}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-[var(--ao-muted)]">
                        {crewLabel}
                      </div>
                    </div>
                    <div
                      className="flex-1 relative h-6 rounded-[var(--ao-radius-sm)] bg-[var(--ao-tonal)] border border-[var(--ao-border)] overflow-hidden"
                      role="img"
                      aria-label={`${row.roleLabel}: ${crewLabel} from ${rangeLabel} IST`}
                    >
                      {layout.visible && (
                        <div
                          className={`absolute top-0 h-full rounded-[var(--ao-radius-sm)] px-2 flex items-center text-[11px] font-mono tabular-nums font-semibold whitespace-nowrap overflow-hidden ${BAR_TONE_CLASS[tone]}`}
                          style={{ left: `${layout.leftPct}%`, width: `${layout.widthPct}%` }}
                          title={`${row.roleLabel} (${crewLabel}) · ${rangeLabel} IST`}
                        >
                          <span className="truncate">
                            {layout.clippedStart ? '‹ ' : ''}
                            {crewShort} · {rangeLabel}
                            {layout.clippedEnd ? ' ›' : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
