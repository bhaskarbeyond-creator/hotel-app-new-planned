# AtithiOps V4 — Data Retention Purge CLI Runbook

> **Execution Model (`server/v4DataRetentionPurgeCli.ts`):** Pure dry-run-first planner and gate validator (`10/10` unit tests verified offline). Defaults strictly to `--mode=dry-run` and **never** executes SQL `DELETE`/`DROP` or filesystem deletions inside this planner.

---

## 1. Dry-Run vs. Apply Safety Gate Comparison

| Gate | `--mode=dry-run` (Default) | `--mode=apply` (Production Gate) | Failure Code |
| :--- | :--- | :--- | :--- |
| **Actor Role** | Optional (only `ADMIN/BUYER/AGENCY/WORKER`) | **Strictly `ADMIN`** (`SYSTEM`/`OPERATOR` rejected) | `ADMIN_ROLE_REQUIRED` / `UNAUTHORIZED_ROLE` |
| **WORM Manifest SHA-256** | Optional inspection | **Mandatory valid 64-hex SHA-256** | `MISSING_WORM_HASH` |
| **MFA Step-Up Grant** | Optional inspection | **Mandatory `--mfa-grant-id`** (masked in plan output) | `MISSING_MFA_GRANT` |
| **DR Restore Receipt** | Optional inspection | **Mandatory `--restore-receipt-id`** | `MISSING_RESTORE_RECEIPT` |
| **Legal-Hold Flags** | Classifies `BLOCKED_LEGAL_HOLD` | **Hard rejects batch if ANY partition held** | `ACTIVE_LEGAL_HOLD_BLOCK` |
| **Retention Window** | Classifies `BLOCKED_RETENTION_WINDOW` | **Hard rejects batch if ANY partition unexpired** | `INSIDE_RETENTION_WINDOW_BLOCK` |

---

## 2. Operator Execution & Rollback Steps

1. **Generate & Inspect Dry-Run Plan:** Run with `--plan --mode=dry-run --as-of=<ISO>` and verify `eligiblePartitionCount`, `blockedPartitionCount`, and `planDigestSha256`.
2. **Verify WORM Archive & DR Restore:** Confirm cold WORM object-lock checksum (`--worm-manifest-sha256`) and latest PG16 DR restore drill receipt (`--restore-receipt-id`) via `server/v4BackupRestoreVerifier.ts`.
3. **Approve Apply Gate Plan:** Re-run with `--mode=apply --actor-role=ADMIN`, record `planDigestSha256`, and hand the signed plan to the scheduled PG16 maintenance runner.
4. **Rollback Procedure:** Because WORM archive snapshots are retained prior to partition drop, recover any mistakenly targeted partition via `pg_restore` from the referenced WORM manifest SHA-256 into staging first, re-verify `FORCE RLS`, then attach partition.

---

## 3. External WORM & Backup Sign-Off Gates

1. **S3 / GCS Object-Lock WORM Bucket Policy:** Verified compliance-mode WORM lock before dropping any expired PG16 partition (`pending live cloud infrastructure`).
2. **Grievance Officer & Legal Sign-Off:** Final confirmation that no open DPDP DSAR or litigation hold overlaps target partition keys (`pending external legal sign-off`).
