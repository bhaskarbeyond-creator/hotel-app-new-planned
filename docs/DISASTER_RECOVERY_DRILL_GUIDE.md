# AtithiOps V4 — PostgreSQL 16 Disaster Recovery & Restore Drill Guide

Use this runbook to execute scheduled staging and pre-production PostgreSQL 16 DR drills and validate outcomes through `verifyBackupRestoreIntegrity()` (`server/v4BackupRestoreVerifier.ts`).

---

## 1. Recovery SLA Targets (Fail-Closed)

| Objective | Hard Cap | Measurement Definition |
| :--- | :--- | :--- |
| **RPO (Recovery Point Objective)** | `<= 15 minutes` (`900s`) | Elapsed seconds from `lastCommittedPointIso` (last archived WAL / transaction commit) to simulated/actual `outageOrCutoffIso`. |
| **RTO (Recovery Time Objective)** | `<= 60 minutes` (`3600s`) | Elapsed seconds from `restoreStartedIso` (empty PG16 instance provisioning) to `restoreVerifiedIso` (post-restore gates signed). |
| **PostgreSQL Engine** | Major `16` (`postgres:16`) | Target cluster major version must match `16`. |

---

## 2. Pre-Backup Snapshot Capture (Read-Only Inventory)

Before taking or archiving a drill snapshot, record these baselines cleanly:
1. Compute SHA-256 checksums + byte sizes for every `.tar.zst` basebackup and WAL segment artifact.
2. Record exact pre-backup row counts (`COUNT(*)::text`) for every schema table in `atithi_v14` and `atithi_product_v1`.
3. Capture the latest immutable audit ledger checkpoint (`headSeq`, `chainLength`, `headDigestHex`).

---

## 3. Isolated PG16 Restore & Post-Restore SQL Checks

1. Verify checksums of every downloaded dump/WAL artifact before restore (`sha256sum -c manifest.sha256`).
2. Restore onto a clean PostgreSQL 16 target database (`PGPASSWORD` via environment/secret store only—never embedded in URIs or logs).
3. Inspect `FORCE ROW LEVEL SECURITY` across all `tenant_id` tables on the restored DB:
   ```sql
   SELECT n.nspname AS schema,
          c.relname AS table_name,
          c.relrowsecurity AS rls_enabled,
          c.relforcerowsecurity AS force_rls_enabled
   FROM pg_class c
   JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
     AND c.relkind = 'r'
     AND EXISTS (
       SELECT 1 FROM pg_attribute a
       WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
     )
   ORDER BY 1, 2;
   ```
4. Verify `app_runtime` role posture (`rolsuper = false`, `rolbypassrls = false`):
   ```sql
   SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'app_runtime';
   ```
5. Recompute post-restore row counts and ledger `headDigestHex`, then execute `verifyBackupRestoreIntegrity()`. Any `RESTORE_FAILED` verdict blocks promotion until root cause and clean re-drill pass.
