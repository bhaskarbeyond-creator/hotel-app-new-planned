# CORE-T15-R5 — money & sql-template ratchet locations (read-only forensic, NOT applied)

**Question.** `[V4-CORE-T15-R5]` (`server/v4CoreLaneWiring.test.ts:240` — *"both guard CLIs are wired
through package.json and exit 0 on the real tree"*) fails because two ratchets regressed. Which exact
`file:line` sites pushed `money server/` past `179` (now `182`) and `sql-template server/` past `572`
(now `573`), and what is the minimal safe fix? **Scope:** read-only — both guards were executed
read-only, no repo file was edited, and no fix is applied here.
Base: `origin/audit/v4-isolated-slices` = `60344540d42cf598ea8c5da93ad29358df65c956` (branch already
rebased onto it; upstream tip unchanged). Ratchet baseline commit: `8c0ba23`.
## 1. Verbatim guard output (both CLIs, read-only)
| guard | command | exit | failing check | detail |
|---|---|---|---|---|
| money | `npx tsx scripts/verify-v4-money-payout-contracts.ts --json` | **1** | result `[1]` *server/ money-violation count does not grow past its ratchet* | `server/ violations 182 > ratchet 179` |
| sql-template | `npx tsx scripts/verify-v4-sql-template-safety.ts --json` | **1** | result `[1]` *server/ unsafe-interpolation count does not grow past its ratchet* | `server/ unsafe=573 exceeds ratchet 572` |
Every other check is `PASS` in both guards (16 checks: money 15/16; sql 8 checks, 7/8) — including the
`src/` ratchets (`src/ 124 <= 124`, `src/ unsafe=28 <= 28`), the 9-file zero-tolerance set, the
positive controls, and the frozen legacy allowlist. **The two failures are isolated to `server/`.**
Ratchet constants: `scripts/verify-v4-money-payout-contracts.ts:150` (`total: 179`), `:152` / `:155`
(per-code), check at `:198`; `scripts/verify-v4-sql-template-safety.ts:102` (`{ server: 572, src: 28 }`),
check at `:118-121`.
## 2. The delta, measured against the ratchet baseline
Baseline `8c0ba23` (the commit that set these constants) materialised read-only with
`git archive 8c0ba23 server src scripts package.json tsconfig.json | tar -x -C /tmp/base` and both
guards re-run there: money `server/ 179 <= 179` and sql `server/ unsafe=572 <= 572`, **both exit 0**.
Re-running the same scanners over both trees and diffing the violation sets gives an exact, additive
delta — nothing was removed (`REMOVED: 0` money, and the 7 SQL "new"/6 "removed" pairs are the same
three `payoutWorker` sites plus three `v4PendingAgencyApi` sites shifted by line numbers).

| guard | metric | ratchet | baseline | now | delta |
|---|---|---|---|---|---|
| money | `server/` total | 179 | 179 | **182** | **+3** |
| money | `RAW_NUMBER_PAISE_CAST` | 9 | 9 | **11** | **+2** |
| money | `NONZERO_WORKER_FEE_PAISE` | 144 | 144 | **145** | **+1** |
| money | `PARSE_FLOAT_OR_INT_PAISE` / `FLOAT_RUPEE_MATH` / `FORBIDDEN_BALANCE_FIELD` / `UNSAFE_ZOD_PAISE_NUMBER` | 0/0/2/24 | same | same | 0 |
| sql-template | `server/` unsafe interpolations | 572 | 572 | **573** | **+1** |
Per-file: **money +3 = 100 % `server/v4ExternalMockContracts.test.ts`** (0 → 3);
**sql-template +1 = 100 % `server/payoutWorker.ts`** (3 → 4). No other file moved.
## 3. The exact offending sites
| # | file : line | code / expression | source |
|---|---|---|---|
| M1 | `server/v4ExternalMockContracts.test.ts:884` | `RAW_NUMBER_PAISE_CAST` | `TotIg: Number(serialized.grossTotalPaise) / 100,` |
| M2 | `server/v4ExternalMockContracts.test.ts:885` | `RAW_NUMBER_PAISE_CAST` | `TotIn: Number(serialized.grossTotalPaise) / 100,` |
| M3 | `server/v4ExternalMockContracts.test.ts:944` | `NONZERO_WORKER_FEE_PAISE` | `assert.throws(() => calculateGstInvoice(irnInvoice({ workerFeePaise: 100n })));` |
| S1 | `server/payoutWorker.ts:347` | unsafe interpolation `appendLastErrorSql()` | `last_error = ${appendLastErrorSql()}` — inside the `SET status = 'PENDING_RECONCILIATION'` update |
Pre-existing (not new, do not touch): `server/payoutWorker.ts:289`, `:319`, `:375` (same
`appendLastErrorSql()` pattern) and the three `server/v4PendingAgencyApi.ts` `cursorClause`
interpolations (`:768`, `:804`, `:890`).
## 4. Why the guards regressed (the two independent causes)
* **Money: a new *test* file moved the production ratchet.** The money scanner walks `server/`
  wholesale, so `*.test.ts` files count; the sql scanner explicitly excludes them
  (`scripts/verify-v4-sql-template-safety.ts:56-57` — `isProductionSource`). `server/v4ExternalMockContracts.test.ts`
  (the 33-test external mock/contract suite) landed with **0 → 3** violations: two paise→rupee
  `Number(...)` casts and one nonzero worker-fee literal. The `src/` ratchet did not move.
* **Sql: one new production interpolation.** `server/payoutWorker.ts` gained a 4th
  `appendLastErrorSql()` interpolation in the `PENDING_RECONCILIATION` update (the `034e`
  reconciliation path). The helper (`server/payoutWorker.ts:157-162`) returns a **constant** SQL
  fragment whose only value is the bind placeholder `$5`, so there is no injection — but the scanner
  cannot prove a function call is constant, so it counts as unsafe.
## 5. Minimal safe fix suggestions (NO code edits proposed here)
**Preferred — remove the violations, change no ratchet (both guards stay at 179 / 572):**

* **M1/M2** (`server/v4ExternalMockContracts.test.ts:884-885`): drop the `Number(paise)` cast and
  convert in exact BigInt first (e.g. `Number(serialized.grossTotalPaise / 100n)`), or route the
  value through the repo's approved paise parser (`parseStrictPaiseInput` /
  `exactNonNegativeLegacyPaise`, the discipline cited at
  `scripts/verify-v4-money-payout-contracts.ts:147-148`). The exact accepted form must be chosen
  against the scanner rule at `server/v4MoneyContractGuard.ts:724`.
* **M3** (`server/v4ExternalMockContracts.test.ts:944`): express the nonzero worker fee in a form
  the `NONZERO_WORKER_FEE_PAISE` rule (`server/v4MoneyContractGuard.ts:786`) does not flag, keeping
  the test's intent (a nonzero fee must be rejected). Re-run the guard to confirm `182 → 179`.
* **S1** (`server/payoutWorker.ts:347`): the fragment is SQL text, so it cannot become a bind
  parameter. Either inline the constant `CASE … END` text at that one site (no interpolation → the
  scanner sees a placeholder-only statement), or hoist it to a module-level constant that the
  scanner's *proven static constant* path accepts (`collectProvenStaticConstantNames`,
  `server/v4SqlTemplateSafetyCheck.ts`). Either way `573 → 572` with the ratchet untouched.

**Explicitly NOT acceptable:**

* **Do not widen the money allowlist.** It is frozen at `src/domain/waveCClient.ts`
  (`server/v4MoneyContractGuard.ts:21`); guard result `[3]` proves it "cannot widen silently".
* **Do not silence a per-code ratchet** (`RAW_NUMBER_PAISE_CAST` 9→11, `NONZERO_WORKER_FEE_PAISE`
  144→145) by raising the numbers to match the code. The money ratchet is "lowering only"
  (`scripts/verify-v4-money-payout-contracts.ts:141-143`).
* **Do not exclude test files from the money scan** to make the number fall — that removes coverage
  the guard deliberately has, and the sql guard's exclusion is *not* a precedent for the money guard.
* **Do not skip or relax `[V4-PROMO-04]` / `zeroFakeWiredEnforced`** to get `CORE-T15-R5` green.
* **Last resort only:** an owner-authorised raise of `SQL_RATCHET.server` `572 → 573`
  (`scripts/verify-v4-sql-template-safety.ts:102`) **in the same diff**, with the authorisation
  written out — that is a ratchet weakening, so it must not be done silently.
## 6. Acceptance assertions (A1-A6)
| id | assertion |
|---|---|
| A1 | `npx tsx scripts/verify-v4-money-payout-contracts.ts --json` exits **0**, result `[1]` reports `server/ 179 <= 179`, and `countsByCode` is back to `{RAW_NUMBER_PAISE_CAST: 9, PARSE_FLOAT_OR_INT_PAISE: 0, FORBIDDEN_BALANCE_FIELD: 2, NONZERO_WORKER_FEE_PAISE: 144, FLOAT_RUPEE_MATH: 0, UNSAFE_ZOD_PAISE_NUMBER: 24}` |
| A2 | `npx tsx scripts/verify-v4-sql-template-safety.ts --json` exits **0**, result `[1]` reports `server/ unsafe=572 <= 572` |
| A3 | the diff touches only the 4 named sites (+ the helper/proof change for S1); `MONEY_RATCHET` and `SQL_RATCHET` constants are **unchanged** |
| A4 | `server/v4CoreLaneWiring.test.ts:240` (`[V4-CORE-T15-R5]`) passes with both CLIs exiting 0 on the real tree |
| A5 | `src/` ratchets stay at `124` and `28`; the zero-tolerance 9-file set stays at 0 violations / 0 P0 |
| A6 | `DEFAULT_LEGACY_ALLOWLIST` (`server/v4MoneyContractGuard.ts:21`) is byte-identical, and both guards' positive controls still pass (the sql guard's P0 control still catches a request-controlled interpolation) |
## 7. Reproduce (read-only)
Reproduce (read-only): `npx tsx scripts/verify-v4-money-payout-contracts.ts --json` (exit 1, 182 > 179) · `npx tsx scripts/verify-v4-sql-template-safety.ts --json` (exit 1, 573 > 572) · `git archive 8c0ba23 server src scripts package.json tsconfig.json | tar -x -C /tmp/base` then re-run both CLIs inside `/tmp/base` (exit 0, 179 <= 179 / 572 <= 572).
## 8. Status
`SPEC / NOT APPLIED`. `src/` edits: 0. Protected blobs changed: 0 — only this document is added and
one line appended to `scripts/audit-inherited-exact-blobs.json`. No guard, ratchet, scanner or
`server/` file is modified; both CLIs were executed read-only against a scratch copy of the baseline
tree in `/tmp`, never against the working tree.
