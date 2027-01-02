import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NAVIGATION_MANIFEST } from '../manifest';
import { WAVE_C_REGISTRY, loadWaveCDictionary, WAVE_C_CONTENT_PUBLIC_KEY } from './registry';
import { WAVE_C_LOCALES, paiseSchema } from './contracts';
import { BATCH14_MOUNTED_IDS } from './batch14Contracts';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
test('Wave C exact disjoint catalog and status counts',()=>{
 const all=NAVIGATION_MANIFEST.flatMap(m=>m.destinations);
 assert.equal(all.length,288);assert.equal(new Set(all.map(x=>x.id)).size,288);
 assert.equal(WAVE_C_REGISTRY.length,181); assert.equal(new Set(WAVE_C_REGISTRY.map(x=>x.id)).size,181);
 for (const [phase,count] of Object.entries({C0:26,C1:15,C2:23,RESIDUAL:117})) assert.equal(WAVE_C_REGISTRY.filter(x=>x.phase===phase).length,count);
 for (const [shell,count] of Object.entries({content:26,table:63,queue:17,intake:28,metric:20,preference:27})) assert.equal(WAVE_C_REGISTRY.filter(x=>x.shell===shell).length,count);
 const batch1Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch1-candidates.json','utf8')).candidates.map((c: {destinationId:string})=>c.destinationId));
 const batch2Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch2-candidates.json','utf8')).candidates.map((c: {destinationId:string})=>c.destinationId));
 const batch3Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch3-candidates.json','utf8')).candidates.map((c: {destinationId:string})=>c.destinationId));
 const batch4Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch4-finance-gov-proof.json','utf8')).proven.results.filter((r: {verdict:string})=>r.verdict==='PASS').map((r: {destinationId:string})=>r.destinationId));
 const batch5Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch5-reports-proof.json','utf8')).results.filter((r: {verdict:string})=>r.verdict==='PASS').map((r: {destinationId:string})=>r.destinationId));
 assert.equal(batch5Ids.size,11);
 assert.equal([...batch5Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)||batch4Ids.has(id)).length,0);
 assert.equal(batch4Ids.size,6);
 assert.equal([...batch4Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)).length,0);
 assert.equal(batch1Ids.size,32);
 assert.equal(WAVE_C_REGISTRY.filter(c=>batch1Ids.has(c.id)&&c.phase!=='C0').length,32);
 assert.equal(WAVE_C_REGISTRY.filter(c=>batch2Ids.has(c.id)&&c.phase!=='C0').length,11);
 assert.equal(WAVE_C_REGISTRY.filter(c=>batch3Ids.has(c.id)&&c.phase!=='C0').length,30);
 assert.equal(batch3Ids.size,35);
 assert.equal([...batch3Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)).length,0);
 assert.equal(batch2Ids.size,14);
 assert.equal([...batch2Ids].filter(id=>batch1Ids.has(id)).length,0);
 const batch6Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch6-scan-compliance-proof.json','utf8')).results.filter((r: {verdict:string})=>r.verdict==='PASS').map((r: {destinationId:string})=>r.destinationId));
 assert.equal(batch6Ids.size,6);
 assert.equal([...batch6Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)||batch4Ids.has(id)||batch5Ids.has(id)).length,0);
 const batch7Ids=new Set<string>([...JSON.parse(readFileSync('engineering/blueprints/batch7-reports-proof.json','utf8')).results,...JSON.parse(readFileSync('engineering/blueprints/batch7-worker-proof.json','utf8')).results].filter((r: {verdict:string})=>r.verdict==='PASS').map((r: {destinationId:string})=>r.destinationId));
 assert.equal(batch7Ids.size,5);
 assert.equal([...batch7Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)||batch4Ids.has(id)||batch5Ids.has(id)||batch6Ids.has(id)).length,0);
 const batch8Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch8-worker-proof.json','utf8')).results.filter((r: {verdict:string})=>r.verdict==='PASS').map((r: {destinationId:string})=>r.destinationId));
const batch9Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch9-sessions-proof.json','utf8')).results.filter((r: {verdict:string})=>r.verdict==='PASS').map((r: {destinationId:string})=>r.destinationId));
const batch10Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch10-past-proof.json','utf8')).results.filter((r: {verdict:string})=>r.verdict==='PASS').map((r: {destinationId:string})=>r.destinationId));
const batch12Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch12-proof.json','utf8')).results.filter((r: {verdict:string})=>r.verdict==='PASS').map((r: {destinationId:string})=>r.destinationId));
const batch13Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch13-proof.json','utf8')).results.filter((r: {verdict:string})=>r.verdict==='PASS').map((r: {destinationId:string})=>r.destinationId));
const batch11Ids=new Set<string>(JSON.parse(readFileSync('engineering/blueprints/batch11-proof.json','utf8')).results.filter((r: {verdict:string})=>r.verdict==='PASS').map((r: {destinationId:string})=>r.destinationId));
// CPO Ruling #015 bulk +6 cohort (E1-E6): promoted by mount, not by a batchN-proof.json.
// Their honest backends already ship: the two /api/v1/pending/* routers and the four Wave C
// destination contracts resolved through src/domain/waveCClient.ts.
const batch14Ids=new Set<string>(BATCH14_MOUNTED_IDS);
assert.equal([...batch14Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)||batch4Ids.has(id)||batch5Ids.has(id)||batch6Ids.has(id)||batch7Ids.has(id)||batch8Ids.has(id)||batch9Ids.has(id)||batch10Ids.has(id)||batch11Ids.has(id)||batch12Ids.has(id)||batch13Ids.has(id)).length,0);
assert.equal(batch14Ids.size,6);
 assert.equal(batch8Ids.size,9);
 assert.equal([...batch8Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)||batch4Ids.has(id)||batch5Ids.has(id)||batch6Ids.has(id)||batch7Ids.has(id)).length,0);
 for(const c of WAVE_C_REGISTRY){const d=all.find(d=>d.id===c.id);assert.ok(d);assert.equal(d.surface,c.surface);assert.equal(d.deliveryStatus,c.phase==='C0'&&!batch13Ids.has(c.id)?'STATIC_LOCAL':(batch1Ids.has(c.id)||batch2Ids.has(c.id)||batch3Ids.has(c.id)||batch4Ids.has(c.id)||batch5Ids.has(c.id)||batch6Ids.has(c.id)||batch7Ids.has(c.id)||batch8Ids.has(c.id)||batch9Ids.has(c.id)||batch10Ids.has(c.id)||batch11Ids.has(c.id)||batch12Ids.has(c.id)||batch13Ids.has(c.id)||batch14Ids.has(c.id))?'WIRED':'NOT_AVAILABLE');if(batch1Ids.has(c.id)||batch2Ids.has(c.id)||batch3Ids.has(c.id)||batch4Ids.has(c.id)||batch5Ids.has(c.id)||batch6Ids.has(c.id))assert.equal(d.legacyTabId,c.id);assert.equal(d.verificationStatus,'UNVERIFIED');}
 assert.equal(all.filter(d=>d.deliveryStatus==='WIRED').length,208);assert.equal(all.filter(d=>d.deliveryStatus==='INTEGRATION_PENDING').length,17);
 assert.equal(all.filter(d=>d.deliveryStatus==='NOT_AVAILABLE').length,39);assert.equal(all.filter(d=>d.deliveryStatus==='STATIC_LOCAL').length,24);
});
test('5 independent dictionaries and field labels; candidate integrity signatures',async()=>{
 const dictionaries=await Promise.all(WAVE_C_LOCALES.map(loadWaveCDictionary));
 const key=createPublicKey({key:Buffer.from(WAVE_C_CONTENT_PUBLIC_KEY,'base64'),format:'der',type:'spki'});
 for(const d of dictionaries){assert.deepEqual(Object.keys(d).sort(),Object.keys(dictionaries[0]).sort());for(const c of WAVE_C_REGISTRY){assert.ok(d[c.id]?.title);assert.ok(d[c.id]?.description);for(const f of c.fields)assert.ok(d['ui.'+f.label],f.label);if(c.phase==='C0')assert.ok(d[c.id]?.paragraphs?.length);}}
 for(const c of WAVE_C_REGISTRY.filter(c=>c.phase==='C0')){assert.equal(c.approvalRef,'PENDING_LEGAL_COPY_REVIEW');assert.ok(c.contentHash&&c.signature);assert.equal(createHash('sha256').update(JSON.stringify(WAVE_C_LOCALES.map((l,i)=>[l,dictionaries[i][c.id]]))).digest('hex'),c.contentHash);assert.ok(verify(null,Buffer.from(c.contentHash,'hex'),key,Buffer.from(c.signature,'base64')));}
});
test('canonical bounded paise; no new wallet or worker charge field',()=>{
 for(const x of [0,1,-1,'-1','00','1.1','1e7','1000000000000000000'])assert.equal(paiseSchema.safeParse(x).success,false);
 for(const x of ['0','100','999999999999999999'])assert.ok(paiseSchema.safeParse(x).success);
 for(const c of WAVE_C_REGISTRY)for(const f of c.fields)assert.doesNotMatch(f.key,/wallet|stored.?balance|worker.?fee/i);
});
