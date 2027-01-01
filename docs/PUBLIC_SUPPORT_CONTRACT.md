# AtithiOps V4 — Public Support Intake Contract (`public.access.support`)

Completes the **1** live public operational intake destination (`POST /api/v1/public/support-tickets`) alongside the **9** public catalog routes so all public unauthenticated surfaces maintain strict input hardening, zero-PII logging, and Pan-India compliance.

---

## 1. Complete Public Surface Inventory (`9` Catalog + `1` Intake)

| Route / Destination | Method | Auth / Rate Guard | Purpose |
|---|---|---|---|
| `/api/v1/public/catalog/overview` | `GET` | `security: []` (public) | Platform overview & Pan-India positioning |
| `/api/v1/public/catalog/how-it-works` | `GET` | `security: []` (public) | 4-role workflow walkthrough |
| `/api/v1/public/catalog/cities` | `GET` | `security: []` (public) | Pan-India hospitality city coverage |
| `/api/v1/public/catalog/roles` | `GET` | `security: []` (public) | Strictly 4 roles (`ADMIN \| BUYER \| AGENCY \| WORKER`) |
| `/api/v1/public/catalog/zero-fee` | `GET` | `security: []` (public) | Unconditional `₹0` worker fee & direct DBT guarantee |
| `/api/v1/public/catalog/hotels` | `GET` | `security: []` (public) | Buyer / property onboarding capabilities |
| `/api/v1/public/catalog/agencies` | `GET` | `security: []` (public) | Agency compliance & dispatch capabilities |
| `/api/v1/public/catalog/workers` | `GET` | `security: []` (public) | Worker protection & SOS overview |
| `/api/v1/public/catalog/pricing` | `GET` | `security: []` (public) | Transparent enterprise & agency fee structure |
| **`/api/v1/public/support-tickets`** (`public.access.support`) | **`POST`** | **Unauthenticated + Strict Hardening (`v4PublicSupportTicketGuard`)** | **Public operational support & DPDP/grievance intake** |

---

## 2. Request Contract (`POST /api/v1/public/support-tickets`)

Validated fail-closed by `evaluatePublicSupportTicket` (`server/v4PublicSupportTicketGuard.ts`):

| Field | Required | Rules & Constraints |
|---|---|---|
| `locale` | Yes | Strictly `en \| te \| hi \| ta \| kn` |
| `category` | Yes | `SHIFT_DISPATCH \| CHECK_IN_QR \| PAYOUT_ZERO_FEE \| COMPLIANCE_KYC \| BUYER_BILLING \| TECHNICAL_OUTAGE \| DPDP_GRIEVANCE \| GENERAL_INQUIRY` |
| `cityCode` | Yes | Pan-India allowlist (`IN-PAN`, `HYD`, `VTZ`, `BLR`, `MAA`, `BOM`, `DEL`, `CCU`, `PNQ`, `AMD`, `COK`, `GOI`, `JAI`, `LKO`, `TRV`, `IXC`, `GAU`, `BBI`, `IND`, `SUR`, `NAG`, `UDR`, `JDH`, `VNS`, `CJB`) |
| `roleHint` | No | Default `PUBLIC_VISITOR`; allows `ADMIN \| BUYER \| AGENCY \| WORKER \| PUBLIC_VISITOR` (`SYSTEM`/`OPERATOR` rejected `403 FORBIDDEN_ROLE`) |
| `requesterName` | Yes | `2..100` chars; HTML/SQL/PII-free |
| `contactEmail` | Yes | RFC email (`<= 254` chars, lowercased); masked in logs (`m***@domain`) |
| `contactPhone` | No | Indian E.164 (`+91[6-9]\d{9}`); masked in logs (`+91******4321`) |
| `bookingRefId` | No | Strict UUIDv4 (`xxxxxxxx-xxxx-4xxx-[89ab]xxx-xxxxxxxxxxxx`) |
| `subject` / `message` | Yes | Subject `5..140`, Message `10..2000`; rejects raw Aadhaar, PAN, OTP, Bank/IFSC, UPI VPA/URI, Luhn payment cards, Bearer/JWT secrets, HTML/JS, and SQLi |
| `website` / `companyUrl` / `honeypot` / `hp_field` | Bot trap | If populated with non-whitespace text -> **silent drop** (`202 Accepted` `{ ok: true, ticketRef: "SUP-DROP-...", queued: true }`, zero DB write) |

---

## 3. Anti-Abuse, PII Scrubbing & Response Matrix

1. **Burst Throttle Keys (`buildSupportThrottleKeys` / `evaluateSupportBurstThrottle`)**:
   - Canonicalizes IPv4/IPv6 (`::ffff:` stripped) and email, then emits irreversible 128-bit digest keys (`sup:rl:email:<bucket>:<hash>`, `sup:rl:ip:<bucket>:<hash>`, `sup:rl:pair:<bucket>:<hash>`) so **zero plaintext emails or IPs** ever enter Redis/PG rate-limit buckets.
   - Default limits: `3` per email / `15 min`, `10` per IP / `15 min` -> returns `429 Too Many Requests` (`RATE_LIMITED` + `retryAfterSeconds`).
2. **PII Scrubbing (`scrubSupportPiiForLog`) & Safe Summary (`buildSafeSupportSummary`)**:
   - Rejects raw Aadhaar, PAN, OTP (including Indic Unicode digits folded via NFKC), Bank Account/IFSC, UPI handles (`@ybl`, `@oksbi`, `upi://`), Luhn-valid payment cards, and secrets on intake (`400 UNSAFE_PII_DETECTED`) AND scrubs them (`[REDACTED_*]`) inside `safeLogRecord` before structured logging.
   - Strips/blocks HTML `<tags>`, `on*=`, `javascript:`, and SQL injection (`UNION SELECT`, `DROP TABLE`, `;--`) before persisting or displaying `safeSummary`.
3. **HTTP Responses**:
   - `201 Created`: Valid ticket persisted + `ticketRef` + `safeSummary` (never echoes PII back in list summaries).
   - `202 Accepted`: Silent honeypot trap drop (no persistence, logged with `honeypotTriggered: true`).
   - `400 Bad Request` / `403 Forbidden`: Validation / forbidden role / raw PII / markup rejection.
   - `429 Too Many Requests`: Burst throttle exceeded.
