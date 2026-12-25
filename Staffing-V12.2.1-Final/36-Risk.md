> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Risk review • A 100% arithmetic pass can conceal a funding failure

**Finding.** The supplied V19 master calculation loops over 3 cities × 4 crew sizes × 7 durations × 2 time windows × 14 preset bundles. All 2,352 calls set `skipHeavyMonteCarlo` to true. That branch substitutes zero risk and an empty coalition result marked stable. The matrix counts selected positive financial results, the worker hourly comparison and a modeled wait threshold. It does not establish coalition stability, reserve adequacy, real-world reliability or protection for all participants.

## An independent counterexample

The master function takes its two reported maximum ruin rates from a single hand-picked monsoon case. Its own proof file shows a 0.3333% zero-surplus result for a base case versus the advertised 0.2% maximum. A stronger test keeps the V19 peak festival assumptions for 12 months with no operating surplus available to refill reserves. This severe persistence test challenges the claimed maximum. It is not an estimate for a typical year or a local V10 pilot.

|V19 peak assumption or independently reproduced result|Value|
|---|---:|
|Active venues × successes per venue per month|430 × 24|
|Three-hour peak queue, initial support leads|61|
|Fixed pool|₹135,992|
|Monthly mean loss in worst 50 of 10,000 draws|₹126,321.97|
|Reserve selected by the stated rule|₹475,972|
|Annual paths exhausting reserve with zero replenishment|1,493 / 1,500 (99.53%)|
|Empirical annual loss at the 99th percentile, nearest rank|₹778,757.83|

The stand-alone reserve replay uses the same seeds, count approximation, deductible, annual cover and shock persistence. A separate arithmetic check gives expected routine losses before crisis multipliers of 430 × 24 × 0.0045 × ₹950 × 12 = ₹529,416, already above the reserve. The empirical percentile is a diagnostic, never a compulsory reserve quote.

## Corrections for the decision

- Monthly losses in V19 do not depend on starting reserve. Iterating the reserve formula cannot reduce those losses. The monthly sample lacks annual cap depletion, while the separate annual paths include it. Model signed cash flows, including negative months, deductibles, reimbursement delay and depleted insurance limits. V19 clips negative inflow to zero.
- For each dated path compute the maximum cumulative cash deficit through settlement and appeals. Include setup once and distinguish restricted money from available reserves. Price funding separately. Compare the worst required path against committed unrestricted cash. Label unrun tests unknown.
- The queue's birth-death recursion is followed by empirical adjustments and an exponential wait approximation. Its 60-lead stopping check allows 61 initial leads. Require a funded roster, measured callback and abandonment logs and a joint outage drill. Cap bookings or fund a backup before promising response times.
