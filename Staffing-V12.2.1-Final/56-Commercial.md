> **V12.2.1 Final** · Supporting field guide. Use chapters 58–63 for current decisions and controls. [Current decision](58-Decision.md)

# Payment protection and infrastructure procurement

**Do not introduce a wallet.** The first experiment is a paper reconciliation of a single order. Keep wage and service flows separate. The operator is the payer for technology. A hotel paying a staffing agency is a different transaction. Neither the payment nor the same repayment can be new recovery revenue.

## What comparable services actually describe

- [GigHour's marketplace declaration](https://www.gighour.com/marketplace-declaration) describes a possible refundable advance when selecting the first worker, time verification and employer-side fees. Test refunds and cancellation costs before promising this.
- [Instawork's pricing guide](https://help.instawork.com/en/articles/5854747-instawork-business-pricing) describes a temporary card authorization with charging after the shift. Authorization is different from final payment. Obtain a provider's written terms on expiry, failed capture and refund fees before using it.
- These are product descriptions, not proof of their profits or our customer demand. Obtain a competing local agency price and evidence of the best existing correction process.

## Capped advance and actual settlement

The example advance is ₹494 for twelve expected uses. Eleven accepted uses earn ₹472. Return ₹22 or record the buyer's agreed outcome. At zero use all ₹494 remains due back. Keep outstanding advances separate from revenue and reserve funding. Fees, dispute processing and potential chargebacks must be priced to the actual payer. Only hold the disputed portion where authorized. Worker claims remain with the responsible payer.

Use verification/settle121.py for a synthetic month. Supply the full accepted-event set and all recovery evidence for a single account and period. Exclude ordinary and already-prepaid receipts without overlap, deduct paid effort on unsuccessful work, account for reversals once and floor the fee base at zero. A loss stays visible. A negative fee adjustment means a credit is due. Hold split invoices and many-to-one payments for manual review. Duplicate checks apply within one calculation. A real system needs durable payment references across periods, provider reconciliation, identity and refund controls. No bank integration is claimed.

## Cost comparison before procurement

|Route|What to price|Decision|
|---|---|---|
|Existing controlled workstation|Operator hours, local support, secure backup and restore, corrections, electricity, training and exit|Preferred rehearsal. No new shared server commitment.|
|Managed single-property service|Fixed site price, isolation, updates, access logs, export, monitoring and incident hours|Request a capped written proposal after a paid repeat.|
|Virtual server|[DigitalOcean Droplet pricing](https://www.digitalocean.com/pricing/droplets) lists a 2 GiB, 1 vCPU example at US$12/month. [Backup prices](https://www.digitalocean.com/pricing/backups) show a weekly option at 20% of the server price.|US$14.40/month for those two items before other expenses. Weekly backup alone misses the V12 one-hour recovery point.|
|Cloud bundle|[AWS Lightsail](https://aws.amazon.com/lightsail/pricing/) lists US$12 bundles. Confirm region, OS, networking, snapshots and outbound traffic.|Compare total managed cost in INR. No claimed capacity from list price.|
|Managed database or usage-based hosting|Minimum database charges, requests, idle connections, storage, egress, retry storms, logs, support and maintenance|Demand a load test and a spending cap. Hosting does not remove compliance costs.|

**Expense worksheet.** Obtain like-for-like written prices for 0, 1, 5, 10, 25, 50, 64, 100, 160 and 250 active teams. Recompute each tier after price jumps. The investment calculator treats setup, acquisition and exit as once-only, plus monthly expenses for the selected period. The separate cash envelope holds opening setup, acquisition, independently calculated working cash and exit reserve. Do not add that envelope to total expense. For actual commitments use dated cash flows and count restricted amounts once. Owner approval and supplier quotes are missing. No purchase is recommended yet.

## Professional verification

[The RBI notice on payment aggregators](https://www.rbi.org.in/scripts/FS_PressRelease.aspx?prid=61218) covers authorization and permissible escrow operations. Obtain a written professional review of who collects, holds, transfers and refunds each amount and whether an authorized provider is required. Do not route worker funds to the platform on the strength of this worksheet.

The [Income Tax Department company guide for AY 2026–27](https://www.incometax.gov.in/iec/foportal/help/company/return-applicable) lists a conditional 22% company rate with 10% surcharge and 4% cess under the referenced option. Their product gives 25.168%. The model retains 25.17% for comparison only. Ask a CA to confirm the actual entity, applicable year, elections, taxable base, indirect taxes and treatment of losses. A simulated tax charge on positive monthly earnings is not a tax return.

The optional chapter 41 price has a separate boundary. With ₹5,000 revenue and 5% leakage, costs must be at most ₹2,745.45 for a conservative 30% after-tax test. At ₹3,150 cost the result is ₹1,197.28 or 23.95%. Check each milestone alone. Never use that older pre-tax calculator as evidence of a 30% post-tax pass.

Sources reviewed 26 December 2026. List prices can change. The links are for due diligence only.
