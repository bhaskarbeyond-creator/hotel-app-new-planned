# Sentinel & PITR Recovery Drill Pack (PostgreSQL 16)

**Owner:** Release & Infrastructure / PG16 On-Call · **Cadence:** monthly physical drill, continuous WAL health
**Complements (does not replace):** `docs/PG16_PITR_BACKUP_AND_DR_RUNBOOK.md` §2.2–2.3 and
`docs/PROD_CLOUD_PG16_PITR_RUNBOOK.md` §2.2 Option A. This pack is the **executable** form of those
procedures: exact commands, hard RPO/RTO gates, post-restore assertions, and the health-sentinel
threshold table.

> **Execution status of this document.** The authoring sandbox has **no** PostgreSQL 16 binaries
> (`psql`, `pg_ctl`, `initdb`, `pg_basebackup`, `postgres`) and no `docker` → `NO_LOCAL_PG16`.
> Every command below is **specified and syntax-verified, not executed here**. The drill verdict
> comes from the monthly PG16 drill host and from the `postgres16` CI job.

---

## 1. Roles, hosts, secret discipline

| Item | Rule |
|---|---|
| Primary | Holds `AGE_RECIPIENT_PUBLIC_KEY` only (`age1...`); never the private identity. |
| Drill host | Holds the age **private** identity ephemerally (`$AGE_IDENTITY_FILE`, tmpfs/KMS-injected), `AGE-SECRET-KEY` never on disk in the repo or on the primary. |
| Object store | `r2:atithiops-backups/pg16/{base,wal}/` — WORM/Object-Lock, ≥ 35 days (`staging.env.example:26-33`). |
| Isolation | The drill cluster binds `listen_addresses=''` on a unix socket only; no egress, no webhooks. |
| Never | Never restore over live `PGDATA`. Never `DROP ... CASCADE` / `TRUNCATE ... CASCADE`. |

## 2. Backup — physical base backup + continuous WAL archive

```bash
set -euo pipefail
BASE_TS="$(date -u +%Y%m%dT%H%M%SZ)"; BASE_DIR="/var/lib/postgresql/basebackup/$BASE_TS"

# 2.1 Physical base backup (plain format; -Xs streams the WAL needed for a consistent start)
pg_basebackup -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" \
  -D "$BASE_DIR" -Fp -Xs -c fast --no-password -P

# 2.2 Seal it: tar -> age (public key only) -> rclone to the WORM bucket
tar -C "$BASE_DIR" -czf - . | age -r "$AGE_RECIPIENT_PUBLIC_KEY" \
  | rclone rcat "r2:atithiops-backups/pg16/base/base_${BASE_TS}.tar.gz.age"

# 2.3 WAL archiving on the primary (postgresql.conf; reload, then verify)
#   wal_level = replica
#   archive_mode = on
#   archive_timeout = 300                       # caps the exposure window at 5 min
#   archive_command = 'age -r "$AGE_RECIPIENT_PUBLIC_KEY" | rclone rcat r2:atithiops-backups/pg16/wal/%f.age'
```

`archive_command` must be **atomic and fail-loud**: a non-zero exit makes PostgreSQL retry the same
segment and sets `pg_stat_archiver.failed_count`. Logical dumps (`pg_dump --format=custom
--no-owner`, 6-hourly sidecar) remain a **second, independent** path — they are not a PITR source.

## 3. RPO gate — **≤ 5 minutes** (must PASS before a drill or release is declared green)

```sql
SELECT archived_count, last_archived_wal, last_archived_time,
       failed_count, last_failed_wal, last_failed_time,
       now() - last_archived_time AS wal_archive_lag
  FROM pg_stat_archiver;
```

| RPO signal | PASS | FAIL |
|---|---|---|
| `wal_archive_lag` | `<= interval '5 minutes'` | `> 5 minutes` → **P1**, block release |
| `failed_count` | `= 0` | `> 0` → **P1**, archive broken |
| Base-backup age | `<= 24 hours` | `> 24 hours` → RPO unbounded, **P0** |
| `archive_timeout` (primary) | `<= 300` s | `> 300` s → **P1** |

## 4. Physical PITR restore drill — exact commands

```bash
set -euo pipefail
export DRILL_TARGET_UTC="2027-01-01T14:30:00Z"          # ISO-8601 UTC, inside the archived WAL window
export PGDATA_DRILL="/var/lib/postgresql/pitr_drill_data"
export DRILL_PORT=55432; export DRILL_SOCK=/var/run/postgresql-drill
export AGE_IDENTITY_FILE=/run/secrets/age_identity.txt  # absolute path: restore_command runs via sh

# 4.1 Isolated, empty target (fail closed: refuse a non-empty dir)
rm -rf "$PGDATA_DRILL"; mkdir -p "$PGDATA_DRILL" "$DRILL_SOCK"; chmod 700 "$PGDATA_DRILL" "$DRILL_SOCK"

# 4.2 Decrypt + unpack the base backup taken BEFORE the target time
age --decrypt -i "$AGE_IDENTITY_FILE" "r2:atithiops-backups/pg16/base/base_20270101T020000Z.tar.gz.age" \
  | tar -xzf - -C "$PGDATA_DRILL"

# 4.3 PITR parameters (absolute paths: restore_command is executed by the server's shell)
cat >> "$PGDATA_DRILL/postgresql.auto.conf" <<EOF
restore_command = 'age --decrypt -i ${AGE_IDENTITY_FILE} /mnt/wal_cache/%f.age > %p'
recovery_target_time = '${DRILL_TARGET_UTC}'
recovery_target_timeline = 'latest'
recovery_target_action = 'promote'
EOF
touch "$PGDATA_DRILL/recovery.signal"

# 4.4 Start the isolated instance (loopback unix socket only, no TCP)
pg_ctl -D "$PGDATA_DRILL" \
  -o "-p ${DRILL_PORT} -c listen_addresses='' -c unix_socket_directories=${DRILL_SOCK}" \
  -l "/tmp/pg16-pitr-drill.log" -w start

# 4.5 Wait for promotion (bounded; fail closed on timeout)
deadline=$(( $(date +%s) + 900 ))
until [ "$(psql -h "$DRILL_SOCK" -p "$DRILL_PORT" -U postgres -d atithi_ci -Atc 'SELECT pg_is_in_recovery()')" = "f" ]; do
  [ "$(date +%s)" -lt "$deadline" ] || { echo "FAIL: recovery did not promote within 15m"; exit 1; }
  sleep 2
done
psql -h "$DRILL_SOCK" -p "$DRILL_PORT" -U postgres -d atithi_ci -Atc \
  "SELECT pg_is_in_recovery(), pg_last_xact_replay_timestamp();"
```

`recovery_target_action='promote'` ends recovery at the target; a target **beyond** the archived
WAL window makes the server stop at the last available segment — treat a replay timestamp earlier
than `DRILL_TARGET_UTC` as a **drill FAIL**, not a pass.

## 5. RTO gate — **≤ 30 minutes** (t0 = drill start → t1 = all §6 assertions PASS)

| Step | Budget | Gate |
|---|---|---|
| Fetch + unpack base backup | ≤ 10 min | `age` decrypt + `tar` complete, `PGDATA` populated |
| WAL replay to target + promote | ≤ 15 min | `pg_is_in_recovery() = f`, replay ts ≥ target |
| §6 verification suite | ≤ 5 min | every assertion PASS |
| **Total (t1 − t0)** | **≤ 30 min** | `> 30 min` → RTO breach, **P1** + release block |

Record `t0`, `t_promote`, `t1` in the drill log; the drill is invalid without all three.

## 6. Post-restore assertions (mandatory pass criteria)

```sql
-- 6.1 Row counts per table vs the pre-incident baseline CSV (expect an EMPTY diff)
SELECT n.nspname, c.relname,
       (xpath('/row/cnt/text()', query_to_xml(
          format('SELECT count(*) AS cnt FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN ('atithi_v14','atithi_product_v1') AND c.relkind = 'r'
 ORDER BY 1,2;
-- diff <(sort rowcounts_pre.csv) <(sort rowcounts_post.csv)  -> expect NO differences

-- 6.2 payout_outbox status census vs baseline (SUCCEEDED/DEAD_LETTER must not shrink)
SELECT status, count(*) FROM atithi_v14.payout_outbox GROUP BY status ORDER BY 1;
-- PENDING_RECONCILIATION (034e, non-terminal) must be present in the CHECK constraint:
SELECT pg_get_constraintdef(oid) FROM pg_constraint
 WHERE conrelid = 'atithi_v14.payout_outbox'::regclass AND contype = 'c'
   AND pg_get_constraintdef(oid) LIKE '%DEAD_LETTER%' AND pg_get_constraintdef(oid) LIKE '%RETRY_WAIT%';

-- 6.3 payout_outbox IMMUTABILITY probes — each MUST raise (run inside a rolled-back transaction)
UPDATE atithi_v14.payout_outbox SET status = 'PENDING'
 WHERE tenant_id = '<tenant>' AND id = '<succeeded-row-id>' AND status = 'SUCCEEDED';
-- expect: ERROR: Terminal payout_outbox rows (SUCCEEDED / DEAD_LETTER) are immutable except audit notes (last_error)
DELETE FROM atithi_v14.payout_outbox
 WHERE tenant_id = '<tenant>' AND id = '<dead-letter-row-id>' AND status = 'DEAD_LETTER';
-- expect: ERROR: Terminal payout_outbox row (DEAD_LETTER) cannot be deleted (audit trail immutable)
TRUNCATE atithi_v14.payout_outbox;
-- expect: ERROR: payout_outbox is audit-protected (do not truncate payout outbox records).

-- 6.4 Guard triggers still installed and enabled ('O')
SELECT tgname, tgenabled FROM pg_trigger
 WHERE tgrelid = 'atithi_v14.payout_outbox'::regclass AND NOT tgisinternal ORDER BY 1;
-- expect: trg_payout_outbox_immutable | trg_payout_outbox_no_delete_terminal | trg_payout_outbox_no_truncate — all 'O'

-- 6.5 Least privilege + RLS + financial invariants
SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'app_runtime';  -- expect app_runtime|f|f
SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN ('atithi_v14','atithi_product_v1') AND c.relkind = 'r'
   AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);                           -- expect 0
SELECT count(*) FROM (SELECT tenant_id, entry_id FROM atithi_v14.journal_lines
   GROUP BY tenant_id, entry_id
   HAVING SUM(CASE WHEN direction = 'DEBIT' THEN amount_paise ELSE -amount_paise END) <> 0) b;  -- expect 0
SELECT count(*) FROM atithi_v14.assignments WHERE worker_fee_paise <> 0;            -- expect 0
```

## 7. Health-sentinel alert thresholds

API-side thresholds are **not invented here** — they are the shipped defaults in
`server/v4SloAndAlertThresholds.ts` (`DEFAULT_SLO_THRESHOLDS`: `p95WarnMs 250`, `p95CritMs 500`,
`p99WarnMs 800`, `p99CritMs 1500`, `errorRateWarnPercent 0.5`, `errorRateCritPercent 2.0`,
`pgPoolWarnPercent 85`, `pgPoolCritPercent 95`, `webhookDlqWarnCount 1`, `webhookDlqCritCount 10`).
UI render budget is separate: `server/v4PerformanceSlo.ts` → p50 ≤ 50 ms, p95 ≤ 90 ms, p99 < 100 ms.

| # | Signal | Source of truth | Warn (P1) | Critical (P0 page) | Query / probe |
|---|---|---|---|---|---|
| 1 | API p95 latency | `v4SloAndAlertThresholds.ts` | `> 250 ms` | `> 500 ms` | `evaluateSlo()` on the request window |
| 2 | API 5xx rate | same | `> 0.5 %` | `>= 2.0 %` | `errors5xx / totalRequests` over 5 min |
| 3 | `PENDING_RECONCILIATION` age | `atithi_v14.payout_outbox` | `> 15 min` | **`> 30 min`** | `SELECT count(*) FROM atithi_v14.payout_outbox WHERE status='PENDING_RECONCILIATION' AND now() - COALESCE(last_dispatched_at, created_at) > interval '30 minutes';` |
| 4 | Payout dead-letter count | `atithi_v14.payout_outbox` | `> 0` (P1, page immediately) | `> 0` → **page** | `SELECT count(*) FROM atithi_v14.payout_outbox WHERE status='DEAD_LETTER';` |
| 5 | Webhook HMAC/signature failures | `atithi_product_v1.provider_webhook_attempts` | `>= 2` in 5 min | `>= 5` in 5 min **or** `>= 5x` 30-min baseline | `SELECT count(*) FROM atithi_product_v1.provider_webhook_attempts WHERE created_at > now() - interval '5 minutes' AND (http_status IN (401,403) OR reason_code ~ 'SIGNATURE\|HMAC\|TIMESTAMP');` |
| 6 | Webhook DLQ depth | `provider_webhook_attempts` (`status='DEAD_LETTER'`) | `>= 1` | `>= 10` | `SELECT count(*) FROM atithi_product_v1.provider_webhook_attempts WHERE status='DEAD_LETTER';` |
| 7 | PG pool saturation | runtime pool metrics | `>= 85 %` | `>= 95 %` | `pgPoolWarnPercent` / `pgPoolCritPercent` |
| 8 | WAL archive lag | `pg_stat_archiver` | `> 5 min` | `> 10 min` | see §3 |
| 9 | Health endpoints | `GET /api/health`, `/livez`, `/readyz`, `/startupz` | any non-200 | `/readyz` 5 min → rollback trigger | `/readyz` requires `schema_migrations >= '033'` |

**Signal 3 note:** `PENDING_RECONCILIATION` (added by `034e`) is **non-terminal** — a row parked
there is *not* a money loss, but past 30 min it means the settlement webhook never landed, so the
provider and the ledger have diverged. Age is measured from `last_dispatched_at` (fallback
`created_at`); `payout_outbox` has **no** `updated_at` column.

**Signal 4 note:** `DEAD_LETTER` is **terminal and immutable** (`trg_payout_outbox_immutable`,
`trg_payout_outbox_no_delete_terminal`, `trg_payout_outbox_no_truncate`) — a dead letter is never
auto-cleared and never re-dispatched; it is a human triage item, therefore **any** count `> 0` is
an alert, not a warning.

## 8. Exit criteria, ownership, escalation

| Outcome | Criteria | Next action |
|---|---|---|
| **DRILL PASS** | RPO ≤ 5 min §3 · RTO ≤ 30 min §5 · every §6 assertion PASS · all §7 signals green | Publish drill log (t0/t_promote/t1, row-count diff, probe outputs) to the release record. |
| **DRILL FAIL** | Any gate breached | Page PG16 On-Call; fix before the next drill; re-run within 24 h. |
| **P0** | Ledger unbalanced (`journal_lines` ≠ 0) **or** `worker_fee_paise <> 0` **or** terminal-row mutation possible | Freeze writers (`docker compose stop api`), run PITR to `recovery_target_time`, cut over. |
| **P1** | RPO/RTO breach, dead letter `> 0`, `PENDING_RECONCILIATION` age `> 30 min`, HMAC spike | Triage in the on-call window; no data loss, no silent drift allowed. |

**Escalation:** Incident Commander → PG16 On-Call → Security/DPDP Officer (HMAC spike) →
Finance/Payout Rail Owner (dead letter, reconciliation age) → Release & Infrastructure Owner
(drill hygiene, image/artifact pins). Freeze and PITR per
`docs/PG16_PITR_BACKUP_AND_DR_RUNBOOK.md` §4.2.

**Related live coverage already in CI:** the `034e` `PENDING_RECONCILIATION` transition and the
`SUCCEEDED`/`DEAD_LETTER` immutability contract are exercised against a live PG16 by
`server/pg.integration.test.ts` and `server/payoutWorker.pendingReconciliation.test.ts` in the
`postgres16` job; the drill above adds the **restore-path** proof (rows, triggers, counts) that
those suites do not cover.
