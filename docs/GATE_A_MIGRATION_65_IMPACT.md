# GATE_A — MIGRATION COUNT 65 IMPACT (read-only forensic, NOT applied)

**Question.** Which files in `server/`, `scripts/` and `db/rollback.sql` pin the migration count `64`,
now that the live set is `65` (64 + `034e`) — and is `034e` rollback-safe? **Scope:** read-only; no
`src/`, `server/`, `scripts/` or `db/` edit. This PR adds only this document and one line to
`scripts/audit-inherited-exact-blobs.json`. Base: `origin/audit/v4-isolated-slices` =
`07c4b77725b3de66cb3bacd050b54b33f248ea05`.

## 1. Live count vs pinned count

* `db/migrations/*.sql` = **65**; `034e_payout_outbox_pending_reconciliation.sql` is the 65th (repo
  comment `server/pg.integration.test.ts:2032` names its introducing commit `e8ba250`).
* `db/migration-slices/*.sql` = 7 — a separate corpus **not** counted by any of the three pins.
* All three pins read the directory **at runtime** (no snapshot constant), so `034e` moved them
  64 → 65 without editing a pinned file. The comments are explicit that exact equality is the
  point: *"any further migration must be declared here"* (`server/v4MigrationOrderGuard.test.ts:210`).

## 2. The pins — every site that asserts `64`

| id | file : line | assertion | number source | protected blob SHA |
|---|---|---|---|---|
| P1 | `server/v4BlueprintReuseMappingGuard.test.ts:103` | `assert.equal(count, 64, \`expected 64 migrations, found ${count}\`);` | `sqlFiles(MIG_DIR).length` (`:100`); `MIG_DIR=db/migrations` (`:25`); `*.sql` only (`:41-47`) | `4f8ddd6e610c275458832aa95e244c97a5ecba75` |
| P2 | `server/v4MigrationOrderGuard.test.ts:212` | `assert.equal(report.stats.migrationCount, 64);` | `migrations.length` (`server/v4MigrationOrderGuard.ts:486`); `readdirSync(migDir)` (`:189`) | `2e652347f6792d40925e28f2f011d705c90a5de4` |
| P3 | `server/v4SqlMigrationLintRules.test.ts:320` | `assert.equal(files.length, 64);` (title `:310`) | `readdirSync(db/migrations).filter(.sql)` (`:311-316`) | `5b2842877fb413e002b31e1923679e7b34ccfb1d` |

Supporting counter (not an assertion): `server/v4MigrationOrderGuard.ts:486` — sole source of P2,
unchanged if P2's literal moves to 65. Protected `3d5d337b482c2bbc483657d9b900d6b6fe26e4b6`.

**Sweep completeness.** P1-P3 are the only sites whose asserted subject is a migration/file count. A
repo-wide sweep of `server/`, `scripts/` and `db/rollback.sql` found 117 assertion-shaped `64`
literals; the other 114 assert digest/hex/buffer lengths, never a count (e.g.
`server/adminMfa.test.ts:530`, `server/waveS.test.ts:661`).

## 3. `scripts/` — no count pin (negative finding)

Zero scripts assert a migration count of `64`. The surviving `64` literals are unrelated:
`scripts/check-verification-evidence.mjs:8,18` (`[0-9a-f]{64}` hash shape),
`scripts/check-wave-c-contracts.mjs:61` (`/^[0-9a-f]{64}$/`), `scripts/check-zero-mock-hygiene.mjs:228`
(`.slice(0, 64)`). Migration counters in `scripts/` are **dynamic**, so they already absorb 65:
`scripts/check-pre-ci-readiness.mjs:951` (`prefixes.totalFiles`),
`scripts/check-not-available-promotion-ready.mjs:806` (`sqlCorpus.migrationFiles.length`),
`scripts/check-ci-workflow-integrity.mjs:404-416` (re-reads the disk corpus; protected
`aeed66477963b3b8d7ded50d9fe4b9c5ba67ea47`), and `scripts/check-gm25-pg16-schema.mjs:42` (applies
every `db/migrations/*.sql` except `033h`, so `034e` is already in its apply set).
**Impact:** no `scripts/` change is required for 64 → 65.

## 4. `db/rollback.sql` — no count pin; the `034e` rollback surface

`db/rollback.sql` (684 lines, protected `a55185b1a424ba5df0de3d0202ff2543c0b418a8`) holds **no** count
literal. It is validated structurally by `server/v4MigrationOrderGuard.ts:351-450`
(`validateRollbackSql`: zero `CASCADE`, balanced `BEGIN`/`COMMIT`, child-before-parent drops;
`UNSAFE_ROLLBACK_CASCADE` `:372`, `ROLLBACK_ORDER_VIOLATION` `:413`/`:436`).
`034e` is **constraint-only**: its DO block (`:16-44`) re-declares the `atithi_v14.payout_outbox.status`
CHECK — `DROP CONSTRAINT` (`:38`) then `ADD CONSTRAINT` (`:40`) adding `PENDING_RECONCILIATION`. It
creates no table, index, trigger or function, so:
* **No new DROP statement is required** — the swapped CHECK dies with the table at
  `db/rollback.sql:412` (`DROP TABLE IF EXISTS atithi_v14.payout_outbox;`). Contrast `034c`, which needed
  explicit constraint/index drops because its table is intentionally kept (`db/rollback.sql:7-17`).
* **Ordering and zero-`CASCADE` are unchanged** — no new function, so the function-drop block
  (`db/rollback.sql:655-682`) and this table's trigger drops (`:171-173`) stay child-first, and the
  no-`CASCADE` rule (`db/rollback.sql:1`) still holds.

## 5. `034e` rollback-safety checks (R1-R7)

| id | check | evidence |
|---|---|---|
| R1 | `034e` creates no TABLE/INDEX/TRIGGER/FUNCTION | `grep -nE "(CREATE\|DROP) +(TABLE\|INDEX\|TRIGGER\|FUNCTION\|TYPE\|SCHEMA)" db/migrations/034e_payout_outbox_pending_reconciliation.sql` → no hits |
| R2 | rollback covers the changed object | `db/rollback.sql:412` drops `atithi_v14.payout_outbox`; the swapped CHECK cannot orphan |
| R3 | rollback stays zero-CASCADE | `grep -nP "DROP\s+.*\bCASCADE\b" db/rollback.sql` → no hits (header `:1`) |
| R4 | re-migration is idempotent | `034e:37` skips the swap when the CHECK already lists `PENDING_RECONCILIATION`; `034e:33-35` raises if the 001-era CHECK is absent → the drill must start at 001 |
| R5 | terminal-immutability trigger untouched | `034e` never references `guard_payout_outbox_update` (`server/payoutWorker.pendingReconciliation.test.ts:246`); `db/rollback.sql:673` drops it only in the rollback direction |
| R6 | rollback-order validator stays clean | `verifyMigrationSetAndRollback` (`server/v4MigrationOrderGuard.ts:457-494`) must report `ok === true`; `rollbackDropSchemas === 1` (`server/v4MigrationOrderGuard.test.ts:217`) |
| R7 | post-rollback re-migration restores all 6 statuses | `034e:40` allowlist `PENDING, DISPATCHING, RETRY_WAIT, PENDING_RECONCILIATION, SUCCEEDED, DEAD_LETTER` |

**Status of R1-R7: SPEC.** R1-R3 are static sweeps runnable offline; R4-R7 need a live PG16, which
this workspace does not have — **`UNVERIFIED`** against a real database here.

## 6. Gate A impact and the minimal honest fix

* Three suites fail today by exact equality (P1-P3). Blast radius: 3 test files + 1 counter module,
  0 scripts, 0 rollback statements, 0 `src/` files.
* Minimal fix (**not applied**): move each literal `64` → `65` and add a
  `// 65 adds 034e_payout_outbox_pending_reconciliation.sql` comment in the existing style
  (`server/v4MigrationOrderGuard.test.ts:208-211`, `server/v4BlueprintReuseMappingGuard.test.ts:101-102`,
  `server/v4SqlMigrationLintRules.test.ts:317-319`), then re-pin the 4 protected blobs.
* Do **not** relax the assertions to `>= 64` — exact equality is the declared contract.
* Test wiring: the three suites are **not** in `package.json` `scripts.test` (exact string membership);
  `.github/workflows/ci.yml` runs explicit per-file suites (`:54-81`) — whether CI executes these three
  files is **not asserted here**, no CI run was performed.
* `034e` must stay in `db/migrations/`: moving it to `db/migration-slices/` would change P1/P3's corpus
  without changing the literal and would break `scripts/check-gm25-pg16-schema.mjs:42`.

## 7. Reproduce (read-only)
`ls db/migrations/*.sql | wc -l` (65) · `grep -rn "assert.equal(count, 64" server/` · `grep -rn "migrationCount, 64" server/` ·
`grep -rn "files.length, 64" server/` · `grep -rnE "(CREATE|DROP) +(TABLE|INDEX|TRIGGER|FUNCTION)" db/migrations/034e_*.sql` · `grep -nP "DROP\s+.*\bCASCADE\b" db/rollback.sql`

## 8. Status
`SPEC / NOT APPLIED` — `src/` edits 0, protected blobs changed 0; only this doc + one appended pin line.
