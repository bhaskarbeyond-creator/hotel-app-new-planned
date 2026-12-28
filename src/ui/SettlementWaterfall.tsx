export interface SettlementWaterfallInput {
  basePayoutPaise: number;
  bonusPaise?: number;
  workerFeePaise?: number;
  agencyFeePaise?: number;
  gstPaise?: number;
  deductionsPaise?: number;
  mode?: 'payout' | 'invoice';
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

  const isInvoiceMode = input.mode === 'invoice';
  const rows: WaterfallRow[] = [
    {
      id: 'base',
      label: isInvoiceMode ? 'Taxable invoice value' : 'Worker base payout',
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
    label: isInvoiceMode ? 'Worker fee (separate, ₹0)' : 'Worker platform fee',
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
    label: isInvoiceMode ? 'Total invoiced' : 'Total buyer invoice',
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

export interface WaterfallSvgLayoutBar {
  id: WaterfallRow['id'];
  label: string;
  shortLabel: string;
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  valueLabelY: number;
  startY: number;
  endY: number;
  connectorToNextY: number | null;
  connectorStartX: number;
  connectorEndX: number | null;
  isZeroFee: boolean;
  tone: WaterfallRowTone;
  displayValue: string;
  row: WaterfallRow;
}

export interface WaterfallSvgLayout {
  width: number;
  height: number;
  baselineY: number;
  plotTop: number;
  paddingX: number;
  scaleMaxPaise: number;
  bars: WaterfallSvgLayoutBar[];
}

export interface WaterfallSvgLayoutOptions {
  width?: number;
  height?: number;
  paddingTop?: number;
  paddingBottom?: number;
  paddingX?: number;
}

const SHORT_LABELS: Record<WaterfallRow['id'], string> = {
  base: 'Base',
  bonus: 'Bonus',
  workerFee: 'Worker fee',
  deductions: 'Adjust.',
  agencyFee: 'Agency fee',
  gst: 'GST',
  total: 'Total',
};

function formatWaterfallValue(row: WaterfallRow): string {
  if (row.highlightZeroFee) return '₹0';
  if (row.amountPaise < 0) return formatInrFromPaise(row.amountPaise, false);
  if (row.id === 'total' || row.id === 'base') return formatInrFromPaise(row.amountPaise, false);
  return `+${formatInrFromPaise(row.amountPaise, false)}`;
}

/**
 * Pure geometry calculator for the vertical floating SVG waterfall bridge.
 * Grounded bars (`base`, `total`) start at `baselineY`; step bars float from the running cursor.
 */
export function computeWaterfallSvgLayout(
  result: SettlementWaterfallResult,
  opts: WaterfallSvgLayoutOptions = {}
): WaterfallSvgLayout {
  const width = opts.width ?? 640;
  const height = opts.height ?? 252;
  const paddingTop = opts.paddingTop ?? 34;
  const paddingBottom = opts.paddingBottom ?? 54;
  const paddingX = opts.paddingX ?? 20;

  const plotTop = paddingTop;
  const plotHeight = Math.max(40, height - paddingTop - paddingBottom);
  const baselineY = plotTop + plotHeight;
  const scaleMaxPaise = Math.max(1, result.scaleMaxPaise);

  const valueToY = (paise: number): number => {
    const ratio = Math.min(1, Math.max(0, paise / scaleMaxPaise));
    return Math.round((baselineY - ratio * plotHeight) * 100) / 100;
  };

  const count = Math.max(1, result.rows.length);
  const slotWidth = (width - paddingX * 2) / count;
  const barWidth = Math.round(Math.min(64, Math.max(22, slotWidth * 0.58)) * 100) / 100;

  const bars: WaterfallSvgLayoutBar[] = result.rows.map((row, idx) => {
    const centerX = Math.round((paddingX + slotWidth * idx + slotWidth / 2) * 100) / 100;
    const x = Math.round((centerX - barWidth / 2) * 100) / 100;
    const isZeroFee = Boolean(row.highlightZeroFee);
    const isGrounded = row.id === 'base' || row.id === 'total';
    const isNegative = !isGrounded && row.amountPaise < 0;

    const lowPaise = isGrounded ? 0 : Math.max(0, row.offsetPaise);
    const highPaise = isGrounded
      ? Math.max(0, row.amountPaise)
      : lowPaise + Math.abs(row.amountPaise);

    const lowY = valueToY(lowPaise);
    const highY = valueToY(highPaise);
    const rawH = Math.max(0, lowY - highY);
    const barH = isZeroFee || row.amountPaise === 0 ? 0 : Math.max(4, Math.round(rawH * 100) / 100);
    const y = isZeroFee
      ? highY
      : Math.round(Math.min(baselineY - barH, highY) * 100) / 100;

    const startY = isGrounded ? baselineY : isNegative ? highY : lowY;
    const endY = isGrounded ? highY : isNegative ? lowY : highY;

    const hasNext = idx < result.rows.length - 1;
    const nextCenterX = hasNext
      ? Math.round((paddingX + slotWidth * (idx + 1) + slotWidth / 2) * 100) / 100
      : null;

    return {
      id: row.id,
      label: row.label,
      shortLabel: SHORT_LABELS[row.id],
      x,
      y,
      width: barWidth,
      height: barH,
      centerX,
      valueLabelY: Math.max(15, Math.round((y - 9) * 100) / 100),
      startY,
      endY,
      connectorToNextY: hasNext ? endY : null,
      connectorStartX: isZeroFee ? centerX + 18 : x + barWidth,
      connectorEndX: nextCenterX === null ? null : Math.round((nextCenterX - barWidth / 2) * 100) / 100,
      isZeroFee,
      tone: row.tone,
      displayValue: formatWaterfallValue(row),
      row,
    };
  });

  return {
    width,
    height,
    baselineY,
    plotTop,
    paddingX,
    scaleMaxPaise,
    bars,
  };
}

const SVG_BAR_FILL: Record<WaterfallRowTone, string> = {
  petrol: 'var(--ao-petrol)',
  brass: 'var(--ao-brass-chart)',
  success: 'var(--ao-success-fg)',
  danger: 'var(--ao-danger-fg)',
  neutral: 'var(--ao-muted)',
};

export interface SettlementWaterfallProps extends SettlementWaterfallInput {
  title?: string;
  className?: string;
}

/**
 * Integer-paise vertical floating waterfall bridge highlighting the zero-worker-fee invariant.
 */
export function SettlementWaterfall({
  title = 'Settlement waterfall (exact paise)',
  className = '',
  ...input
}: SettlementWaterfallProps) {
  const isInvoiceMode = input.mode === 'invoice';
  const result = computeSettlementWaterfall(input);
  const layout = computeWaterfallSvgLayout(result);
  const gridLevels = [0.25, 0.5, 0.75, 1];

  return (
    <section
      aria-label={title}
      className={`rounded-[var(--ao-radius-card)] bg-[var(--ao-surface)] border border-[var(--ao-border)] p-4 sm:p-5 space-y-4 ${className}`.trim()}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
            {isInvoiceMode ? 'Invoice Value Bridge' : 'Exact Paise Bridge'}
          </p>
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{title}</h3>
        </div>
        <span
          className={`text-xs font-semibold font-mono tabular-nums px-2.5 py-0.5 rounded-full border ${
            result.zeroFeeVerified
              ? 'bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] border-[var(--ao-success-border)]'
              : 'bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] border-[var(--ao-danger-border)]'
          }`}
        >
          {result.zeroFeeVerified ? '₹0 worker fee (separate)' : `Fee warning: ${formatInrFromPaise(result.workerFeePaise)}`}
        </span>
      </header>

      <div className="w-full overflow-x-auto no-scrollbar">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="img"
          aria-label={
            isInvoiceMode
              ? `${title}: taxable invoice ${formatInrFromPaise(result.netWorkerTakeHomePaise)}, total invoiced ${formatInrFromPaise(result.invoiceTotalPaise)}, worker fee ${formatInrFromPaise(result.workerFeePaise)} (separate from invoice)`
              : `${title}: worker take-home ${formatInrFromPaise(result.netWorkerTakeHomePaise)}, total invoice ${formatInrFromPaise(result.invoiceTotalPaise)}, worker fee ${formatInrFromPaise(result.workerFeePaise)}`
          }
          className="w-full h-auto block"
        >
          <title>{title}</title>
          <desc>
            {isInvoiceMode
              ? 'Invoice value bridge in exact integer paise showing taxable invoice value, GST, total invoiced, and separate ₹0 worker fee policy.'
              : 'Vertical floating settlement bridge in exact integer paise showing worker base payout, bonus, zero worker fee marker, B2B agency fee, GST, and grounded buyer invoice total.'}
          </desc>

          {/* Subtle horizontal guide ticks */}
          {gridLevels.map((lvl) => {
            const gy = Math.round((layout.baselineY - lvl * (layout.baselineY - layout.plotTop)) * 100) / 100;
            return (
              <line
                key={lvl}
                x1={layout.paddingX}
                x2={layout.width - layout.paddingX}
                y1={gy}
                y2={gy}
                stroke="var(--ao-border)"
                strokeWidth={1}
                strokeDasharray="2 4"
              />
            );
          })}

          {/* Baseline grounded at ₹0 */}
          <line
            x1={layout.paddingX}
            x2={layout.width - layout.paddingX}
            y1={layout.baselineY}
            y2={layout.baselineY}
            stroke="var(--ao-border-strong)"
            strokeWidth={1.5}
          />

          {/* Floating connector dashed lines linking previous end level to next start level */}
          {layout.bars.map((bar, idx) => {
            if (bar.connectorToNextY === null || bar.connectorEndX === null) return null;
            const nextBar = layout.bars[idx + 1];
            const endX = nextBar?.isZeroFee ? nextBar.centerX - 18 : bar.connectorEndX;
            if (endX <= bar.connectorStartX) return null;
            return (
              <line
                key={`conn-${bar.id}`}
                x1={bar.connectorStartX}
                x2={endX}
                y1={bar.connectorToNextY}
                y2={bar.connectorToNextY}
                stroke="var(--ao-muted)"
                strokeWidth={1}
                strokeDasharray="4 4"
                opacity={0.75}
              />
            );
          })}

          {/* Bars, zero-fee pill marker, value labels, and axis captions */}
          {layout.bars.map((bar) => (
            <g key={bar.id}>
              {bar.isZeroFee ? (
                <>
                  <line
                    x1={bar.centerX - 20}
                    x2={bar.centerX + 20}
                    y1={bar.y}
                    y2={bar.y}
                    stroke="var(--ao-success-fg)"
                    strokeWidth={2}
                    strokeDasharray="3 2"
                  />
                  <rect
                    x={bar.centerX - 18}
                    y={bar.y - 10}
                    width={36}
                    height={20}
                    rx={10}
                    fill="var(--ao-success-bg)"
                    stroke="var(--ao-success-border)"
                    strokeWidth={1}
                  />
                  <text
                    x={bar.centerX}
                    y={bar.y + 4}
                    textAnchor="middle"
                    fontSize={12}
                    fontWeight={700}
                    fill="var(--ao-success-fg)"
                    fontFamily="var(--ao-font-mono)"
                  >
                    ₹0
                  </text>
                </>
              ) : (
                bar.height > 0 && (
                  <rect
                    x={bar.x}
                    y={bar.y}
                    width={bar.width}
                    height={bar.height}
                    rx={6}
                    fill={SVG_BAR_FILL[bar.tone]}
                  >
                    <title>{`${bar.label}: ${formatInrFromPaise(bar.row.amountPaise)}`}</title>
                  </rect>
                )
              )}

              {!bar.isZeroFee && (
                <text
                  x={bar.centerX}
                  y={bar.valueLabelY}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={600}
                  fill={bar.row.amountPaise < 0 ? 'var(--ao-danger-fg)' : 'var(--ao-ink)'}
                  fontFamily="var(--ao-font-mono)"
                >
                  {bar.displayValue}
                </text>
              )}

              <text
                x={bar.centerX}
                y={layout.baselineY + 18}
                textAnchor="middle"
                fontSize={12}
                fontWeight={bar.id === 'total' || bar.id === 'base' ? 600 : 500}
                fill={bar.id === 'total' ? 'var(--ao-ink)' : 'var(--ao-ink-soft)'}
              >
                {isInvoiceMode && bar.id === 'base' ? 'Taxable' : bar.shortLabel}
              </text>
              <text
                x={bar.centerX}
                y={layout.baselineY + 34}
                textAnchor="middle"
                fontSize={10}
                fill={bar.isZeroFee ? 'var(--ao-success-fg)' : 'var(--ao-muted)'}
                fontFamily="var(--ao-font-mono)"
              >
                {bar.isZeroFee ? 'fee free' : bar.id === 'total' ? 'invoiced' : bar.id === 'base' ? (isInvoiceMode ? 'taxable' : 'grounded') : 'step'}
              </text>
            </g>
          ))}
        </svg>
      </div>

      <dl className="grid grid-cols-2 gap-3 pt-3 border-t border-[var(--ao-border)] text-xs">
        <div>
          <dt className="text-[var(--ao-muted)]">{isInvoiceMode ? 'Taxable invoice' : 'Worker take-home'}</dt>
          <dd className="mt-0.5 font-mono tabular-nums font-semibold text-[var(--ao-ink)]">
            {formatInrFromPaise(isInvoiceMode ? input.basePayoutPaise : result.netWorkerTakeHomePaise)}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--ao-muted)]">{isInvoiceMode ? 'GST (invoice tax)' : 'Platform & GST'}</dt>
          <dd className="mt-0.5 font-mono tabular-nums font-semibold text-[var(--ao-ink)]">
            {formatInrFromPaise(isInvoiceMode ? (input.gstPaise ?? 0) : result.totalPlatformAndTaxPaise)}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--ao-muted)]">{isInvoiceMode ? 'Total invoiced' : 'Total invoice'}</dt>
          <dd className="mt-0.5 font-mono tabular-nums font-semibold text-[var(--ao-petrol)]">
            {formatInrFromPaise(result.invoiceTotalPaise)}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--ao-muted)]">{isInvoiceMode ? 'Worker fee (separate)' : 'Ledger check'}</dt>
          <dd className={`mt-0.5 font-mono tabular-nums font-semibold ${isInvoiceMode ? (result.zeroFeeVerified ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-danger-fg)]') : (result.balanced ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-danger-fg)]')}`}>
            {isInvoiceMode ? `${formatInrFromPaise(result.workerFeePaise)} (separate)` : result.balanced ? 'Paise balanced' : 'Check balance'}
          </dd>
        </div>
      </dl>
    </section>
  );
}
