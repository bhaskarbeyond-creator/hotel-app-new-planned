> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Infrastructure audit • A fast website can still miss its deadlines

**Finding.** A monthly event count cannot establish capacity at the busiest minute. Chapter 05 limits optional external messages to nine attempts per minute. The write test and queue test can pass separately while their combination fails. The following prices and workloads are hypothetical. Apply the notification example only to C if enabled. B has no required automated notices.

## Stress the actual mix

Let A(t) count newly due attempts including safe retries in minute t, and μ(t) count available attempt slots. After each tick the backlog is Q(t+1) = max(0, Q(t) + A(t) − μ(t)). This optimistic fluid calculation assumes arrivals just before each tick, no provider delays beyond the existing budget and an empty initial queue.

|One optional attempt per write|Attempts due|Maximum processed during test|Still waiting|Ticks to drain without arrivals|
|---|---:|---:|---:|---:|
|10 writes/min × 30 minutes|300|270|30|4|
|20 writes/min × 10 minutes|200|90|110|13|

Stress leaves 65 attempts outstanding even after five idle ticks. Draining 200 attempts within 15 ticks requires at least 14 slots per tick. At three seconds each that needs 42 seconds serially, exceeding the current 30-second external budget. If ten attempts per minute continue after stress, 14 slots drain only 20 of the remaining 60 in five minutes. At least 17 slots per tick are needed across all 15 ticks. Expiry and dead-lettering cannot count as delivery. Measure both queue depths and actual destinations.

## Cost the remedy before upgrading

For a single B installation, assume ₹600 hosting, ₹250 independent backups, ₹300 monitoring, four maintenance hours at ₹600 and a ₹1,200 quarterly restore drill allocated at ₹400 per month. Total ₹3,950 monthly before other expenses. If entirely omitted from chapter 17's lean ₹300 surplus, this yields −₹3,650. If already inside its ₹7,500 fixed budget, only ₹3,550 remains for every other fixed obligation. Record the actual quarterly cash payment when due. An additional incident requiring three hours at ₹600 and ₹500 in credits costs ₹2,300 once. Exclude prepaid hours and credits already netted from revenue.

For C, suppress redundant optional sends while preserving durable inbox records. Otherwise price and test a higher tier with bounded parallel processing and approved provider limits. Measure the alert mix per write, due retries, expiry, manual escalation time, incremental billable units and queue age during every window. Retest alongside backups. Keep urgent action on a funded independent duty channel. Pause new promises when the measured limit is exceeded. Never suppress pay or safety evidence to meet a cost cap.
