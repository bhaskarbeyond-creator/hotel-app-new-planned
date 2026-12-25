> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Cash audit • Which invoices are protected?

**Finding.** Chapter 13 correctly requires protection on each delivered invoice. The calculator accepts just one percentage, so a portfolio average can disguise a loss. Two books can have the same price, dates, cancellations and total protection yet put very different amounts at risk.

## A ₹277.78 transfer wipes out the margin

Repeat the hypothetical joint shock with 12 deliveries at ₹2,300, seven defaults and 90% recovery on the other five unsecured balances. Cost is ₹12,000 + 12 × ₹950 + ₹500 = ₹23,900. Total protected receipts S = ₹22,080 in both cases. Assume protection settles in full.

|Allocation|Protected on defaulting invoices|Protected on performing invoices|Ultimate receipts|Result|
|---|---:|---:|---:|---:|
|80% of each invoice|₹12,880|₹9,200|₹24,150|+₹250|
|Performing invoices fully protected|₹10,580|₹11,500|₹22,080|−₹1,820|

Moving ₹x of protection from the defaulting group to the performing group reduces ultimate recovery by 0.90x. Under aggregate rounding down to paise, moving ₹277.78 turns the small surplus negative. This is exposure sensitivity, not permission to reallocate a buyer's money.

For protected amount sᵢ bounded between zero and invoice Pᵢ, minimize total recovery over possible allocations with sum sᵢ = S. If performing invoices total G, their unsecured value cannot fall below max(0,G−S). Allocating protection to performing invoices first attains this bound. Therefore **worst receipts = S + r × max(0,G−S)** at common residual recovery r. Recalculate after each exit and cancellation. The example requires more than ₹23,900 protected, or at least 86.60% of gross invoices when quoting to two decimal places, for positive worst-case profit. A verified uniform 80% per invoice has a different risk profile.

## Payment timing is a separate veto

Suppose the uniform case repeats twice. All ₹23,900 of each cycle's expenses are cash debits on days 1 and 31. Each cycle's protected receipts clear on days 32 and 62, the remainder on days 45 and 75. Before the first release the funding requirement is ₹47,800 despite eventual combined surplus of ₹500. With ₹25,000 available, the shortfall is ₹22,800. Never count locked funds as free cash.

**Acceptance test.** Replay both allocations, delayed releases and failure of any shared payment intermediary. Record the actual payer, invoice, protection amount, release conditions, expiry, refund exposure, evidence and settlement time. Unknown protection counts as zero. Use an aggregate bound only for a verified surviving pool. Reconcile each payer's spendable balance over overlapping cycles through final appeals. Charge financing and protection fees once and rerun every participant's gain test.
