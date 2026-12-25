> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Staffing V12 Final · The 12-booking pilot

**Decision • Run the offline rehearsal. Hold live enrollment until the funding, cost and participant records are signed.** This chapter governs the recurring staffing pilot. Chapter 41 remains an optional separate project quote. Never use project income to make staffing look profitable. Chapters 46–48 contain the three independent reviews. Earlier controls remain in force.

## One shared limit

Use one central register for all operators. The twelve slots count distinct bookings, including cancellations. No reuse after cancellation. Every booking has exactly one final outcome. A retry cannot add a report or a fee. For a complete plan or closing record, accepted plus manual equals delivered, and delivered plus canceled equals allocated. Across the register the sum of allocations cannot exceed twelve. Do not infer deliveries from the accepted count. Keep a separate ledger for costs from outside the pilot.

## Corrected operator economics

Assume the pilot falls in one monthly accounting period and bears that entire period's fixed costs. Short or overlapping trials require actual dated expenses. The following illustration holds two remedies, ₹215 net cash saved per accepted result, ₹10 switching and 85% protected receipts constant. The two remedies are paid work corrections, separate from canceled events.

|Events and competing offer|Manual|Local|Tier 1|Decision|
|---|---:|---:|---:|---|
|12 delivered, 11 accepted by both|₹1,380|₹1,539.98|₹1,552.98|Financial screen passes|
|Same events, local accepts all 12|₹1,380|₹1,709.98|₹1,552.98|Hold, local wins by ₹157|
|11 delivered, one cancellation, 11 accepted by both|−₹35|₹124.98|₹137.98|Hold, insufficient absolute profit|
|14 delivered, 11 accepted, two cancellations|₹2,210|₹2,369.98|₹2,382.98|Separate monthly example only|

The earlier ₹552.98 illustration included ₹1,000 for two cancellations in addition to twelve deliveries. Such a book requires fourteen slots. Record external obligations once as actual expenses. No forecast may replace observed outcomes.

### Locked pricing and admission

- Manual result M = ₹915 × deliveries − ₹9,600 − ₹500 × cancellations. The ₹915 is ₹2,300 × 85% minus ₹1,040. Confirm the service, costs, protection and relationship overhead before relying on this scenario.
- Shared workflow burden Q = ₹906.62 + ₹401.70 × remedies. Net avoided cash B must be backed by paid invoices and supplier welfare. Use zero for salaried minutes that release no cash. The coordination budget caps B at ₹350.
- Tier 1 charges zero when unused. Otherwise the bill is the lower of ₹230 + ₹22 per accepted result and ₹45 per accepted result less ₹11. For U successes the operator earns M + BU − Q − fee − ₹10 switching if used, less all additional costs.
- Local earns M + (B − ₹45) × local successes − Q plus any further evidenced local advantage. Include avoided setup and corrections. Use a conservative local count when uncertain. A higher executable manual or direct alternative must be independently screened. Hold unmatched comparisons.
- **I restored the stronger V11 thresholds** for this pilot. Require profit strictly above ₹1,000, at least ₹100 above manual and ₹10 above local, with at most two remedies. A successful monthly comparison alone never authorizes entry. Tier 2 contributes zero to admission. A failed case stays with the best funded alternative. The default full monthly fixed costs make this effectively a one-operator pilot.
- Tier 2 pays the platform 55% and leaves 45% of independently verified incremental net recovery with the operator. Lock a 90-day baseline, remove timing and seasonal differences, require bank-cleared evidence by invoice, exclude duplicate or displaced income and obtain neutral review. Disputed, projected or failed recoveries earn zero. Leave workers' and suppliers' legitimate income intact.

## The platform has a different test

The modeled 36.11% post-tax margin assumes **64 active teams, 24 qualifying recoveries of ₹2,000 and ₹425.16 monthly cost per team**, with 3.68% drag and an assumed 25.17% tax on positive modeled earnings. These inputs are hypothetical. At the same costs with zero qualifying recoveries, margin falls to 4.67%. This is contingent income. Do not commit fixed expenses against a forecast. A twelve-booking pilot measures process and invoice changes. It cannot validate a 64-team profit margin.

Keep monthly platform status separate from individual admission. EXIT overrides RED, AMBER and GREEN. A loss, an unpaid protected claim or inadequate reserve triggers EXIT. RED freezes cloud exposure, AMBER freezes expansion, GREEN meets the modeled 30% floor. Use 35% as a planning target. At 64 active teams a 35.5% conversion threshold requires at least 23 paying teams. Recompute after excluding ineligible operators. Do not use a projected GREEN to authorize a live order.

Before live work obtain written 30-day exit terms. The base cost case uses ₹11,500 fixed monthly, ₹4 per attempt, ₹75 per team, ₹15 per module adopter and ₹1,200 incident allowance. Reprice real quotes and check every maintenance, support, finance, refund and exit obligation. Require the higher of ₹40,000 and the actual gross shutdown exposure, plus ₹19,200 separately for modeled acquisition and independently funded operating and wage cash. The base reserve estimate of ₹37,118.40 includes only two fleet remedies. One unpaid platform liability per active team raises the stress requirement to ₹62,023.80. Do not count operator-funded remedies again. Document the loss budget for the pilot itself. This reserve policy does not imply one customer should fund a fleet.

## Implementation and closeout

1. Extract once into a controlled directory. Run the historical fictional drills and the new tests using Python 3.10 or later. The HTML calculator is an offline preview. It does not persist or authorize reservations.
2. For a plan, complete one row in pilot12.csv. Use coded operator ID, remedy count h, savings per success and monthly incremental local advantage and operator costs in integer paise. Enter independently reviewed cash balances in paise and references to operating funding, vendor terms, individual welfare and authorization. The script checks numbers and presence of references. A reviewer must verify documents, exposure and actual funding.
3. In outcomes12.csv use one unique coded event per booking. Enter the conservative projected outcome ACCEPT, MANUAL or CANCEL, a 1 or 0 for whether local succeeds, and an evidence reference. A canceled event requires 0. No real personal data. Test all required downside cases before locking.
4. Run `python verification/pilot12.py plan`. One SQLite transaction reserves all IDs together or rolls back. Keep the same pilot12.sqlite file for the whole pilot. Do not distribute writable copies, delete it or reset it to bypass the limit. Archive the approved inputs separately. Empty templates correctly return HOLD.
5. At close replace projections with actual evidence in the working CSVs. Run `python verification/pilot12.py actual`. The same operator and complete event set are mandatory. The result uses actual counts with modeled unit costs. Reconcile against paid invoices and dated cash separately in costs.csv and capital10.csv. Keep actual records and honor all owed claims even after a HOLD. No automatic billing or production deployment.
6. Run `python verification/verify_final_model.py` for the monthly regression suite, shared limit checks, database persistence, invalid inputs and exhaustive pilot comparisons. No network required. A real multi-site deployment still requires centralized access control, operational testing and evidence sign-off.
