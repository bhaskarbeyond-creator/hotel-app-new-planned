> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Incentive audit • Who actually gains?

**The 2,352-cell result does not certify a stable agreement.** The V19 master loop (v19Engine.ts, lines 1720–1750) sets skipHeavyMonteCarlo. This substitutes an empty coalition list and a true core flag (around lines 1297–1315). Neither the master pass test nor passesCoreAndQueue requires inCore. The separate allocation search retains improvements only to the smallest coalition slack. It cannot establish the claimed lexicographic nucleolus, which also optimizes later slacks after locking earlier ones.

## The loyalty discount fails its own funding claim

Use the supplied Tier 1, ten-worker, three-hour, off-peak example, 13 deliveries, 11 successes, 65% optional uptake and 75% mature volume. Hold volume and pooled overhead constant. Compare V19's assumed mature benefits with the same book at zero maturity. The pre-rebate monthly amount per tenant is

    R = 130 + 11 × 122 + 13 × (0.95 × 0.65 × 190 × 0.24 + 3.60)
      = ₹1,884.854

The 16% credit costs 11 × ₹122 × 0.75 × 0.16 = ₹161.04. Assume V19's full modeled reductions in churn and debt. Acquisition saves ₹9.90 and debt falls from 2% to 1.325%. After percentage dispute and collection charges, the monthly change in platform contribution before shared overhead and tax is

    (R − 161.04) × (0.98675 × 0.99 − 0.007)
      − R × (0.98 × 0.99 − 0.007) + 9.90 = −₹133.69.

Direct recalculation gives the same difference. Holding those benefits constant, even the optimistic parity rate is only 2.3044%. Benefits could shrink at lower discounts. Start at zero. Credit only realized incremental savings after all costs and buffers. Book the same credit on both sides. Require the operator to pass with zero credit. Never condition a benefit on remaining silent about a dispute.

## Protect each person first

The same model pays ₹821 over 5.5 hours versus ₹1,235 over 9.5 hours including travel. Higher gross hourly pay can conceal a ₹414 loss if the longer assignment was genuinely forgone and personal costs match. Ten such cases require ₹4,140 merely for total parity. Compare actual alternatives privately. Preserve V9's stricter net and hourly gains and pay failed attempts. Do not charge workers for technology.

For renewal, compare incremental gains over a common period and baseline. V19 divides operator profit by deliveries and platform profit by successes, inflating the latter per delivery by 13/11 in this example. Use the same dates and denominator. For each feasible subset S, require the sum of its members’ verified gains to cover independently priced alternative value v(S). Exclude unsupported renewals. Never use group averages or positive numerical substitutes for a losing participant.
