/** Actual repository smoke test for a disposable *_audit PG16 database.
 * Run with DATABASE_URL pointing to a restricted app_runtime connection.
 * Inserts synthetic records only; discard this dedicated database after the run.
 * No HTTP/provider confirmation or destination VERIFIED credit is implied.
 */
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { Pool } from 'pg';
import { createGm25PgRepositories, type PgPoolLike } from '../server/gm25/gm25PgRepositories';
import { Gm25PgHistoricalUtrAdapter, type PgPoolLike as HistoricalPool } from '../server/gm25/gm25PgHistoricalUtrAdapter';
import type { NormalizedWebhookPayoutEnvelope } from '../src/domain/gm25/gm25WebhookIntakeContract';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL not set');
const pool = new Pool({connectionString:url});
try {
  const meta = (await pool.query("SELECT current_database() AS db, current_user AS account, current_setting('server_version_num')::int AS version")).rows[0];
  assert.match(meta.db, /_audit$/); assert.equal(meta.account,'app_runtime'); assert.ok(meta.version >= 160000 && meta.version <170000);
  const tenantA=randomUUID(), tenantB=randomUUID(), suffix=randomUUID().slice(0,8);
  const repos = createGm25PgRepositories(pool as unknown as PgPoolLike,{tenantId:tenantA,setTenantRlsContext:true});
  const projection = {destination:'public.hotels.demo' as const, city:'KOCHI' as const, corridor:'Synthetic corridor', contactEmailMasked:'a***@b***.test', requiresCsrf:true as const, rateLimitBucketKey:'audit-'+suffix};
  const ref = await repos.publicIntake.saveDemoRequest({venueName:'Synthetic hotel',city:'KOCHI',contactEmail:'[masked]',shiftFocus:'Synthetic shift'},projection);
  assert.equal((await repos.publicIntake.getDemoRequestByReference({tenantId:tenantA,referenceId:ref.referenceId}))?.venueName,'Synthetic hotel');
  assert.equal(await repos.publicIntake.getDemoRequestByReference({tenantId:tenantB,referenceId:ref.referenceId}),null);
  console.log('PASS public-intake real INSERT + scoped SELECT and wrong-tenant null');
  const anon = createGm25PgRepositories(pool as unknown as PgPoolLike,{setTenantRlsContext:true});
  const anonRef = await anon.publicIntake.saveDemoRequest({venueName:'Synthetic anonymous hotel',city:'KOCHI',contactEmail:'[masked]',shiftFocus:'Synthetic shift'},projection);
  assert.equal(await anon.publicIntake.getDemoRequestByReference({tenantId:tenantA,referenceId:anonRef.referenceId}),null);
  console.log('PASS pre-tenant repository insert-only');
  const historical = new Gm25PgHistoricalUtrAdapter(pool as unknown as HistoricalPool,{bindTenantRlsOnWrite:true});
  const hist = {tenantId:tenantA,utrReference:'AUDIT_UTR_'+suffix,settlementId:'AUDIT_SET_'+suffix,settledAtIso:new Date().toISOString(),amountPaise:9007199254740993n};
  assert.equal((await historical.recordSettledUtr(hist)).ok,true);
  const duplicate=await historical.recordSettledUtr(hist); assert.equal(duplicate.ok,false);
  assert.equal((await historical.getSettledUtr(tenantA,hist.utrReference))?.amountPaise,'9007199254740993');
  assert.equal(await historical.getSettledUtr(tenantB,hist.utrReference),null);
  console.log('PASS historical UTR duplicate, exact BIGINT read, transactional RLS');
  // Synthetic signed-envelope repository fixture only: exercises state persistence,
  // deliberately does not claim provider signature or production bank confirmation.
  const envelope: NormalizedWebhookPayoutEnvelope = {
    provider:'RAZORPAY',eventId:'AUDIT_EVT_'+suffix,eventType:'PROVIDER_ACK_QUEUED',settlementId:'AUDIT_SET_'+suffix,
    payeeId:'AUDIT_PAYEE_'+suffix,utr_reference:'AUDIT_ACK_'+suffix,idempotency_key:'AUDIT_KEY_'+suffix,
    disbursementRail:'BANK_DBT_NEFT',amountPaise:9007199254740993n,workerFeePaise:0n,
    eventTimestampMs:Date.now(),payloadHash:createHash('sha256').update(suffix).digest('hex')
  };
  const receipt=await repos.webhookSettlement.recordSettlementWebhook({envelope,receivedAtMs:Date.now(),nextState:'PENDING PROVIDER CONFIRMATION'});
  assert.equal(receipt.state,'PENDING PROVIDER CONFIRMATION');assert.equal((await repos.webhookSettlement.getSettlementById({tenantId:tenantA,settlementId:envelope.settlementId}))?.amountPaise,9007199254740993n);
  assert.equal((await repos.webhookSettlement.recordSettlementWebhook({envelope,receivedAtMs:Date.now(),nextState:'PENDING PROVIDER CONFIRMATION'})).disposition,'IDEMPOTENT_REPLAY');
  assert.equal(await repos.webhookSettlement.getSettlementById({tenantId:tenantB,settlementId:envelope.settlementId}),null);
  console.log('PASS pending provider receipt, exact BIGINT, replay + scoped settlement read');
  const bookingId='AUDIT_BOOK_'+suffix;
  const ledgerInput={eventId:'AUDIT_LEDGER_'+suffix,bookingId,stage:'dispatch' as const,occurredAtIso:new Date().toISOString(),actorId:'AUDIT_ACTOR_'+suffix,metadata:{event:'synthetic'},financials:{workerWagePaise:9007199254740993n,agencyCommissionPaise:0n,platformFeePaise:0n,workerFeePaise:0n,grossTaxablePaise:9007199254740993n,gstPaise:0n,grossWithGstPaise:9007199254740993n,tdsPaise:0n,netPayablePaise:9007199254740993n}};
  await repos.eventLedger.appendEntry({tenantId:tenantA,input:ledgerInput,expectedHeadSeq:0});
  const ledger=await repos.eventLedger.getBookingLedgerChain({tenantId:tenantA,bookingId});
  assert.equal(ledger.length,1);assert.equal(ledger[0].financials.netPayablePaise,9007199254740993n);assert.equal((await repos.eventLedger.verifyBookingLedger({tenantId:tenantA,bookingId})).ok,true);
  assert.equal((await repos.eventLedger.getBookingLedgerChain({tenantId:tenantB,bookingId})).length,0);
  console.log('PASS actual append-only event ledger, hash verification, exact BIGINT and RLS');
  console.log('PASS runtime repository smoke (synthetic, not external provider evidence)');
} finally {await pool.end();}
