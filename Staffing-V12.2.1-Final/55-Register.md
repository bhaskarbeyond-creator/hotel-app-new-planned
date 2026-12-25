> **V12.2.1 Final** · Supporting field guide. Use chapters 58–63 for current decisions and controls. [Current decision](58-Decision.md)

# Run the controlled rehearsal

Use a fresh private rehearsal directory. Keep real records off demo systems. Retain the original V12 database separately and reconcile any existing commitments before migration. Loading an old database into a fresh register is not supported. Creating extra copies defeats the shared limit.

## One clean installation

Use Python 3.10+ and run commands from the extracted folder. The source uses the standard library. The test runner creates temporary databases automatically. For a separate supervised exercise, run the following once.

    python verification/pilot121.py init

This creates pilot121.sqlite. Initialization refuses an existing register or a pilot12.sqlite in that directory. No data is sent or paid. The old pilot12.py command is disabled. The legacy verify_final_model.py is retained for mathematical regression only. Never use its example enrollment routine as an entry point.

## Prepare a request

Copy forms121 into a new private directory named case-a. Use coded IDs in uppercase, no names or account numbers. The included request is intentionally unfunded. All currency inputs are integer paise. One rupee is 100 paise.

|Field|How to enter it|
|---|---|
|operator, stage, previous, reason|Use a stable operator ID. PLAN uses 0. ACTUAL uses the saved plan revision 1. CORRECTION cites the latest revision and gives a clear reason.|
|events|One row for every booking. outcome is ACCEPT, MANUAL or CANCEL. local is true only if the independent local supplier would have completed a report. Never mark a cancellation locally successful.|
|h, saving|Paid remedies and invoice-backed net savings per accepted report. Fixed workload assumptions remain in chapter 45. If event costs differ, attach event-level alternative calculations and use conservative bounds or hold.|
|local_extra, operator_extra, manual_extra|Additional local advantage, operator expense and manual advantage relative to the standard comparison. Do not double count one payment.|
|exposure|Use signed and active team counts, fixed monthly commitment, per-team cost, per-attempt price, per-adopter cost and total adopters. deliveries, accepted and retries are conservative per-team maximums for wind-down. claims counts distinct unfunded platform remedies across the fleet. additional contains uncovered notice, refund, support, tax or shutdown costs in paise.|
|exit_cash, acquisition_cash|Separate accessible funds. Required exit is the greater of ₹40,000 and the calculated exposure. Acquisition is the greater of ₹19,200 and ₹240 per signed team. Higher actual obligations require separate verified funding.|
|operating_cash, operating_need|Separate unrestricted operating money and the independently checked positive dated requirement. No reuse of worker pay, advances, refunds or exit funds.|
|unpaid, signed_terms, state|A PLAN requires no unpaid protected claim, verified terms and REHEARSAL or independently checked GREEN. These are declared inputs. Do not infer live authorization. AMBER, RED and EXIT block a new plan. Preserve negative actual outcomes.|

A single period uses the V12 service rate, 85% protected receipts, full fixed and relationship expenses, ₹10 switching and the original remedy costs. Revenue from recovery is excluded. The register cannot infer real invoices. Maintain an external actual ledger. The shared service requires 12 or fewer unique bookings in total. The model's full monthly fixed costs typically support just one operator.

## Evidence and approval

Create five separate plain-text evidence summaries in case-a. Use each named subject below, at least 32 meaningful bytes per file. Reference underlying originals in controlled storage.

- funding.txt covers accessible funds, dated deficits and shutdown scenarios.
- costs.txt covers vendor quotes, pricing validity and all added expenses.
- welfare.txt covers paid remedies, individual consent, payroll protection and outstanding claims.
- alternate.txt covers manual and local quotes, buyer benefits and joint alternatives.
- outcomes.txt links every event ID to forecast assumptions or observed records and deadlines.

Run the preview. Correct all missing records before review.

    python verification/pilot121.py preview case-a

Give the reviewer the complete packet. In approval.json the independent reviewer records the displayed sha256 value, reviewer and preparer IDs, reviewed and expires dates in YYYY-MM-DD, and VERIFIED only after reviewing the contents. The checksum detects changes. It cannot authenticate a signer or the truth of a document. Archive the approved packet read-only with the original evidence. Do not use a fictional approval for real work.

    python verification/pilot121.py record case-a
    python verification/pilot121.py history

The first command writes the whole accepted packet summary, hashes, approval metadata and calculation in one transaction. Only the request and evidence fingerprints are inside SQLite, so archive the referenced summaries separately. Replaying identical content returns NO_CHANGE. For ACTUAL create a separate packet with the same complete event ID set and fresh evidence. Record an adverse closeout even after funds fall. HOLD means stop further exposure. Review results in history. To correct the latest observation, use CORRECTION with the current revision number and fresh review. Never remove a cancellation to free a slot.

**Limitations.** No identity provider, bank access, approval authentication, tamper-proof storage, payment processor, live deployment, cross-device locking or automatic customer notification is included. A person with write access to the machine can bypass file controls. Keep one authorized register and test a protected restore. The example cannot replace an audited accounting ledger.
