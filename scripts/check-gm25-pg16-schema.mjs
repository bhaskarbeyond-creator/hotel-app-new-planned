/**
 * Destructive-to-schema audit harness for a NEW disposable database only.
 * Invocation: MIGRATION_DATABASE_URL=<audit-db-owner DSN> node scripts/check-gm25-pg16-schema.mjs
 * Does not print the DSN. Never point at a production or shared database.
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import pg from 'pg';
const ownerUrl = process.env.MIGRATION_DATABASE_URL;
if (!ownerUrl) throw new Error('MIGRATION_DATABASE_URL not set');
const client = new pg.Client({ connectionString: ownerUrl });
await client.connect();
const query = (sql, params) => client.query(sql, params);
const tenantA='a1111111-1111-4111-8111-111111111111', tenantB='b1111111-1111-4111-8111-111111111111';
const unindexed = `
SELECT count(*)::int AS count FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
 JOIN pg_namespace n ON n.oid=t.relnamespace
 WHERE c.contype='f' AND n.nspname='atithi_product_v1'
 AND NOT EXISTS (
 SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
 WHERE i.indrelid=c.conrelid AND i.indisvalid AND i.indisready AND i.indpred IS NULL AND am.amname='btree'
 AND i.indnkeyatts>=cardinality(c.conkey)
 AND (SELECT array_agg(k.attnum ORDER BY k.attnum) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ord) WHERE k.ord<=cardinality(c.conkey))
 = (SELECT array_agg(k ORDER BY k) FROM unnest(c.conkey) k))`;
async function apply(file, n=2) {
  for(let pass=1;pass<=n;pass++){
    // Match psql migration isolation: defaults restored for each distinct file.
    await query('RESET ALL');
    await query(fs.readFileSync(file,'utf8'));
    console.log('PASS',file,'apply',pass);
  }
}
try {
  const ident=(await query('SELECT current_database() AS db, current_setting(\'server_version_num\')::int version, current_setting(\'server_encoding\') AS encoding')).rows[0];
  assert.match(ident.db, /_audit$/, 'Require a disposable audit database name');
  assert.ok(ident.version>=160000 && ident.version<170000, 'Require PostgreSQL 16');
  assert.equal(ident.encoding,'UTF8','Require UTF8 database for Unicode normalization tests');
  console.log('PostgreSQL server_version_num',ident.version,'encoding',ident.encoding);
  const initial=(await query("SELECT to_regnamespace('atithi_product_v1') IS NULL AS fresh")).rows[0];
  assert.equal(initial.fresh,true,'Require fresh schema');
  await query("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='app_runtime') THEN CREATE ROLE app_runtime NOLOGIN NOINHERIT NOBYPASSRLS; END IF; END $$");
  const base=fs.readdirSync('db/migrations').filter(n=>n.endsWith('.sql')&&!n.startsWith('033h')).sort();
  // Preserve 033c-before-033b execution order in ci.yml.
  const b=base.findIndex(n=>n.startsWith('033b'));const c=base.findIndex(n=>n.startsWith('033c'));
  [base[b],base[c]]=[base[c],base[b]];
  for(const n of base) await apply('db/migrations/'+n,n.startsWith('001_')?1:2);
  for(const n of fs.readdirSync('db/migration-slices').filter(n=>n.endsWith('.sql')).sort()) await apply('db/migration-slices/'+n);
  console.log('Unindexed FK count before 033h:',(await query(unindexed)).rows[0].count);
  await apply('db/migrations/033h_ext035_038_fk_indexes.sql');
  const after=(await query(unindexed)).rows[0].count;
  assert.equal(after,0); console.log('PASS unindexed FK count after 033h:',after);
  for(const fn of ['lookup_session_user_role(uuid,uuid)','guard_cookie_session_role_match()','guard_standby_callout_event_transition()','ext038_guard_proposal_insert()','ext038_guard_decision_insert()']){
    assert.equal((await query("SELECT has_function_privilege('app_runtime',$1,'EXECUTE') AS ok",['atithi_product_v1.'+fn])).rows[0].ok,true);
    console.log('PASS app_runtime EXECUTE',fn);
  }
  const scoped=['gm25_webhook_idempotency','gm25_event_ledger_chain','gm25_supervised_offline_recoveries','gm25_seat_swap_cas','gm25_historical_utrs','gm25_public_demo_requests','gm25_public_support_tickets','gm25_settlements','gm25_settlement_webhooks','gm25_event_ledger','gm25_tax_reconciliation_webhooks','gm25_tax_reconciliations'];
  const rl=(await query("SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname=ANY($1)",[scoped])).rows;
  assert.equal(rl.length,scoped.length);assert.ok(rl.every(r=>r.relrowsecurity&&r.relforcerowsecurity));console.log('PASS ENABLE + FORCE RLS',rl.length,'relations');
  await query('SET ROLE app_runtime');
  await query('BEGIN');
  const setTenant=tenant=>query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
  const wh=`INSERT INTO public.gm25_webhook_idempotency(tenant_id,webhook_id,provider,event_type,utr_reference,idempotency_key,amount_paise,worker_fee_paise,payload_sha256,status) VALUES($1,$2,'RAZORPAY','synthetic','UTR_AUDIT', 'IDEM_AUDIT',9007199254740993,0,repeat('a',64),'PROCESSED')`;
  await setTenant(tenantA);await query(wh,[tenantA,'audit-a']);
  await setTenant(tenantB);await query(wh,[tenantB,'audit-b']);
  assert.equal((await query('SELECT count(*)::int n FROM public.gm25_webhook_idempotency')).rows[0].n,1);
  await query('SAVEPOINT dup');await assert.rejects(query(wh,[tenantB,'audit-b2']),e=>e.code==='23505');await query('ROLLBACK TO SAVEPOINT dup');
  console.log('PASS cross-tenant same key reuse, same-tenant duplicate, RLS read isolation');
  await query('SAVEPOINT wrong');await assert.rejects(query(wh,[tenantA,'audit-c']),e=>e.code==='42501');await query('ROLLBACK TO SAVEPOINT wrong');console.log('PASS cross-tenant INSERT denied');
  await setTenant('');
  await query("INSERT INTO public.gm25_public_demo_requests(reference_id,destination,venue_name,city,corridor,shift_focus,rate_limit_bucket_key,created_at_ms) VALUES('audit-pretenant','public.hotels.demo','Synthetic venue','VIZAG','corridor','Synthetic shift','audit',1)");
  assert.equal((await query("SELECT count(*)::int n FROM public.gm25_public_demo_requests WHERE reference_id='audit-pretenant'")).rows[0].n,0);
  console.log('PASS pre-tenant anonymous intake insert-only');
  await query('ROLLBACK'); await query('RESET ROLE');
  console.log('PASS schema audit rolled back fixture rows');
} finally { await client.end(); }
