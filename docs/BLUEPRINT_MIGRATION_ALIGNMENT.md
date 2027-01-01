# Blueprint ↔ Migration Alignment (PG16 promotion blockers)

Status: **HOLD — not aligned.** Two of twelve blueprint specs were remapped to migrations
that provably create every reuse table. The other ten are unresolved and stay that way
until a real migration is written or the blueprint table reference is corrected by its owner.

Source of truth: `engineering/blueprints/pendingBlueprints.ts` (12 `*_SPEC` constants,
216 `bp(SPEC, slug)` destinations). The dry-run reads `whatToBuild.additiveMigration` and
`whatToBuild.reuseTables` (see `server/v4ManifestPromotionDryRun.ts`, `buildPg16BindingsFromBlueprints`).

## Method

1. Extracted each spec's `waveId`, `additiveMigration`, and `reuseTables` from its own block
   (not a cross-record regex).
2. Parsed every `CREATE TABLE` in `db/migrations/*.sql`, resolving each to its **schema-qualified**
   name using that file's top-level `SET [LOCAL] search_path`. Migration 001 runs
   `search_path = atithi_v14`; migration 004 runs `search_path = atithi_product_v1`.
   Bare names are not comparable to the blueprint's qualified names.
3. A remap is made only when a single existing migration creates **every** reuse table
   of the spec, with exact schema match. Nothing is invented.

Raw results: `/tmp/created_tables.json`, `/tmp/spec_verify.json` (scratch, not committed).

## Findings

- `db/migrations/` has 61 `.sql` files; `db/migration-slices/` has 7; 70 under `db/` in total.
  The dry-run only resolves `db/migrations/NNN_name.sql`. Migration slices are applied by a separate
  isolated PG16 runner (`scripts/verify-isolated-pg16.mjs`, exercised from CI), so they are real but are
  not on the dry-run's resolution path and are not valid `additiveMigration` targets.
- At baseline, every cited `additiveMigration` filename is absent from disk
  (the dry-run's 141 INVALID blockers are the NOT_AVAILABLE-cohort subset of these). 14 destinations
  (ANALYTICS, spec V4-09A) cite no migration at all.
- Four reuse tables have **no exact-name `CREATE TABLE`** in any of the 70 `.sql` files under `db/`:
  `shift_closes`, `worker_availability`, `ledger_entries`, `compliance_reviews`.
  Near-name tables exist for three of them (see the table-by-table audit below). They are different
  names and were **not** substituted.
- Several blueprint schema qualifiers disagree with the defining migration:
  `atithi_product_v1.shift_messages` (really `atithi_v14`), `atithi_product_v1.tenants` (really `atithi_v14`),
  `atithi_v14.dpdp_consents` (really `atithi_product_v1`).

## Per-spec disposition (all 216 pending destinations)

| Spec | Wave | Dests | Cited migration | Disposition |
|---|---|---:|---|---|
| OPS_COMMAND_SPEC | V4-08F.1 | 16 | `030_v4_08f1_command_ops.sql` (absent) | **REMAPPED → `004_v14_29_product_v1.sql`** (bookings, assignments, attendance_events all in 004, `atithi_product_v1`) |
| SHIFT_GATE_DISPATCH_SPEC | V4-08F.2 | 21 | `031_v4_08f2_dispatch_gate.sql` (absent) | UNRESOLVED — `shift_closes` not created |
| CREW_SCHEDULE_REPORTING_SPEC | V4-08F.3 | 19 | `032_v4_08f3_crew_schedules.sql` (absent) | UNRESOLVED — `worker_availability` not created |
| COMMERCIAL_FINANCE_SPEC | V4-08G.1 | 21 | `033_v4_08g1_commercial_ledgers.sql` (absent) | UNRESOLVED — `ledger_entries`, `shift_closes` not created; tables span 001/007 |
| PAYOUT_RAILS_GATED_SPEC | EXTERNAL_GATED | 9 | `034_external_payment_rails.sql` (absent) | **REMAPPED → `001_atithi_v14.sql`** (payout_outbox, webhook_events both in 001, `atithi_v14`) |
| DISPUTES_SAFETY_TRUST_SPEC | V4-08H.1 | 27 | `035_v4_08h1_disputes_safety.sql` (absent; slices only) | UNRESOLVED — `shift_messages` is `atithi_v14` in 001, blueprint says `atithi_product_v1` |
| TEAM_STANDBY_EXPERIENCE_SPEC | V4-08H.2 | 1 | `036_v4_08h2_standby_callouts.sql` (absent) | UNRESOLVED — tables split across 005/007/028 |
| ANALYTICS_INSIGHTS_SPEC | V4-09A | 14 | none cited | UNRESOLVED — `shift_closes` not created |
| VENUES_SETTINGS_TENANTS_SPEC | V4-09B | 29 | `037_v4_09b_settings_zones.sql` (absent) | UNRESOLVED — no single file creates all three tables (014 + 004) |
| COMPLIANCE_GOVERNANCE_LEGAL_SPEC | V4-09C | 29 | `038_v4_09c_dpdp_governance.sql` (absent) | UNRESOLVED — `compliance_reviews` not created; `dpdp_consents` schema mismatch |
| ADAPTER_MESSAGING_EXTERNAL_SPEC | EXTERNAL_GATED | 3 | `039_external_adapters.sql` (absent) | UNRESOLVED — tables split across 001/004 |
| PUBLIC_WEB_SPEC | V4-09D | 27 | `040_v4_09d_public_intake.sql` (absent) | UNRESOLVED — `tenants` schema mismatch; tables split |

Totals: 216 destinations. Remapped: 25 (OPS 16 + PAYOUT 9). Unresolved: 191.

## Remaps applied (verified)

| Spec | Before | After | Evidence |
|---|---|---|---|
| OPS_COMMAND_SPEC | `db/migrations/030_v4_08f1_command_ops.sql` | `db/migrations/004_v14_29_product_v1.sql` | 3/3 tables created in 004 under `atithi_product_v1` |
| PAYOUT_RAILS_GATED_SPEC | `db/migrations/034_external_payment_rails.sql` | `db/migrations/001_atithi_v14.sql` | 2/2 tables created in 001 under `atithi_v14` |

Note: these point at the migration that **creates the reuse tables**, which is not an
"additive migration for this wave". They are the honest evidence for the tables, not a claim that
the wave's own DDL exists. `blueprint checker BP-01..BP-07` does not constrain this field: 216/216 still pass.

## Dry-run effect (measured, not estimated)

Gates set to the test's full green set (`remoteCi3of3`, `staticP0:0`, `staticP1:0`, `pg16Suites54`).

| Measure | Before | After |
|---|---:|---:|
| Default disk bindings (RLS unattested) verdict | HOLD | **HOLD** |
| INVALID_PG16_BINDING blockers | 141 | 123 |
| UNVERIFIED_PG16_RLS_BINDING blockers | 14 | 32 |
| Total blockers | 155 | 155 |
| Attested (test-only) verdict | READY_TO_PROMOTE | READY_TO_PROMOTE (test-only path) |

Why 18, not 25: only 18 of the 25 remapped destinations are in the 155 NOT_AVAILABLE cohort the dry-run
evaluates; 7 are outside it. Why UNVERIFIED RLS rose 14 → 32: the 18 bindings that now pass the
migration-existence check reach the next check, which requires `rlsVerified`. That has **not** been
attested, so they are blocked. The remap moved 18 blockers from "cited file missing" to "RLS not verified".
It did not clear any promotion blocker.

The READY_TO_PROMOTE result appears only on the test-only path, which forces `rlsVerified: true`.
It is not evidence for promotion. The production verdict remains **HOLD**.

## Remaining blockers (production, default bindings)

1. 123 bindings: cited migration file does not exist (`INVALID_PG16_BINDING`).
2. 32 bindings: PG16 RLS binding not verified (`UNVERIFIED_PG16_RLS_BINDING`). `rlsVerified` is **not** attested; it must come from an actual PG16 RLS run.
3. Ten specs unresolved (table above).

## Explicitly not done

- No migration files created or moved. `db/migration-slices/` was not promoted.
- No `rlsVerified` attestation. No change to `src/navigation/manifest.ts`.
- No change to the dry-run validator, its pin, or its gates.
- No fuzzy or look-alike table substitution.

## Missing reuse tables: table-by-table audit

Scope: every `CREATE TABLE` statement in all 70 `.sql` files under `db/` (recursive), 215 statements in total.
Method: exact-name match on schema-qualified names, then case-insensitive substring search on the stem
(`shift_close`, `worker_availab`, `ledger_entr`, `compliance_review`), then a search of related domain words.

| Required reuse table (blueprint) | Exact `CREATE TABLE` | Near-name matches (file) | Semantic analogues considered | Verdict |
|---|---|---|---|---|
| `atithi_product_v1.shift_closes` | **none** | `atithi_product_v1.finance_shift_closes` (`db/migrations/006_v14_52_wave_b.sql`). Columns: `id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status` (`SUBMITTED`/`FINANCE_APPROVED`/`DISPUTED`), `notes, created_at`. Immutability triggers on UPDATE/DELETE/TRUNCATE. | none | **Unresolved, owner decision.** This is probably the intended table, but the name and the `finance_` prefix differ. Not remapped, because a remap would bind the blueprint to a different contract without a verified owner decision. |
| `atithi_product_v1.worker_availability` | **none** | `atithi_product_v1.worker_availability_events` (`db/migration-slices/037_batch3.sql` only; the isolated slice path). It is an append-only event log with a `_events` suffix. | `atithi_product_v1.worker_shift_assignments` (`007`) is an assignment, not an availability record. | **Unresolved.** An event log is a different shape from the state table the blueprint describes. Not remapped. |
| `atithi_v14.ledger_entries` | **none** | none | `atithi_product_v1.service_credit_ledger` (`009`: grant/consume/expire credits, `delta_paise`); `atithi_v14.journal_entries` / `journal_lines` (`001`); `public.gm25_event_ledger` (`033i`, `033l`). | **Unresolved.** No name match, and the analogues serve different domains (service credits, accounting journals, GM25 events). Not remapped. |
| `atithi_product_v1.compliance_reviews` | **none** | `atithi_product_v1.agency_compliance_doc_reviews` (`db/migrations/025_v4_08s4_compliance_reviews.sql`). The file name contains `compliance_reviews`, but the table is per-document, not per-review. | `wave_c_agency_reviews` / `wave_c_review_decisions` (`033n`, `033o`). | **Unresolved.** The file name matches but the table does not. Different granularity. Not remapped. |

### Consequences

- No mapping was invented. The dry-run and the blueprint gate are unchanged by this audit.
- Any future remap for these four tables needs an owner decision on the near-name candidate, plus a real
  migration, or an explicit blueprint correction. Neither is done here.
- `shift_closes` and `compliance_reviews` each have a plausible candidate that an owner can confirm quickly. The other two
  need a new migration or a blueprint change.
- `rlsVerified` is still not attested for any binding. `src/navigation/manifest.ts` was not touched.

