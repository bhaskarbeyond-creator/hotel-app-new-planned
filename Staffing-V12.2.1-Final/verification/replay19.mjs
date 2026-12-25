// Optional. Run only with an independently trusted standalone reference module.
// node --experimental-strip-types verification/replay19.mjs /path/to/v19Engine.ts > comparison.csv
import {pathToFileURL} from 'node:url';
const x=await import(pathToFileURL(process.argv[2]).href);

const items=[],round=v=>Math.round(v*100)/100;
for(const tierId of ['T1','T2','T3'])for(const e of x.V19_EVENTS)for(const actualEventHrs of [.17,3,4,5.5,7,9,11.5])for(const timeWindow of ['offpeak','prime'])for(const [n,s] of x.V19_EXTREME_SPECS.entries()){
 let a={tierId,eventId:e.id,actualEventHrs,timeWindow,...s.patch,skipHeavyMonteCarlo:true};
 let [r,l,c,t]=[{}, {verifiedManualLeakOverride:0},{manualBadDebtRate:.05,verifiedManualLeakOverride:0,ancillaryUptakePct:0},{manualBadDebtRate:.05,ancillaryUptakePct:0}].map(p=>x.evaluateV19Scenario({...a,...p}));
 let pass=o=>Number(o.passesCell&&o.erlangA.probOver10MinPct<=5);
 items.push([tierId,e.id,actualEventHrs,timeWindow,n+1,pass(r),pass(l),pass(c),pass(t),round(r.operatorEdgeCashMo),round(c.operatorEdgeCashMo),round(r.platPostTaxMo),Number(r.waiterTotalTakeHomeEach<r.waiter7hTotalEach),r.risk.samples,r.coalitions.length,Number(r.operatorProfitCashMo>1000)]);
}
process.stdout.write(['tier,event,hours,window,shock,as_written,no_avoided_cost,equal_debt_no_pack_no_avoided_cost,equal_debt_no_pack,original_operator_edge_inr,combined_operator_edge_inr,platform_net_inr,below_seven_hour_gross,simulations,coalitions,operator_above_1000',...items.map(a=>a.join(','))].join('\n')+'\n');
