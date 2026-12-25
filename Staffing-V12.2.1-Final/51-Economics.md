> **V12.2.1 Final** · Supporting field guide. Use chapters 58–63 for current decisions and controls. [Current decision](58-Decision.md)

# Commercial audit · Funding a month with no recoveries

**Decision. Run a bounded, funded rehearsal. Keep recurring cloud commitments on hold.** The pilot demonstrates a workflow for one operator. It cannot demonstrate adoption by 64 teams. Contracts, costs and outcomes remain unverified. No prepayment or optional recovery is assumed to fund a commitment before it is earned.

## Reproduce the economics

Run `python verification/econ121.py` from the handover folder. This independent implementation uses integer paise, one modeled monthly fleet settlement and 25.17% assumed tax rounded up on a positive aggregate surplus, with no modeled tax benefit on losses. This is a scenario convention pending professional review. Chapter 45's display rounds a per-team result before multiplying. This audit rounds actual totals and retains half-rupee differences. For paid orders use each provider statement and invoice's rounding.

The example keeps 80 signed and 64 active teams, 32 adopters, 24 qualifying recoveries, 14 deliveries and 11 accepted reports per team. Gross service fees exclude worker pay. Take 3.68% leakage from fees, charge the full cost of failed attempts and keep the module cost on all 32 adopters. The fixed allowance includes ₹1,706 acquisition recovery on the original 80 contracts, stressed fixed expenses, financing and a separate ₹1,200 incident. Total ₹18,169.71 before allocation. Round up shared cost to each active team, then add ₹75 per team, ₹4 per attempt, ₹0.25 per success and ₹15 per adopter. Cost averages ₹425.16 per active team.

|Incremental cash per qualifying recovery|Fleet billings|Post-tax modeled surplus|Margin|
|---:|---:|---:|---:|
|₹2,000|₹56,608|₹20,439.50|36.11%|
|₹1,500|₹50,008|₹15,682.46|31.36%|
|₹1,000|₹43,408|₹10,925.43|25.17%|
|₹500|₹36,808|₹6,168.40|16.76%|
|₹0|₹30,208|₹1,411.36|4.67%|

Eliminating all leakage while recovery drops to zero produces **7.43%** at unchanged costs. A refundable advance changes liquidity. Count it against the invoice once, keep it available for refund, and exclude prepaid principal, ordinary collections, rescheduled payments and already claimed savings from recovery. Underwrite gain-share at zero. Reverse the associated share when the original recovery reverses. Obtain evidence of offsetting net value for every affected supplier.

## Minimum paying recoveries out of 32 adopters

Hold each successful recovery at ₹2,000. The platform receives ₹1,100 and the operator keeps ₹900. Counts are whole teams. The blanket 35.5% conversion condition needs 23 out of 64 even when a margin threshold is reached earlier.

|Monthly scenario|Break even|15%|20%|25%|30%|35%|40%|
|---|---:|---:|---:|---:|---:|---:|---:|
|Base|0|5|9|12|17|23|31|
|Elevated|7|16|20|25|31|—|—|
|Severe|15|26|31|—|—|—|—|

A dash means even all 32 recoveries miss the target. Elevated uses ₹15,000 base, ₹1,800 incident, ₹85/team, ₹7/attempt and ₹30/adopter. Severe uses ₹18,000, ₹2,300, ₹99, ₹10 and ₹40 respectively. With 24 paying recoveries at equal value in the base case, the 30% and 35% boundaries require ₹1,377.57 and ₹1,871.97 respectively per success. Unequal recoveries require actual totals.

## A workable procurement rule

Use the weakest contracted state for each deal and calculate all costs including paid standby, failed attempts, support, payment charges, acquisition, refunds and shutdown coverage. For one settlement with gross fee R and costs C in paise, compute net receipts as floor(9632R / 10000). Deduct C and charge the modeled tax on positive surplus. Require the resulting amount to meet the chosen fraction of gross fees. Test exact prices because paise rounding can change the boundary.

- At ₹472 core revenue the all-in cost ceilings for 30% and 35% post-tax are ₹265.40 and ₹233.86. At ₹425.16 cost, the first qualifying single-invoice gross prices are ₹756.15 and ₹858.11. The operator cannot absorb that gap. In the matched twelve-delivery example, only ₹3 extra fits before violating the ₹10 local advantage. A stronger local service can beat the platform by ₹157.
- A separate customer could buy independently useful administration. **Illustrative bid constraint only.** With ₹50 additional cost, ₹472 earned core, zero recovery and separate settlement of each charge, the first qualifying extra fee for 30% is ₹373.06. A buyer keeping 20% of independently verified incremental value must receive at least ₹466.33 of new value. At eight accepted results the minimum fee rises to ₹496.08. If earned core can be zero the minimum becomes ₹845.06 before requiring any buyer benefit. Recompute for actual signed customers. Do not attribute such fees to all teams, charge twice for related tasks or rely on optional uptake.
- Keep every V12 operator comparison independent of Tier 2. If only 48 teams remain after enrollment checks and half adopt but none recover, unchanged commitments produce a monthly loss of ₹3,127.67. At zero active teams the modeled monthly economic burden is ₹18,169.71 and margin is undefined. Use actual notice dates for cash needs, replacing the acquisition allowance with actual cash payments once.

**Acceptance evidence.** Verify the buyer's best direct alternative, signed payment and cancellation terms, actual vendor caps, cash coverage and before/after supplier income. Aggregate only eligible accounts. Until then, keep fixed hosting off, budget the offline pilot as an explicitly capped learning expense, and reserve any new service for a separately priced and approved test.
