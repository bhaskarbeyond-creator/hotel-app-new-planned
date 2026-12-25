> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Independent audit · Event integrity

The submitted enrollment function checks each operator’s requested allocation in isolation. Two different IDs can each reserve twelve slots. Eleven accepted reports silently imply fourteen deliveries when the default three replays apply. Explicit deliveries override the replay count, leaving contradictions undetected.

## Decision rule

Count a booked event once, including a cancellation. Require accepted reports ≤ deliveries, deliveries plus cancellations ≤ allocated slots, and total allocations across the roster ≤ 12. Derive manual fallbacks from deliveries minus accepted reports. Technical retries create no new bookings or fees. Record external cancellation expenses separately. Reject duplicate or conflicting records without changing committed totals.

## Boundary tests

- Reject 13 deliveries in 12 slots, 11 accepted plus three fallbacks, and 12 deliveries plus two booked cancellations.
- Reject a second reservation after all 12 slots are allocated. Repeated submissions must leave the roster unchanged.
- At 12 deliveries, 11 accepted, one fallback, zero cancellations and two remedies, the original full monthly cost assumptions give ₹1,552.98. This is a scenario, not an observed pilot result.

For live use, enforce unique event IDs and atomic reservations across concurrent requests.
