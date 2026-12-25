> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Reliability audit · How a good service can fail its own test

**The 29-event number answers the wrong planning question.** It is the smallest perfect run that clears one confidence hurdle. It says little about the chance of recognizing a genuinely good service. All figures below are conditional calculations, with no field results implied.

## Separate the product from the outcome

Suppose the operator witnesses and reports every one of 12 starts accurately, escalates every shortage on time and reconciles every event. The supplier fills only nine starts. Reporting delivered 12/12, staffing delivered 9/12. Reverse those counts and the supplier could look excellent while buyers pay for missed reports.

For reporting only, score every contracted event due for service against all three promised deliverables, using an independent witness and signed clocks. A missing record fails the evidence test. Preserve refusal and withdrawal counts separately. Require all contracted deliveries to pass for a clean 12-event rehearsal, investigate any miss and honor agreed credits. Keep staffing ratios visible as safety and supplier outcomes. Apply the complete-start expansion threshold to staffing promises. Do not imply a staffing improvement from reporting success. Both offers still need buyer value, safe operations and individual protections.

## Design for power before buying data

For independent comparable binary trials with common success probability p, let F count failures. Test p ≤ 0.90 once at the end. For each sample size n, choose the largest allowed f with

    P(F ≤ f) = sum from j=0 to f of C(n,j) (1−p)^j p^(n−j) ≤ 0.05 at p=0.90.

Power is this same sum at the proposed better rate. Searching integer sample sizes gives the following fixed designs.

|True rate used for planning|Trials|Maximum failures|Pass chance at 90%|Pass chance at planning rate|
|---|---:|---:|---:|---:|
|95%|29|0|4.71%|22.59%|
|95%|179|11|4.86%|81.29%|
|98%|61|2|4.91%|87.69%|

The last two sizes are the smallest for at least 80% power at their respective alternatives. At 20 events per month, 179 events take at least nine months. If the commercial decision expires earlier, drop the statistical promise or defer the investment. Never pick the easier alternative after seeing results.

## Two ways to manufacture confidence

- **Shared shocks.** Imagine 30 events in five independent blocks of six. Within each block, all six succeed or all fail together. At 90% block success a perfect record occurs 59.05% of the time, versus 4.24% assuming 30 independent events. The one-sided 95% lower bound for perfect performance falls from 90.50% to 54.93%. This exact example assumes equal block sizes and perfect dependence within blocks. Arbitrary calendar grouping cannot establish independence.
- **Restarts.** Four independent attempts at 29/29, reporting any winner, give a 17.55% chance of passing at 90% reliability, calculated as 1 − (1 − 0.90^29)^4. Log all attempts across repricing and redesign. For four planned opportunities to make the same claim, one conservative option allocates 0.0125 per test and recalculates sample sizes.

Before validation, lock the claim, eligible population, dependency groups, threshold, meaningful alternative, power, error budget, deadlines and funding. Sample one representative event per defensibly independent comparable group if that matches the target population. With unequal exposure, justify the sampling weights and inference separately. Stop for harm immediately. An interrupted study cannot certify success. Keep the short pilot exploratory.
