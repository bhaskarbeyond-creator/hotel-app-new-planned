# Remaining 86 Closure Roadmap (after Batch 13)

Census on `arena/833a0a00-hotel-app-new-planned`, working tree after Batch 13:

| Delivery status | Count |
|---|---:|
| WIRED | 202 |
| INTEGRATION_PENDING | 19 |
| STATIC_LOCAL | 24 |
| NOT_AVAILABLE | 43 |
| **Total** | **288** |

Pending total (non-WIRED) = 19 + 24 + 43 = **86**. `VERIFIED` = **0**.

Correction: an earlier working note gave IP 17 and SL 26. That was wrong. Batch 13 promoted two rows that were C0 static copy, so SL moved 26→24 and IP stayed at 19.

## Pending rows by disposition

- **Batch 13 promoted (2):** `worker.trust.conduct`, `worker.appeals.rights` (038 `ext038_ops_records`, FORCE RLS; PG16 proof 9/9 each).
- **STATIC_LOCAL (24):**
  - 20 PUBLIC C0 static copy (`public.*`).
  - 4 WORKER C0 static copy: `worker.shift.reporting`, `worker.scan.tips`, `worker.safety.guidelines`, `worker.safety.respect`. All four carry `approvalRef: PENDING_LEGAL_COPY_REVIEW` and have no writer or table. **Disposition: held on legal copy review.** They cannot be promoted by engineering until legal sign-off is recorded.
- **INTEGRATION_PENDING (19):** ADMIN 1, AGENCY 4, BUYER 1, WORKER 3, PUBLIC remainder. Not promotable without the external integration, or a decision on the held feature.
- **NOT_AVAILABLE (43):** held or gated rows. These include `FEATURE_HELD_PENDING_035` (migration 035 absent), `EXTERNAL_CREDENTIAL_GATED` (e.g. `worker.trust.documents`: DPDP legal sign-off and pilot entity incorporation), `CA_SAC_TDS_SIGN_OFF`, and `admin.access.invitations` (503 `PROVIDER_UNAVAILABLE` by design).

## Next steps, in priority order

1. **Legal:** record `PENDING_LEGAL_COPY_REVIEW` sign-off for the 24 STATIC_LOCAL rows. Each sign-off also needs a matching content hash update.
2. **Product/engineering:** work through the NOT_AVAILABLE rows whose disposition is `NEEDS_DECISION_OR_PRODUCT_WORK` and that have no gate. Promotion rules are unchanged: a live PG16.16 FORCE RLS table, a reachable route, and zero PII or fee leakage.
3. **Migration 035:** restoring the held features (`FEATURE_HELD_PENDING_035`) is a prerequisite for those rows. Do not weaken RLS to unblock them.
4. **External:** rows gated on providers (WhatsApp/notification delivery, payments, DPDP sign-off, CA/SAC/TDS sign-off) wait on their owners.
5. **WORKER mobile gap:** the 375px reachability recommendation is in `docs/FINAL_86_STUB_DISPOSITION_MATRIX.md`. It is not implemented.

## Guardrails (unchanged)

No fake WIRED. `VERIFIED` stays 0. RLS, RBAC, MFA, and Maker≠Checker are not weakened. Worker fee is ₹0. No CASCADE, no `dark:*`. Prod P0 = 0 and P1 = 0.

## Disclosed limits

- The frozen-paths check in `check-ui-rollout-gates` fails on branch names under `arena/`, and its guard has no exemption for them. The exact-blob manifest applies only to `audit/*`. It also lists files that differ from the older base `5e29188`, which accumulate across batches. Not fixed here.
- `93d0839` does not exist in this repository. The `104→200` claim in the brief is unverified. The pre-Batch-12 count was 197.
