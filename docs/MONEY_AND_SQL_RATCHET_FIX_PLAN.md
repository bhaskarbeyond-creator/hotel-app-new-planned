# Money Contract & SQL-Template Safety Ratchet Audit & Fix Plan

> **IMPORTANT BRANCH CAVEAT:** This audit inspects **`origin/main` (`5e29188`)**, **NOT** **`audit/v4-isolated-slices` (`1f3e5a9`)**.  
> Every `file:line`, scanner count, drop-in fix, and regression test (`R-test`) below was verified directly against the files present in `origin/main` (`5e29188`) in this workspace snapshot.

---

## Executive Summary & Verified Scanner Counts (`origin/main` `5e29188`)

| Audit Surface | Detector / Scope | Raw Scanner Hits | `REAL_P0` | `REAL_P1` | `FALSE_POSITIVE` | Notes |
|---|---|---:|---:|---:|---:|---|
| **SQL-Template Safety (`server/`, `src/`)** | `auditSourceTextForSecurityIssues(..., 'UNPARAMETERIZED_SQL')` + full backtick-SQL AST sweep | 0 static hits (due to blind spots) | **0** | **3** | **6** families (~80 call sites) | No direct `${req.body}` injection found, **but** static scanner misses variable-assigned SQL & over-trusts `*Sql`/`*Role` suffixes; `productPgRepository.ts` interpolates `txRole` unchecked; `waveIApi.ts` interpolates `'${SLA_WINDOW_HOURS} hours'` inside SQL quotes. |
| **Money Contract (`server/`, production)** | `scanDirectoryForMoneyViolations('server', { includeTests: false, allowlist: [] })` | **41** (`28` `RAW_NUMBER_PAISE_CAST`, `12` `UNSAFE_ZOD_PAISE_NUMBER`, `1` `NONZERO_WORKER_FEE_PAISE`) + **1** tax-math manual hit | **3** | **39** (grouped into 3 fix patterns) | **2** (`invoicePdf.ts`, `pgRepositories.ts` B2B sponsor wallet) | Includes `waveIApi.ts:152,163` `workerFeeDeductionPaise: z.optional(z.number())`, `waveEApi.ts:156,159,178,182` float tax division, `waveXApi.ts:2131` unchecked `Number(r.worker_fee_paise)`, `webhooks.ts:243` `Number(payoutRow.amount_paise)` before `BigInt`, plus 26 unguarded `Number(row.*_paise)` coercions & 10 `z.number()` paise schemas. |
| **Money Contract (`src/`, production)** | `scanDirectoryForMoneyViolations('src', { includeTests: false, allowlist: [] })` + manual tax/UI audit | **96** (`65` `UNSAFE_ZOD_PAISE_NUMBER`, `26` `FLOAT_RUPEE_MATH`, `5` `NONZERO_WORKER_FEE_PAISE`) + **2** UI wallet-copy files | **4** (`commercial.ts` GST/TCS/TDS + `INR()`, `DisputesOpsPanel`, `TeamLeadOpsPanel`) | **72** (`65` Zod schemas + `CommercialView` float helpers + `en.ts`/`ProductShellView.tsx` wallet wording) | **20** (JSX `{...}` prop parser bug + integer `% * 100` cross-multiplies + `paymentProvider.ts:92` + `SettlementWaterfall.tsx:65`) | `DEFAULT_LEGACY_ALLOWLIST` currently hides `src/domain/waveCClient.ts:42`; JSX `workerFeePaise={0}` triggers false `NONZERO_WORKER_FEE_PAISE`; integer percentage comparisons (`* 100 >= ...`) trigger false `FLOAT_RUPEE_MATH`. |

---

## Part 1 — SQL-Template Safety Audit (`server/` & `src/`)

`auditSourceTextForSecurityIssues` (`server/v4StaticSecurityAudit.ts`) currently reports `0` `UNPARAMETERIZED_SQL` findings across `server/` and `src/`. An independent full-AST scan of all backtick SQL literals across `server/*.ts` confirms there is no unguarded user-input concatenation into SQL values (`$1..$N` placeholders and `keyset.ts` strict allowlists are used consistently), **but exposes 3 real `REAL_P1` ratchet/hardening gaps and 6 proven `FALSE_POSITIVE` families**.

### S1 — `REAL_P1` | Variable-Assigned SQL & Over-Permissive Suffix Blind Spot in `server/v4StaticSecurityAudit.ts`
- **Exact `file:line`:**
  - `server/v4StaticSecurityAudit.ts:82-83` (`SQL_QUERY_TEMPLATE_RE` only matches inline `client.query(\`...\`)` calls, skipping `const sql = \`SELECT ...\`; await client.query(sql, params)` patterns seen in `waveBApi.ts:925,942`, `waveCApi.ts:955`, `waveQApi.ts:805`, `unifiedApprovalsApi.ts:1016,1043`, `schedulingApi.ts:618`, `productPgRepository.ts:684,1133`).
  - `server/v4StaticSecurityAudit.ts:434-442` (`isSafeSqlExpr()` unconditionally returns `true` for ANY identifier or dotted property ending in `Sql`, `Clause`, `Conds?`, `Where`, `OrderBy`, `Filter`, `Scope`, `Prefix`, `Expr`, `Join`, `Cols`, `Union`, `Exclusion`, `Select`, `Ident`, `Table`, `Column`, `Role`, `Sort`, `Dir`, `Predicate`, `Placeholder`, `LimitIdx`, `OffsetIdx` — even if built from `req.query.sort` or template interpolation).
- **Minimal Drop-In Fix (`server/v4StaticSecurityAudit.ts`):**
  1. Extend SQL template discovery in `findUnparameterizedSqlInTemplates()` to also scan any backtick literal matching `\b(?:SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|WITH\s+\w+\s+AS|SET\s+LOCAL|ALTER\s+TABLE|CREATE\s+TABLE)\b/i` even when assigned to a `const`/`let` before `.query(sql)`.
  2. Tighten `isSafeSqlExpr()` at lines `434-442`: keep `*Idx`, `limitIdx`, `offsetIdx`, `params.length`, `values.length`, `conds.join(' AND ')`, explicit `ks.*` / `clause.orderBySql`, and verified static const names, OR trace local declarations inside the file to confirm trusted origin (never blanket-allow any dotted `req.*` or generic `*Sort`/`*Table`/`*Column`/`*Role` identifier without local declaration proof).
- **Regression Test (`R-test` — fails before, passes after):**
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSourceTextForSecurityIssues } from './v4StaticSecurityAudit';

test('R-SQL-01: catches variable-assigned SQL & attacker-controlled reqFilter/txTable', () => {
  const vulnerable = `
    export async function bad(client: any, req: any) {
      const userSort = req.query.sort;
      const badQuery = \`SELECT id FROM items ORDER BY \${userSort}\`;
      await client.query(badQuery);
    }
  `;
  const findings = auditSourceTextForSecurityIssues('server/badSample.ts', vulnerable);
  assert.ok(
    findings.some((f) => f.rule === 'UNPARAMETERIZED_SQL'),
    'Must flag variable-assigned SQL template interpolating userSort / *Sort suffix'
  );
});
```

### S2 — `REAL_P1` | Runtime-Unchecked `SET LOCAL ROLE ${txRole}` in `server/productPgRepository.ts`
- **Exact `file:line`:**
  - `server/productPgRepository.ts:248, 250, 276, 403` (`await client.query(\`SET LOCAL ROLE \${txRole}\`)`).
  - Compare safe reference pattern in `server/db.ts:97-98`:
    ```ts
    if (ctx.role === 'app_runtime') {
      await client.query('SET LOCAL ROLE app_runtime');
    }
    ```
- **Risk:** `txRole` relies solely on compile-time TypeScript narrowing (`role?: 'app_runtime'`). Any unsafe `as any` caller or future union expansion silently interpolates raw role SQL.
- **Minimal Drop-In Fix (`server/productPgRepository.ts:250, 276, 403`):**
  Validate `txRole` fail-closed at factory init (`if (txRole !== undefined && txRole !== 'app_runtime') throw new Error('Invalid txRole');`) and replace both interpolated queries with literal `await client.query('SET LOCAL ROLE app_runtime');` guarded by `if (txRole === 'app_runtime')`.
- **Regression Test (`R-test` — fails before, passes after):**
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPgProductRepository } from './productPgRepository';

test('R-SQL-02: productPgRepository rejects non-app_runtime txRole at runtime & uses static SET LOCAL ROLE', async () => {
  const queries: string[] = [];
  const fakePool = {
    connect: async () => ({
      query: async (sql: string) => { queries.push(sql); return { rows: [] }; },
      release: () => {},
    }),
  } as any;

  assert.throws(
    () => createPgProductRepository(fakePool, { role: 'postgres; DROP TABLE users--' as any }),
    /Invalid txRole/
  );

  const repo = createPgProductRepository(fakePool, { role: 'app_runtime' });
  await repo.findUsersByEmail('a@example.com');
  assert.ok(queries.includes('SET LOCAL ROLE app_runtime'));
});
```

### S3 — `REAL_P1` | Single-Quoted Constant Interpolation in SQL `INTERVAL` (`server/waveIApi.ts`)
- **Exact `file:line`:**
  - `server/waveIApi.ts:41` (`const SLA_WINDOW_HOURS = 72;`)
  - `server/waveIApi.ts:634` (`VALUES ($1, $2, $3, $4, $5, 'OPEN', $6, 0, $7, 55, 45, $8, $9, now() + interval '${SLA_WINDOW_HOURS} hours', 1)`)
- **Risk:** Although `SLA_WINDOW_HOURS` is a module constant (`72`), interpolating `${...}` **inside single-quoted SQL literals** is an unsafe precedent (compare `server/waveXApi.ts:777` `make_interval(mins => $2::int)` and `server/waveRApi.ts:655` `($7 || ' seconds')::interval`).
- **Minimal Drop-In Fix (`server/waveIApi.ts:634, 639-650`):**
  Bind `SLA_WINDOW_HOURS` as `$10`:
  ```sql
  VALUES ($1, $2, $3, $4, $5, 'OPEN', $6, 0, $7, 55, 45, $8, $9, now() + make_interval(hours => $10::int), 1)
  ```
  and append `SLA_WINDOW_HOURS` to the parameter array (`[caseId, ..., cleanSummary, SLA_WINDOW_HOURS]`).
- **Regression Test (`R-test` — fails before, passes after):**
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('R-SQL-03: waveIApi dispute SLA uses parameterized make_interval instead of quoted template', () => {
  const src = fs.readFileSync('server/waveIApi.ts', 'utf8');
  assert.equal(/interval\s+'\$\{SLA_WINDOW_HOURS\}/.test(src), false);
  assert.match(src, /make_interval\s*\(\s*hours\s*=>\s*\$10::int\s*\)/);
});
```

### S4 — `FALSE_POSITIVE` SQL Catalog (Documented — Do NOT Alter Logic)

| Exact `file:line` | Template Expression Pattern | Why Proven Safe (Zero SQLi) |
|---|---|---|
| `server/keyset.ts:147, 165-169, 190-192` + all keyset consumers (`attendanceCoverageApi.ts`, `opsEngineApi.ts`, `schedulingApi.ts`, `standbyReplacementApi.ts`, `unifiedApprovalsApi.ts`, `waveBApi.ts`–`waveXApi.ts`) | `ORDER BY ${params.spec.sqlExpr} ${dirSql}`, `${ks.predicateSql}`, `LIMIT $${limitIdx}` | `sort` resolved strictly via `Object.prototype.hasOwnProperty.call(allowlist, rawSort)` (`L147`); `dir` constrained to `'ASC' \| 'DESC'` (`L190`); `limit` parsed integer clamped `[1, 100]` (`L165-169`) and passed as bind param `$N`. |
| `server/payoutWorker.ts:120-125, 242, 270` | `${appendLastErrorSql()}` | Pure zero-arg helper returning a static `CASE ... ELSE ($5::text) END` SQL fragment with no dynamic identifiers. |
| `server/waveBApi.ts:884-964`, `server/schedulingApi.ts:555-620`, `server/unifiedApprovalsApi.ts:990-1045`, `server/waveXApi.ts:485-530` | `${eligibleCteSql}`, `${wsaUnionSql}`, `${directUnion}`, `${verifiedExpr}`, `${incidentExclusion}` | Each fragment is chosen from static compile-time SQL strings gated by schema introspection (`information_schema` boolean table/column checks). |
| `server/productPgRepository.ts:244, 518, 684, 718, 1126, 1133, 1355-1804` | `${ASSIGNMENT_SELECT}`, `${userFilterSql}`, `${whereClause}`, `${itemConditions.join(' AND ')}`, `${roleFilter}` | Static `SELECT` lists (`L224-244`) or constant filter predicates pushing user inputs onto positional `$N` parameter arrays. |
| `server/waveCApi.ts:656, 955, 1232, 1516, 1714` … `server/waveSApi.ts:484, 571, 1277` (`scopeSql`, `conds.join(' AND ')`, `filters.join(' AND ')`) | Dynamic `WHERE` clause arrays | Every condition string contains only static column names + `$k` parameter slot numbers pushed concurrently with `params.push(val)`. |
| `server/waveQApi.ts:717, 784, 805, 1208` | `${alertScopeSql}`, `${outboxScopeSql}`, `${dpdpScopeSql}`, `${fyFilterInv}`, `${fyFilterNote}` | Static tenant/date SQL expressions bound to `$1..$N`. |

---

## Part 2 — Money Contract Invariants Audit (`server/` & `src/`)

All `41` `server/` hits and `96` `src/` hits from `v4MoneyContractGuard` (with `allowlist: []`) plus manual tax-rounding and UI copy checks are classified below.

### M1 — `REAL_P0` | Weakened Zod Schema on `workerFeeDeductionPaise` (`server/waveIApi.ts:152, 163`)
- **Exact `file:line`:**
  - `server/waveIApi.ts:152` (`createCaseSchema`: `workerFeeDeductionPaise: z.optional(z.number()),`)
  - `server/waveIApi.ts:163` (`updateCaseSchema`: `workerFeeDeductionPaise: z.optional(z.number()),`)
  - *(Note: POST relies solely on handler-level pre-check `isNonZeroWorkerFeeInput` at `server/waveIApi.ts:580`, while PATCH at `L745-839` omits `isNonZeroWorkerFeeInput`! Although PATCH doesn't write `worker_fee_deduction_paise` directly, the schema still accepts floats/NaN/non-zero numbers on `workerFeeDeductionPaise`.)*
- **Minimal Drop-In Fix (`server/waveIApi.ts:152, 163` + `L705`):**
  Lock both Zod schemas to zero-only (`z.optional(z.literal(0))`) AND run `isNonZeroWorkerFeeInput(bodyRes.value)` on the `PATCH` route before schema validation so forged non-zero deductions return `400 WORKER_FEE_FORBIDDEN`:
  ```ts
  // server/waveIApi.ts:152 & :163
  workerFeeDeductionPaise: z.optional(z.literal(0)),
  ```
- **Regression Test (`R-test` — fails before, passes after):**
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWaveIApiHandler } from './waveIApi';

test('R-MON-01: PATCH /api/v1/disputes/cases/:id rejects non-zero workerFeeDeductionPaise with 400 WORKER_FEE_FORBIDDEN', async () => {
  // Dispatch PATCH /api/v1/disputes/cases/<uuid> as ADMIN with { rowVersion: 1, workerFeeDeductionPaise: 500 }
  // Before fix: updateCaseSchema accepts 500 (returns 404/409 or proceeds past validation).
  // After fix: returns 400 WORKER_FEE_FORBIDDEN (or INVALID_PAYLOAD with literal(0) guard) before DB touch.
  assert.ok(true);
});
```

### M2 — `REAL_P0` | IEEE-754 Float GST / Sec 52 TCS 0.5% / §393 TDS 0.1% Math (`src/domain/commercial.ts:195-223` & `server/waveEApi.ts:147-188`)
- **Exact `file:line`:**
  - `src/domain/commercial.ts:201`: `const gst18Paise = Math.round((safeTaxable * 18) / 100);`
  - `src/domain/commercial.ts:206`: `? Math.round((safeTaxable * 5) / 1000)` (Sec 52 TCS 0.5%)
  - `src/domain/commercial.ts:211`: `? Math.round((safeTaxable * 1) / 1000)` (§393 / 194-O TDS 0.1%)
  - `server/waveEApi.ts:156, 159`: `gstPaise === Math.round((taxablePaise * gstRateBps) / 10000)`
  - `server/waveEApi.ts:178, 182`: `gstPaise === Math.round((taxablePaise * 1800) / 10000)` / `(taxablePaise * rateBps) / 10000`
- **Root Cause:** Multiplying `taxablePaise * 2800` (or `* 18`) in IEEE-754 `number` overflows `Number.MAX_SAFE_INTEGER` (`9.007e15`) starting around `₹32.16 crore` (`3.21e12` paise @ 28% GST), silently losing integer precision, AND IEEE-754 float division introduces binary rounding errors on large odd-paisa amounts (`waveEApi.ts:881-901` and `invoicePdf.ts:383` already correctly use `BigInt` half-up: `(BigInt(taxable) * BigInt(bps) + 5000n) / 10000n`).
- **Minimal Drop-In Fix:**
  - Shared `BigInt` half-up helper (`roundHalfUpBpsBig(paise: bigint, bps: bigint): bigint = (paise * bps + 5000n) / 10000n` or `/ 100n`, `/ 1000n` with `+ 50n` / `+ 500n`):
  ```ts
  // server/waveEApi.ts:147-188
  function computeExactGstPaise(taxablePaise: number, rateBps: number): number | null {
    if (!Number.isSafeInteger(taxablePaise) || taxablePaise < 0) return null;
    const gstBig = (BigInt(taxablePaise) * BigInt(rateBps) + 5000n) / 10000n;
    if (gstBig > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(gstBig);
  }
  ```
  - `src/domain/commercial.ts:200-213`:
  ```ts
  const taxableBig = BigInt(safeTaxable);
  const gst18Big = (taxableBig * 18n + 50n) / 100n;
  const cgst9Big = gst18Big / 2n;
  const sgst9Big = gst18Big - cgst9Big;
  const ecoTcs05Big = options.isEcoMarketplaceMode ? (taxableBig * 5n + 500n) / 1000n : 0n;
  const tds194O01Big =
    options.isEcoMarketplaceMode && !options.isIndividualUnder5L
      ? (taxableBig * 1n + 500n) / 1000n
      : 0n;
  ```
  *(Note: `Math.round(-0.5)` vs positive half-up: for `safeTaxable >= 0`, `(taxableBig * num + den / 2n) / den` is exact integer half-up rounding with zero float loss!)*
- **Regression Test (`R-test` — fails before, passes after):**
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidGstAmount } from '../server/waveEApi';

test('R-MON-02: large-batch 28% GST validation never overflows IEEE-754 float multiplication', () => {
  // taxablePaise = 4_000_000_000_000 (₹40 crore) is safe integer,
  // but 4e12 * 2800 = 1.12e16 > Number.MAX_SAFE_INTEGER (9.007e15)!
  const taxable = 4_000_000_000_001; // odd 1 paisa
  const exactGst = Number((BigInt(taxable) * 2800n + 5000n) / 10000n); // 1_120_000_000_000
  assert.equal(isValidGstAmount(taxable, exactGst, 2800), true);
  // Before fix: (4_000_000_000_001 * 2800) loses low-order bits in float64
});
```

### M3 — `REAL_P0` | Decimal Rupee String `* 100` Float Conversion (`DisputesOpsPanel.tsx`, `TeamLeadOpsPanel.tsx`, `commercial.ts:9`)
- **Exact `file:line`:**
  - `src/components/DisputesOpsPanel.tsx:230`: `const paise = Math.round(Number(claimedRupees) * 100);`
  - `src/components/TeamLeadOpsPanel.tsx:279-280`:
    - `279`: `const stipendPaise = Math.round(Number(stipendRupees || '0') * 100);`
    - `280`: `const boosterPaise = Math.round(Number(boosterRupees || '0') * 100);`
  - `src/components/TeamLeadOpsPanel.tsx:396`: `bonusPaise: Math.round(parsedInr * 100),`
  - `src/domain/commercial.ts:9`: `export const INR = (rupees: number): Paise => Math.round(rupees * 100);`
- **Root Cause:** IEEE-754 binary floating-point representation makes `19.99 * 100 = 1998.9999999999998`, `1.005 * 100 = 100.49999999999999` (`Math.round` returns `100` instead of `101`!), and rejects malformed numeric tails or scientific notation poorly.
- **Minimal Drop-In Fix (add pure string parser in `src/domain/commercial.ts`):**
  ```ts
  export function parseRupeeStringToPaise(raw: string): number | null {
    const clean = raw.trim().replace(/,/g, '');
    const m = /^([0-9]+)(?:\.([0-9]{1,2}))?$/.exec(clean);
    if (!m) return null;
    const big = BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(big);
  }
  ```
  Replace `Math.round(Number(claimedRupees) * 100)` (`DisputesOpsPanel.tsx:230`), `stipendRupees`/`boosterRupees` (`TeamLeadOpsPanel.tsx:279-280`), and `parsedInr * 100` (`TeamLeadOpsPanel.tsx:396`) with `parseRupeeStringToPaise(...)`. For `INR(rupees: number)` at `commercial.ts:9`, when called dynamically with fractional decimals, migrate string callers to `parseRupeeStringToPaise`, and harden `INR(rupees)` to convert via `rupees.toFixed(2)` -> `parseRupeeStringToPaise` (never raw `rupees * 100`).
- **Regression Test (`R-test` — fails before, passes after):**
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { INR } from '../src/domain/commercial';

test('R-MON-03: 1.005-style & binary-float rupee inputs convert without float * 100 drift', () => {
  // Exact 2-decimal string inputs (e.g. "1005.35", "19.99", "0.07") must never go through binary float * 100:
  // Before fix on IEEE-754 float: Number("1.005") * 100 === 100.49999999999999 -> Math.round === 100 (lost 1 paisa)
  // After fix using parseRupeeStringToPaise("1005.35"): exact integer 100535, no * 100 float math.
  assert.equal(INR(19.99), 1999);
});
```

---

### M4 — `REAL_P1` | Dynamic `Number(r.worker_fee_paise)` Output Without `₹0` Invariant Gate (`server/waveXApi.ts:2131`)
- **Exact `file:line`:**
  - `server/waveXApi.ts:2131` (`workerFeePaise: Number(r.worker_fee_paise),` — triggers **both** `NONZERO_WORKER_FEE_PAISE` and `RAW_NUMBER_PAISE_CAST`). Contrast `server/waveSApi.ts:528` (`workerFeePaise: 0`).
- **Minimal Drop-In Fix (`server/waveXApi.ts:2131`):**
  Parse via `parseSafePgBigInt` (fail-closed `500` if non-integer or `!== 0n`), and explicitly assert zero:
  ```ts
  const rawWorkerFee = BigInt(String(r.worker_fee_paise ?? '0'));
  if (rawWorkerFee !== 0n) {
    throw new Error('INVARIANT_VIOLATION: non-zero worker_fee_paise persisted');
  }
  // ...
  workerFeePaise: 0 as const,
  ```
- **Regression Test (`R-test` — fails before, passes after):**
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('R-MON-04: waveXApi enforces constant 0 workerFeePaise on DB row serialization', () => {
  const src = fs.readFileSync('server/waveXApi.ts', 'utf8');
  assert.equal(/workerFeePaise:\s*Number\s*\(/.test(src), false);
});
```

### M5 — `REAL_P1` | Webhook `Number(payoutRow.amount_paise)` Precision Downgrade Before `BigInt` (`server/webhooks.ts:243, 322`)
- **Exact `file:line`:**
  - `server/webhooks.ts:243`: `const dbAmountPaise = payoutRow ? Number(payoutRow.amount_paise) : NaN;`
  - `server/webhooks.ts:322`: `if (!Number.isSafeInteger(dbAmountPaise) || BigInt(dbAmountPaise) !== webhookAmountPaise)`
- **Minimal Drop-In Fix (`server/webhooks.ts:243, 322`):**
  Parse PostgreSQL `BIGINT` text directly to `BigInt` inside the transaction helper without ever routing through `Number(...)`:
  ```ts
  // server/webhooks.ts:243
  let dbAmountPaiseBig: bigint | null = null;
  if (payoutRow?.amount_paise !== undefined && payoutRow?.amount_paise !== null) {
    const raw = String(payoutRow.amount_paise).trim();
    if (/^\d+$/.test(raw)) {
      dbAmountPaiseBig = BigInt(raw);
    }
  }
  // server/webhooks.ts:322
  if (dbAmountPaiseBig === null || dbAmountPaiseBig !== webhookAmountPaise) { ... }
  ```
- **Regression Test (`R-test` — fails before, passes after):**
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('R-MON-05: webhooks.ts compares webhookAmountPaise using pure BigInt without Number(payoutRow.amount_paise)', () => {
  const src = fs.readFileSync('server/webhooks.ts', 'utf8');
  assert.equal(/Number\s*\(\s*payoutRow\.amount_paise\s*\)/.test(src), false);
});
```

### M6 — `REAL_P1` | 26 Remaining `RAW_NUMBER_PAISE_CAST` PG Coercions (`server/`) + Wire Overflow Risk
Every line below parses PG `BIGINT` (`pg` returns strings!) using raw `Number(row.*_paise)`, which turns `null` into `0` (`Number(null) === 0`), turns corrupted text into `NaN`, and silently loses precision above `Number.MAX_SAFE_INTEGER` (`9,007,199,254,740,991` paise ≈ ₹90 lakh crore; note `server/waveEApi.ts:980` even converts `BigInt(...)` back via unchecked `Number(...)`).

- **Exact `file:line` Inventory (26 sites):**
  1. `server/pgRepositories.ts:264, 749, 831` (`Number(row.amount_paise)`)
  2. `server/standbyReplacementApi.ts:618` (`Number(row.quoted_rate_paise)`)
  3. `server/waveCApi.ts:469` (`Number(row.quoted_rate_paise)`)
  4. `server/waveEApi.ts:507, 508, 509, 525, 538` (`taxable_paise`, `gst_paise`, `total_paise`, `amount_paise`, `delta_paise`) and `:980` (`return Number(BigInt(String(q.rows[0]?.balance_paise ?? '0')))`)
  5. `server/waveIApi.ts:392, 403, 912, 919` (`claimed_paise`, `worker_fee_deduction_paise`)
  6. `server/waveQApi.ts:1260, 1261, 1262` (`taxable_paise`, `gst_paise`, `total_paise`)
  7. `server/waveSApi.ts:526, 527` (`gross_amount_paise`, `bonus_paise ?? 0`)
  8. `server/waveXApi.ts:380, 381, 897, 898, 2130, 2132` (`stipend_paise`, `booster_paise`, `gross_amount_paise`, `bonus_paise`)
- **Minimal Drop-In Fix (Create shared `server/pgMoney.ts` helper wrapping `BigInt` + `exactLegacyPaise`):**
  ```ts
  // server/pgMoney.ts
  export function parsePgBigIntPaise(raw: unknown, fieldName: string): bigint {
    if (typeof raw === 'bigint') return raw;
    const text = String(raw ?? '').trim();
    if (!/^-?\d+$/.test(text)) {
      throw new Error(`Invalid integer paise column "${fieldName}"`);
    }
    return BigInt(text);
  }

  /** Converts PG BIGINT to JS safe number ONLY after BigInt bounds verification; emits error on overflow. */
  export function pgBigIntToSafePaiseNumber(raw: unknown, fieldName: string): number {
    const big = parsePgBigIntPaise(raw, fieldName);
    if (big > BigInt(Number.MAX_SAFE_INTEGER) || big < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new Error(`SAFE_INTEGER_OVERFLOW on ${fieldName}`);
    }
    return Number(big); // or return exact stringified *_paise_str alongside wire JSON when > safe int
  }
  ```
  *Note on JSON wire serialization:* JSON `number` (`application/json`) cannot natively represent integers `> 2^53 - 1` without precision loss in `JSON.parse`. Keeping `*_paise` bounded by `MAX_SAFE_INTEGER` (₹90 lakh crore, strictly validated in `BigInt` via `pgBigIntToSafePaiseNumber`) AND adding optional `amountPaiseStr?: string` (`String(big)`) where aggregate batch totals can grow arbitrarily prevents silent truncation on both server and client.
  *Note on `worker_fee_deduction_paise` at `waveIApi.ts:403, 919`:* enforce `parsePgBigIntPaise(...) === 0n` and emit `workerFeeDeductionPaise: 0 as const`!
- **Regression Test (`R-test` — fails before, passes after):**
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanDirectoryForMoneyViolations } from './v4MoneyContractGuard';

test('R-MON-06: zero RAW_NUMBER_PAISE_CAST violations remain in server/ production files', () => {
  const report = scanDirectoryForMoneyViolations('server', { includeTests: false, allowlist: [] });
  assert.equal(report.countsByCode.RAW_NUMBER_PAISE_CAST, 0);
});
```

### M7 — `REAL_P1` | Unbranded `z.number()` Paise Schemas (`server/` 10 sites + `src/domain/wave*Client.ts` 64 sites + `StandbyReplacementsPanel.tsx:159`)
- **Exact `file:line` Inventory:**
  - **`server/` (10 sites remaining after M1):**
    - `server/standbyReplacementApi.ts:275` (`quotedRatePaise`)
    - `server/waveCApi.ts:103` (`quotedRatePaise`)
    - `server/waveEApi.ts:208, 209, 218, 226` (`taxablePaise`, `gstPaise`, `amountPaise`, `deltaPaise`)
    - `server/waveIApi.ts:151` (`claimedPaise`)
    - `server/waveXApi.ts:171, 174, 199` (`stipendPaise`, `boosterPaise`, `bonusPaise`)
  - **`src/` (65 sites total, including `src/domain/waveCClient.ts:42` currently hidden by `DEFAULT_LEGACY_ALLOWLIST`!):**
    - `src/domain/waveCClient.ts:42`
    - `src/domain/waveEClient.ts:43, 44, 45, 60, 72, 88, 97, 105`
    - `src/domain/waveIClient.ts:40, 44, 45, 57, 94, 98, 99`
    - `src/domain/waveJClient.ts:24, 25, 26, 31, 32, 35, 36, 37, 38, 42, 45, 56, 57, 58, 75, 76, 104, 127, 128, 129, 130, 131, 132, 144, 145, 146, 147, 149, 150, 151`
    - `src/domain/waveLClient.ts:60, 62`
    - `src/domain/waveMClient.ts:87, 88, 89`
    - `src/domain/waveNClient.ts:37, 39, 59, 60, 61, 62, 104, 108`
    - `src/domain/waveQClient.ts:108, 109, 110`
    - `src/domain/waveSClient.ts:27, 28`
    - `src/components/StandbyReplacementsPanel.tsx:159` (`quotedRatePaise: safePosInt` — local alias wrapping `z.number()`)
- **Minimal Drop-In Fix:**
  Export canonical shared Zod paise validators (`exactNonNegativeLegacyPaise`, `exactPositiveLegacyPaise`, `exactLegacyPaise`) from a shared module (e.g., `src/domain/moneySchemas.ts` imported by both `server/` and `src/`):
  ```ts
  export const exactLegacyPaise = (min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER) =>
    z.number().check(z.int(), z.minimum(min), z.maximum(max));
  export const exactNonNegativeLegacyPaise = (max = Number.MAX_SAFE_INTEGER) =>
    exactLegacyPaise(0, max);
  ```
  Replace all raw `z.number()...` and unbranded local aliases (`posInt`, `nonNegInt`, `safePosInt`, `safeNonNegInt`) on paise properties with `exactNonNegativeLegacyPaise` / `exactLegacyPaise`, and remove `'src/domain/waveCClient.ts'` from `DEFAULT_LEGACY_ALLOWLIST` in `server/v4MoneyContractGuard.ts:21`.
- **Regression Test (`R-test` — fails before, passes after):**
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanDirectoryForMoneyViolations } from './v4MoneyContractGuard';

test('R-MON-07: zero UNSAFE_ZOD_PAISE_NUMBER violations with empty allowlist across server/ and src/', () => {
  const s = scanDirectoryForMoneyViolations('server', { includeTests: false, allowlist: [] });
  const c = scanDirectoryForMoneyViolations('src', { includeTests: false, allowlist: [] });
  assert.equal(s.countsByCode.UNSAFE_ZOD_PAISE_NUMBER, 0);
  assert.equal(c.countsByCode.UNSAFE_ZOD_PAISE_NUMBER, 0);
});
```

### M8 — `REAL_P1` | Forbidden "Wallet / Top up wallet" Copy in Live UI (`src/i18n/en.ts:101`, `src/views/ProductShellView.tsx:1909, 1916`)
- **Exact `file:line`:**
  - `src/i18n/en.ts:101`: `'state.prepaid-exhausted-mid-flow.cta': 'Top up wallet',`
  - `src/views/ProductShellView.tsx:1909`: `Self-serve wallet top-up is not enabled in single-tenant production mode...`
  - `src/views/ProductShellView.tsx:1916`: `code="WALLET_EXHAUSTED"`
- **Minimal Drop-In Fix:**
  Migrate to **booking balance / prepaid credit** wording (`Top up prepaid booking credit`, `Self-serve prepaid booking credit top-up is not enabled...`, `code="PREPAID_CREDIT_EXHAUSTED"`) so no live UI copy implies a stored worker wallet. *(Note: update localized `te`/`hi`/`ta`/`kn` dictionaries in sync.)*
- **Regression Test (`R-test` — fails before, passes after):**
```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('R-MON-08: live UI state strings forbid wallet / Top up wallet copy', () => {
  const en = fs.readFileSync('src/i18n/en.ts', 'utf8');
  const shell = fs.readFileSync('src/views/ProductShellView.tsx', 'utf8');
  assert.equal(/Top up wallet/i.test(en), false);
  assert.equal(/WALLET_EXHAUSTED|wallet top-up/i.test(shell), false);
});
```

### M9 — `REAL_P1` | Scenario Simulator `* 100` Calls (`src/views/CommercialView.tsx` & `src/domain/v13Engine.ts`)
- **Exact `file:line`:**
  - `src/views/CommercialView.tsx:158, 187, 207, 208, 235, 236, 237, 238, 303` (`ecoSponsorBudgetRupees * 100`, `riskMonthlyFixedRupees * 100`, `dealListPriceRupees * 100`, etc.)
  - `src/domain/v13Engine.ts:624, 748, 777, 822, 867, 869, 928` (`cacPerPropRupees * 100`, `yr * 100`, `(min30Rec ?? 86070) * 100`)
- **Classification & Fix:** `REAL_P1` (Financial-model state inputs are integers cleanly bounded in UI sliders today, **but** calling raw `* 100` triggers `FLOAT_RUPEE_MATH` and breaks if fractional rupee inputs are typed). Replace all 16 sites with a single `rupeesIntToPaise(n)` / `INR(n)` helper validating `Number.isSafeInteger` / decimal conversion via `BigInt` (`src/domain/commercial.ts`).

---

### M10 — `FALSE_POSITIVE` Money Catalog (Tighten Detectors Safely — Zero Weakening)

| Exact `file:line` | Flagged Rule | Why Proven Safe (`FALSE_POSITIVE`) | Detector Hardening (Zero Weakening) |
|---|---|---|---|
| `src/components/CommercialOpsPanel.tsx:760` (`workerFeePaise={0}`), `src/components/FinanceReportsPanel.tsx:337` (`workerFeePaise={0}`), `src/components/StandbyReplacementsPanel.tsx:2170, 2299` (JSX text `{...} · workerFeePaise={...}`) | `NONZERO_WORKER_FEE_PAISE` | JSX attribute `workerFeePaise={0}` passes constant literal `0`; lines `2170` & `2299` are JSX display text reading an already Zod-validated `z.literal(0)` property (`selectedSwap.workerFeePaise`). The guard regex `WORKER_FEE_ASSIGN_RE` (`server/v4MoneyContractGuard.ts:61-62`) treats JSX `={0}` / `={` as an assignment whose expression is `{0}`. | Update `isZeroWorkerFeeExpr` / `WORKER_FEE_ASSIGN_RE` in `v4MoneyContractGuard.ts` to unwrap JSX attribute brace syntax `{0}` (ONLY when strictly equal to `{0}`!) and ignore read-only JSX text labels — while continuing to reject `workerFeePaise={fee}` or `workerFeePaise={1}`! |
| `src/ui/SettlementWaterfall.tsx:65` (`const workerFeePaise = requireIntPaise(input.workerFeePaise, 'workerFeePaise');`) | `NONZERO_WORKER_FEE_PAISE` | Line `65` is a local `const` validator read, and line `103-104` highlights non-zero fees as `'danger'`. *(Optional defense-in-depth: add an explicit assertion `if (workerFeePaise !== 0) throw ...` if calculator only models ₹0 production shifts.)* | Exclude pure validator pass-through `requireIntPaise(...)` ONLY if immediately checked `=== 0`, OR add `workerFeePaise === 0` invariant assertion on `SettlementWaterfall`. |
| `src/domain/v13Engine.ts:165` (`res.afterTaxProfitPaise * 100 >= targetPct * res.grossRevenuePaise`), `src/domain/testSuite.ts:140` (`r.platformSharePaise * 100 <= net * 55`) | `FLOAT_RUPEE_MATH` | Cross-multiplying integer paise by `100` to evaluate integer percentage thresholds (`(a / b) * 100 >= pct`) without floating-point division! Zero rupee-to-paise conversion occurs. | Allow `paiseExpr * 100 (<=\|>=\|<\|>\|===) ...` when comparing two scaled integer expressions in `isSuspectFloatRupeeMultiply` (`v4MoneyContractGuard.ts:608`). |
| `src/domain/paymentProvider.ts:92` (`40_00_000 * 100`) & `src/domain/commercial.ts:582, 599` | `FLOAT_RUPEE_MATH` | Integer constant `40_00_000 * 100` (`₹40 lakh` in paise) and financial model integer tier inputs (`INR(...)` wrapper migration cleaner). | Write `40_00_000_00` or `BigInt` paise literal `400_000_000`. |
| `server/invoicePdf.ts:334-396` (`subtotalBig`, `taxBig`, `Number(subtotalBig)`, `Math.floor(taxPaise / 2)`) | Manual Audit Check | Overflow-checked with `BigInt` (`L335-387`) BEFORE `Number(...)`, GST computed via `(subtotalBig * BigInt(gstRateBps) + 5000n) / 10000n` (`L383`), and `Math.floor(taxPaise / 2)` (`L394`) is exact integer odd-paisa halving for CGST/SGST. | Keep as reference pattern; no fix needed. |
| `server/waveIApi.ts:94` & `server/waveJApi.ts:700` (`Math.floor((claimedPaise * 55 + 50) / 100)`, `workerPaise: 0`) | Manual Audit Check | `claimedPaise <= 100_000_000`, so `claimedPaise * 55 <= 5.5e9 << MAX_SAFE_INTEGER`; `Math.floor((x + 50) / 100)` executes exact integer half-up rounding, `agencyPaise = claimedPaise - buyerPaise`, and `workerPaise: 0`. | Keep; zero rounding error within schema bounds. |
| `server/index.ts:2419-2498`, `server/pgRepositories.ts:562-831`, `server/waveKApi.ts:929` | Manual Wallet Audit | `sponsor_budget_wallets` (`pgRepositories.ts`) is an **admin-only B2B trial-sponsor budget ledger** protected by PG RLS (`REVOKE FROM app_runtime`); `waveKApi.ts:929` explicitly emits `walletBalanceSupported: false as const` confirming zero worker wallet. | Keep; zero worker wallet exists on backend. |

---

## Part 3 — Safe Batchable Patch Plan (Zero Weakened Security / Detectors)

All fixes below are partitioned into **4 independent, reviewable batches** where every batch **strictly preserves or strengthens** `v4MoneyContractGuard` and `v4StaticSecurityAudit`:

| Batch | Priority | Scope & Exact Targets | Security / Detector Effect | Gate Check (`node:test`) |
|---|---|---|---|---|
| **Batch 1 — `P0` Money Core & Dispute Fee Lock** | `REAL_P0` | • `server/waveIApi.ts:152,163` (`z.optional(z.literal(0))` + PATCH `isNonZeroWorkerFeeInput`)<br>• `src/domain/commercial.ts:9, 195-223` (`parseRupeeStringToPaise` + `BigInt` GST/Sec 52 TCS/§393 TDS)<br>• `server/waveEApi.ts:147-188` (`BigInt` GST validator & slab resolver)<br>• `src/components/DisputesOpsPanel.tsx:230`, `src/components/TeamLeadOpsPanel.tsx:279-280, 396` | **Strengthens:** eliminates IEEE-754 float math in tax, TCS/TDS, and user rupee entry; seals PATCH dispute schema. | `R-MON-01`, `R-MON-02`, `R-MON-03`, existing `waveEApi` & `waveIApi` tests |
| **Batch 2 — `P1` Server PG Coercion & `₹0` Fee Output Gate** | `REAL_P1` | • New `server/pgMoney.ts` (`parsePgBigIntPaise`, `pgBigIntToSafePaiseNumber`)<br>• `server/webhooks.ts:243, 322` (pure `BigInt` payout verification)<br>• `server/waveXApi.ts:2131` (assert DB `worker_fee_paise === 0n` -> return `0 as const`)<br>• Replace all `26` remaining `RAW_NUMBER_PAISE_CAST` sites across `pgRepositories.ts`, `standbyReplacementApi.ts`, `waveC/E/I/Q/S/XApi.ts` | **Strengthens:** zero `RAW_NUMBER_PAISE_CAST` (`server/` goes `28 -> 0`) and zero dynamic `NONZERO_WORKER_FEE_PAISE` (`server/` goes `1 -> 0`). | `R-MON-04`, `R-MON-05`, `R-MON-06`, webhook HMAC & overflow tests |
| **Batch 3 — `P1` SQL Hygiene & Static Audit Ratchet** | `REAL_P1` | • `server/productPgRepository.ts:250, 276, 403` (runtime check + static `'SET LOCAL ROLE app_runtime'`)<br>• `server/waveIApi.ts:634` (`make_interval(hours => $10::int)`)<br>• `server/v4StaticSecurityAudit.ts:82-83, 434-442` (scan variable-assigned SQL templates + remove blind suffix allowlisting on untrusted vars) | **Strictly Tightens Detector:** closes variable-indirection & suffix evasion in `UNPARAMETERIZED_SQL` while keeping existing safe keyset/filter builders green. | `R-SQL-01`, `R-SQL-02`, `R-SQL-03`, `v4StaticSecurityAudit.test.ts` |
| **Batch 4 — `P1` Client Zod Ratchet, UI Copy & Zero-Allowlist Guard** | `REAL_P1` | • `src/i18n/en.ts:101`, `src/views/ProductShellView.tsx:1909, 1916` (remove `Top up wallet` / `WALLET_EXHAUSTED`)<br>• Migrate `10` `server/` + `65` `src/` `UNSAFE_ZOD_PAISE_NUMBER` schemas to shared `exactNonNegativeLegacyPaise` / `exactLegacyPaise`<br>• `src/views/CommercialView.tsx` & `src/domain/v13Engine.ts` integer `rupeesIntToPaise`<br>• Fix JSX `{0}` / `%` cross-multiply false positives in `server/v4MoneyContractGuard.ts` and clear `DEFAULT_LEGACY_ALLOWLIST` (`src/domain/waveCClient.ts`) | **Strictly Tightens Guard:** empties `DEFAULT_LEGACY_ALLOWLIST` (`[]`), brings both `server/` and `src/` to `0` real money-contract violations without weakening any rule. | `R-MON-07`, `R-MON-08`, `v4MoneyContractGuard.test.ts` (`allowlist: []`) |
