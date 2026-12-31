import test from 'node:test';
import assert from 'node:assert/strict';
import { checkedLegacyQuotePaise } from './waveCApi';
import { createIsolatedPg16Pool, assertPg16AppRuntimeAndForceRls } from '../e2e/fixtures/core15.pg16';
import { createAtithiOpsServer } from './index';
import type { AddressInfo } from 'node:net';
import { READ_BINDINGS } from '../src/domain/waveCBindingsClient';
test('legacy numeric paise and invalid/overflow protection',()=>{
 assert.equal(checkedLegacyQuotePaise('1000000000'),1000000000);
 for(const x of ['1000000001','-1','1.5','01','0',Infinity,NaN,null])assert.throws(()=>checkedLegacyQuotePaise(x));
});
test('real PG16 app_runtime/FORCE RLS and anonymous denial for mounted candidate reads',async()=>{
 const pool=createIsolatedPg16Pool();
 const server=createAtithiOpsServer({nodeEnv:'test', databaseUrl:process.env.DATABASE_URL});
 try {
  const info=await assertPg16AppRuntimeAndForceRls(pool);assert.equal(info.currentUser,'app_runtime');
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  for(const p of Object.values(READ_BINDINGS)){const res=await fetch(base+p);assert.equal(res.status,401,p);}
 } finally {await new Promise<void>(r=>server.close(()=>r()));await pool.end();}
});
