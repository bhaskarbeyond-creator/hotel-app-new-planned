export interface FunnelStageInput {
  id: string;
  label: string;
  count: number;
}

export interface ComputedFunnelStage extends FunnelStageInput {
  cumulativePct: number;
  retentionFromPrevPct: number;
  dropFromPrevCount: number;
  dropFromPrevPct: number;
}

export interface FunnelComputationResult {
  stages: ComputedFunnelStage[];
  topCount: number;
  finalCount: number;
  totalDropCount: number;
  overallConversionPct: number;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Pure funnel calculator computing exact cumulative % and step-to-step drop %
 * with zero rounding lies (preserves exact integer counts alongside 1-decimal percentages).
 */
export function computeStepDropFunnel(stagesInput: readonly FunnelStageInput[]): FunnelComputationResult {
  if (stagesInput.length === 0) {
    return {
      stages: [],
      topCount: 0,
      finalCount: 0,
      totalDropCount: 0,
      overallConversionPct: 0,
    };
  }

  const sanitized = stagesInput.map((s) => ({
    ...s,
    count: Math.max(0, Math.floor(Number.isFinite(s.count) ? s.count : 0)),
  }));

  const topCount = sanitized[0].count;
  const stages: ComputedFunnelStage[] = sanitized.map((stage, idx) => {
    const cumulativePct = topCount === 0 ? 0 : round1((stage.count / topCount) * 100);
    if (idx === 0) {
      return {
        ...stage,
        cumulativePct: topCount === 0 ? 0 : 100,
        retentionFromPrevPct: topCount === 0 ? 0 : 100,
        dropFromPrevCount: 0,
        dropFromPrevPct: 0,
      };
    }

    const prevCount = sanitized[idx - 1].count;
    const dropFromPrevCount = prevCount - stage.count;
    const retentionFromPrevPct = prevCount === 0 ? 0 : round1((stage.count / prevCount) * 100);
    const dropFromPrevPct = prevCount === 0 ? 0 : round1((dropFromPrevCount / prevCount) * 100);

    return {
      ...stage,
      cumulativePct,
      retentionFromPrevPct,
      dropFromPrevCount,
      dropFromPrevPct,
    };
  });

  const finalCount = sanitized[sanitized.length - 1].count;
  return {
    stages,
    topCount,
    finalCount,
    totalDropCount: topCount - finalCount,
    overallConversionPct: topCount === 0 ? 0 : round1((finalCount / topCount) * 100),
  };
}

export interface StepDropFunnelProps {
  stages: readonly FunnelStageInput[];
  title?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * Horizontal step-drop fill-rate funnel displaying both cumulative % and
 * step-to-step drop % side by side using strictly --ao-* tokens.
 */
export function StepDropFunnel({
  stages,
  title = 'Fill-rate conversion funnel',
  ariaLabel = 'Step-drop conversion funnel',
  className = '',
}: StepDropFunnelProps) {
  const result = computeStepDropFunnel(stages);

  return (
    <section
      aria-label={ariaLabel}
      className={`rounded-[var(--ao-radius-card)] bg-[var(--ao-surface)] border border-[var(--ao-border)] p-4 sm:p-5 space-y-4 ${className}`.trim()}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{title}</h3>
        <span className="text-xs font-mono tabular-nums text-[var(--ao-muted)]">
          Overall {result.overallConversionPct.toFixed(1)}% ({result.finalCount}/{result.topCount})
        </span>
      </header>

      {result.stages.length === 0 ? (
        <p className="text-xs text-[var(--ao-muted)]">No funnel stages available.</p>
      ) : (
        <ol className="space-y-3">
          {result.stages.map((stage, idx) => {
            const barWidth = Math.min(100, Math.max(0, stage.cumulativePct));
            const isDrop = stage.dropFromPrevCount > 0;
            return (
              <li key={stage.id} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[var(--ao-ink)]">{stage.label}</span>
                  <div className="flex flex-wrap items-center gap-2.5 font-mono tabular-nums">
                    <span className="font-semibold text-[var(--ao-ink)]">
                      {stage.count}
                    </span>
                    <span className="text-[var(--ao-petrol)]">
                      {stage.cumulativePct.toFixed(1)}% cum.
                    </span>
                    {idx > 0 && (
                      <span
                        className={
                          isDrop
                            ? 'text-[var(--ao-danger-fg)]'
                            : 'text-[var(--ao-success-fg)]'
                        }
                      >
                        {isDrop
                          ? `-${stage.dropFromPrevCount} (-${stage.dropFromPrevPct.toFixed(1)}%)`
                          : stage.dropFromPrevCount < 0
                            ? `+${Math.abs(stage.dropFromPrevCount)} (+${Math.abs(stage.dropFromPrevPct).toFixed(1)}%)`
                            : '0 (0.0%)'}
                      </span>
                    )}
                  </div>
                </div>
                <div
                  className="h-3 w-full rounded-full bg-[var(--ao-tonal)] overflow-hidden"
                  role="img"
                  aria-label={`${stage.label}: ${stage.count} (${stage.cumulativePct.toFixed(1)}% cumulative)`}
                >
                  <div
                    className={`h-full rounded-full ${
                      idx === result.stages.length - 1
                        ? 'bg-[var(--ao-success-fg)]'
                        : 'bg-[var(--ao-petrol)]'
                    }`}
                    style={{ width: `${barWidth}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
