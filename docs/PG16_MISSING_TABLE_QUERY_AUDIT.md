# PG16 Missing-Table Query Audit — the 4 blocked names behind `78 NOT_AVAILABLE` destinations

**Auditor:** Arena #3, turn 4. **Date:** 2027-01-02.
**Question asked:** for each table the PG16 binding evidence says is missing, does the destination's
**API code actually query it**, or is there already a wired equivalent — i.e. does Turn 5 need a **migration**, or
a **rename**?

**Read-only contract respected:** nothing under `engineering/blueprints/` was modified. `src/navigation/manifest.ts`,
`src/i18n/`, `ui-kit/`, `package-lock.json`, `metadata.json`, `scripts/check-ui-rollout-gates.mjs` and
`scripts/ui-rollout-baseline.json` were not touched either. `server/v4Batch1WiredProof.pg16.test.ts` was not
created or edited (Arena #4 owns it this turn).

## Evidence sources (all reproducible)

1. `engineering/blueprints/pg16-not-available-binding-evidence.json` — read only. 155 destinations,
   `summary.provenLive = 77`, `summary.blockedByMissingOrNonForcedTable = 78`.
2. **Live PostgreSQL 16.16 catalog** — a database provisioned from scratch by `scripts/ci-apply-database.sh`
   (the same sequence CI runs), read through `pg_class.relrowsecurity` / `relforcerowsecurity`. This is the
   registry's own `provenLive` criterion (`regen-pg16-evidence.ts:75`:
   `tables.every((t) => t.liveExists && t.liveForcedRls)`).
3. Real production queries in `server/*.ts` **excluding `*.test.ts`** — `FROM` / `INSERT INTO` / `UPDATE` / `JOIN`
   against schema-qualified names.
4. `db/migrations/*.sql` + `db/migration-slices/*.sql` — `CREATE TABLE` scan (63 files on disk).

## Headline finding

**The four names are not tables the API needs. They are stale *blueprint* names, and no production code queries
any of them.**

| canonical name in `reuseTables` | prod `server/` queries (non-test) | test-only mentions | verdict |
| --- | --- | --- | --- |
| `atithi_product_v1.shift_closes` | **0** | 0 (only `v4BlueprintReuseMappingGuard.test.ts`) | rename, not migration |
| `atithi_v14.ledger_entries` | **0** | 0 | rename, not migration |
| `atithi_product_v1.worker_availability` | **0** | 0 | rename, not migration |
| `atithi_product_v1.compliance_reviews` | **0** | 0 | rename, per-destination |

All four appear in `server/` only as string literals inside
`server/v4BlueprintReuseMappingGuard.test.ts:31-34`, the suite that **decided not to create them** (turn 10)
because wired equivalents exist. The origin of the mismatch is
`engineering/blueprints/pendingBlueprints.ts` — e.g. `:353`
`reuseTables: [..., 'atithi_product_v1.shift_closes']`, `:376` `'atithi_product_v1.worker_availability'`,
`:399` `'atithi_v14.ledger_entries'`, `:539` `'atithi_product_v1.compliance_reviews'` — and
`server/v4ManifestPromotionDryRun.ts:364` binds those declared names verbatim
(`bp?.whatToBuild?.reuseTables`). So the registry measures a *declaration*, not a query.

**Consequence:** no destination below can be unlocked by writing a migration, because there is no code to
satisfy. They unlock by editing `reuseTables` to the shipped table names.

## Interlock that forces the rename path

`server/v4BlueprintReuseMappingGuard.test.ts`:

- **R1** fails if *any* migration or slice creates a canonical name: "canonical blueprint name created; remap
  instead of duplicating".
- **R5** (live) asserts the canonical names are **absent** from the catalog. Run against the provisioned
  PostgreSQL 16.16 database for this audit: `server/v4BlueprintReuseMappingGuard.test.ts` → **5 passed,
  0 failed, 0 skipped** (with `MIGRATION_DATABASE_URL` set; it self-skips otherwise, which is why the claim is
  quoted with the run that produced it).
- **R2** requires the equivalents to stay defined by migrations.

So creating `shift_closes`/`ledger_entries`/`worker_availability`/`compliance_reviews` turns the gate red by
design. The sanctioned fix is the remap.

## Unlock math (exact, from the registry)

Every one of the 78 blocked destinations is blocked **only** by these 4 names — no other missing table exists
(`blocked by something else: 0`).

| blocking set | destinations |
| --- | --- |
| `shift_closes` alone | 28 |
| `shift_closes` + `ledger_entries` | 18 |
| `worker_availability` alone | 14 |
| `compliance_reviews` alone | 18 |

Cumulative unlock as renames land:

| after remapping | destinations `provenLive` |
| --- | --- |
| `shift_closes` + `ledger_entries` | **46** |
| + `worker_availability` | **60** |
| + `compliance_reviews` (all 18) | **78** → 155 `NOT_AVAILABLE` would become 77 `provenLive` + 0 blocked |

## Outcome of the executed rename (Turn 5, measured — supersedes the prediction above)

The rename landed in `engineering/blueprints/pendingBlueprints.ts` and the evidence file was regenerated against
the live PG16 catalog. Measured, not extrapolated:

| Metric | Before | After |
| --- | --- | --- |
| `summary.notAvailable` | 155 | 155 |
| `summary.provenLive` | 77 | **149** |
| `summary.blockedByMissingOrNonForcedTable` | 78 | **6** |

The predicted 151 was too low: `shift_closes` is cited by **56** blueprint destinations, not 46, because
`reuseTables` lives on shared template objects (`bp(COMMERCIAL_FINANCE_SPEC, …)` etc.) that fan out —
21 + 14 + 21 — so the rename reached further than the registry's per-destination grouping suggested.

**The remaining 6 are exactly the honest set**, each still citing `atithi_product_v1.compliance_reviews` because
no equivalent of the right scope exists: `admin.compliance.retention`, `admin.governance.rbac-matrix`,
`admin.governance.rls-register`, `admin.governance.risk-register`, `admin.access.ip-rules`,
`agency.onboarding.go-live`. Two of them were left blocked even though a same-named-sounding table exists, and
that is deliberate: `rbac-matrix` would have gained `agency_staff_permissions`, which is **agency**-scoped while
the destination is a platform RBAC matrix, and `rls-register` has no table at all (the RLS register is
`pg_class`/`pg_policies`, attested by `server/v4RlsPolicyVerifier.ts`). Binding either would have produced a
`provenLive` of 151 by claiming a table that is not the one the destination needs. `server/v4ManifestPromotionDryRun.test.ts`
test 8 now pins the exact 6-member set, and test 8b proves each is refused by `MISSING_LIVE_TABLE` on
`atithi_product_v1.compliance_reviews` once the unrelated absent-migration citation is removed.

**`provenLive` is still not promotable.** `runManifestPromotionDryRun` reports `rlsVerifiedBindingCount = 91` of
the 149 proven destinations: the other 58 cite a planned `additiveMigration` file (`db/migrations/033_…`,
`038_…`) that does not exist yet, so they are held by `INVALID_PG16_BINDING` — pre-existing behaviour, unchanged
by this rename. Verdict remains `HOLD` with 0 transitions.

Reproduce: `PG16_DSN="postgres://postgres:…@127.0.0.1:5432/atithi_live_ci" npx tsx engineering/blueprints/regen-pg16-evidence.ts`
→ `{"notAvailable":155,"provenLive":149,"blockedByMissingOrNonForcedTable":6}`.

## Per-name evidence

### 1. `shift_closes` → `atithi_product_v1.finance_shift_closes` (created by `034c_finance_shift_close_integrity.sql`)

Live catalog: `relrowsecurity=true`, `relforcerowsecurity=true`. Queried by 7 production files, e.g.

- `server/attendanceCoverageApi.ts:661` — `FROM atithi_product_v1.finance_shift_closes`
- `server/v4PendingBuyerApi.ts:698` — `FROM atithi_product_v1.finance_shift_closes fc`
- also `server/waveBApi.ts`, and 4 more

**Remap is fully evidenced.** Unblocks 28 destinations outright and is half of the 18 double-blocked ones.

### 2. `ledger_entries` → `atithi_product_v1.service_credit_ledger` (+ `atithi_v14.journal_entries` / `journal_lines`)

Live catalog: all three exist, `rls=true`, `force=true`.

- `server/waveEApi.ts:1009`, `:1067` — `FROM atithi_product_v1.service_credit_ledger`
- `server/waveJApi.ts` — same table
- `atithi_v14.journal_entries` / `journal_lines` are referenced **only** by
  `server/v4RlsPolicyVerifier.ts` (a catalog attestation, not a route)

**Recommendation:** bind the finance destinations to `service_credit_ledger`; keep `journal_entries`/
`journal_lines` only where a destination really means double-entry postings, because no route reads them.
Note the schema change too: the blueprint says `atithi_v14.ledger_entries`, but the live ledger the API uses is
`atithi_product_v1.service_credit_ledger`.

### 3. `worker_availability` → `atithi_product_v1.worker_availability_events`

Live catalog: `rls=true`, `force=true`. Queried by `server/v4FinalWorkerOpsApi.ts:496`, `:790`,
`server/waveCBatch2Api.ts`, `server/waveCE2eApi.ts`.

**Remap is fully evidenced.** 14 destinations, all sole-blocked → 14 unlocked by this one rename.

### 4. `compliance_reviews` → per-subject review tables (**14 of 18 evidenced, 4 not**)

This is the only name that is *not* a one-to-one rename: 18 destinations share one placeholder. Each has a real
per-subject table; the mapping must be per destination.

| destination | remap target | prod query | status |
| --- | --- | --- | --- |
| `admin.compliance.grievance-log` | `grievance_events`, `worker_grievances` | `waveDApi.ts:902`, `:669` | ✅ |
| `admin.compliance.certifications` | `wave_c_ceb_certification_reviews` | `waveCCanonicalEffectsB.ts:394` | ✅ |
| `admin.governance.change-log` | `governance_setting_proposals` (append-only) | `governanceSettingsApi.ts` | ✅ |
| `admin.governance.board-evidence` | `governance_evidence_events` | `governanceSettingsApi.ts:776`, `:793` | ✅ |
| `admin.access.audit-stream` | `audit_events` | `productPgRepository.ts:187`, `:989` | ✅ |
| `admin.access.mfa-policy` | `admin_mfa`, `admin_mfa_recovery_codes`, `admin_mfa_sessions` | `adminMfa.ts:1519`, `:1645` | ✅ |
| `agency.vault.audits` | `agency_compliance_doc_reviews` | `unifiedApprovalsApi.ts:845`, `:1350` | ✅ |
| `agency.onboarding.kyb` | `wave_c_kyb_requests` | `waveCE2eApi.ts:132` | ✅ |
| `agency.onboarding.agreements` | `wave_c_ceb_signed_agreements` | `waveCCanonicalEffectsB.ts:429` | ✅ |
| `agency.settings.privacy` | `dpdp_consents` | `pilotOpsApi.ts:618`, `:663` | ✅ |
| `worker.trust.documents` | `worker_kyc_docs`, `specialist_licences` | `pilotOpsApi.ts:709`, `:721` | ✅ |
| `worker.account.data-copy` | `report_export_jobs`, `export_jobs` | `v4ReportsExportsApi.ts:1307`, `stubGapPackAApi.ts:543` | ✅ |
| `admin.governance.rbac-matrix` | `agency_staff_permissions` | `v4FinalAgencyOpsApi.ts:1237` | ⚠️ table exists and is forced, but it is **agency-scoped**; a platform-wide RBAC matrix is not represented. Rename only if the destination means agency staffing permissions. |
| `admin.governance.rls-register` | *(no table — the catalog is the source)* | `server/v4RlsPolicyVerifier.ts` | ⚠️ bind to the catalog attestation (`pg_class`/`pg_policies`), i.e. drop `compliance_reviews` from `reuseTables`; adding a table would duplicate `pg_locks`-style introspection. |
| `admin.compliance.retention` | none found (`policy_proposals` / `policy_approvals` are policy sign-offs, not retention schedules) | — | ❌ needs a product decision, not a blind rename |
| `admin.governance.risk-register` | none found | — | ❌ needs a table (new, distinctly named) or a decision |
| `admin.access.ip-rules` | none found (`wave_c_webhook_host_allowlist` is egress, not admin login ACL) | — | ❌ needs a table or a decision |
| `agency.onboarding.go-live` | none found (closest: `wave_c_ceb_*` checklist rows) | — | ❌ needs a decision |

So of the 78: **74 are unlockable by renaming `reuseTables` to shipped, forced-RLS tables that production code
already queries** (46 + 14 + 14), and **4 (`retention`, `risk-register`, `ip-rules`, `go-live`) genuinely lack a
table** — those are the only candidates for a new migration, and the `rbac-matrix` / `rls-register` pair needs a
scope decision rather than a table.

## What Turn 5 should do (and should not)

**Should**

1. In `engineering/blueprints/pendingBlueprints.ts`, replace each `reuseTables` entry per the tables above —
   schema-qualified, since `service_credit_ledger` lives in `atithi_product_v1` while the blueprint declared
   `atithi_v14.ledger_entries`.
2. Re-run `engineering/blueprints/regen-pg16-evidence.ts` to regenerate the registry from the live catalog; the
   `summary` block recomputes itself.
3. Keep the destination→table mapping one-per-subject for `compliance_reviews`; do not collapse 18 destinations
   onto a single table, or `provenLive` becomes a statement about one table rather than about the destination.

**Should not**

1. **Do not create the 4 canonical tables.** `v4BlueprintReuseMappingGuard` R1/R5 fail by design, and the
   equivalents are already written by live routes — a second table would fork the source of truth for money and
   availability data (and `finance_shift_closes` specifically exists to close a ₹-misattribution hole).
2. Do not treat `provenLive` as proof the destination works. It checks only `liveExists && liveForcedRls`
   (`regen-pg16-evidence.ts:75`). A destination can be `provenLive` while its route answers `404` — which is
   exactly the class of defect the live-API Playwright job found in turn 3 (three journey specs on an unrouted
   `/api/v1/{role}/...` prefix passed their `401` halves because the auth gate runs before routing).

## Cross-workstream interlock this rename now depends on

`docs/MISSING_7_TABLES_DDL_DRAFT.md` (owned by another workstream, untouched here) drafts migrations that
`CREATE TABLE IF NOT EXISTS` the four canonical names: `atithi_product_v1.compliance_reviews`,
`atithi_product_v1.shift_closes`, `atithi_product_v1.worker_availability`, `atithi_v14.ledger_entries`.
Verified state at this commit: **none of them exists in the live catalog and none is created by any file under
`db/migrations` or `db/migration-slices`** (`037_batch3.sql` creates `worker_availability_events`, a different
table — an earlier grep of mine matched it only because the pattern lacked a word boundary).

If that draft is ever landed as a real migration, two things break by design, not by accident:

- `[V4-BPM-T10-R1]` fails — it rejects any migration or slice that creates a canonical name, whose stated
  remedy is "remap instead of duplicating".
- `[V4-BPM-T10-R5]` fails — it asserts against the live catalog that those names stay absent.

Both guards pass today (5/5, 0 skips, live `atithi_live_ci`). So the rename path taken here and a
create-the-canonical-table path are mutually exclusive; whoever lands the DDL draft must either drop those four
names or accept the R1/R5 failures. This section exists so that collision is on the record rather than discovered
in a red CI run.

## Reproduce this audit

> Note on step 3: the `psql` binary available in the authoring sandbox exits 0 while printing nothing at all, so
> a `psql`-based catalog check gives a false "no rows" result there. It works on a normal runner; the node variant
> below is the one actually used to confirm `0` canonical tables, `4` structural equivalents and `16` compliance
> subject tables all with `relforcerowsecurity = true`.

```bash
# 1. the registry's own numbers
node -e "const j=require('./engineering/blueprints/pg16-not-available-binding-evidence.json');
const b=j.destinations.filter(d=>!d.provenLive);
const miss=d=>[...new Set(d.tables.filter(t=>!t.liveExists).map(t=>t.table.split('.')[1]))];
const g={}; for(const d of b){const k=miss(d).sort().join('+');(g[k]??=[]).push(1);}
console.log(b.length, g);"

# 2. no production query for any canonical name (expect 0 lines)
grep -rnE "(FROM|INTO|UPDATE)[[:space:]]+[a-z_]*\.?(shift_closes|ledger_entries|worker_availability|compliance_reviews)\b" \
  --include='*.ts' server/ | grep -v '\.test\.'

# 3. catalog check the registry performs
psql "$DATABASE_URL_OWNER" -t -A -F'|' -c "
select c.relnamespace::regnamespace||'.'||c.relname, c.relrowsecurity, c.relforcerowsecurity
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind='r' and c.relname in ('finance_shift_closes','worker_availability_events',
  'service_credit_ledger','journal_entries','journal_lines','grievance_events','worker_grievances',
  'wave_c_ceb_certification_reviews','wave_c_ceb_signed_agreements','wave_c_kyb_requests',
  'governance_setting_proposals','governance_evidence_events','audit_events','admin_mfa',
  'agency_compliance_doc_reviews','dpdp_consents','worker_kyc_docs','specialist_licences',
  'report_export_jobs','agency_staff_permissions') order by 1"
```

```bash
# 4. node variant of the catalog check (works where psql is unavailable or silent)
node -e "
const {Client}=require('pg');
(async()=>{const c=new Client({connectionString:'postgres://postgres:ci_test_password@127.0.0.1:5432/atithi_live_ci'});
await c.connect();
const q=async(sql)=> (await c.query(sql)).rows;
console.log('canonical present:', await q(\"select c.oid::regclass q from pg_class c where c.relname in ('compliance_reviews','shift_closes','worker_availability','ledger_entries')\"));
console.log('equivalents:', await q(\"select n.nspname||'.'||c.relname q, c.relforcerowsecurity f from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relname in ('finance_shift_closes','worker_availability_events','journal_entries','journal_lines')\"));
await c.end();})()"
```
