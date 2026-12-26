# Market Research, Statutory Compliance & Zero-Tolerance Fraud Controls

> **Status:** Grounded reference brief for AtithiOps engineering & Phase 0 pilot validation. External pricing/statutory thresholds must be re-confirmed with a practising Indian CA & labour counsel before live billing.

---

## 1. Core Indian Banquet Staffing Fraud Vectors (Enforced in `src/domain/fraudGuard.ts`)

| Code | Fraud Vector | Real-World Failure | Programmatic Control |
|---|---|---|---|
| **F-01** | Ghost workers | Fictitious/borrowed KYC inflated on paper sheets (e.g., billing 70 when 50 arrived) | SHA-256 masked KYC/bank dedup inside booking |
| **F-02** | Three-way mismatch | Matching BEO ↔ Vendor Invoice while skipping Security Gate-Pass / spot-check | Hard `BLOCK` if `billedHeadcount > min(gatePass, spotCheck)`; `HOLD_REVIEW` if exceeding BEO without addendum |
| **F-03** | Buddy punching / simultaneous shift | Same worker clocked into two properties or outside property geofence | Overlapping shift `BLOCK` across bookings; >250m geofence `HOLD_REVIEW` |
| **F-04** | Role-tier / skill padding | General helper billed as Captain or Bartender | `ROLE_RANK[billedRole] > ROLE_RANK[verifiedRole]` hard `BLOCK` |
| **F-05** | Overtime & surge manipulation | Standard shifts converted to OT/surge rates without execution log | Hard `BLOCK` without `floorExtensionApproved` + actual minutes ≥ billed minutes |
| **F-06** | Manager–agency kickbacks | Collusive single-agency award share or <60s rubber-stamp approvals | `HOLD_REVIEW` above 85% share (≥5 events) or <60s review duration |
| **F-07** | Off-book cash / imprest payouts | Late-night petty cash vouchers destroying audit trail | Hard `BLOCK` on `CASH` / `PETTY_CASH` / `IMPREST`; DBT only (`UPI`/`IMPS`/`NEFT`/`BANK_TRANSFER`) |

---

## 2. Statutory Compliance Shields Required for Smooth Indian Operations

1. **Contract Labour (CLRA / OSH Code):** Hotel is **Principal Employer** — jointly & severally liable if contractors default on wages/EPF/ESIC. Gate payouts on active contractor license + monthly ECR upload (`C01_EXPIRED_CLRA_LICENSE`, `C01_MISSING_ECR_CHALLAN`).
2. **Code on Wages (Minimum Wages & 50% Rule):** Reject daily wages below state/skill-tier floor (`C01_BELOW_MIN_WAGE_FLOOR`); enforce statutory OT multiplier.
3. **EPF (20+ threshold) & ESIC (10+ threshold, ≤₹21k/mo ceiling):** Track monthly cumulative eligibility per worker/agency.
4. **GST Rule 46, Sec 52 TCS & 180-Day ITC Reversal Rule:** Validate `SAC` (`9985` manpower vs `9963` hospitality), GSTIN state codes, 64-char IRN where mandatory, and warn at **T+150d** / flag reversal risk at **T+180d** unpaid AP (`C01_GST_ITC_150D_WARNING`, `C01_GST_ITC_180D_REVERSAL_RISK`).
5. **Razorpay Route (Official RBI PA Threshold):** Automated split settlements require **> ₹40 Lakhs** domestic GSTR-3B turnover (or **> ₹5 Lakhs** export FIRC). Enforced strictly with `>` guard in `src/domain/paymentProvider.ts`.
6. **DPDP Act 2023 Workforce Data Fiduciary:** Penalties up to **₹250 Cr**. Require explicit timestamped consent (`C01_DPDP_MISSING_CONSENT`) and block raw 12-digit Aadhaar strings in free-text fields (`C01_DPDP_RAW_AADHAAR_EXPOSED`).

---

## 3. Verified Indian Market Competitors (Benchmarks)

| Competitor / Alternative | Core Focus | Typical Pricing Model | Gap vs AtithiOps |
|---|---|---|---|
| **PagarBook** | SMB payroll & attendance | Free–₹8,000/yr typical | Single-entity regular staff, not multi-agency banquet reconciliation |
| **BetterPlace** | Enterprise blue-collar HR/compliance | ~₹100–₹300+/worker/mo ARR + setup | Heavy enterprise suites; overkill for ad-hoc wedding reconciliation |
| **Awign** | Enterprise task/gig execution | Project / task fee | Optimized for audits/tasks, not hourly banquet floor reconciliation |
| **GigHour** | Hourly blue-collar marketplace | Shift markup + fast UPI payout (~15–25% industry take-rate) | Marketplace supply, not hotel-owned independent multi-agency audit |
| **Local banquet contractors** | Informal labor supply | ~₹1,000/waiter/shift bundled (~₹200–₹300 margin) | Zero digital gate-pass, shortage proof, or statutory audit trail |
| **TallyPrime / Zoho Books** | Accounting & GST/GSTR-2B | Existing accounting subscription | Blind to banquet shifts, gate logs, and shortage evidence |

---

## 4. Operational Reliability Checklist (Beyond Fraud)
- **Standby buffer:** Auto-request +10% standby crew on peak wedding dates.
- **T−6h waterfall auto-fill:** Auto-route unfilled seats from Agency A → B → C by SLA score.
- **Offline-first QR + paper backup:** Basement halls drop cellular/Wi-Fi.
- **BEO-to-staffing ratio check:** Auto-flag abnormal bartender/waiter counts vs guest count.
- **FSSAI grooming/hygiene checklist, incident log & regional-language mobile UI.**
