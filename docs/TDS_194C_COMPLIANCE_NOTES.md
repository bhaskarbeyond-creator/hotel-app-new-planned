# AtithiOps V4 — Income Tax Act §194C TDS Compliance Notes

> **Implementation Scope:** `server/v4TdsSection194cCalc.ts` (`10/10` offline unit tests verified). Applies exclusively to **Buyer → Agency** B2B hospitality staffing contractor invoices; **workers permanently pay `₹0` fees** and direct wage disbursements are never subjected to contractor TDS deductions.

---

## 1. Statutory §194C & §206AA Rules Enforced

| Rule | Threshold / Rate | Implementation Detail |
| :--- | :--- | :--- |
| **Single Payment Limit** | `> ₹30,000.00` (`3,000,000n` paise) | Zero TDS if single invoice `<= ₹30k` AND cumulative FY `<= ₹1L` |
| **FY Aggregate Limit** | `> ₹1,00,000.00` (`10,000,000n` paise) | Triggers statutory deduction once Buyer → Agency FY total crosses `₹1,00,000` |
| **Individual / HUF Rate** | `1.00%` (`100n` bps) | Validated 10-char PAN required |
| **Company / Firm / LLP / Society** | `2.00%` (`200n` bps) | Validated 10-char PAN required |
| **§206AA Missing PAN** | `20.00%` (`2000n` bps) | Applied whenever PAN is missing; malformed PAN throws error with `XXXXX****X` only |
| **§197 Lower Deduction Cert** | `0..statutoryRate` bps | Enforced strictly within `[validFromIso, validToIso]` and aggregate limit |

---

## 2. Deterministic BigInt Paise & Rounding Policy

- All monetary values (`invoiceGrossPaise`, `priorFyPaidPaise`, `tdsPaise`, `netPayablePaise`) and percentages (`bps`) use native JS **`bigint`** exclusively (`zero float math`).
- Rounding follows **half-up integer paise rounding**: `((basePaise * rateBps) + 5_000n) / 10_000n`.
- Form 26Q quarterly buckets (`Q1` Apr–Jun, `Q2` Jul–Sep, `Q3` Oct–Dec, `Q4` Jan–Mar) follow **IST (`+05:30`)** boundaries and guarantee `totalGrossPaise - totalTdsPaise === totalNetPayablePaise`.

---

## 3. External CA & TRACES Filing Sign-Off Gates (Unverified Externally)

The following production tax filing tasks remain **EXTERNAL_COMPLIANCE_GATED**:
1. **Chartered Accountant / Tax Counsel Sign-Off:** Annual FY threshold catch-up treatment on borderline invoices and GST-component exclusion (`CBDT Circular 23/2017` excl. GST shown separately) (`pending external CA review`).
2. **TRACES / Form 26Q Challan Integration:** Live ITNS 281 challan deposit timestamps, BSR codes, and quarterly Form 26Q FVU generation & Form 16A PDF issuance (`pending live TRACES/bank portal credentials`).
3. **PAN Verification API (NSDL/Protean):** Live PAN-status & §206AB specified-person check against external tax APIs (`pending vendor API onboarding`).
