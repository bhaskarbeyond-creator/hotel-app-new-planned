> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Audit 2 • Can the hotel count on a complete crew?

**Decision.** Keep the 12-event pilot for learning. It can reveal an unworkable process quickly. It cannot establish a 90% long-run full-start rate. No staffing forecasts below are observations. They are counterexamples to test before spending money.

## A refusal can hide the second failed event

Take 12 ten-seat requests. Refuse one entirely, accept 110 seats and start 109 on time. In the original v3 chapter 01 the service ratios pass at 91.67% accepted, 99.09% on time among accepted seats, 90.83% on time among all seats and 10/11 or 90.91% complete accepted events. Yet only **10/12 or 83.33%** of eligible events got full crews. The revised table now closes that loophole.

**Correction.** For a staffing promise keep every existing service threshold and require at least 90% complete starts across *all* eligible events. Count an event once per genuine service request with at least one eligible seat. Merge duplicate inquiries and split orders for the same event. Any accepted eligible seat puts the event in the accepted denominator. Full means one distinct authorized, qualified person physically ready at the agreed start per eligible seat, including any refused seats in the requirement. A standby counts only after valid activation. Preserve original commitments for scoring and report mutually agreed reschedules separately. Exclusions require independently evidenced timely buyer withdrawal. Audit all withdrawals, reclassifications and refusals. Publish each site's counts and worst simultaneous gap. One site should never have its decline hidden by another's performance.

## Why one reserve may fail

Suppose each booked person is independently ready with probability p = 0.95. For d = 10 seats and r paid reserves with identical readiness, the probability of a complete start under immediate, valid substitution is

    S(r) = sum over k = d,…,d+r of choose(d+r,k) p^k (1−p)^(d+r−k).

|Paid reserves|Independent availability|Plus 8% common outage|Guarantees at ₹200 each|
|---:|---:|---:|---:|
|0|59.87%|55.08%|₹0|
|1|89.81%|82.63%|₹200|
|2|98.04%|90.20%|₹400|
|3|99.69%|91.71%|₹600|

The common outage disables the entire pool with probability q, else individual availability is as above. Thus P(full) = (1−q) S(r). If q exceeds 10%, even perfect attendance on other days cannot deliver 90%. No independence assumption is needed for this ceiling. With ten primaries each 95% ready and unknown dependence, the sharp bounds on all ten ready are 50% to 95% by the union bound and the smallest marginal. Common shocks concentrate losses. Report severe gaps alongside average coverage.

The second reserve uses ₹200 more than the example ₹200 total standby allowance per ten seats. At ₹2,400 per event and 90% collection, twenty events with ₹25,000 fixed and ₹850 original variable per event would fall from +₹1,200 to **−₹2,800** if the startup funds that difference. Extra travel and activation costs can worsen this. If another party pays, count that party's cost in its own benefit test. Do not prescribe two reserves from hypothetical probabilities.

## A reserve is useful only before the deadline

- For each source, record shared vehicle, travel corridor and supplier dependencies using restricted codes. Rehearse loss of each source, shared transport and duty lead. At each check calculate latest dispatch as start less conservative travel, access, briefing and consent time. Move the check earlier if needed. A release that cannot occur by the deadline makes that substitute unavailable for an on-time start. Allow pre-positioned paid standby under signed terms. Never remove a primary for silence.
- For each scenario build a bipartite graph of distinct available people and required seats. Add edges only where time, role, clearance, consent, calendar and release rules all permit assignment. Maximum matching size M gives shortage d−M. For example, losing a supplier covering six of ten with only two surviving reserves leaves at least four seats empty. A second vendor sharing the same van can add zero protection. Use a manual one-to-one roster in the pilot. Reuse nobody across conflicting commitments.
- For mandatory scenarios require M = d before promising coverage. If the test fails, secure independent funded alternatives or decline the promise. For a supervised learning event, disclose residual gaps and agree a safe fallback with the hotel before acceptance. Any unsafe fallback blocks the event. Record actual gaps and remedies. Include refused eligible demand in the score. Keep supplier control of standby in A and B.

## What the trial can prove

For x successes in n independent trials with constant success probability, the exact one-sided 95% lower limit L solves P(Binomial(n,L) ≥ x) = 0.05 for x > 0, else L = 0. This is a fixed-sample benchmark.

|Outcome|Observed|Lower limit|
|---|---:|---:|
|11 of 12 complete events|91.7%|66.13%|
|12 of 12 complete events|100%|77.91%|
|4 of 4 complete at one site|100%|47.29%|
|2 of 3 independent buyers reorder|66.7%|13.54%|
|3 of 3 independent buyers reorder|100%|36.84%|

Even with zero misses, ceil(log(0.05)/log(0.90)) = 29 independent events are needed to clear 90% on this single measure. At true reliability 90%, the chance of observing at least 11 complete starts in 12 is just 65.9%. An observed miss can reflect sampling noise. A manager-time improvement in all four independent matched pairs at one site gives a one-sided sign-test probability of 1/16 under equally likely directions with no ties. A 25% median improvement alone does not establish causation. Report pair-level changes, including worse outcomes and missing data.

**Decision rule.** Freeze the analysis date, event definition, price and sample before observation. Keep the original trial gates as commercial screens with the denominator correction above. Before selling a quantified reliability claim, separately require a prespecified lower bound above the target for the exact population claimed. Repeated workers, common agencies, sites and weather can invalidate the independent benchmark. Document shared exposures, remove one buyer or supplier group at a time and recompute results as a sensitivity check. If independent evidence is insufficient, record reliability as unknown. Never turn 120 seats into 120 independent event trials, repeatedly retest until a pass, or present pooled results as a site guarantee.
