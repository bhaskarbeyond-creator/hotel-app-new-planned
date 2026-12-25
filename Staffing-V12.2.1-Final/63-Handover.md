# One product, one build queue

Open **Practice.html** for a five-role walkthrough. Use the field kit in chapter 53 for interviews and chapter 55 for the single-device register. The report is the first product. The demo, register and PostgreSQL tests are independent tools. They do not share balances or write to each other.

## Where each decision belongs

|Question|Controlling file|What to do with earlier material|
|---|---|---|
|Can we start building?|58-Decision.md and build-queue.csv|The prior sprint plan is for estimating only. Review dependencies before scheduling.|
|What should engineering implement?|59-Architecture.md, design/openapi.json and design/001.sql|Use the restricted seven-operation contract. The V12.2 React source in reference/v122/14-PRODUCTION-SOURCE is design history. Do not enable its release generator.|
|Can an operator benefit?|60-Commercial.md, finance/model.py, chapter 55|Compare manual and best local outcomes. Finance scenarios screen alternatives. The SQLite exercise tests records and capacity. Neither approves live work.|
|Who can release the pilot?|61-Operations.md and operations/gates.csv|The detailed root gates.csv supplies evidence. Both levels must agree. Unknown or conflicting evidence means hold.|
|Where are the costs?|costs.csv records event spending. overhead.csv captures uncovered monthly expenditure. platform-costs.csv and v19-cost-crosswalk.csv support quotations.|Deduct each expense once. Add uncovered overhead to the fleet model in paise. Do not split setup cash into recurring sales.|
|What is tested?|62-Verification.md and evidence/final.txt|The 46 rehearsal rows, 10 new-drills rows and 10 operations drills require witnesses. Legacy software results cannot mark them passed.|

## Product boundaries

|Role|First supported workflow to build|Deferred or prohibited|
|---|---|---|
|Hotel|Request a shift, see shortages, accept or return one report|No automatic acceptance or deduction|
|Operator|Reconcile attendance, issue a versioned report and export|No unverified recovery fee|
|Agency and worker|Agency handles assignments and pay. Offer assisted confirmation and correction.|No worker software fees, forced smartphone or marketplace dispatch|
|Admin|Review delegation, overrides, support and incident history|No unrestricted cross-site access|
|Finance|Match approved service, receipts, adjustments and refunds|No live collection, payroll or pooled wallet|

## Engineering sequence

Use build-queue.csv as the current issue list. Start with E01 and run C01 in parallel. Add a report domain after the trial contracts. Each report carries a tenant, booking, version, predecessor, period, author, independent reviewer, decision time and evidence references. Reject a stale revision, mismatched property or self-approval. One final accepted version contributes at most one use. Corrections after close require a linked adjustment and independent review. Preserve original pay and dispute evidence.

Restore a test backup before expanding access. Prove that two devices submitting the same report produce one use. Replaying a request with altered content must fail. The original dashboard, historical SQL and V12.1 HTML calculators cannot authorize a live job.

## Completeness

source-map.csv maps each earlier file to its location and records the original digest. Integrated files have updated headings, links, checks or release instructions. The two nested ZIP containers were removed after their contents were incorporated. SHA256SUMS.txt covers the final distribution except itself. Keep a clean extraction for verification and enter fictional exercise results in separate working copies.
