# AtithiOps • Staffing V12.2.1
## Founder decision | 26 December 2026

**Start engineering now. Limit spending to a reporting workflow and a measured customer experiment.** The fastest useful product is a dated, signed banquet attendance report with correction history and an export the hotel already knows how to reconcile. The hotel requests it, the agency confirms attendance, the operator submits it and an independent hotel approver signs it. Finance reconciles the accepted version. Keep payroll and dispatch with the existing agency.

The new files in this release control. The full chapter sequence, original research, source and updated controls are unpacked here. The original V12.2 files under reference/v122 are for comparison only. Supersede their go-live labels, browser billing, forecasts, launch dates and legal assumptions. The uploaded V12.2 acknowledged a single agent using three perspectives. Three separate AI reviewers examined this release and rechecked the revisions. No professional certification or real customer commitment follows from their agreement.

|Review|Accepted after correction|Still required for live use|
|---|---|---|
|Systems|Restricted PostgreSQL trial, defensive checks and offline demo|Real service, identity, role delegation, report acceptance, replay semantics, restore and independent security testing|
|Financial|Scenario arithmetic, buyer screen, operator alternatives and run-off calculations|Dated quotes, bank balances, measured labour, paid demand and sustained renewals|
|Operations|Fictional walkthrough after isolation check G01|Signed responsibilities, accessible disputes, funded remedies, witnessed outcomes and eligibility at each event|

## What could kill the business

1. **One hotel cannot pay for a fleet by assumption.** Even 64 teams with one property buying both add-ons reach only 9.18% modeled margin at zero recovery. One team buying both under the full fixed stack loses ₹13,402.95 monthly. Assign each service to an actual buyer. Never multiply hotel purchases by roster size.
2. **Revenue rises when customers suffer losses.** Better prepayment can eliminate most recoveries. Budget Tier 2 at zero. The 36.11% case requires 24 recoveries of ₹2,000 each. Gross payment receipts alone prove no incremental gain. Disable all claims until independent attribution and reversals work.
3. **There is almost no pricing room on core.** In the matched example the operator gains ₹13 over local. The promised minimum is ₹10. Just ₹3.01 of uncounted work breaks it. If the rival accepts one more report it leads by ₹157. Test the best available alternative before each offer. Keep manual service available without penalty.
4. **A small bill can wipe out the month.** ₹1,886.10 is the entire extra cost room before loss at 64 teams without recovery. Maintenance and founder time are real costs. Require a line owner, actual quote and allocation for every entry in overhead.csv. Check overnight cover and failure costs using observed hours. Do not double-charge costs already included in the base.
5. **An advance creates an obligation.** Simulate only own-service payments. A ₹100 advance less a ₹40 refund leaves ₹60 unearned. Recognize only independently accepted work. Fund refunds separately from operating cash. Default refund percentages in V12.2 are withdrawn. A hotel advance cannot make up a structural margin gap.
6. **An outage can affect everyone at once.** The reference 64-team one-claim-each case needs ₹62,023.80 exit funds plus ₹19,200 acquisition cash, or ₹81,223.80 before operating cash and other independent liabilities. Treat this as one stress, never a universal cap. Even the ₹40,000 exit floor is unverified. Keep wages, refunds, disputed funds and working capital separate.
7. **The old software rewarded the wrong event.** A fixed 14 plus worker shifts could inflate usage. A verbal claim could be accepted. V12.2.1 counts one final report per booking in a fictional run and offers no recovery approval. Production must preserve versions and evidence of acceptance, even through an outage.
8. **A passing demo can conceal missing controls.** The uploaded V12.2 zip lacked the referenced prior baseline, dependency lock and npm test command. Its ledger could ignore changed payloads on reused keys. One tenant policy and a role switch cannot establish access rights. See 59-Architecture.md. The revised screens and SQL are separate. A user can reset the demo. It has no authority to admit any order.
9. **The pilot cannot establish reliability or a conversion rate.** Even 12 successes in 12 independent identical trials give a one-sided 95% exact lower bound of only 0.05^(1/12) ≈ 77.9%. Shared staff, venues and outages weaken independence. A cancellation consumes capacity. Never replace missing results with extra bookings inside this run.

## Workable offer and stop rule

Keep reporting optional. First test a single buyer-funded reconciliation export with a named purchaser and a demonstrated reduction in paid rework. Time the existing process, run a parallel fictional file, check exceptions line by line, and record the net value after buyer effort. Compare with the cheaper alternative. Get a written ceiling and retained buyer benefit. The monthly ₹1,199 export and ₹2,499 admin offers are experiments. Avoid charging twice for the same outcome. Exclude onboarding advances and one-off work from recurring revenue.

If the buyer wants only a one-time cleanup, price that separate scope on fully loaded cost. For ₹3,150 all-in cost, 5% drag and the assumed 25.17% tax, ₹5,000 leaves ₹1,197.28 or 23.95%. Whole-rupee minimum quotes are ₹5,737 at 30% and ₹6,532 at 35%. Use finance/quote.py. If the buyer's evidenced ceiling or retained benefit fails, remove optional work and remeasure cost or keep the exercise founder-funded within an agreed loss budget. No live quote is authorized. One project cannot justify subscriptions.

## Engineering and commercial work in parallel

|Order|Engineer deliverable and acceptance test|Commercial or operating evidence|
|---|---|---|
|0 · now|Reproduce 62-Verification.md. Create private CI, use fake records, pin dependencies and prohibit external sends.|Name one property, operator and agency. Establish who owns wages and collect cost quotes.|
|1 · first product slice|Build the private server. Authenticate expiring sessions, scope every read/write to actor and site. Implement the seven trial contracts, transaction retries and immutable request results. Prove revoked and wrong-site sessions cannot act.|Measure manual and local alternatives using identical order scope. Record buyer time and operator costs separately.|
|2 · first usable report|Add report draft, submit, accept, reject and supersede endpoints. Require one current version per booking, dated evidence, independent approval and one billable use per period. Test two devices, reconnect, duplicate submission, correction after close and accessible offline fallback.|Have agency and hotel reconcile the synthetic output. Record worker pay, travel, waiting, disputes and who funds exceptions.|
|3 · private test|Wire role-specific screens. Reconcile mock advance, partial refund, dispute, reversal and export. Restore a backup, revoke access and rerun outage drills. No live provider credentials.|Complete G02 if using history and G03–G09 before any real order. Review data, insurance, labour, invoice, tax and cancellation agreements with qualified advisers.|
|4 · separate decisions|Require a written real-order decision. Close every authorized order via G10. G11 and G12 are separate releases.|Measure repeat paid demand, cost coverage without recoveries and downside funding. The one-site run cannot satisfy the multi-site release criteria.|

For provider screening, the [Razorpay Route FAQ](https://razorpay.com/docs/payments/route/faqs) lists turnover and payer-payee transparency and refers to specific financial years. V12.2 used a domestic threshold alone and accepted equality. Reconfirm current provider requirements in writing. Keep all real routes off. The archived tax and privacy labels are unverified for this business.

Read 60-Commercial.md for equations, 61-Operations.md for responsibilities, and 59-Architecture.md for technical failure modes. Use operations/gates.csv as an evidence register. All live decisions remain on hold.
