# AtithiOps V4 — API Key Rotation Schedule, Emergency Revoke & KMS Gate

Operational governance runbook for partner, buyer, agency, and webhook API keys guarded by `server/v4ApiKeyRotationGuard.ts`.

---

## 1. Standard Rotation Schedule

- **Quarterly Scheduled Rotation (90d TTL)**: Issue successor key via `rotateApiKeyPair` with dual-key overlap `graceHours` strictly `<= 168` (`<= 7 days`, recommended `72h`).
- **Four-Eyes Approval Gate**: Every `ISSUE`, `ROTATE`, and `REVOKE` action requires two distinct `ADMIN` operators (`makerId !== checkerId`) with fresh checker MFA step-up (`<= 15 min`). `BUYER`, `AGENCY`, `WORKER`, and forbidden roles cannot execute key lifecycle mutations.
- **Least-Privilege Scoping**: Keys only carry explicit scopes present in `LEAST_PRIVILEGE_SCOPE_ALLOWLIST` (`Object.hasOwn` enforced; zero wildcard or prototype-key scopes).
- **Hash-Only Storage**: Database records (`api_keys` under PG16 `FORCE RLS`) store `keyHashSha256` + `maskedPrefix` (`6 chars + ****`) ONLY. Raw keys are displayed once at creation and verified via `crypto.timingSafeEqual`.

---

## 2. Incident Emergency-Revoke Runbook (Zero Grace Period)

1. Identify compromised `keyId` or `maskedPrefix` from security telemetry or `v4WebhookDeliveryLedger` redacted logs.
2. Obtain `ADMIN` maker + separate MFA-verified `ADMIN` checker approval (`< 5 min` SLA for P0 incident).
3. Execute `revokeApiKeyImmediately(record, { nowUtc, reason, governance })`:
   - Sets `status = 'REVOKED'` and clears `graceEndsAtUtc = null`.
   - `verifyPresentedApiKey` fails closed (`KEY_REVOKED`) immediately—even inside a previously active `<= 7d` rotation grace window.
4. Archive the returned `receiptHashSha256` into `audit_events` (`v4AuditTrailIntegrityChecker`).
5. Issue replacement key with narrowed scopes once partner confirms credential purge.

---

## 3. External HSM / KMS Secret-Store Provisioning Gate

- **Production Secret Custody**: Partner root signing seeds and KMS wrapping keys (`KMS_KEY_URI`, HSM key rings) remain external human/infra cutover gates provisioned outside git/env-templates before enabling automated partner self-serve rotation webhooks.
- **Zero Static Secrets**: Runtime services read wrapped DEKs/KEKs exclusively from cloud KMS/Secret Manager; `.env.example` keeps placeholder references only.
