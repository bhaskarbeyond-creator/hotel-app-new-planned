# AtithiOps V4 — PostgreSQL 16 Migration Lint & Zero-Downtime Rollout Guide

Static migration authoring checklist enforced by `server/v4SqlMigrationLintRules.ts` before applying migrations in PG16 CI or production.

---

## 1. Mandatory Pre-Apply Checklist

- [ ] **Transaction & Lock Guard**: Wrap standard DDL in `BEGIN; ... COMMIT;` with `SET LOCAL lock_timeout = '2500ms';` (omit `BEGIN/COMMIT` only for `CONCURRENTLY` index operations using `profile: 'concurrent_index'`).
- [ ] **Idempotent DDL**: Every `CREATE TABLE` must include `IF NOT EXISTS` so double-apply recovery stays safe.
- [ ] **Mandatory FORCE RLS**: Any table defining a `tenant_id` column MUST include both `ALTER TABLE <tbl> ENABLE ROW LEVEL SECURITY;` and `ALTER TABLE <tbl> FORCE ROW LEVEL SECURITY;`.
- [ ] **PgBouncer-Safe GUCs**: Never issue bare `SET app.*` inside migrations or scripts; always use `SET LOCAL app.*` or `set_config('app.*', ..., true)`.
- [ ] **Zero Destructive Cascades**: Never emit `DROP ... CASCADE`; deprecate columns/tables across two releases.
- [ ] **Concurrent Index Drops**: Use `DROP INDEX CONCURRENTLY IF EXISTS ...` to avoid blocking hospitality shift writes.
- [ ] **Least-Privilege Roles**: Never grant `SUPERUSER`, server-file roles, or create `SYSTEM`/`OPERATOR` SQL roles.

---

## 2. Severity Gate Policy

- **`P0` / `P1` Findings**: Block merge and CI promotion (`passed: false`).
- **`P2` Advisories**: Require explicit justification or cleanup before production cutover.
