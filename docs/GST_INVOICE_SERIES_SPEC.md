# AtithiOps V4 — GST Rule 46 Sequential Invoice Series Spec

> **Implementation Guard:** `server/v4GstInvoiceNumberingGuard.ts` (`10/10` offline unit tests verified). Strictly enforces CGST Rules Rule 46 formatting, Apr 1 IST Financial Year rollover, gapless series continuity, and non-destructive `CREDIT_NOTE` reversals.

---

## 1. CGST Rule 46 Format & Series Rules

| Rule | Constraint | Failure Code |
| :--- | :--- | :--- |
| **Max Length** | Strictly `<= 16` characters | `RULE46_LENGTH_EXCEEDED` |
| **Allowed Charset** | `[A-Za-z0-9/-]` only (no spaces/underscores) | `RULE46_INVALID_CHARSET` |
| **Series Scope** | Unique per `(supplierGstin, fiscalYear, docType)` | `DUPLICATE_INVOICE_NUMBER` |
| **Sequence Continuity** | Contiguous `1, 2, 3...` (`expected = prev + 1`) | `SEQUENCE_GAP_DETECTED` |
| **Credit / Debit Notes** | Must reference existing issued `TAX_INVOICE` | `ORIGINAL_INVOICE_NOT_FOUND` |
| **Hard Delete** | Permanently forbidden; reversal via `CREDIT_NOTE` only | `HARD_DELETE_FORBIDDEN` |
| **Cancellation Dual Control** | `ADMIN` or `BUYER` checker w/ fresh MFA (`<= 15m`), `maker !== checker` | `MAKER_CHECKER_CONFLICT` |

---

## 2. Indian Financial Year (`Apr 1 – Mar 31` IST) Rollover Runbook

1. Series automatically partition by IST (`+05:30`) date (`2026-03-31T18:30:00Z` -> `FY2026-27`).
2. Every `(supplierGstin, FY, docType)` resets cleanly at `sequenceNumber = 1` on April 1 `00:00 IST`.
3. Credit/Debit notes issued in the new FY (`FY2026-27`) referencing a `TAX_INVOICE` from `FY2025-26` remain supported cleanly.

---

## 3. External CA & e-Invoicing IRN Sign-Off Gates

1. **GSTN NIC e-Invoice IRP / IRN & QR Code:** Live B2B IRN generation and 24-hour IRP cancellation window sync for turnover-applicable agencies (`pending NIC IRP API credentials`).
2. **GSTR-1 Table 13 Document Summary:** Automated monthly GSTR-1 document-issued (`from`/`to`/`cancelled`) filing sign-off (`pending external CA review`).
