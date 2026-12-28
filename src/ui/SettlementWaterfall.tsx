export interface SettlementWaterfallInput {
  basePayoutPaise: number;
  bonusPaise?: number;
  workerFeePaise?: number;
  agencyFeePaise?: number;
  gstPaise?: number;
  deductionsPaise?: number;
}

export type WaterfallRowTone = 'petrol' | 'brass' | 'success' | 'danger' | 'neutral';

export interface WaterfallRow {
  id: 'base' | 'bonus' | 'workerFee' | 'agencyFee' | 'gst' | 'deductions' | 'total';
  label: string;
  amountPaise: number;
  offsetPaise: number;
  tone: WaterfallRowTone;
  highlightZeroFee?: boolean;
}

export interface SettlementWaterfallResult {
  rows: WaterfallRow[];
  workerFeePaise: number;
  zeroFeeVerified: boolean;
  netWorkerTakeHomePaise: number;
  totalPlatformAndTaxPaise: number;
  invoiceTotalPaise: number;
  scaleMaxPaise: number;
  balanced: boolean;
}

function requireIntPaise(value: number | undefined, field: string): number {
  const v = value ?? 0;
  if (!Number.isSafeInteger(v)) {
    throw new RangeError(`${field} must be a safe integer in paise`);
  }
  return v;
}

/**
 * Deterministic INR formatter from integer paise (exact .00 omitted only if whole rupees requested).
 */
export function formatInrFromPaise(paise: number, showPaise = true): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const formattedRupees = new Intl.NumberFormat('en-IN').format(rupees);
  if (!showPaise && rem === 0) {
    return `${sign}₹${formattedRupees}`;
  }
  return `${sign}₹${formattedRupees}.${String(rem).padStart(2, '0')}`;
}

/**
 * Pure integer-paise settlement waterfall calculator.
 * Verifies the zero-worker-fee invariant without mutating input amounts.
 */
export function computeSettlementWaterfall(
  input: SettlementWaterfallInput
): SettlementWaterfallResult {
  const basePayoutPaise = requireIntPaise(input.basePayoutPaise, 'basePayoutPaise');
  const bonusPaise = requireIntPaise(input.bonusPaise, 'bonusPaise');
  const workerFeePaise = requireIntPaise(input.workerFeePaise, 'workerFeePaise');
  const agencyFeePaise = requireIntPaise(input.agencyFeePaise, 'agencyFeePaise');
  const gstPaise = requireIntPaise(input.gstPaise, 'gstPaise');
  const deductionsPaise = requireIntPaise(input.deductionsPaise, 'deductionsPaise');

  const grossWorkerPaise = basePayoutPaise + bonusPaise;
  const netWorkerTakeHomePaise = grossWorkerPaise - workerFeePaise - deductionsPaise;
  const totalPlatformAndTaxPaise = agencyFeePaise + gstPaise + workerFeePaise;
  const invoiceTotalPaise = grossWorkerPaise + agencyFeePaise + gstPaise - deductionsPaise;

  const rows: WaterfallRow[] = [
    {
      id: 'base',
      label: 'Worker base payout',
      amountPaise: basePayoutPaise,
      offsetPaise: 0,
      tone: 'petrol',
    },
  ];

  let cursor = basePayoutPaise;
  if (bonusPaise !== 0) {
    rows.push({
      id: 'bonus',
      label: 'Performance / gala bonus',
      amountPaise: bonusPaise,
      offsetPaise: cursor,
      tone: 'success',
    });
    cursor += bonusPaise;
  }

  rows.push({
    id: 'workerFee',
    label: 'Worker platform fee',
    amountPaise: -workerFeePaise,
    offsetPaise: workerFeePaise > 0 ? Math.max(0, cursor - workerFeePaise) : cursor,
    tone: workerFeePaise === 0 ? 'success' : 'danger',
    highlightZeroFee: workerFeePaise === 0,
  });

  if (deductionsPaise !== 0) {
    rows.push({
      id: 'deductions',
      label: 'Statutory / approved adjustment',
      amountPaise: -deductionsPaise,
      offsetPaise: Math.max(0, cursor - deductionsPaise),
      tone: 'danger',
    });
    cursor -= deductionsPaise;
  }

  if (agencyFeePaise !== 0) {
    rows.push({
      id: 'agencyFee',
      label: 'B2B platform / agency fee',
      amountPaise: agencyFeePaise,
      offsetPaise: cursor,
      tone: 'brass',
    });
    cursor += agencyFeePaise;
  }

  if (gstPaise !== 0) {
    rows.push({
      id: 'gst',
      label: 'GST on taxable B2B service',
      amountPaise: gstPaise,
      offsetPaise: cursor,
      tone: 'neutral',
    });
    cursor += gstPaise;
  }

  rows.push({
    id: 'total',
    label: 'Total buyer invoice',
    amountPaise: invoiceTotalPaise,
    offsetPaise: 0,
    tone: 'petrol',
  });

  const scaleMaxPaise = Math.max(
    1,
    invoiceTotalPaise,
    grossWorkerPaise,
    Math.abs(cursor)
  );

  return {
    rows,
    workerFeePaise,
    zeroFeeVerified: workerFeePaise === 0,
    netWorkerTakeHomePaise,
    totalPlatformAndTaxPaise,
    invoiceTotalPaise,
    scaleMaxPaise,
    balanced:
      cursor === invoiceTotalPaise &&
      netWorkerTakeHomePaise + totalPlatformAndTaxPaise === invoiceTotalPaise,
  };
}

const BAR_CLASS: Record<WaterfallRowTone, string> = {
  petrol: 'bg-[var(--ao-petrol)]',
  brass: 'bg-brass-chart',
  success: 'bg-[var(--ao-success-fg)]',
  danger: 'bg-[var(--ao-danger-fg)]',
  neutral: 'bg-[var(--ao-muted)]',
};

export interface SettlementWaterfallProps extends SettlementWaterfallInput {
  title?: string;
  className?: string;
}

/**
 * Integer-paise settlement waterfall highlighting the zero-worker-fee invariant.
 */
export function SettlementWaterfall({
  title = 'Settlement waterfall (exact paise)',
  className = '',
  ...input
}: SettlementWaterfallProps) {
  const result = computeSettlementWaterfall(input);

  return (
    <section
      aria-label={title}
      className={`rounded-[var(--ao-radius-card)] bg-[var(--ao-surface)] border border-[var(--ao-border)] p-4 sm:p-5 space-y-4 ${className}`.trim()}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{title}</h3>
        <span
          className={`text-xs font-semibold font-mono tabular-nums px-2 py-0.5 rounded-full border ${
            result.zeroFeeVerified
              ? 'bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] border-[var(--ao-success-border)]'
              : 'bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] border-[var(--ao-danger-border)]'
          }`}
        >
          {result.zeroFeeVerified ? '₹0 worker fee verified' : `Fee warning: ${formatInrFromPaise(result.workerFeePaise)}`}
        </span>
      </header>

      <div className="space-y-2.5">
        {result.rows.map((row) => {
          const leftPct = Math.min(100, Math.max(0, (row.offsetPaise / result.scaleMaxPaise) * 100));
          const widthPct = Math.min(
            100 - leftPct,
            Math.max(row.amountPaise === 0 ? 0 : 1.5, (Math.abs(row.amountPaise) / result.scaleMaxPaise) * 100)
          );
          const isZeroFee = Boolean(row.highlightZeroFee);

          return (
            <div
              key={row.id}
              className={`space-y-1 ${
                row.id === 'total' ? 'pt-2 border-t border-[var(--ao-border-strong)]' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className={row.id === 'total' ? 'font-semibold text-[var(--ao-ink)]' : 'text-[var(--ao-ink-soft)]'}>
                  {row.label}
                </span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    isZeroFee
                      ? 'text-[var(--ao-success-fg)]'
                      : row.amountPaise < 0
                        ? 'text-[var(--ao-danger-fg)]'
                        : 'text-[var(--ao-ink)]'
                  }`}
                >
                  {isZeroFee
                    ? '₹0.00'
                    : row.amountPaise < 0
                      ? formatInrFromPaise(row.amountPaise)
                      : row.id === 'total' || row.id === 'base'
                        ? formatInrFromPaise(row.amountPaise)
                        : `+${formatInrFromPaise(row.amountPaise)}`}
                </span>
              </div>
              <div className="relative h-2.5 w-full rounded-full bg-[var(--ao-tonal)] overflow-hidden">
                {!isZeroFee && widthPct > 0 && (
                  <div
                    className={`absolute top-0 h-full rounded-full ${BAR_CLASS[row.tone]}`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ao-border)] text-xs text-[var(--ao-muted)]">
        <span>
          Worker take-home:{' '}
          <strong className="font-mono tabular-nums text-[var(--ao-ink)]">
            {formatInrFromPaise(result.netWorkerTakeHomePaise)}
          </strong>
        </span>
        <span className="font-mono tabular-nums">
          {result.balanced ? 'Paise balanced' : 'Check balance'}
        </span>
      </footer>
    </section>
  );
}
