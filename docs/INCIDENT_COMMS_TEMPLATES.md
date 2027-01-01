# AtithiOps V4 — Incident Communications Templates & Cadence

Zero-PII, multi-lingual incident communication governance for Pan-India hospitality staffing (`ADMIN`, `BUYER`, `AGENCY`, `WORKER` roles only).

---

## 1. Severity Tiers & Communication Cadence

| Severity | Definition | SLA Ack Window | Update Cadence | Escalation Audience |
| :--- | :--- | :--- | :--- | :--- |
| `SEV1` | Platform-wide outage, payout rail halt, cross-tenant security/RLS anomaly, or live shift check-in failure across cities | **15 minutes** | Every 30 minutes | All `ADMIN` on-call, affected `BUYER` property leads, affected `AGENCY` coordinators |
| `SEV2` | Regional degradation (e.g., GST/IRP sync delay, delayed DBT webhook reconciliation, single-city push notification lag) | **60 minutes** | Every 2 hours | On-call `ADMIN`, impacted `BUYER` & `AGENCY` admins |
| `SEV3` | Minor UI localization glitch, non-blocking export retry, or localized reporting delay with active workaround | **240 minutes** | At `IDENTIFIED` and `RESOLVED` | Impacted tenant `BUYER` / `AGENCY` contacts |

---

## 2. Lifecycle & Premature `RESOLVED` Gate

Allowed lifecycle states:
`INVESTIGATING` -> `IDENTIFIED` -> `MONITORING` -> `RESOLVED`

Before publishing a `RESOLVED` status update, `server/v4IncidentCommsTemplateGuard.ts` strictly enforces:
1. `recoveryProbeVerified === true` (strict boolean check).
2. `postmortemOwnerId` assigned and valid.
3. `approverRole === 'ADMIN'` with `makerId.toLowerCase() !== approverId.toLowerCase()`.
4. Valid strict UTC ISO-8601 timestamps (`detectedAtUtc`, `draftedAtUtc`, optional `ackedAtUtc`).

---

## 3. Stakeholder Matrix & 5-Locale Headers

Supported status headers (`en`, `hi`, `te`, `ta`, `kn`, defaulting safely to `en` for unknown locales):
- **`INVESTIGATING`**: Service Advisory — Investigation active, attendance/payout queues preserved.
- **`IDENTIFIED`**: Service Update — Root cause isolated, mitigation underway.
- **`MONITORING`**: Service Recovery — Fix deployed, observing stability probes.
- **`RESOLVED`**: Service Restored — Verified recovery probe passed, postmortem scheduled.

---

## 4. Mandatory Public Redaction Checklist

Before any external status-page post is approved, verify **zero** occurrence of:
- **Personal Identifiable Information (PII)**: Names, email addresses, mobile/landline phone numbers, PAN, Aadhaar, or bank/IFSC details.
- **Credentials & Secrets**: Bearer/JWT tokens, API keys, private key PEM blocks, or environment variable values.
- **Internal Infrastructure**: Raw stack traces, local filesystem paths, SQL queries, `SQLSTATE` error payloads, or internal hostnames.
- **Tamper-Evident Receipt**: Each evaluated draft outputs a length-prefixed JSON-canonical `receiptSha256` digest; pipe (`|`) and control characters are rejected in all hash-input identifiers.
