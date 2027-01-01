/**
 * [V4-RBDEP] Regression guard for the CI #545 postgres16 failure:
 *   "cannot drop function atithi_product_v1.require_tenant_id() because other objects depend on it".
 *
 * Every policy and trigger that depends on a function dropped by db/rollback.sql must be dropped
 * explicitly (no CASCADE), and every DROP TRIGGER must run before the first DROP TABLE.
 *
 * Static reconstruction from db/migrations and db/migration-slices. Policies/triggers generated
 * inside DO loops (%I) are not visible here; the live PG16 rollback + remigration run in CI and
 * in the pre-push verification covers those.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const ROLLBACK = fs.readFileSync(path.join(ROOT, 'db/rollback.sql'), 'utf8');

function listSql(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs
    .readdirSync(abs)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => fs.readFileSync(path.join(abs, f), 'utf8'));
}

const MIGRATIONS = [...listSql('db/migrations'), ...listSql('db/migration-slices')].join('\n;\n');

/** DO-loop templates (%I / %s / %i) cannot be resolved statically. */
const isTemplated = (s: string) => s === '' || /%/.test(s);

const unq = (ident: string) => ident.trim().split('.').pop()!.replace(/"/g, '').toLowerCase();

/** Unqualified names of functions the rollback drops. */
function rollbackDroppedFunctions(sql: string): Set<string> {
  const out = new Set<string>();
  for (const m of sql.matchAll(/^DROP FUNCTION IF EXISTS ([^;(]+)\(/gm)) out.add(unq(m[1]));
  return out;
}

/** Unqualified "policy|table" keys the rollback drops explicitly. */
function rollbackDroppedPolicies(sql: string): Set<string> {
  const out = new Set<string>();
  for (const m of sql.matchAll(/^DROP POLICY IF EXISTS (\S+) ON ([^;]+);/gm)) {
    out.add(`${unq(m[1])}|${unq(m[2])}`);
  }
  return out;
}

/** Unqualified "trigger|table" keys the rollback drops explicitly. */
function rollbackDroppedTriggers(sql: string): Set<string> {
  const out = new Set<string>();
  for (const m of sql.matchAll(/^DROP TRIGGER IF EXISTS (\S+) ON ([^;]+);/gm)) {
    out.add(`${unq(m[1])}|${unq(m[2])}`);
  }
  return out;
}

/** Each CREATE POLICY: name, table, and the text of its USING / WITH CHECK clauses. */
function migrationPolicies(sql: string) {
  const rows: { name: string; table: string; body: string }[] = [];
  for (const m of sql.matchAll(/CREATE POLICY\s+(\S+)\s+ON\s+([A-Za-z0-9_."]+)([\s\S]*?);/gi)) {
    rows.push({ name: unq(m[1]), table: unq(m[2]), body: m[3] });
  }
  return rows;
}

/** Each CREATE TRIGGER: name, table, and the function it executes. */
function migrationTriggers(sql: string) {
  const rows: { name: string; table: string; fn: string }[] = [];
  for (const m of sql.matchAll(
    /CREATE (?:OR REPLACE )?(?:CONSTRAINT )?TRIGGER\s+(\S+)[\s\S]*?\sON\s+([A-Za-z0-9_."]+)[\s\S]*?EXECUTE (?:FUNCTION|PROCEDURE)\s+([A-Za-z0-9_."]+)\s*\(/gi
  )) {
    rows.push({ name: unq(m[1]), table: unq(m[2]), fn: unq(m[3]) });
  }
  return rows;
}

const DROPPED_FNS = rollbackDroppedFunctions(ROLLBACK);
const DROPPED_POLICIES = rollbackDroppedPolicies(ROLLBACK);
const DROPPED_TRIGGERS = rollbackDroppedTriggers(ROLLBACK);
const TABLE_DROPS = [...ROLLBACK.matchAll(/^DROP TABLE IF EXISTS ([^;]+);/gm)].map((m) => unq(m[1]));

const ROLLBACK_STATEMENTS = ROLLBACK.split('\n')
  .filter((l) => !l.trim().startsWith('--'))
  .join('\n');

test('[V4-RBDEP-R1] rollback.sql never uses CASCADE in executable SQL', () => {
  assert.equal(/\bCASCADE\b/i.test(ROLLBACK_STATEMENTS), false, 'db/rollback.sql must not contain CASCADE');
});

test('[V4-RBDEP-R2] every DROP TRIGGER runs before the first DROP TABLE', () => {
  const firstTable = ROLLBACK.search(/^DROP TABLE IF EXISTS /m);
  assert.ok(firstTable > 0, 'expected DROP TABLE statements in rollback');
  const lateTrigger = ROLLBACK.slice(firstTable).search(/^DROP TRIGGER IF EXISTS /m);
  assert.equal(lateTrigger, -1, 'a DROP TRIGGER appears after the first DROP TABLE');
});

test('[V4-RBDEP-R3] every migration policy that calls a rollback-dropped function is dropped explicitly or with its table', () => {
  const missing: string[] = [];
  for (const p of migrationPolicies(MIGRATIONS)) {
    if (isTemplated(p.name) || isTemplated(p.table)) continue; // DO-loop templates: covered by live PG16 run
    const callsDropped = [...p.body.matchAll(/([A-Za-z0-9_."]+)\s*\(/g)]
      .map((m) => unq(m[1]))
      .some((fn) => DROPPED_FNS.has(fn));
    if (!callsDropped) continue;
    const explicit = DROPPED_POLICIES.has(`${p.name}|${p.table}`);
    const viaTable = TABLE_DROPS.includes(p.table);
    if (!explicit && !viaTable) missing.push(`${p.name} ON ${p.table}`);
  }
  assert.deepEqual(missing, [], `policies left attached to a dropped function: ${missing.slice(0, 5).join(', ')}`);
});

test('[V4-RBDEP-R4] every migration trigger that executes a rollback-dropped function is dropped explicitly or with its table', () => {
  const missing: string[] = [];
  for (const t of migrationTriggers(MIGRATIONS)) {
    if (isTemplated(t.name) || isTemplated(t.table)) continue; // DO-loop templates: covered by live PG16 run
    if (!DROPPED_FNS.has(t.fn)) continue;
    const explicit = DROPPED_TRIGGERS.has(`${t.name}|${t.table}`);
    const viaTable = TABLE_DROPS.includes(t.table);
    if (!explicit && !viaTable) missing.push(`${t.name} ON ${t.table}`);
  }
  assert.deepEqual(missing, [], `triggers left attached to a dropped function: ${missing.slice(0, 5).join(', ')}`);
});

test('[V4-RBDEP-R5] the CI-reported function require_tenant_id is dropped only after its dependent policies', () => {
  const fnIdx = ROLLBACK.search(/^DROP FUNCTION IF EXISTS [^;]*require_tenant_id\(/m);
  assert.ok(fnIdx > 0, 'expected require_tenant_id drop in rollback');
  const before = ROLLBACK.slice(0, fnIdx);
  const policyDrops = [...before.matchAll(/^DROP POLICY IF EXISTS tenant_isolation ON /gm)].length;
  assert.ok(policyDrops >= 100, `expected >=100 tenant_isolation policy drops before require_tenant_id, got ${policyDrops}`);
});
