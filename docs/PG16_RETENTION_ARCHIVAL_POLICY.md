# AtithiOps V4 — PostgreSQL 16 Partitioning & Retention Archival Policy

Zero-trust PostgreSQL 16 table partitioning, multi-tenant `FORCE ROW LEVEL SECURITY` inheritance, and WORM archival gating policy enforced by `server/v4PgRetentionArchivalGuard.ts`.

---

## 1. Retention Matrix

| Retention Class | Minimum Online / Total Retention | Legal Hold Lock | Drop / Archive Rule |
|---|---|---|---|
| `audit_chain` | **8 years (`2922` days)** | **LOCKED (`true`)** | Permanently blocked from automated drop (`LEGAL_HOLD_ACTIVE`) |
| `tax_payroll_ledger` | **8 years (`2922` days)** | **LOCKED (`true`)** | GST, TDS/TCS & direct DBT payroll journals blocked (`LEGAL_HOLD_ACTIVE`) |
| `attendance_shifts` | **3 years (`1095` days)** | Unlocked (unless disputed) | Archivable after `>= 1095d` with WORM checksum, restore drill receipt, & ADMIN MFA |
| `webhook_events` | **90 days** | Unlocked | Archivable after `>= 90d` once WORM manifest & restore receipt verified |
| `notifications_log` | **180 days** | Unlocked | Archivable after `>= 180d` once masked WORM archive & restore receipt verified |

---

## 2. Monthly Partition Naming & Rollover Runbook (`<base_table>_yYYYYmMM`)

1. **Strict Identifier Validation**: `validatePgIdentifier` enforces `[a-z][a-z0-9_]*` (`<= 63` chars) and blocks SQL keywords or injection tokens before building DDL.
2. **Pre-Create Next Month (`T - 7 days` in IST)**:
   - Call `generateChildPartitionDdl({ schema: 'atithi_product_v1', baseTable, year, month, retentionClass })`.
   - Every generated partition statement explicitly applies:
     - `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`
     - `ALTER TABLE ... FORCE ROW LEVEL SECURITY;`
     - `CREATE POLICY tenant_isolation ON ... USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());`
3. **Zero-Downtime Detach (`CONCURRENTLY`)**: Eligible expired partitions run `ALTER TABLE ... DETACH PARTITION ... CONCURRENTLY` before `DROP TABLE`, never blocking concurrent reads or writes on active months.

---

## 3. Fail-Closed Archive & External WORM Vault Gates

A partition drop plan is **blocked** (`evaluatePartitionDropSafety`) unless ALL five gates pass:
1. **No Active Legal Hold** (statutory 8y lock or active dispute freeze absent).
2. **Past Minimum Retention Window** (`evaluatedAtIso - partitionEndIso >= minRetentionDays`).
3. **Verified WORM Checksum**: 64-hex `archiveManifestSha256` + immutable `s3://` or `gs://` WORM URI.
4. **Dual-Control ADMIN MFA**: Checker strictly `ADMIN` role (`BUYER`/`AGENCY`/`WORKER`/`SYSTEM` rejected) with verified `checkerMfaGrantId`.
5. **Restore Verification Receipt**: Confirmed checksum-verified dry-run restore ID before `DROP TABLE` executes.

**External Provisioning Gate**: Live WORM cloud bucket provisioning (S3 Object Lock Compliance Mode / GCS Bucket Lock + KMS CMEK + scheduled quarterly DR restore drill) must be completed by Infrastructure & Security leads prior to enabling automated detach jobs.
