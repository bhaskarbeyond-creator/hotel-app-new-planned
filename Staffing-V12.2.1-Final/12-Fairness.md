> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Audit 3 · Who can lose even if every invoice is paid?

**Verdict · Block live commitments until individual downside and settlement can be reconstructed.** The manual phase needs the same economic protections as a future app. All figures here are invented stress tests. The safeguards below supplement chapters 01, 04 and 06 and govern any conflict with their forms.

## A paid worker can still subsidize the service

A server's alternative pays ₹900 for six hours with one hour of round-trip travel and ₹60 expense. That yields ₹840 net or ₹120 per committed hour. The trial pays the same ₹900 on time but adds 90 minutes of mandatory waiting and raises travel expense to ₹150. Net falls to ₹750 and the hourly figure to ₹88.24, a **26.47% loss**. Restoring just the cash difference of ₹90 leaves a time loss. Matching both floors requires ₹1,170 gross, a ₹270 increase. For ten similarly affected people this adds ₹2,700 to someone's budget. If charged to the operator, that exceeds the full ₹2,400 illustrative event fee before other costs.

For each worker and each comparable outcome define B as net alternative pay, T as alternative minutes, G as proposed guaranteed receipts before the top-up, K as personal costs, and M as all committed minutes. Count travel both ways, required waiting, mandatory admin, duty and restricted standby using the union of time intervals. Include reimbursements once. For B ≥ 0 and T,M > 0, in integer paise use

    top-up = max(0, B − (G − K), ceil(B × M / T) − (G − K))

Use the stronger of these floors and approved compensation protections. Compare the actual opportunity forgone for the same booking decision. A reserve who had to refuse a regular shift may lose that full alternative even if released early. Without a comparable alternative, obtain a privately agreed minimum net amount and hourly floor before booking, report comparative gain as unknown and make no improvement claim. Never demand proof of a competing employer or use private minima to bid down published common rates. A worker can decline without losing future eligibility.

- **Before commitment** price normal duty, maximum permitted extension, unused standby, activation, travel then cancellation and early release separately. Use plausible upper costs and time bounds agreed in advance. If either is unbounded, arrange direct transport or change scope. Fund the highest feasible joint exposure inclusive of correlated disruption. Activated work retains the standby guarantee. Check the combined time and cash once while preserving both claims.
- **At close** rerun with realized costs and time, append funded shortfalls as claims and issue receipts. Retain the recorded pre-remedy loss. Require zero unremedied shortfalls, report worst and median changes by role and include people who stopped returning. Private callbacks must bypass suppliers and supervisors. A missing response proves nothing.
- **Each supplier** signs off on incremental receipts plus documented avoided expense minus extra dispatch, cancellation, reserve, financing, lost margin and review costs. Compare against the same dates and capacity. A supplier receiving ₹300 for three additional dispatcher hours at ₹150 per hour loses ₹150. Cover the gap or decline. Track each supplier separately. Charge the funding party exactly once for each remedy. Recheck buyer value, operator viability and cash after remedy. A positive sum cannot override an individual loss. Zero gain establishes only parity.

Use restricted participation.csv for these comparisons. Record one coded row per subject and scenario, including realized outcomes. Use common event and cohort keys, record worker G before remedy and incremental supplier receipts before remedy. Supplier benchmark is zero incremental profit and minutes fields can be blank for suppliers. Put alternative evidence or privately agreed floor references in baseline_ref. Distinguish promised from cleared top-ups through linked claims. Store identity mappings and private responses separately. Never export personal alternatives to buyers. Require explicit protection review for safety, free choice and return transport even if the formula passes.

## A perfect payment score can be manufactured

Suppose ten workers are owed ₹900 each. A supervisor challenges ₹300 per person just before payroll. Paying ₹6,000 then gives 100% on the reduced denominator while only 66.67% of originally expected earnings cleared. Preserve the original schedule and amounts, every disputed part and its age. Report punctual undisputed cash, punctual cash against original expected amounts capped per claim, disputed share, count of people affected, oldest pending case, reversals and upheld corrections. A documented legitimate correction can explain a gap. Never delete the original observation. Flag any challenge that reduces a previously approved amount for independent review. Prevent interested parties from changing the denominator. Block graduation until every material pay challenge has a documented independent outcome and all confirmed balances have cleared. Preserve original lateness after correction. Escalate safety concerns immediately.

## A corrected receipt is not another debt

Use postings.csv as the append-only movement journal under restricted finance access. Claims and receipts are versioned snapshots. Their rows are never summed across revisions. Use one stable claim ID with unique revision numbers, explicit assignment or standby type and immutable payer, payee, organization and currency. Link adjustments to receipt and decision evidence. Store effective and recording times separately with offsets and preserve original deadlines. A new deadline for genuinely new work requires its own claim.

|Movement|Effect and control|
|---|---|
|DUE or ADJUST|Add the signed amount to the approved obligation. Positive opening once, later differences only. Disputed pending amounts remain visible outside approved totals.|
|PAID|Add only independently verified positive cash to paid total. Bind to one allocation, immutable evidence version, matching transfer and cleared time.|
|REVERSE|Subtract cash with a negative delta linked to its original PAID row. Require fresh, unique reversal evidence. A partial reversal requires its own row.|
|Balance|Approved sum minus net paid. Positive means outstanding, negative means a review case. Never automatically claw back or offset other work.|

A ₹600 payment followed by distinct ₹400 and ₹300 reversal requests exceeds the original by ₹100 despite unique references. Under a single lock, verify that cumulative absolute reversals including this one cannot exceed the original allocation. The second request must go to review. For a ₹900 debt paid ₹600 plus ₹300, reversing ₹400 reopens exactly ₹400. A replay changes nothing. A subsequent downward correction of ₹500 leaves a ₹100 excess payment for independent resolution, never a deduction from another shift.

For A use a single authorized writer, numbered rows, independent reconciliation against payer records and a dated read-only copy each day. A CSV cannot enforce access, uniqueness or concurrent writes. Reconcile every claim to the latest approved receipt, every transfer to its exact allocation sum, and every paid movement to one verified allocation. Match reversal evidence separately. Check true person separation from the signed role register. Unmatched or duplicate rows block sign-off. Preserve urgent payments and evidence during review. For B/C enforce these checks transactionally and rerun the numerical cases above, including two concurrent reversals. Keep the existing rehearsal and independent witnesses.
