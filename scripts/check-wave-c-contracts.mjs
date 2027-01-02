#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { parse } from '@babel/parser';
import { tsImport } from 'tsx/esm/api';
const { WAVE_C_REGISTRY } = await tsImport(path.resolve('src/navigation/waveC/registry.ts'), import.meta.url);
const { READ_BINDINGS, E2E_BINDINGS } = await tsImport(path.resolve('src/domain/waveCBindingsClient.ts'), import.meta.url);
const { NAVIGATION_MANIFEST } = await tsImport(path.resolve('src/navigation/manifest.ts'), import.meta.url);
const manifest=NAVIGATION_MANIFEST.flatMap(m=>m.destinations);
assert.equal(manifest.length,288);assert.equal(new Set(manifest.map(d=>d.id)).size,288);
assert.equal(WAVE_C_REGISTRY.length,181);assert.equal(new Set(WAVE_C_REGISTRY.map(d=>d.id)).size,181);
for(const [phase,count] of Object.entries({C0:26,C1:15,C2:23,RESIDUAL:117}))assert.equal(WAVE_C_REGISTRY.filter(c=>c.phase===phase).length,count);
for(const [status,count] of Object.entries({WIRED:208,INTEGRATION_PENDING:17,STATIC_LOCAL:24,NOT_AVAILABLE:39}))assert.equal(manifest.filter(d=>d.deliveryStatus===status).length,count);
// Historical Wave C bindings remain for coverage, but exactly the Batch 1/2/3
// candidates now route through their real, role-scoped shell tabs.
const batch1Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch1-candidates.json','utf8')).candidates.map(c=>c.destinationId));
const batch2Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch2-candidates.json','utf8')).candidates.map(c=>c.destinationId));
const batch3Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch3-candidates.json','utf8')).candidates.map(c=>c.destinationId));
assert.equal(batch1Ids.size,32);
assert.equal(WAVE_C_REGISTRY.filter(c=>batch1Ids.has(c.id)&&c.phase!=='C0').length,32);
assert.equal(WAVE_C_REGISTRY.filter(c=>batch2Ids.has(c.id)&&c.phase!=='C0').length,11);
assert.equal(WAVE_C_REGISTRY.filter(c=>batch3Ids.has(c.id)&&c.phase!=='C0').length,30);
 assert.equal(batch3Ids.size,35);
 assert.equal([...batch3Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)).length,0);
assert.equal(batch2Ids.size,14);
const batch4Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch4-finance-gov-proof.json','utf8')).proven.results.filter(r=>r.verdict==='PASS').map(r=>r.destinationId ?? r.id));
assert.equal(batch4Ids.size,6);
assert.equal([...batch4Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)).length,0);
const batch5Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch5-reports-proof.json','utf8')).results.filter(r=>r.verdict==='PASS').map(r=>r.destinationId ?? r.id));
assert.equal(batch5Ids.size,11);
assert.equal([...batch5Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)||batch4Ids.has(id)).length,0);
const batch6Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch6-scan-compliance-proof.json','utf8')).results.filter(r=>r.verdict==='PASS').map(r=>r.destinationId ?? r.id));
assert.equal(batch6Ids.size,6);
assert.equal([...batch6Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)||batch4Ids.has(id)||batch5Ids.has(id)).length,0);
const batch7Ids=new Set([...JSON.parse(fs.readFileSync('engineering/blueprints/batch7-reports-proof.json','utf8')).results,...JSON.parse(fs.readFileSync('engineering/blueprints/batch7-worker-proof.json','utf8')).results].filter(r=>r.verdict==='PASS').map(r=>r.destinationId ?? r.id));
assert.equal(batch7Ids.size,5);
assert.equal([...batch7Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)||batch4Ids.has(id)||batch5Ids.has(id)||batch6Ids.has(id)).length,0);
const batch8Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch8-worker-proof.json','utf8')).results.filter(r=>r.verdict==='PASS').map(r=>r.destinationId));
assert.equal(batch8Ids.size,9);
const batch9Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch9-sessions-proof.json','utf8')).results.filter(r=>r.verdict==='PASS').map(r=>r.destinationId));
assert.equal(batch9Ids.size,3);
const batch10Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch10-past-proof.json','utf8')).results.filter(r=>r.verdict==='PASS').map(r=>r.destinationId));
const batch11Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch11-proof.json','utf8')).results.filter(r=>r.verdict==='PASS').map(r=>r.destinationId));
assert.equal(batch11Ids.size,3);
const batch12Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch12-proof.json','utf8')).results.filter(r=>r.verdict==='PASS').map(r=>r.destinationId));
assert.equal(batch12Ids.size,3);
const batch13Ids=new Set(JSON.parse(fs.readFileSync('engineering/blueprints/batch13-proof.json','utf8')).results.filter(r=>r.verdict==='PASS').map(r=>r.destinationId));
assert.equal(batch13Ids.size,2);
// CPO Ruling #015 bulk +6 cohort (E1-E6): promoted by mount, no batchN-proof.json.
const batch14Ids=new Set((await tsImport(path.resolve('src/navigation/waveC/batch14Contracts.ts'), import.meta.url)).BATCH14_MOUNTED_IDS);
assert.equal(batch14Ids.size,6);
assert.equal([...batch14Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)||batch4Ids.has(id)||batch5Ids.has(id)||batch6Ids.has(id)||batch7Ids.has(id)||batch8Ids.has(id)||batch9Ids.has(id)||batch10Ids.has(id)||batch11Ids.has(id)||batch12Ids.has(id)||batch13Ids.has(id)).length,0);
assert.equal(batch10Ids.size,1);
assert.equal([...batch10Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)||batch4Ids.has(id)||batch5Ids.has(id)||batch6Ids.has(id)||batch7Ids.has(id)||batch8Ids.has(id)||batch9Ids.has(id)).length,0);
assert.equal([...batch8Ids].filter(id=>batch1Ids.has(id)||batch2Ids.has(id)||batch3Ids.has(id)||batch4Ids.has(id)||batch5Ids.has(id)||batch6Ids.has(id)||batch7Ids.has(id)).length,0);
assert.equal([...batch2Ids].filter(id=>batch1Ids.has(id)).length,0);
for(const c of WAVE_C_REGISTRY){
 const d=manifest.find(d=>d.id===c.id);assert.ok(d&&d.surface===c.surface&&d.verificationStatus==='UNVERIFIED'&&!d.evidenceRef);
 const mountedAny=batch1Ids.has(c.id)||batch2Ids.has(c.id)||batch3Ids.has(c.id)||batch4Ids.has(c.id)||batch5Ids.has(c.id)||batch6Ids.has(c.id)||batch7Ids.has(c.id)||batch8Ids.has(c.id)||batch9Ids.has(c.id)||batch10Ids.has(c.id)||batch11Ids.has(c.id)||batch12Ids.has(c.id)||batch13Ids.has(c.id)||batch14Ids.has(c.id);
 assert.equal(d.deliveryStatus,mountedAny?'WIRED':c.phase==='C0'?'STATIC_LOCAL':'NOT_AVAILABLE'); // mounted C0 static copy (worker.trust.conduct, worker.appeals.rights) is WIRED in Batch 13
 if(mountedAny)assert.equal(d.legacyTabId,c.id);
 if(c.phase==='C0')assert.ok(c.approvalRef==='PENDING_LEGAL_COPY_REVIEW'&&/^[0-9a-f]{64}$/.test(c.contentHash)&&c.signature);
 for(const f of c.fields)assert.doesNotMatch(f.key,/wallet|stored.?balance|worker.?fee/i);
}
const endpointAllowlist = new Set(['/api/v1/marketplace/v2/quotes','/api/v1/finance-controls/invoices','/api/v1/finance-controls/credit-notes','/api/v1/pilot-ops/worker-kyc','/api/v1/final-ops/worker/qualifications','/api/v1/final-ops/agency/jobs?view=open-bids','/api/v1/final-ops/agency/jobs?view=history']);
assert.deepEqual(new Set(Object.values(READ_BINDINGS)),endpointAllowlist);
for(const [id,shell] of Object.entries(E2E_BINDINGS)){const c=WAVE_C_REGISTRY.find(c=>c.id===id);assert.ok(c&&c.shell===shell&&c.phase!=='C0',id);assert.match(id,/^(public|worker|agency|buyer|admin)\.[a-z-]+\.[a-z-]+$/);}
assert.deepEqual(new Set(Object.keys(E2E_BINDINGS)),new Set(WAVE_C_REGISTRY.filter(c=>c.phase!=='C0').map(c=>c.id)));
endpointAllowlist.add('/api/v1/wave-c-bindings/');
endpointAllowlist.add('/api/v1/auth/mfa/step-up');
endpointAllowlist.add('/api/v1/auth/mfa/verify');
endpointAllowlist.add('/api/v1/public/csrf');
// Exact emitted classes from the 6b216cf baseline build, not the current CSS.
const classes=new Set(['ao-focus','bg-[var(--ao-surface)]','border','break-words','flex','flex-wrap','font-bold','gap-2','hidden','inline-flex','items-center','min-h-11','min-w-11','mx-auto','p-2','p-3','p-4','px-2','px-3','rounded','sm:block','sm:hidden','space-y-2','space-y-3','space-y-4','sr-only','text-2xl','text-[var(--ao-ink)]','text-left','w-full','wavec-root','wavec-toolbar','wavec-header','wavec-unverified','wavec-surface','wavec-card','wavec-form','wavec-dialog','wavec-table','wavec-metric','wavec-independent','wavec-status','wavec-evidence']);
const sources=[...fs.readdirSync('src/components/waveC').filter(f=>/\.tsx?$/.test(f)).map(f=>'src/components/waveC/'+f),'src/domain/waveCBindingsClient.ts','src/navigation/waveC/contracts.ts'];
function walk(n,fn){if(!n||typeof n!=='object')return;if(n.type)fn(n);for(const [k,v] of Object.entries(n)){if(['loc','start','end','extra'].includes(k))continue;if(Array.isArray(v))v.forEach(x=>walk(x,fn));else walk(v,fn);}}
for(const file of sources){
 const source=fs.readFileSync(file,'utf8');
 assert.doesNotMatch(source,/\.catch\(\s*\(\)\s*=>\s*\{\s*\}\s*\)|dark:|localStorage|sessionStorage|tenantId\s*===|tenantId\s*!==/);
 const ast=parse(source,{sourceType:'module',plugins:['typescript','jsx']});
 walk(ast,n=>{
  if(n.type==='JSXAttribute'&&n.name.name==='className'){assert.equal(n.value.type,'StringLiteral');for(const token of n.value.value.split(/\s+/))assert.ok(classes.has(token),file+': new CSS token '+token);}
  if(n.type==='StringLiteral'&&n.value.startsWith('/api/'))assert.ok(endpointAllowlist.has(n.value),file+': unauthorized route '+n.value);
  if(n.type==='CallExpression'&&n.callee.type==='Identifier'&&n.callee.name==='Number')assert.doesNotMatch(source.slice(n.start,n.end),/paise/i);
 });
}
const protectedPaths={
 'src/domain/waveCClient.ts':'4e1ee6b35adf261ab21852ce15a8318a440c3813',
 'package-lock.json':'299cef7a346d29589875cd37ccae7b1d6d519011',
 'ui-kit/tokens/web.css':'75f08a7211f3647abae2f70aed6a4ba5083abb57',
 'scripts/ui-rollout-baseline.json':'d32ef391d6924ec7265307acc284be0301a3dff1',
};
for(const [file,blob] of Object.entries(protectedPaths))assert.equal(execFileSync('git',['hash-object',file],{encoding:'utf8'}).trim(),blob);
const html=fs.readFileSync('dist/index.html','utf8');
const entry=html.match(/<script[^>]+type="module"[^>]+src="\/([^"]+\.js)"/)?.[1];assert.ok(entry);
const js=gzipSync(fs.readFileSync('dist/'+entry)).length;
const css=[...html.matchAll(/href="\/([^"]+\.css)"/g)].reduce((sum,m)=>sum+gzipSync(fs.readFileSync('dist/'+m[1])).length,0);
// Explicit owner-approved performance ceilings; lazy CSS is separately measured.
const waveCss=fs.readdirSync('dist/assets').filter(f=>/^WaveCDestinationRoute.*\.css$/.test(f));
const waveCssGzip=waveCss.reduce((sum,f)=>sum+gzipSync(fs.readFileSync('dist/assets/'+f)).length,0);
const waveJs=fs.readdirSync('dist/assets').filter(f=>/^WaveCDestinationRoute.*\.js$/.test(f));
const waveJsGzip=waveJs.reduce((sum,f)=>sum+gzipSync(fs.readFileSync('dist/assets/'+f)).length,0);
assert.ok(waveJsGzip>0&&waveJsGzip<=32768,'Lazy Wave C JS budget '+waveJsGzip);
const stylesheet=fs.readFileSync('src/components/waveC/wavec-executive.css','utf8');
assert.doesNotMatch(stylesheet,/prefers-color-scheme\s*:\s*dark|#[0-9a-f]{3,8}\b/i);
assert.match(stylesheet,/prefers-reduced-motion:\s*reduce/);
assert.ok(css>0&&css<=14336,'CSS budget '+css);assert.ok(js<=36864,'JS budget '+js);
assert.ok(waveCssGzip>0&&waveCssGzip<=8192,'Lazy Wave C CSS budget '+waveCssGzip);
assert.doesNotMatch(fs.readFileSync('dist/sw.js','utf8'),/WaveC(?:DestinationRoute|Locale)/);
console.log('Wave C static contract gate PASS; operational acceptance NOT established. css='+css+' js='+js);
