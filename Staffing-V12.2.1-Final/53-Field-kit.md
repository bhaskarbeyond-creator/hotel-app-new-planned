> **V12.2.1 Final** · Supporting field guide. Use chapters 58–63 for current decisions and controls. [Current decision](58-Decision.md)

# Founder field kit · Verify a buyer before paying for a build

Use this pack to collect evidence. All questionnaires, requests and acceptance criteria below are templates. No interviews, quotations, legal opinions, bookings or live tests are represented as complete. Keep sensitive source records in approved restricted storage. Use coded references in the working files.

## 1 · First conversation and written offer

**Opening request**

> We are testing a witnessed start count, a fast alert if seats are empty and a checked closing report for one banquet. Your agency keeps staffing responsibility. Can we walk through one anonymized past event, including who checked it, what changed and what the unresolved issue actually cost? We will quote only after measuring the current alternative.

|Interview|Questions to ask|Evidence to request|
|---|---|---|
|Owner or procurement lead|Who signs an order? Which dates and limits could you commit to? What existing remedy is free? What would make you decline? Would you renew after a clean event?|Written dates, scope, payer, price ceiling, competing quote and reasons for refusal.|
|Banquet manager|When must the count be ready? Who witnesses it? Who replaces a missing server? How will a truthful shortfall be treated?|Example roster with identities removed, start record, response timeline and acceptance criteria.|
|Agency and coordinator|Who pays wages, canceled shifts, travel and reserves? Which invoice really falls if work takes less time? Whose earnings fall?|Matched service bills, named backup, priced coverage, compensation and actual redeployment evidence.|
|Operator|What are the last 90 days of collections, failures, cancellations and corrections? What is the best available local substitute? Which charges apply in a zero-use month?|Coded invoice cohort, competing bill, notice terms, paid minutes and actual failed attempts.|
|Worker and reserve, privately|What shift would you otherwise take? What net pay, travel and waiting are involved? Can you decline, report a correction and obtain evidence without using a phone?|Voluntary response, agreed minimum, cancellation and standby terms, receipt and appeal route.|
|Finance reviewer|Who approves payment? Which amounts are unearned, disputed or already secured? Which collection would happen without us? What independent proof exists?|Settlement references, reversal history, dispute dates, allocation ledger and approval owner.|

Use one row per tested offer in offers.csv. Record declines as well as commitments. Ask the same buyer to compare agreed post-service terms with a protected order of the same total cost. Record how that choice changes volume and collection expense. Never sum mutually exclusive offers. Do not start work based on a verbal expression of interest.

**Pilot order fields**

- Buyer and payer codes, responsible operator, chosen agency, agreed role, dates, location and unique booking IDs.
- Count deadline, escalation deadline, close deadline, accepted evidence and contact for each. If no gap arises, record the witnessed reason escalation was unnecessary.
- All charges, fee cap, tax treatment pending professional sign-off, credit or protection terms, cancellation schedule, credits, reimbursement and dispute dates.
- Scope exclusions, named standby payer, witness duty, backup operator, valid communication channel and exit procedure.
- Customer signature, responsible approver, independent reviewer, effective date and expiry. Keep any separate recovery agreement opt-in.

## 2 · Evidence register and recovery review

For every approval record an evidence ID, role, issuer, affected scope, effective period, controlled location, document version, independent reviewer, decision date, expiry or next review, and reason for hold. Require a fresh review after price, liability, scope or bank-term changes. A link or file fingerprint cannot authenticate the commercial facts inside the document.

|Working record|Responsible person|Check at the source|
|---|---|---|
|offers.csv and comparisons.csv|Sales lead|Signed minimum, best direct offer, distinct dates and related ownership.|
|reports.csv and replay-log.csv|Hotel witness and operator|Three clocks, outcome, escalation, paid time and actual invoice reduction.|
|parity11.csv, standby.csv, claims.csv and receipts.csv|Independent reviewer|Every affected individual, appeal, amount due, clearance and correction trail.|
|platform-costs.csv and v19-cost-crosswalk.csv|Procurement|One priced owner per liability. Match duplicated labels. Confirm minimums, expiry, exit and renewal.|
|capital10.csv and cash.csv|Finance lead|Date, responsible payer, unrestricted funds, outflows, delayed receipts, remaining obligation and cash trough.|
|gates.csv|Founder and reviewer|Signed decision for every applicable stage. Explain exclusions and unresolved items.|

**Copyable recovery review row**

    Claim ID / customer / booking / invoice / baseline cohort / observation cutoff
    Gross cleared receipts / credits / reversals / prior advances / excluded principal
    Expected comparable collections over same horizon / incremental delivery expenses
    Eligible net improvement / allocation to prior claims / agreed split / due date
    Bank evidence / alternative evidence / independent reviewer / dispute / correction link

Freeze the 90-day reference before intervention. Compare similar buyer, season, invoice age, amount, contract and collection method. Use the same follow-up window, including late outcomes. Report losses as well as gains. Exclude amounts already credited in the operator's saved cost. If attribution cannot be established, recognize zero fee. Check each cleared receipt against all prior invoice allocations. Where an invoice is split, total allocations must never exceed the independently attributed net recovery. Credit back reversed fees and reopen affected results.

## 3 · Vendor quotation request

> Please quote a separately cancellable one-property reporting service with a controlled twelve-booking trial. State the scope, all prices in INR, tax inclusion, currency and exchange adjustments, minimum terms, notice period, quotation expiry, service limits and exclusions. Separate one-time work, monthly charges, annual renewals and variable usage. Show costs for zero activity and for 1, 5, 10, 25, 50, 64, 100, 160 and 250 active operator teams. One team is a staffed operator account, not a hotel or worker. Show assumptions about attempts, successful uses, concurrent users and peak duration. Include termination, assisted migration, record export and deletion. Please supply a sample invoice, scope of support and a named escalation contact. This is a request for information only.

Add the relevant appendix to each vendor inquiry.

- **Engineering** — Quote B1 access, B2 event board, B3 attendance and B4 reporting separately. Specify source ownership, tests, documentation, deployment, upgrade work, defect cover and handover. Optional marketplace work needs its own quote.
- **Hosting and maintenance** — Price private environments, database, backups, restores, traffic, processing, monitoring, retry charges, standby coverage, incident response, patches, emergency work, export and closeout.
- **Security and privacy** — Define the authorized test environment, data restrictions, role checks, retention, incident support, remediation and retest deliverables.
- **Payment provider** — Quote authorized merchant and beneficiary models, service fees, settlement timing, failed payments, refunds, disputes, chargebacks, reserve holds and reversals. Ask for a written flow diagram and sandbox evidence.
- **Professional review and insurance** — Price the initial role assessment, sign-off, recurring filings and support, claims handling, limits, exclusions, deductibles and run-off protection.

Normalize all quotes to the same scope and load before comparing. Keep a dated source copy. If a supplier declines a ceiling, use its real price in the model. Resolve missing expenses independently of the sales forecast.

## 4 · Questions for local professional advisers

- **CA or tax adviser** — Who invoices whom for each service, standby, advance, refund and performance fee? What treatment applies to gross versus net presentation, pass-through money, eligibility for tax regimes, withholding, indirect taxes and accrued versus collected fees? Which reserve items affect cash only? Provide a worked invoice, credit note and dated payment calendar.
- **Commercial and labour counsel** — Who controls each worker, engagement, payment, travel and cancellation obligation? What protections, eligibility checks, notices, records and dispute rights apply in the chosen location? How does responsibility change with direct recruitment or replacement guarantees?
- **Privacy and payments counsel** — Who may collect, store, verify, share or delete each record? What permissions and retention limits apply? Can the proposed payment provider handle the exact flow, release, refunds and beneficiary payments? Which functions should remain disabled?
- **Insurance adviser** — What happens when all teams fail on the same day? Who pays before reimbursement? Are wage, privacy, outage and professional claims covered? Confirm cost, waiting periods, exclusions, annual caps and obligations after closing.

Require a written answer, scope, date, next review and decision owner for each applicable item. No generic checklist replaces specific professional advice.

## 5 · Additional fictional drills

These supplement A01–A46. Record the build, input, expected and observed outcome, witness, evidence, defect and retest. They are not marked executed here.

|Drill|Action|Required response|
|---|---|---|
|D01|Retry the same payment after a timeout.|One order and charge. Investigate uncertain status before retrying.|
|D02|Receive a refund update before payment confirmation.|Reconcile against the provider reference. Never restore a reversed balance because an older message arrives.|
|D03|Advance ₹494, earn ₹472, then close the service.|Recognize ₹472, track the ₹22 refund to completion and post zero recovery on the advance.|
|D04|Core system misses one report while local completes all 12.|Hold the Chapter 45 switch. Keep the witnessed manual result and settle claims.|
|D05|Put the only verifier offline during simultaneous gaps.|Use a named independent alternate, capture actual times and freeze further intake if coverage fails.|
|D06|A worker without a phone disputes a missing checkout.|Record witnessed correction, preserve history, pay undisputed compensation and provide appeal access.|
|D07|A recovery is later reversed.|Link the adjustment to the original claim, reverse its fee and recompute both parties' gains.|
|D08|A vendor raises its minimum and notice period after approval.|Expire the affected commercial approval, revise cash exposure and obtain new sign-off.|
|D09|A common outage creates one new platform claim per team.|Use the actual affected count, no double payment and no assumed final-month collections. Hold new commitments if short.|
|D10|The coordinator loses an invoice while gross buyer savings rise.|Fund any shortfall, record lost income once and rerun the operator screen.|

## 6 · Release ladder

1. **Rehearsal** — Use only fictional records. Verify reproducible arithmetic, owner handoff, competing offers and all applicable failure drills.
2. **Authorized historical comparison** — Obtain permission, reconstruct one closed batch and demonstrate incremental value after the cheapest credible alternative.
3. **Controlled order** — Require role and payment sign-offs, accepted quotes, named backups, complete evidence, individually protected claims, one authoritative register and cash available through last settlement. Hold if any required condition is unknown.
4. **Event and close** — The day before, verify terms and roster. Reconfirm four hours ahead. At one hour, escalate unresolved risk. At start and close keep witnessed evidence and dispute channels open. Keep follow-up funded through the later of 30 days after first service or one week past final invoice due, extending through outstanding claims.
5. **Private application decision** — The chapter 13 operating standard requires 12 timely, accurate signed reports. A manual report may meet a service deadline while earning zero technology usage fee. A cancellation still consumes a slot. If it prevents collecting 12 reports, mark the evidence incomplete and require a separately authorized follow-up. Compare two consecutive service weeks of at least two sites and three reports each, positive mature contribution in both and the whole study, actual paid repeat, individual outcomes and downside cash. Do not hide missing outcomes by changing the denominator.
6. **Beyond one property** — Require new purchasing approval, measured B savings, renewal, documented staffing need, willing suppliers, all relevant hosting and release tests, and separately funded support. An isolated hotel application alone cannot demonstrate multi-customer readiness.
