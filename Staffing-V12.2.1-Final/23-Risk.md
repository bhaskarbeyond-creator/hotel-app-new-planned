> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Risk audit • A reserve can keep the platform solvent while it loses money

The chapter 17 lean example leaves ₹300 on ₹20,240 receipts after ₹19,940 costs. Assume routine upkeep is fully priced within that cost for this drill. Replace ₹300 with the actual remaining surplus after including omitted charges. The calculator's surplus target does not put cash in a bank account.

## The same average can conceal a much larger loss

Suppose an emergency repair costs ₹4,000 and customer compensation paid separately from invoices costs ₹6,000. Both are incremental cash expenses. Keep lost invoices and previously booked remedies out of these sums. Each event has a hypothetical 2% chance in this operating scenario. Let q be their joint probability. Without assuming independence, 0 ≤ q ≤ 0.02. Expected extra expense is ₹200 for every q. Expected profit is only ₹100.

|Dependence assumption|Probability of both|Average expense in worst 1% of months|
|---|---:|---:|
|Independent failures|0.04%|₹6,160|
|Same outage triggers both|2%|₹10,000|

For loss L, expected shortfall at 99% equals the minimum over thresholds t of t + 100 × E[max(L−t, 0)]. Here it is ₹6,000 + ₹4,000 × min(1, q/0.01). This uses the exact fraction of probability mass at the cutoff. The shared outage produces **−₹9,700** in that month. Funding the loss cannot preserve profit. To break even during that outage, the pre-incident surplus must reach ₹10,000. Never subtract both the average and the full shock for the same expense. These probabilities are a sensitivity test, not observations. If unknown, use the credible joint bill in the stress gate.

## Rehearsal • The incident arrives before collections

Charge ₹19,940 on days 1 and 31, plus the ₹10,000 emergency bill on day 31. Collect ₹20,240 on days 32 and 62. The two-cycle loss is ₹9,400. The maximum funding need is **₹49,880**. With ₹40,000 spendable, another ₹9,880 must be available before day 31. An ordinary two-cycle budget of ₹39,880 already covers the operating part. Adding ₹49,880 again double counts it.

Record incident ID, common dependency, liable payer, amounts, due and clearing dates, reserve draws and replenishment separately. Test a second outage before replenishment. Keep worker funds and refundable customer money unavailable. Record financing cost once. Suspend new exposure whenever remaining unrestricted cash fails the next stress. Preserve earned pay, refunds and safety cover. Resume after independently verifying funding and the revised margin.
