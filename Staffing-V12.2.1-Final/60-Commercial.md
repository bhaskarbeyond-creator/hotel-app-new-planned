# Commercial review • V12.2.1

**Accept for scenario testing. Hold recurring commitments, live invoices and customer funds.** Run `python -B finance/model.py` and `python -B finance/test_finance.py` from the release root. Seven tests include exhaustive split checks across 10,001 amounts. All inputs are hypothetical. This standalone reference supersedes the V12.2 calculator and its UI for decisions. It neither writes invoices nor releases bookings.

## What broke

|Finding in uploaded V12.2|Correction and consequence|
|---|---|
|14 CommercialView defaults to 25 accounts, 18 reports, ₹8,000 fixed and ₹240 per account. Section 18 floors zero accounts up to one, treats percentages as fractional sales, and excludes settlement drag.|Restore the V12.1 reference below. Count teams and property contracts separately. Zero active means zero billings and ₹18,169.71 monthly modeled cost on existing commitments.|
|The optimizer sums chosen options. It never searches alternatives. It calls ₹750/month of a ₹9,000 one-off setup recurring, can count duplicate rows, and returns a zero gap for an infeasible denominator.|Exclude setup and gain-share from recurring coverage. Search whole quantities of A and B only. Return no solution inside a failed cap. Track setup acceptance, direct labour, repayment exposure and cash separately.|
|Operator check accepts any positive standalone profit. It drops both alternatives and the ₹1,000 hurdle. A caller can declare reserve funded.|Restore each comparison and recompute run-off independently. Require separate dated balance evidence. No boolean supplies that evidence.|
|Fractional usage rounds down. Negative recovery expenses inflate payouts. Verification flags alone cannot prove attribution.|Reject decimals, booleans and negative inputs. No recognized share by default. Keep live Tier 2 disabled pending evidence and persistent clawback handling.|
|Tax switches and payment thresholds are presented as generally sufficient.|No tax invoices or provider qualification decisions here. Obtain written entity-specific advice on classification, place, taxable base, deductions, credits and actual settlement fees. Do not count recoverable withholding twice.|

## Economic test

For each month use integer paise. R is gross earned fees net of pass-through taxes, before settlement deductions. Compute P = floor(0.9632 R) − C. Residual equals P − ceil(0.2517 max(P,0)). Require residual × 100 ≥ target × R with R positive. No loss credit. Aggregate rounding and tax rates are modeling assumptions. Compare real statements invoice by invoice. C includes allowances for risk and acquisition, so this tests economic coverage, separate from statutory profit and actual cash timing.

Base is 80 signed, 64 active, 32 enabled, 14 attempts, 11 accepted per team. ₹11,500 fixed plus ₹1,706 acquisition recovery (₹240 per signed team financed at 1% monthly over 12 months), multiplied by 1.285, plus ₹1,200 incident allowance. Round shared cost up per team. Add ₹75/team, ₹4/attempt including retries, ₹0.25/acceptance and ₹15/enabled. Use actual committed costs through notice even after churn. All figures in INR.

|Case|Gross|Cost before drag|Residual|Margin|
|---|---:|---:|---:|---:|
|Zero recovery|30,208|27,210.24|1,411.36|4.67%|
|24 independently successful recoveries of 2,000|56,608|27,210.24|20,439.50|36.11%|
|Zero recovery and 2,000 omitted overhead|30,208|29,210.24|−113.90|−0.38%|
|48 retained, 24 enabled, zero recovery|22,656|24,949.92|−3,127.67|−13.81%|
|Base plus one A and one B|33,906|28,498.21|3,112.95|9.18%|
|One team with one A and B, 12 deliveries, 11 accepts, one signed, no recovery module, full fixed stack|4,170|17,419.49|−13,402.95|−321.41%|

The last row explains why the first experiment should be offline with a separately approved learning budget. At zero recovery even removing all settlement drag yields only 7.43% in the base. ₹1,886.10 of extra fleet cost absorbs all pre-tax headroom. Price monitoring, backup restores, support/on-call time, verification labour, incident work, egress, failed deliveries, disputes, insurance, financing, tools and maintenance. Map each to one existing allowance or add the uncovered balance to `extra`. Unknown costs block commitment. Prepayment reduces collection risk but refundable principal never funds margin.

## Least extra billing subject to the stated price menu

Admin A costs ₹870 plus ₹49.98 refund provision on ₹2,499. Export B costs ₹350 plus ₹17.99 on ₹1,199. Both include support, infrastructure and acquisition allowances. These are V12.2 test prices. Enumerate every integer pair from zero to the stated caps, keep only pairs meeting the target in every specified state, then minimize 2499A + 1199B. This is exact for this menu. Caps are assumed availability, never an adoption forecast.

|States and cap per service|30% minimum|35% minimum|
|---|---|---|
|64-team base, one paying property|No pair|No pair|
|Base, up to 64 paid properties|34 B, ₹40,766|55 B, ₹65,945|
|Base, A alone capped at 64|22 A, ₹54,978|39 A, ₹97,461|
|Base and joint stress, up to 48 properties|26 A plus 48 B, ₹122,526|No pair|

Joint stress retains 48 teams, 24 enabled, 8 accepts, 14 deliveries plus 2 retries per team, ₹15,000 fixed, ₹1,800 incidents, ₹85/team, ₹7/attempt, ₹30/enabled and ₹3,000 extra. Joint counts require the same paid quantities surviving both states. Reduce the search cap to the weakest signed commitments. A and B on one property require distinct value evidence. No sales evidence means cap zero.

**First experiment.** Offer a sample export to one hotel already doing duplicate entry. Compare against its best current export, measure incremental avoided paid work net of onboarding and error costs, and test a conditional purchase at ₹1,199. If the hotel must keep at least 20% of incremental value, require ₹1,498.75 of proven benefit per month before any additional noncreditable tax. A needs ₹3,123.75. Recalculate on the buyer's full payable amount. No duplicate billing for included reports, no simultaneous gain-share on the same benefit. If evidence fails, retain offline service and reduce the quoted cost base. Do not increase worker deductions. One successful hotel establishes a workflow, never 34 customers.

## Operator and cash controls

For the 12-booking batch, cancellations consume slots. Manual earns ₹915 per delivery less ₹9,600 and ₹500/cancellation. Both reporting alternatives incur ₹906.62 plus ₹401.70 per remedy. Savings are ₹215 per respective acceptance. Local charges ₹45 per acceptance. Tier 1 charges min(230 + 22u, max(0,45u − 11)) plus ₹10 switching when used. Include each alternative's extra advantage. Require Tier 1 above ₹1,000, at least ₹100 over manual and ₹10 over best local with at most two remedies. Use no recovery share. With 12 delivered, 11 matched accepts and two remedies, Tier 1 earns ₹1,552.98 against ₹1,380 and ₹1,539.98. ₹3.01 extra fails. If local accepts all 12 it wins by ₹157. A cancellation leaving 11 delivered and accepted drops Tier 1 to ₹137.98. Recheck actuals and halt expansion on failure. Never withhold earned wages.

`reserve()` returns raw run-off, required exit cash and separate acquisition cash. It includes 125% of fixed cost, a full variable month, retry attempts, incident blocks, legal/filing and export costs and the largest of two remedies, one per 32 rounded up, or entered exposure. Enter excess commitments and longer notice in additional. With two claims ₹37,118.40 becomes ₹40,000 after the floor. One unpaid remedy per active team requires ₹62,023.80. Test common outages and multiple claims before selecting exposure. Add separate acquisition ₹19,200, operating runway, gross unearned advances, refunds, disputes and wage obligations without reusing funds or double-counting. No final receipts assumed. At closure preserve existing liabilities until settled even if active count reaches zero.

For gain-share, lock a 90-day comparator and remove ordinary receipts, prepayments, timing effects and reversals. Deduct incremental expenses, linked shortfalls and prior recognized basis once. Require independent bank and invoice reconciliation, unique evidence keys and operator approval. Floor the platform share at 55% of eligible paise, remainder to operator. For reversals credit the original share attributable to the reversal and reopen the reconciliation. The scenario function assumes audited inputs and cannot enforce persistent uniqueness.

## Build-cost reconciliation

Using section 24 estimates, year one equals (build + security review + 12 × monthly tools and infrastructure) × (1 + contingency). In ₹ lakh the corrected bounds are 11.592–17.904 for one senior, 14.28–23.28 for two developers, 24.495–43.815 for an agency, 10.50–16.55 for AI-assisted solo assuming ₹12,000 tools every month, and 5.525–10.55 for founder-led excluding founder time. These are unquoted planning ranges. Separate capital funding from recurring coverage and reconcile overlapping infrastructure costs once.
