# AtithiOps V4 — Dynamic Gate QR Check-In Rotation & Anti-Proxy Spec

Protocol specification for gate-side hospitality shift check-in implemented by `server/v4QrCheckinTokenPolicy.ts`.

---

## 1. Rotating Window & Cryptographic Binding

- **Rotation Step (`stepSec`)**: Gate tablet rotates QR payload every `30s..120s` (default `60s`), accepting at most `±1` adjacent time-step skew (`allowOneStepSkew: true`).
- **Bound Domain Tuple**: `V4QR|<tenantId>|<venueId>|<shiftId>|<stepIndex>|<stepSec>|<nonce>` signed with tenant/venue HMAC-SHA256 key (`>= 16` chars). All IDs reject `|` and control characters.
- **Verification Order**: Perform `crypto.timingSafeEqual` HMAC check BEFORE evaluating tenant, venue, shift, time-window, or single-use nonce replay state; never echo secrets, signatures, or nonces in responses.

---

## 2. Offline Queueing & Anti-Proxy Safeguards

1. **Single-Use Nonce Consumption**: Consumed nonce cache (`consumedNonces`) records `(tenantId|shiftId|stepIndex|nonce)` ONLY after cryptographic and domain checks succeed, blocking WhatsApp screenshot forwarding or buddy-punching replays.
2. **Offline Worker Queue Rule**: Offline scans queue `{ token, capturedAtUtc }` on the device, but gate check-ins beyond `±1` step fail closed cleanly unless verified at gate supervisor sync (`BUYER`/`ADMIN` override workflow with `audit_events` logging).
3. **Strict 4-Role Scanners**: Only `ADMIN|BUYER|AGENCY|WORKER` identities may invoke check-in/scanner verification (`SYSTEM` and `OPERATOR` rejected fail-closed).
