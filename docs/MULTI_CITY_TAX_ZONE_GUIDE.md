# AtithiOps V4 — Pan-India Multi-City GST Tax-Zone Guide

> **Implementation Scope:** `server/v4MultiCityTaxZoneResolver.ts` (`10/10` unit tests verified offline). Maps all 28 Indian States and 8 Union Territories (`01`–`38`), validates official GSTN mod-36 GSTIN check digits, and enforces `BigInt` paise tax-split invariants across `ADMIN | BUYER | AGENCY | WORKER` B2B staffing flows.

---

## 1. Jurisdictional State & UT Matrix (`01`–`38`)

| Jurisdiction Group | Codes | Intra-Supply Split | Notes |
| :--- | :--- | :--- | :--- |
| **28 Indian States** | `02, 03, 05, 06, 08–24, 27, 29, 30, 32, 33, 36, 37` (+ legacy `28 -> 37`) | `CGST_SGST` (`50% / 50%`) | `36` Telangana, `37` AP (`28` legacy alias mapped canonically) |
| **3 UTs with Legislature** | `01` (J&K), `07` (Delhi), `34` (Puducherry) | `CGST_SGST` (`50% / 50%`) | Treated alongside states for SGST split under GST Acts |
| **5 UTs without Legislature** | `04` (Chandigarh), `26` (DNH&DD, + legacy `25`), `31` (Lakshadweep), `35` (A&N), `38` (Ladakh) | `CGST_UTGST` (`50% / 50%`) | Statutory UTGST applies when supplier and PoS match |
| **Inter-State / Cross-UT** | Any mismatch (`supplierCanonical !== posCanonical`) | `IGST` (`100%`) | Full GST rate allocated to Integrated GST |
| **SEZ / Zero-Rated Supply** | Explicit `isSezSupply: true` | `ZERO_RATED_SEZ` (`0n`) | **Fail-closed:** requires `sezLutVerified === true` & valid LUT reference |

---

## 2. Fail-Closed Security & Validation Rules

1. **Mod-36 GSTIN Checksum:** All 15-character supplier and optional recipient GSTINs must satisfy regex syntax, known `01`–`38` state prefix, and GSTN mod-36 check digit at index `14`.
2. **State Consistency:** Supplier GSTIN prefix canonical code must equal `supplierStateCode`; recipient GSTIN prefix canonical code (when provided) must equal `placeOfSupplyStateCode`.
3. **Last-4 Identifier Masking:** Errors expose strictly the last 4 characters (`***********XXXX`) with zero raw PAN/GSTIN prefix exposure.

---

## 3. External CA & GSTN Portal Verification Gates

1. **Live GSTN Taxpayer Status Check:** Confirming active/suspended GSTIN registration and Composition vs Regular status via GSP/NIC APIs (`pending live GSTN credentials`).
2. **Place-of-Supply CA Sign-Off:** Multi-city hotel chain venue PoS edge cases under §12(3) vs §12(2) IGST Act & SEZ authorised-operations endorsement (`pending external CA sign-off`).
