> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Pricing audit • A higher price can fail profit protection

Chapter 21 checks each buyer ceiling. That worked for maximizing absolute profit under step demand. Adding a second requirement, preserving manual profit, breaks the shortcut. The following isolates the original V7 arithmetic with straight-line capital recovery. Recompute after changing any cost or scenario.

## A missed price interval

Take the conditional V7 preset with ₹6,750 of removable expenses and a 2% incremental payment charge. Assume the same 7/7/6 dates for all prices up to ₹2,300. Hold the surplus target at zero. The smallest gain versus manual occurs at maximum collections. Twenty dates collect 19.6 price equivalents. The most the platform can spend on payment processing without eroding manual profit is ₹6,750 − ₹5,850 = ₹900. The lowest absolute result occurs in the aggregate stress with 8.8 price equivalents and ₹18,900 of net costs before processing.

|Price|Worst profit|Worst change vs manual|
|---|---:|---:|
|₹2,191.56|₹0|+₹40.90|
|₹2,191.57|+₹0.09|+₹40.90|
|₹2,290.00|+₹848.96|+₹2.32|
|₹2,295.91|+₹899.92|₹0|
|₹2,295.92|+₹900|−₹0.01|
|₹2,300.00|+₹935.20|−₹1.60|

The ceiling fails. Interior prices pass both arithmetic tests. These figures were rechecked by enumerating buyer exits, defaults and cancellation allocations with integer paise, rounding aggregate receipts down and charges up.

For each unchanged order book and fee regime, absolute profit is nondecreasing with price while the change against manual is nonincreasing for proportional charges between 0% and 100%. Bisect whole paise twice. Find the first price beating the target everywhere and the last preserving parity everywhere. Intersect with the demand band and actual approved prices. Recompute at discontinuities. For nonmonotone tariffs test every candidate separately. No interpolation can establish demand.

## One fewer booking

In the original V7 lean preset, reduce 13 surviving bookings to 12 before the two cancellations, with no charge on the lost date. Ten deliveries at 80% pooled recovery give ₹18,400. Manual cost is ₹18,900. Technology adds ₹310 net, leaving **−₹190** instead of +₹590. Unless all 13 are binding, test partial volume erosion alongside whole exits. Preserve costs already committed.

## Compare with the best attainable manual option

The interval tests both models at the same fee. If manual delivery can actually collect ₹2,300 on those same dates while software charges ₹2,290, the latter forgoes 19.6 × ₹10 = ₹196 of receipts in the full-volume incident case. Its ₹2.32 matched-price advantage becomes a **₹193.68 disadvantage**. Compare independently executable offers selected before the uncertainty resolves. Do not treat a point inside the interval as authority to buy.
