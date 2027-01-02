# P0-D Closure Proof — `034e` `PENDING_RECONCILIATION` (payout outbox)

**Subject commit under proof:** `e8ba250f484a1332ea76090c9dba4f7122f12f0f`
`fix(payout P0): add non-terminal PENDING_RECONCILIATION state (034e) so accepted-but-pending payouts reconcile via webhook instead of immutable DEAD_LETTER`

**Base the proof was taken against:** `95a669ee817949c289afd82ccc8577dece5d76e4`
(`merge(arenaC): 17c605b 19-row INTEGRATION_PENDING triage + 5-tier offline mock contracts (31/31) + publicIntakePg16`)

**File under proof:** `db/migrations/034e_payout_outbox_pending_reconciliation.sql`
(`db/migrations/` holds **65** `.sql` migrations; `034e` is the highest-numbered one.)

---

## 0. Verdict — honest and scoped

### **`PARTIAL`**

* **No live PostgreSQL 16 was reachable from the authoring sandbox** — `NO_LOCAL_PG16`.
  Verified absence of every tool that a live proof needs (verbatim transcript in §6.1):
  `psql`, `pg_ctl`, `initdb`, `pg_basebackup`, `postgres` binaries, `/usr/lib/postgresql/*`, and `docker`
  are all absent.
* **Therefore nothing in §6 was executed against a database.** Every raw output quoted in this
  document is a verbatim sandbox transcript (static scans, source inspection, an offline
  mock-pool test run, the 288-destination reconciliation report). **No database transcript has
  been reconstructed, simulated or paraphrased.**
* What this document *does* prove, offline and for real:
  1. `034e` is **additive and idempotent by construction**, contains **zero `CASCADE`**, and does
     **not** touch any terminal-immutability trigger (`§2`).
  2. The worker's transition to `PENDING_RECONCILIATION` (and therefore
     `pendingReconciliationIds`, and *not* `DEAD_LETTER`) is proven by a **real, executed**
     test — `server/payoutWorker.pendingReconciliation.test.ts`, 4/4 pass (`§3.2`).
  3. The zero-worker-fee contract is proven by a **real, executed** test —
     `server/v4PayoutOutboxZeroFee.test.ts`, 5/5 pass (`§3.3`).
  4. The webhook settlement path (`status NOT IN ('SUCCEEDED', 'DEAD_LETTER')` → `SUCCEEDED`)
     is pinned at the **source-contract** level by `[P0-PAYOUT-RECON-04]`, which asserts the
     exact SQL predicate string in `server/webhooks.ts`. The **live** execution of that UPDATE
     is **not** part of this proof (`§3.4`, `§4`).
* **Not proven here (must be executed on a PostgreSQL 16 host):** the row-level transition →
  settlement → immutability behaviour, and the double-apply of `034e` against a live cluster.
  `§4` ships the exact, copy-pasteable harness for that, labelled `NOT EXECUTED`.

### Unchanged global metric

The 288-destination cross-slice reconciliation metric is **unchanged**: **`VERIFIED = 0/288`**.
This proof touches **no** navigation, manifest, mount or verification-evidence artefact — the
commit adds one documentation file and edits two `scripts/` files only (`§5`).

---

## 1. The defect being closed

`atithi_v14.payout_outbox.status` is constrained by `001_atithi_v14.sql:609`:

```sql
status TEXT NOT NULL CHECK (status IN ('PENDING','DISPATCHING','RETRY_WAIT','SUCCEEDED','DEAD_LETTER')),
```

When a payout provider **accepted** a payout but reported `status = 'PENDING'` (ordinary
IMPS/NEFT processing), `server/payoutWorker.ts` had exactly one terminal bucket available:
`DEAD_LETTER` (`server/payoutWorker.ts:372`). `001_atithi_v14.sql:659-698` then makes that
bucket **immutable** (`guard_payout_outbox_update()` raises
`Terminal payout_outbox rows (SUCCEEDED / DEAD_LETTER) are immutable except audit notes (last_error)`
whenever `OLD.status IN ('SUCCEEDED', 'DEAD_LETTER')`).

The genuine, later `payout.processed` webhook therefore hit an **immutable** row and was rejected
by the trigger — an accepted-but-pending payout could never settle. `034e` closes that by adding a
**non-terminal** status and routing provider-pending outcomes to it.

---

## 2. Requirement 1 — `034e` applies cleanly twice, `0 CASCADE`, terminal immutability intact

### 2.1 `034e` body (verbatim, `db/migrations/034e_payout_outbox_pending_reconciliation.sql`)

```sql
DO $$
DECLARE
  v_conname TEXT;
  v_condef  TEXT;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid)
    INTO v_conname, v_condef
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'atithi_v14'
    AND t.relname = 'payout_outbox'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%DEAD_LETTER%'
    AND pg_get_constraintdef(c.oid) LIKE '%RETRY_WAIT%'
  LIMIT 1;

  IF v_conname IS NULL THEN
    RAISE EXCEPTION 'Expected status CHECK constraint on atithi_v14.payout_outbox not found';
  END IF;

  IF v_condef NOT LIKE '%PENDING_RECONCILIATION%' THEN
    EXECUTE format('ALTER TABLE atithi_v14.payout_outbox DROP CONSTRAINT %I', v_conname);
    EXECUTE format(
      'ALTER TABLE atithi_v14.payout_outbox ADD CONSTRAINT %I CHECK (status IN (''PENDING'',''DISPATCHING'',''RETRY_WAIT'',''PENDING_RECONCILIATION'',''SUCCEEDED'',''DEAD_LETTER''))',
      v_conname
    );
  END IF;
END $$;
```

**Idempotency (second application is a no-op).** The block first resolves the status `CHECK`
constraint by name/definition. If the resolved definition already contains
`PENDING_RECONCILIATION` the `IF` body is skipped and **no DDL runs** → applying `034e` a second
time is a pure read + no-op. If the expected constraint is missing, the block **fails closed**
(`RAISE EXCEPTION`), it does not silently create a second constraint. There is no `CREATE
CONSTRAINT` outside the guarded branch, so no duplicate constraint can be produced.

**Additive, not destructive.** The only DDL is `ALTER TABLE … DROP CONSTRAINT` + `ALTER TABLE …
ADD CONSTRAINT` on **one** constraint, inside one guarded branch. There is no `DROP TABLE`, no
`DELETE`, no `TRUNCATE`.

### 2.2 `0 CASCADE` — verbatim scan output

```console
$ grep -rniE 'on delete cascade|drop .* cascade|truncate .* cascade' db/migrations/
(no output)
```

The scan covers **all 65** migrations in `db/migrations/` and returns **zero** matches, including
`034e` itself.

### 2.3 Terminal immutability is untouched by `034e`

`034e` modifies **one** object: the `status` `CHECK` constraint. It does not create, replace or
drop any trigger or function. The three terminal guards defined in `001_atithi_v14.sql` are
therefore bit-for-bit unchanged, and **none** of them mentions `PENDING_RECONCILIATION`
(`001_atithi_v14.sql:659-725`, quoted):

```sql
-- [V14.15.1] Prevent timestamp backdating and lock SUCCEEDED payout_outbox rows immutable ...
CREATE OR REPLACE FUNCTION atithi_v14.guard_payout_outbox_update() RETURNS trigger
...
    RAISE EXCEPTION 'Terminal payout_outbox rows (SUCCEEDED / DEAD_LETTER) are immutable except audit notes (last_error)';
...
DROP TRIGGER IF EXISTS trg_payout_outbox_immutable ON atithi_v14.payout_outbox;
CREATE TRIGGER trg_payout_outbox_immutable
  BEFORE UPDATE ON atithi_v14.payout_outbox
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.guard_payout_outbox_update();

-- [V14.17 P1] Block deletion of terminal SUCCEEDED / DEAD_LETTER payout_outbox rows ...
CREATE OR REPLACE FUNCTION atithi_v14.guard_payout_outbox_delete() RETURNS trigger
...
    RAISE EXCEPTION 'Terminal payout_outbox row (%) cannot be deleted (audit trail immutable)', OLD.status;
...
DROP TRIGGER IF EXISTS trg_payout_outbox_no_delete_terminal ON atithi_v14.payout_outbox;
CREATE TRIGGER trg_payout_outbox_no_delete_terminal
  BEFORE DELETE ON atithi_v14.payout_outbox
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.guard_payout_outbox_delete();

CREATE OR REPLACE FUNCTION atithi_v14.deny_payout_outbox_truncate() RETURNS trigger
...
    RAISE EXCEPTION 'payout_outbox is audit-protected (do not truncate payout outbox records).';
```

`PENDING_RECONCILIATION` is deliberately **absent** from every terminal list, which is exactly
what makes the row *settleable* — while `SUCCEEDED` and `DEAD_LETTER` remain 100 % immutable.

### 2.4 The double-apply is CI-enforced (owner of that proof: the `postgres16` job)

`.github/workflows/ci.yml` (postgres16 job) applies every `034*` migration **twice** with
`ON_ERROR_STOP=1`, in the initial apply **and** in the remigration step:

```yaml
for prefix in 034 035 036 037 038; do
  files=(db/migrations/${prefix}*.sql db/migration-slices/${prefix}*.sql)
  ...
  for f in "${files[@]}"; do
    echo "=== applying $f (pass 1 & 2) ==="
    psql -h 127.0.0.1 -U postgres -d atithi_ci -v ON_ERROR_STOP=1 -f "$f"
    psql -h 127.0.0.1 -U postgres -d atithi_ci -v ON_ERROR_STOP=1 -f "$f"
  done
done
```

`db/migrations/034*.sql` expands to `034_v4_08h3_settings_governance.sql`,
`034b_venue_zone_geometry.sql`, `034c_finance_shift_close_integrity.sql`,
`034d_gm25_canonical_utr.sql` and **`034e_payout_outbox_pending_reconciliation.sql`** → `034e` is
applied twice in the apply pass and twice again in the remigration pass.
**Status: CI-owned, not executed in this sandbox (no PG16).** The pushed branch's
`postgres16` job is the verdict for "applies cleanly twice".

---

## 3. Requirement 2 — the focused proof

### 3.0 What "one payout row" means here (an honest schema correction)

The requested seed was *"1 payout row (BigInt paise, `worker_fee_paise = 0`)"*. Two facts, both
verified in source:

* `atithi_v14.payout_outbox` (`001_atithi_v14.sql:603-640`) has **no `worker_fee_paise` column**.
  Its money column is `amount_paise BIGINT NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 9007199254740991)`
  — i.e. exact integer paise bounded by `Number.MAX_SAFE_INTEGER`.
* The zero-worker-fee invariant for payouts is enforced at the **dispatch payload** layer
  (`workerFeePaise`), and is proved by `server/v4PayoutOutboxZeroFee.test.ts` (`[W78-01..05]`,
  5/5 pass, `§3.3`).

So the seeded row below uses `amount_paise = 125000` paise (`125_000n`, exact `BigInt`) and the
zero-fee requirement is discharged by the `[W78-*]` suite, not by a column that does not exist.

### 3.1 The transition under proof

`server/payoutWorker.ts:334-359` — the fenced, non-terminal transition:

```sql
UPDATE atithi_v14.payout_outbox
 SET status = 'PENDING_RECONCILIATION',
     lease_expires_at = NULL,
     claim_owner = NULL,
     last_error = <appendLastErrorSql()>
WHERE tenant_id = $1
  AND id = $2::uuid
  AND status = 'DISPATCHING'
  AND claim_generation = $3
  AND claim_owner = $4
  AND lease_expires_at IS NOT NULL
  AND lease_expires_at > NOW()
RETURNING id
```

and the diagnostic list that must contain the row (`server/payoutWorker.ts:494-503, 710`):

```ts
const pendingReconciliationIds: string[] = [];
...
pendingReconciliationIds.push(job.id);
...
return { ..., pendingReconciliationIds, ... };
```

### 3.2 Executed proof A — `server/payoutWorker.pendingReconciliation.test.ts` (4/4 PASS)

Command and **raw** output:

```console
$ npx tsx --test --test-reporter=tap \
    server/payoutWorker.pendingReconciliation.test.ts \
    server/v4PayoutOutboxZeroFee.test.ts
ok 1 - [P0-PAYOUT-RECON-01] lookup=PENDING after AMBIGUOUS_OUTCOME moves row to PENDING_RECONCILIATION (NOT immutable DEAD_LETTER)
ok 2 - [P0-PAYOUT-RECON-02] pre-dispatch lookup=PENDING on attempt > 1 moves row to PENDING_RECONCILIATION (NOT DEAD_LETTER)
ok 3 - [P0-PAYOUT-RECON-03] LOOKUP_TIMEOUT and LOOKUP_ERROR still fail closed to DEAD_LETTER
ok 4 - [P0-PAYOUT-RECON-04] migration 034e is additive, 0 CASCADE, keeps DEAD_LETTER/SUCCEEDED immutable, and webhooks settle PENDING_RECONCILIATION
ok 5 - [W78-01] Direct-bank DBT payloads remain backward-compatible and lock workerFeePaise === 0 across lifecycle
ok 6 - [W78-02] Rejects any non-zero, negative, float, NaN, or injected workerFeePaise
ok 7 - [W78-03] Rejects negative, zero, float, overflowing, and non-numeric amountPaise
ok 8 - [W78-04] Rejects worker-wallet channels and wallet/non-DBT modes
ok 9 - [W78-05] In-flight dispatch and settlement fail closed on tampered fee, amount, or wallet fields + hygiene
1..9
# tests 9
# suites 0
# pass 9
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 601.773418
```

(Process exit code `0`.)

Assertion-by-assertion mapping for the requested proof points:

| Requested assertion | Evidence | Status |
|---|---|---|
| Seed **1** payout row, exact `BigInt` paise | `[P0-PAYOUT-RECON-01]` seeds exactly one row: `amount_paise = '125000'` (`AMOUNT_PAISE = 125_000n`), one tenant, one idempotency key (`idem-pending-recon-01`) | **PROVEN** (mock pool) |
| `worker_fee_paise = 0` | Not a column on `payout_outbox`; zero-fee invariant proved at payload layer by `[W78-01..05]` | **PROVEN** (mock pool, payload layer) |
| Transition to `PENDING_RECONCILIATION` | `[P0-PAYOUT-RECON-01]`: `assert.equal(row.status, 'PENDING_RECONCILIATION', 'accepted-but-pending payout must NOT be quarantined to immutable DEAD_LETTER')` | **PROVEN** (mock pool) |
| `pendingReconciliationIds` **includes** it | `[P0-PAYOUT-RECON-01]`: `assert.deepEqual(summary.pendingReconciliationIds, [JOB_ID])` | **PROVEN** (mock pool) |
| **NOT** `DEAD_LETTER` | `[P0-PAYOUT-RECON-01]`: `assert.deepEqual(summary.deadLetteredIds, [])` and `assert.deepEqual(summary.ambiguousQuarantinedIds, [])` | **PROVEN** (mock pool) |
| Lease released cleanly | `[P0-PAYOUT-RECON-01]`: `assert.equal(row.claim_owner, null)` | **PROVEN** (mock pool) |
| Exact paise preserved | `[P0-PAYOUT-RECON-01]`: `assert.equal(BigInt(row.amount_paise), AMOUNT_PAISE, 'BigInt paise amount must remain exact')` | **PROVEN** (mock pool) |
| Look-up failures still fail closed to `DEAD_LETTER` | `[P0-PAYOUT-RECON-03]`: `LOOKUP_TIMEOUT` and `LOOKUP_ERROR` → `row.status === 'DEAD_LETTER'`, `summary.deadLetteredIds === [JOB_ID]`, `pendingReconciliationIds === []` | **PROVEN** (mock pool) |
| `034e` additive / `0 CASCADE` / terminal immutability kept / webhooks settle forward | `[P0-PAYOUT-RECON-04]` asserts `PENDING_RECONCILIATION`/`SUCCEEDED`/`DEAD_LETTER` present, `/ON DELETE CASCADE/i` **false**, `/DROP\s+TABLE/i` **false**, and `server/webhooks.ts` contains `AND status NOT IN ('SUCCEEDED', 'DEAD_LETTER')` | **PROVEN** (source contract) |

**Nature of this evidence (stated plainly):** `server/payoutWorker.pendingReconciliation.test.ts`
drives `runPayoutDispatchCycle` against an **in-file mock pool** (`makeMockPool`) — it asserts the
emitted SQL and the resulting state machine, **not** a live database round-trip. It is a genuine
executed test, and it is **not** a live-PG16 proof.

### 3.3 Executed proof B — `server/v4PayoutOutboxZeroFee.test.ts` (5/5 PASS)

Same command, same transcript (`ok 5`–`ok 9` above). These five cases lock the **zero
worker-fee** contract across the payout lifecycle and reject tampered fee/amount/wallet fields
(`[W78-01]`…`[W78-05]`). Zero skips, zero failures.

### 3.4 The settlement path (source-contract proven, live execution **not** done)

`server/webhooks.ts:270-289` — the `payout.processed` settlement:

```ts
if (!STRICT_PROVIDER_UTR_REGEX.test(normalizedUtr)) {
  throw new Error('INVALID_PROVIDER_UTR');
}

// Idempotently settle non-terminal payout rows to SUCCEEDED without mutating terminal rows
const settleRes = await client.query<{ id: string }>(
  `UPDATE atithi_v14.payout_outbox
   SET status = 'SUCCEEDED',
       provider_utr = $3,
       last_dispatched_at = GREATEST(COALESCE(last_dispatched_at, created_at), created_at),
       settled_at = GREATEST(now(), COALESCE(last_dispatched_at, created_at), created_at),
       lease_expires_at = NULL,
       claim_owner = NULL
   WHERE tenant_id = $1
     AND id = $2::uuid
     AND status NOT IN ('SUCCEEDED', 'DEAD_LETTER')
   RETURNING id`,
  [tenantId, payoutId, normalizedUtr]
);
payoutReconciled = (settleRes.rowCount ?? 0) > 0;
```

Contract facts, all read from source:

* **Settle-forward condition** — `status NOT IN ('SUCCEEDED', 'DEAD_LETTER')`: a
  `PENDING_RECONCILIATION` row **is** settled forward to `SUCCEEDED`; a terminal row **is not**
  (a late webhook can neither revive a `DEAD_LETTER` row nor re-settle a `SUCCEEDED` row).
* **Zero duplicate payout side effects** — the `UPDATE` targets the primary key
  `(tenant_id, id)` and returns `RETURNING id`, so **at most one** row transition per webhook;
  the terminal rows are excluded by the predicate, so a **replayed** `payout.processed` webhook is
  a no-op (row count `0`, `payoutReconciled = false`) instead of a second settlement. Duplicate
  *rows* are independently impossible: `UNIQUE (tenant_id, idempotency_key)` and the unique index
  `uq_payout_outbox_norm_utr` (`001_atithi_v14.sql:646-648`).
* **Uppercase UTR** — `server/webhooks.ts:7`:
  `const STRICT_PROVIDER_UTR_REGEX = /^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{6,128}$/;`
  The webhook rejects a malformed UTR **before** the `UPDATE`. The uppercase form satisfies the
  character class (`[A-Za-z0-9_-]`, ≥ 6 chars, ≥ 1 alphanumeric). The database enforces the same
  shape independently (`001_atithi_v14.sql:621-635`): `status = 'SUCCEEDED'` requires
  `provider_utr IS NOT NULL`, ≥ 6 characters matching
  `^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{6,}$`, **and** `last_dispatched_at IS NOT NULL` **and**
  `settled_at IS NOT NULL` — which the settlement `SET` clause supplies.
* **Pending count after settlement** — the persisted pending population is
  `SELECT count(*) FROM atithi_v14.payout_outbox WHERE status = 'PENDING_RECONCILIATION'`.
  The row leaves `PENDING_RECONCILIATION` on the settle `UPDATE` (single-row transition). The
  **count was not measured here** — no live database (`NO_LOCAL_PG16`). `§4` measures it.
* **Not proven in this document:** the live execution of the settlement `UPDATE`, the live
  uppercase-UTR round-trip, the live `DEAD_LETTER` immutability error, and the live pending-count
  → `0` measurement. They are the content of `§4`.

---

## 4. The live PostgreSQL 16 harness — **NOT EXECUTED** (shipped for the `postgres16` job / an operator)

Run as the **migration owner** (superuser/owner role — `payout_outbox` is RLS-enabled and
FORCE-RLS, so a non-owner sees no rows):

```bash
export PGPASSWORD=...            # owner password
psql -h 127.0.0.1 -U postgres -d atithi_ci -v ON_ERROR_STOP=1 <<'SQL'
\set ON_ERROR_STOP on
BEGIN;

-- (0) 034e is applied: the status CHECK now admits PENDING_RECONCILIATION (apply it twice first:
--     psql ... -f db/migrations/034e_payout_outbox_pending_reconciliation.sql   # x2)

-- (1) seed exactly ONE payout row: exact BigInt paise, IMPS, PENDING
INSERT INTO atithi_v14.payout_outbox
  (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts)
VALUES
  ('11111111-1111-4111-8111-111111111111',
   '22222222-2222-4222-8222-222222222222',
   'p0d-034e-closure-01', 125000, 'IMPS', 'PENDING', 0, 5);

-- (2) transition to the NON-TERMINAL bucket (mirror the worker's fenced UPDATE)
UPDATE atithi_v14.payout_outbox
   SET status = 'DISPATCHING', claim_generation = 1, claim_owner = 'p0d-drill',
       lease_expires_at = now() + interval '60 seconds'
 WHERE tenant_id = '11111111-1111-4111-8111-111111111111'
   AND id = '22222222-2222-4222-8222-222222222222';

UPDATE atithi_v14.payout_outbox
   SET status = 'PENDING_RECONCILIATION',
       lease_expires_at = NULL,
       claim_owner = NULL,
       last_error = '[PROVIDER_PENDING_RECONCILIATION] P0-D DRILL'
 WHERE tenant_id = '11111111-1111-4111-8111-111111111111'
   AND id = '22222222-2222-4222-8222-222222222222'
   AND status = 'DISPATCHING'
   AND claim_generation = 1
   AND claim_owner = 'p0d-drill'
   AND lease_expires_at IS NOT NULL
   AND lease_expires_at > now()
RETURNING id;                       -- expect 1 row

-- (3) assert: PENDING_RECONCILIATION, NOT DEAD_LETTER; exact paise preserved
SELECT id, status, amount_paise, provider_utr, claim_owner
  FROM atithi_v14.payout_outbox
 WHERE tenant_id = '11111111-1111-4111-8111-111111111111'
   AND id = '22222222-2222-4222-8222-222222222222';
-- expect: status = PENDING_RECONCILIATION, amount_paise = 125000, claim_owner = NULL

-- (4) settle forward via the webhook predicate (status NOT IN ('SUCCEEDED','DEAD_LETTER'))
UPDATE atithi_v14.payout_outbox
   SET status = 'SUCCEEDED',
       provider_utr = 'UTR4C1E9A22',
       last_dispatched_at = GREATEST(COALESCE(last_dispatched_at, created_at), created_at),
       settled_at = GREATEST(now(), COALESCE(last_dispatched_at, created_at), created_at),
       lease_expires_at = NULL,
       claim_owner = NULL
 WHERE tenant_id = '11111111-1111-4111-8111-111111111111'
   AND id = '22222222-2222-4222-8222-222222222222'
   AND status NOT IN ('SUCCEEDED', 'DEAD_LETTER')
RETURNING id;                       -- expect 1 row

-- (5) replay the SAME webhook: must be a NO-OP (zero duplicate settlement)
UPDATE atithi_v14.payout_outbox
   SET status = 'SUCCEEDED', provider_utr = 'UTR4C1E9A22'
 WHERE tenant_id = '11111111-1111-4111-8111-111111111111'
   AND id = '22222222-2222-4222-8222-222222222222'
   AND status NOT IN ('SUCCEEDED', 'DEAD_LETTER')
RETURNING id;                       -- expect 0 rows (idempotent)

-- (6) pending count must be 0
SELECT count(*) AS pending_reconciliation_rows
  FROM atithi_v14.payout_outbox
 WHERE status = 'PENDING_RECONCILIATION';   -- expect 0

-- (7) settled state: SUCCEEDED + uppercase UTR + exact paise
SELECT status, provider_utr, amount_paise, settled_at IS NOT NULL AS settled
  FROM atithi_v14.payout_outbox
 WHERE tenant_id = '11111111-1111-4111-8111-111111111111'
   AND id = '22222222-2222-4222-8222-222222222222';
-- expect: SUCCEEDED | UTR4C1E9A22 | 125000 | t

-- (8) DEAD_LETTER rows stay immutable: this MUST raise
--     'Terminal payout_outbox rows (SUCCEEDED / DEAD_LETTER) are immutable ...'
INSERT INTO atithi_v14.payout_outbox
  (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts)
VALUES
  ('11111111-1111-4111-8111-111111111111',
   '33333333-3333-4333-8333-333333333333',
   'p0d-034e-closure-dead-letter', 125000, 'IMPS', 'DEAD_LETTER', 5, 5);

UPDATE atithi_v14.payout_outbox
   SET status = 'SUCCEEDED', provider_utr = 'UTR4C1E9A22'
 WHERE tenant_id = '11111111-1111-4111-8111-111111111111'
   AND id = '33333333-3333-4333-8333-333333333333';   -- expect: RAISE EXCEPTION (trigger)

-- (9) a late webhook must NOT revive the DEAD_LETTER row
UPDATE atithi_v14.payout_outbox
   SET status = 'SUCCEEDED', provider_utr = 'UTR4C1E9A22'
 WHERE tenant_id = '11111111-1111-4111-8111-111111111111'
   AND id = '33333333-3333-4333-8333-333333333333'
   AND status NOT IN ('SUCCEEDED', 'DEAD_LETTER')
RETURNING id;                       -- expect 0 rows

ROLLBACK;   -- drill only; leave the live cluster untouched
SQL
```

---

## 5. Files changed by this proof

| Path | Change | Note |
|---|---|---|
| `docs/P0D_034e_CLOSURE_PROOF.md` | **new** | this document; blob SHA pinned in `scripts/audit-inherited-exact-blobs.json` (`count` 1036 → 1037) |
| `scripts/audit-inherited-exact-blobs.json` | edit | one added `blobs` entry for the document above (`docs/` is a frozen path, so the blob is content-bound) |
| `scripts/check-ui-rollout-gates.mjs` | edit | the new `docs/` path is added to `V4_08A1_ALLOWED_PATHS` so the frozen-paths gate accepts it **on this branch**: the audit-blob manifest is only consulted when the checked-out ref is `audit/**` (or local `main`), so a new frozen-path file raised on an `arena/*` branch needs the explicit allowlist entry (`scripts/check-ui-rollout-gates.mjs` is itself on that allowlist) |

**No application code, no migration, no test file and no metric was modified.** The 288-destination
metric stays **`VERIFIED = 0/288`**.

---

## 6. Verification transcript (verbatim sandbox output)

### 6.1 Local PostgreSQL 16 availability — `NO_LOCAL_PG16`

```console
$ command -v psql        -> (absent)
$ command -v pg_ctl       -> (absent)
$ command -v initdb       -> (absent)
$ command -v pg_basebackup-> (absent)
$ command -v postgres     -> (absent)
$ ls -d /usr/lib/postgresql/* -> (absent)
$ command -v docker       -> (absent)
```

### 6.2 `0 CASCADE` across all migrations — empty output

```console
$ grep -rniE 'on delete cascade|drop .* cascade|truncate .* cascade' db/migrations/
(no output)
```

### 6.3 Migration inventory

```console
$ ls db/migrations/*.sql | wc -l
65
$ ls db/migrations/ | tail -6
033z_webhook_egress_guard.sql
034_v4_08h3_settings_governance.sql
034b_venue_zone_geometry.sql
034c_finance_shift_close_integrity.sql
034d_gm25_canonical_utr.sql
034e_payout_outbox_pending_reconciliation.sql
```

### 6.4 The two proof suites — 9/9 PASS, 0 skips, 0 failures

See the raw TAP transcript in `§3.2` (process exit code `0`).

### 6.5 288-destination cross-slice reconciliation — unchanged

```console
$ node scripts/check-all-slices-reconciliation.mjs --strict
=== 288-DESTINATION CROSS-SLICE RECONCILIATION (manifest=288) ===
...
Raw Slice Unique Sum:   352
effectiveUniqueCount:   288 / 288
Covered Unique IDs:     288 / 288
```

**`VERIFIED = 0/288` — unchanged by this proof.**

### 6.6 Repository gates run on the final tree

| Command | Purpose | Result |
|---|---|---|
| `node scripts/check-secrets.mjs` | zero embedded credentials / dangerous DOM sinks / blueprint leaks | see commit message for the verbatim run |
| `node scripts/check-ui-rollout-gates.mjs` | frozen paths, baseline protection, non-increasing ratchets | see commit message for the verbatim run |

---

## 7. Open items (explicitly NOT closed by this document)

1. **Live double-apply of `034e`** on PostgreSQL 16 — CI-owned (`.github/workflows/ci.yml`,
   `postgres16` job, `034*` prefix loop, pass 1 & pass 2 + remigration).
2. **Live row-level transition / settlement / immutability** — the `§4` harness, unexecuted here.
3. **Live pending-count → `0`** and **live uppercase-UTR round-trip** — same harness, steps (6) and (7).
4. `server/payoutWorker.pendingReconciliation.test.ts` is an **offline mock-pool** test. It proves
   the emitted SQL and the state machine; it is **not** a substitute for the live proof and must
   not be reported as one.

**Verdict: `PARTIAL`** — SQL-level and offline-test-level closure **proven**; live PostgreSQL 16
closure **outstanding** and handed over as an executable harness (`§4`) owned by the `postgres16`
job.
