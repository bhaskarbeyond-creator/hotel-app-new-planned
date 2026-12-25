> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# What broke when three reviewers challenged Version 2

**Decision · No full build yet.** Three fresh AI reviewers independently examined the previous handover and rechecked the changes. All reported their specific findings addressed in the written design or planning tools. This is not an audit of a running company. The examples below are deliberately constructed counterexamples. They do not estimate how often these events will occur.

## Finance and purchasing

|Failure in Version 2|Correction|Owner's evidence still needed|
|---|---|---|
|Contracted seats treated as billable completions|Charge only approved completions. Keep committed costs on all planned seats.|Matched seat and invoice records.|
|Per-event selling could not be stress tested|Toggle pricing in the calculator and lose an event with sunk costs.|Written cancellation terms and dated costs.|
|One month of savings projected across a year|Cap payback by secured term and include migration and exit.|Cancelable term, signed savings and actual quote.|
|Week-end balance hid earlier insolvency|Order cash by settlement day and test low point.|Dated accounts and reserved funds.|
|Hotel minutes saved by transferring work|Measure all affected roles and incremental costs.|Matched workload and buyer sign-off.|
|Reorders at an unsustainable price|Restart the evidence cohort after repricing.|Independent paid orders at the tested price.|

## Field operations

|Failure|Correction|Proof required|
|---|---|---|
|Unrecorded venue or time change|Individual version approvals|Signed change log or refusal.|
|Two people travelling for one seat|Authority, contact history and notice before substitution|Release timeline and both claims.|
|Unprovable break deduction|Versioned receipts and corrections|Independent calculation and delivery confirmation.|
|Complaint controlled by implicated supervisor|Separate confidential case owner and appeal deadlines|Restricted handoff trail.|
|No test before the manual launch|Thirty signed drills in rehearsal.csv|Named independent witness, no open failures.|
|Unfunded backup and review commitments|Quote the entire duty and follow-up period|Stress cash case including paid standby.|

## Engineering

|Failure|Correction|Proof required|
|---|---|---|
|One request per route, heavy conflicts or duplicates could pass|Exact 18 route/window/mode combinations with duration, counts and conflict rejection|Independent timestamps, raw logs and matching build.|
|Missing worker traffic|Include inbox or B roster polling|Normal and stress traces.|
|Private tool required public app behaviour|Separate B and C registers and demonstrations|Fresh evidence for each stage.|
|Restore could revive revoked access and replay sent messages|Quarantine and replay security decisions before reopening|Interrupted recovery drill and repeat-send checks.|
|Standby guarantee could duplicate or lack a receipt|Use one claim across all terminal outcomes|Race tests and exact amounts.|

## Evidence boundaries

No field records, customer approvals or live server logs were supplied. Arithmetic and synthetic tests can reject inconsistent numbers, but cannot authenticate entered data. Independently reconcile a sample to source documents before any spend. Competitor marketing in chapter 02 is retained from earlier research. Verify local availability, current prices and coverage before relying on it.

## How to use the registers

Store operational records in separately access-controlled systems. Blank CSVs define fields. Never circulate filled copies of this folder or rely on a spreadsheet as a concurrent live database. Use synthetic records until approval. Code people and organizations, keep identity mapping separately, restrict reopening and record corrections as new linked versions. Times use ISO 8601 with zone. Money columns use the units in their headers. Blank is unknown, zero is observed zero.

1. Record one events row per buyer event, including refused events. Use one matched pair ID for each baseline and observed pair. Record manager minutes and buyer costs once only here. Use field-evidence only for external benchmark notes. Never add those counts to trial volume.
2. Number every eligible seat once. Assignments may be many per seat. Standby may start with no seat. Link a substitute to its predecessor and transfer the seat without changing original start. Keep a separate claim for every owed amount. Restrict the worker-level logs.
3. One external transfer has many allocations. Compare sum of lines to verified transfer total before applying. Sum verified lines net of reversals per claim. Platform orders and fees stay separate from worker claims. For analytical cohorts use one event per order line, never count a repeat order twice. Allocate costs once per cost ID, including unsuccessful events.
4. Example test event E1 at 18:00 has ten accepted seats. Nine arrive at 17:55. Person W10 misses start and is released after recorded contact and authorized release. W11 arrives at 18:12 as a replacement for seat ten. With all ten eventually finishing, record E=10, A=10, O=9, C=10 and zero fully staffed starts. Preserve the late original's claim for review and W11's separate standby and work amounts. At ₹135 collected per billed seat and ₹850 actual total variable cost, event contribution is ₹500 before any further claim. Recompute on settlement. W10's dispute cannot generate an eleventh billable seat.
5. Use gates for evidence references, milestones for quote boundaries and test-register for build evidence. Run python verification/check.py from the extracted folder. For hosting enter one provider and build per copy, windows 1, 2 and 3, modes normal and stress, routes board, poll and write. Enter all numeric fields including zeros and escalated 0 or 1. Save raw logs separately. A numeric pass alone never authorizes deployment.

- Use standby.csv even for an unused reserve. Link a separate personal receipt and claim by standby ID. An activation ID can be blank for an unused reserve. Log changes as revisions.
- Include historical and trial rows in seats.csv keyed to events. Record eligibility, acceptance time and first qualified arrival or an explicit observed miss. Missing historical evidence is unknown, never zero or a pass.
- Use one invoice per event. One parent buying commitment may have multiple order lines, each with a distinct order_id and event_id. Record dated partial fee payments, refunds and credits in fee-receipts.csv. Split shared remittances with one source reference and unique line IDs, reconciling the sum against bank evidence. Use positive receipts and negative cash refunds. A credit note reduces the invoice due, not cash already deducted. Reconcile summary amounts in orders.csv to the ledger. Assign actual fee collections to the event's service week, and cash flows to the actual settlement date. Never count an advance as earned before service. Count a repeat only once per fresh parent commitment.

## Minimal use of the templates

Start with one event card and one accountable operator. Do not make workers fill out these registers. They are field specifications and audit exports. Reuse authorized existing supplier records where equivalent and keep secure references instead of duplicate sensitive files. Time the work. If the recordkeeping costs more than the benefit, simplify the service or stop.

- Discovery uses coded field-evidence, workload, quotes and gates. Obtain the cost and cash estimate before committing to a pilot.
- Duty staff maintain events, seats and assignments. Use standby, changes and actions when needed. The payer retains claim and settlement evidence. A restricted independent person handles cases.
- Finance uses orders, fee-receipts, costs and cash. Log opening balance once per scenario, one signed movement per row and bank evidence for actuals. Never mix hypothetical and settled entries. Link receipts to claims and preserve revision history. Superseded totals are not additional pay.
- Developers use milestones, stage-specific tests and hosting trials. File names ending B are for the private register, C for the marketplace. Unknown or missing values block decisions.
