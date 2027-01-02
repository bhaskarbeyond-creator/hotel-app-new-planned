# Agency GST & TDS 194C Reconciliation Guide

AGENCY_GST_TDS_194C_RECONCILIATION_GUIDE.md
Target Release Scope: AtithiOps V4 (75a6d31, Andhra Pradesh / Visakhapatnam Pilot — BUYER Hotels × AGENCY Staffing Suppliers × WORKER Direct DBT)
Workspace Honesty Caveat: Invoice generation (/api/v1/commercial/invoices, adjustment-notes), read-only trial-balance/tax reports (/api/v1/finance-reports/*), and Tally-compatible invoice export (/api/v1/day-one/accounting-export/invoices) are verified on origin/main (5e29188). Statutory rate disclaimers (STATUTORY_TAX_DISCLAIMER: "TDS/TCS statutory rates pending signed CA confirmation"), admin.finance.tds-register, admin.finance.month-close, and live GSP/Tally API filing (GST_TALLY gate) remain APPROVAL_REQUIRED / UNVERIFIED_IN_ORIGIN_MAIN until CA sign-off and 75a6d31 promotion verification.
CA & Legal Status: PENDING_CA_SIGN_OFF (not legal or tax advice; final SAC code selection, §194C/§194-O applicability, and GST place-of-supply treatment require the pilot CA's written opinion).

1. Accounting Separation & Non-Negotiable Invariants

Every Vizag monthly close must prove three strict structural boundaries across PostgreSQL (atithi_product_v1 / atithi_v14), B2B tax invoices, and accounting exports:

Boundary	Rule in Code & Ledger	Month-End Audit Check
worker_fee_paise = 0 (Forever)	payout_outbox enforces workerFeePaise === 0; dispute_cases.worker_fee_deduction_paise === 0 (workerFeeZeroInvariant: true in trial-balance); POST /api/v1/commercial/invoices returns 400 WORKER_INVOICE_FORBIDDEN if orgUserId is WORKER.	Zero GST invoices issued to workers; zero fee or TDS deductions taken out of worker shift base pay via platform fee lines.
Direct Bank DBT Separation	Worker wages move strictly via UPI / IMPS / NEFT / BANK_TRANSFER (DBT / DIRECT_BANK) in WORKER_OBLIGATIONS (payout_outbox), strictly segregated from B2B agency/platform receivables (AGENCY_OBLIGATIONS, EARNED_PLATFORM_REVENUE, TAXES_PAYABLE).	Worker DBT payout batch totals tie 1:1 to approved muster hours & bank UTRs—never netted off against B2B software fees, CNs, or §194C withholdings.
BigInt Integer-Paise Precision	All money stored as bigint / safe integer paise (1 INR = 100 paise). GST uses half-up integer math (taxablePaise * BigInt(gstRateBps) + 5000n) / 10000n; Tally CSV formatting uses BigInt quotient/remainder (0 IEEE-754 floats).	SUM(taxable_paise) + SUM(gst_paise) === SUM(total_paise) (balanced === true in /api/v1/finance-reports/trial-balance) with ₹0.00 (0 paise) drift.
Zero Worker PII in Finance Exports	B2B accounting & Tally/Zoho exports exclude worker Aadhaar, worker bank account numbers, and personal mobile numbers; GSTIN/PAN remain masked where required.	Verify exported CSV headers/cells contain zero raw worker PII before handing to external accountants or CA portals.
2. Vizag B2B Tax Structure: GST Rule 46 + §194C TDS Roles

Before reconciling numbers, confirm the contracting model between the Vizag hotel (BUYER), staffing agency (AGENCY), and AtithiOps (PLATFORM), because §194C TDS and GST invoicing follow who supplies manpower to whom:

Agency → Hotel (BUYER) Staffing Supply Invoice (B2B Manpower Service):

Document: Rule 46 Tax Invoice (INV), serial <= 16 chars (AO<YY><YY>INV<6-7 digits>, e.g., AO2627INV000001).

GST Place of Supply (Vizag Pilot): Both Vizag Agency (37... AP GSTIN) and Vizag Hotel (37... AP GSTIN) are intra-state Andhra Pradesh (37) → split tax evenly into CGST (50%) + SGST (50%) (cgstPaise = floor(tax/2), sgstPaise = tax - cgstPaise in server/invoicePdf.ts). If an out-of-state hotel chain HQ is billed, apply IGST (100%) (isInterState: true).

Allowlisted GST Slabs (gst_rate_bps): [0, 500, 1200, 1800, 2800] (manpower supply / platform fee typically 1800 bps = 18.00%; SAC 998513, 998514, 998519, 998596, or 998315 pending CA confirmation).

§194C TDS (Withheld by Hotel BUYER on Agency Invoice):

Rate: 1% (100 bps) if AGENCY PAN 4th character is P (Proprietor / Individual) or H (HUF); 2% (200 bps) if C / F / A / T / L (Company, Partnership/LLP, etc.), applied on taxable value excluding GST (when GST is shown separately on invoice per CBDT Circular 23/2017) once single payment > ₹30,000 or FY aggregate > ₹1,00,000 (verify current Finance Act threshold with CA).

Crucial Tie-Out: Hotel (BUYER) deducts §194C TDS from the Agency's gross settlement and deposits it under Agency's PAN (Section 94C Challan 281). AtithiOps invoices and GST trial balance remain at full gross invoice value; TDS receivable sits as an asset until Form 26AS / AIS match.

AtithiOps (PLATFORM) → Agency / Buyer SaaS Fee Invoice:

Document: Separate Rule 46 invoice from AtithiOps to AGENCY / BUYER (workerFeePaise = 0 always).

Withholding: Check with CA whether §194J / §194C (for tech/admin service fees) or §393 (formerly §194-O, 0.1% ECO TDS) + CGST/SGST §52 ECO TCS (0.5%) applies if operating in marketplace-collection mode (isEcoMarketplaceMode in src/domain/commercial.ts).

3. Monthly Reconciliation Calendar (T+1 to GSTR-1 / 26Q)
Cycle Day (IST)	Owner	Milestone	Target Outcome
Last Day 23:59:59 IST	Automated / Admin	FY & Month Cutoff (issue_date::text)	All completed month shifts settled or listed under openBookingsCount; zero open FY violations.
M+1 (1st)	Agency Ops + Finance	Worker DBT Bank UTR Tie-Out	100% approved shift payouts settled (SUCCEEDED) with bank UTR; 0 unresolved DEAD_LETTER / [SUBMISSION_UNKNOWN_QUARANTINED].
M+2 (2nd)	Finance Ops	Rule 46 GST Invoice, CN & DN Tie-Out	trial-balance balanced === true; zero unissued/draft invoices for completed shifts; CNs strictly within remaining invoice cap.
M+3 (3rd)	Agency Accountant	Tally / Zoho CSV Export & Import	SHA-256 verified CSV imported into Agency Tally Prime / Zoho Books; zero Excel formula/float rounding drift.
M+5 (5th)	Agency + Buyer Finance	§194C TDS Register & Challan Working	Deductee-wise §194C 1%/2% reconciliation against bank receipts (Gross - §194C TDS = Net Bank Credit).
M+7 (7th)	Deductor (BUYER / Platform)	Monthly §194C TDS Challan 281 Deposit	Deposit TDS by 7th of following month (30th April for March).
M+11 (11th) / M+13	Agency CA	GSTR-1 / IFF Filing & Books Lock	B2B GST invoices + CN/DN uploaded to GST portal; Vizag Month Close Pack signed off.
4. Step-by-Step Monthly Reconciliation Workflow
Step 1: Lock Attendance & Direct DBT Wage Tie-Out (Zero Fee Proof)

Pull completed month shift approvals (BUYER supervisor muster sign-offs) and match against atithi_v14.payout_outbox rows (status = 'SUCCEEDED' vs payout_reversals).

Run bank statement / RazorpayX settlement CSV through reconcileSettlementBatch() (src/domain/payoutOutbox.ts):

Pass Condition: balanced === true, missingInBank === [], missingInLedger === [], duplicateUtrs === [], amountMismatches === [], invalidEntries === [].

Confirm worker_fee_paise === 0 on every outbox row and verify GET /api/v1/finance-reports/trial-balance returns workerFeeZeroInvariant: true.

If any worker wage was reversed (payout_reversals): resolve re-dispatch via verified worker bank/UPI correction—never offset against agency invoices.

Step 2: Run Platform Trial Balance, Deferred Schedule & SAC Breakdown

As ADMIN (scoped to tenant via forced-RLS withTenantTx), pull the 3 live PG16 endpoints:

GET /api/v1/finance-reports/trial-balance:

Verify invoices.taxablePaise + invoices.gstPaise === invoices.totalPaise (balanced === true).

Record adjustmentNotes.creditNotesPaise (CN), adjustmentNotes.debitNotesPaise (DN), and serviceCredits.netSignedPaise (non-cash credits must stay strictly outside worker wages and GST cash supply unless CA-classified).

GET /api/v1/finance-reports/deferred-schedule:

Verify monthly bucket (issueMonth = 'YYYY-MM', fyCode = '26-27') matches billing cutoff and inspect openBookingsCount (OPEN, ALLOCATED, IN_PROGRESS, RECONCILING) for unbilled accrued shifts (work-in-progress).

GET /api/v1/finance-reports/tax-breakdown:

Inspect totals grouped by (sac_code, gst_rate_bps).

Flag any legacy rows showing rateBucket: 'UNSPECIFIED_PRE_V1457' (gst_rate_bps IS NULL) for manual CA classification before GSTR-1 upload.

Step 3: Export Invoices & Adjustment Notes to Tally / Zoho (BigInt + Formula-Safe)

Call GET /api/v1/day-one/accounting-export/invoices?fyCode=26-27 (or 75a6d31 Finance export endpoint where wired).

Generate CSV strictly via v4CsvSafeExporter.ts / Papa.unparse(..., { escapeFormulae: true }):

Required Verification Checks (per docs/FINANCE_TALLY_ZOHO_EXPORT_SPEC.md):

Formula Injection Neutralized: Cells starting with =, +, -, @, \t, \r (even after spaces or line breaks) are prefixed with '.

Paise-Exact Strings: Import/validate using integer paise columns (taxablePaise, gstPaise, totalPaise) alongside formatted INR (formatPaiseInrExact, zero float drift); verify column totals using integer addition (SUM in paise).

Rule 46 Serial Continuity: Confirm invoiceNumber (AO2627INV..., AO2627CN..., AO2627DN...) has zero gaps within fyCode (any voided draft must not leave unexplained gaps in issued Rule 46 series).

CN/DN Reference Integrity: Every CN and DN row must carry a valid referenceInvoiceNumber and non-empty reason.

Checksum Logging: Record X-Content-SHA256 and X-Export-Row-Count headers in the Month-Close folder.

Import into Tally Prime / Zoho Books:

Map taxablePaise / 100 to Manpower Supply Services (SAC <CA-confirmed>) / Platform Fee.

Split intra-state AP (37 → 37) GST into Output CGST @ gstRateBps/200% + Output SGST @ gstRateBps/200% (half-up rounding parity check: if gstPaise is odd, CGST receives floor, SGST receives gstPaise - CGST — reconcile 1-paisa odd split inside Tally voucher if Tally splits identically).

Import CN as Credit Note (linked to original referenceInvoiceNumber) and DN as Debit Note.

Reconciliation Target: Tally/Zoho Sales Register + GST Output Ledger matches PG16 taxablePaise, gstPaise, and totalPaise to 0 paise.

Step 4: Monthly §194C TDS Working & Bank Settlement Tie-Out

Honesty Note: On origin/main (5e29188), admin.finance.tds-register is APPROVAL_REQUIRED and STATUTORY_TAX_DISCLAIMER is active. Execute this working tie-out in the Agency's verified CA reconciliation workbook using PG16 invoice & bank CSVs until 75a6d31 TDS register wiring is verified & CA-approved.

For every B2B invoice settled by a Vizag BUYER (hotel) to an AGENCY during the month:

Compute §194C TDS Base: tdsBasePaise = invoice.taxablePaise - relatedCreditNotesTaxablePaise (GST excluded when shown separately).

Determine Deductee Rate by Agency PAN (4th Letter):

P (Individual/Sole Prop) or H (HUF) → 1% (tdsPaise = BigInt half-up or statutory rupee rounding per IT Act §288B — verify rupee rounding with CA).

C (Company), F (Firm/LLP), etc. → 2%.

Lower/Nil Certificate (§197): apply certificate rate & verify cumulative cap hasn't been breached.

3-Way Cash Tie-Out Formula (Per Invoice / Batch):


Confirm Statutory Deposit & Filing:

Hotel (BUYER) deposits §194C TDS via Challan 281 by the 7th of next month.

Track BSR Code + Challan Serial No. + Date in the Monthly Close Pack for quarterly Form 26Q filing and Form 16A issuance to the Agency.

5. Exception Handling Matrix
Discrepancy Found	Root Cause	Required Corrective Action	Forbidden Action
1–2 paise CGST/SGST rounding diff vs Tally/Zoho	Integer half-up GST vs ERP line-item rounding	Post under Round Off (±₹0.01–₹0.05) ledger or align Tally voucher tax override to PG16 invoicePdf paise.	Never alter immutable gst_invoices row directly in DB.
Hotel paid 98%/99% of taxable + 100% GST	Valid §194C 2%/1% TDS deduction	Book short receipt to TDS Receivable (§194C) against Hotel TAN; clear upon Form 26AS / 16A match.	Never issue a GST Credit Note for TDS deducted!
Short-paid invoice due to shift headcount dispute	Approved post-invoice downward commercial adjustment	Issue immutable Rule 46 Credit Note (CN) via /api/v1/commercial/adjustment-notes (within balance cap).	Never claw back or deduct disputed B2B invoice amounts from worker DBT wages.
Unbilled shifts at month-end (openBookingsCount > 0)	Shift completed on 30th/31st, approved on 1st/2nd	Record accrual / unbilled revenue in monthly MIS; issue Rule 46 invoice in month of final muster acceptance (confirm cutoff rule with CA).	Never backdate an invoice into a closed Indian FY (isInOpenIndianFy blocks this).
Bank UTR missing or [SUBMISSION_UNKNOWN_QUARANTINED]	RazorpayX dispatch timeout / bank hold	Reconcile against RazorpayX dashboard CSV before any manual action; hold Month Close until DISPATCHING = 0.	Never blindly re-trigger a payout or mark SUCCEEDED without bank UTR.
6. CA Monthly Close Sign-Off Checklist

Complete and archive one signed pack per tenant / Vizag agency per calendar month (YYYY-MM):

#	Verification Control	Evidence Required	Verified By	Status
1	Worker Zero-Fee & Direct DBT	trial-balance (workerFeeZeroInvariant: true), zero WORKER GST invoices, reconcileSettlementBatch balanced: true	Finance Ops	[ ]
2	Payout Outbox Clean	Zero unresolved DISPATCHING / [SUBMISSION_UNKNOWN_QUARANTINED] / sla_breached items from prior month	Ops + Finance	[ ]
3	GST Trial Balance Parity	trial-balance (balanced: true), taxable + gst === total to 0 paise	Finance Ops	[ ]
4	Rule 46 Serial & SAC Audit	Zero serial gaps (AO<FY>INV/CN/DN...), all SAC codes (998513/998514/998519/998596/998315) & rates (0/5/12/18/28%) CA-verified	Chartered Accountant	[ ]
5	Tally / Zoho Export Tie-Out	CSV SHA-256 hash logged; formula neutralization active; Tally/Zoho GST & Revenue totals match PG16 to 0 paise; zero worker PII in CSV	Agency Accountant	[ ]
6	§194C TDS 3-Way Tie-Out	Agency PAN category (1% vs 2%) verified; Gross - §194C = Net Bank Credit matched per hotel UTR; Challan 281 due-date tracked (7th)	Chartered Accountant	[ ]
7	GSTR-1 / 2B & Form 26Q Prep	B2B invoices + CN/DN staged for GSTR-1 (11th/13th); quarterly 26Q deductee sheet updated	Chartered Accountant	[ ]

Monthly Close Approval Sign-Off (Status: PENDING_CA_SIGN_OFF):

Finance Operations Lead: TBD_OWNER — Date: YYYY-MM-DD — Signature: ________________

Agency Authorized Signatory: TBD_AGENCY_LEAD — Date: YYYY-MM-DD — Signature: ________________

Independent Chartered Accountant: TBD_CA_FIRM (FRN / Membership No.: ________) — Date: YYYY-MM-DD — Signature: ________________
