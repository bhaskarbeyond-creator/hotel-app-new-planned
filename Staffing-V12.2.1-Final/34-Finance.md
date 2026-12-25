> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Finance audit • Count actual teams and fund the entire ramp

**V19's ₹2,07,263 launch figure misses the first cost jump after month six.** I checked the supplied V19 engine and proof against each other. This is an internal reconciliation of hypothetical inputs. It does not establish actual financing requirements.

## Correct the capital equation

The ramp function restricts its reserve maximum to months 1–6. It then adds that amount to the largest cumulative operating shortfall. With initial capital C, accumulated net cash proxy X(t) and required closing reserve R(t), impose C + X(t) ≥ R(t) at each date. The smallest feasible initial amount is the largest positive value of R(t) − X(t) across all dates. Different peaks need not coincide.

|V19 month|Reserve assumed|Cumulative result|Capital needed by close|
|---|---:|---:|---:|
|4|₹144,210|−₹63,053.22|₹207,263.22|
|6|₹144,210|−₹14,844.49|₹159,054.49|
|7|₹236,598|−₹21,338.52|**₹257,936.52**|
|8|₹236,598|₹34,720.93|₹201,877.07|

All 18 rows are in ramp-recheck.csv. The earlier budget misses ₹50,673.30 at month seven. Positive cumulative results return in month eight, but cumulative results first cover the contemporaneous reserve in month eleven. This is a monthly-close floor **under the supplied proxy**. V19 uses a separate reserve rule for mature risk. Reconcile that rule to the ramp, replay actual settlement dates and replace P18’s economic allowance with actual setup or financing cash flows once. Do not automatically add the full build to an unchanged expense stream.

## Test whether the platform can earn its budget

The 25 cost lines sum to ₹55,979 monthly, including ₹5,979 rounded build recovery. With 430 active tenants, the modeled ₹55 overage above 250 adds ₹9,900. Subscription revenue of ₹130 × 430 = ₹55,900 falls ₹9,979 short before even the ₹65 per tenant verification cost. After verification the shortfall is ₹37,929, before lead staffing, incident provision, acquisition or transaction costs. A budget label does not guarantee funding.

V19 describes about 35 operators. Its 20% shock model implicitly uses 344 active venues, 344 × 13 = 4,472 delivered dates and 344 × 11 = 3,784 successful uses. Applying V9’s measured-capacity target of 20 deliveries per duty team would require at least 224 such teams. If 35 operators each provide only one team, capacity is 700 dates. The large case requires independently proven higher throughput or more funded teams.

## Procurement correction

Assign every date a unique event, buyer, team, venue and billing account. Charge subscriptions only to contracted accounts and successful-use fees only once per accepted event. Aggregate actual receipts and costs across those records before applying shared staffing tiers, tax assumptions and reserves. Refit the queue to simultaneous demand. Recalculate gross additions from actual active counts plus replacements. At month 18, 410 grows to 430, so the source’s 30 planned net additions overstate additions by ten. At ₹1,200 each, separate ₹12,000 of unconverted acquisition spend unless evidence shows it was avoided.
