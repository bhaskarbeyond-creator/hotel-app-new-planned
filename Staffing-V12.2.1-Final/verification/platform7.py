"""Exact synthetic checks. Amounts in paise except explicitly marked sections."""
import csv
from pathlib import Path
from itertools import product
from fractions import Fraction as Q
from math import ceil
def screen(groups,price,lean=False,limit=2):
    # Enumerate all group-specific cancellations, unlike the online shortcut.
    rows=[]
    for exit_id in [None,*range(len(groups))]:
        remain=[0 if i==exit_id else x for i,x in enumerate(groups)]
        for bad in [None,*[i for i,x in enumerate(remain) if x]]:
            for cancel in product(*(range(min(limit,x)+1) for x in remain)):
                k=sum(cancel)
                if k>limit:continue
                delivered=[x-y for x,y in zip(remain,cancel)]
                d=sum(delivered)
                good=sum(x for i,x in enumerate(delivered) if i!=bad)
                secured=d*price*80//100
                for kind,base in [('uniform',good*price//5),('pool',max(0,good*price-secured))]:
                    receipts=secured+base*9//10
                    manual=receipts-750000-104000*d-50000*k
                    costs=395000+2000*sum(remain)
                    if not lean:
                        costs+=ceil(Q(receipts,50))+120000*(sum(groups)>15)
                    op=manual-costs+600000*lean
                    recovered=op-(100000 if lean else 500000)
                    net=recovered-(50000 if lean else 1000000)
                    rows.append((kind,manual,op,recovered,net,net-manual))
    return rows
def gap(rows,target=0):
    return max(max(0,-delta,target+1-net) for _,_,_,_,net,delta in rows)
def es(q):
    distribution=[(0,1-Q(4,100)+q),(4000,Q(2,100)-q),(6000,Q(2,100)-q),(10000,q)]
    return min(t+100*sum(w*max(0,x-t) for x,w in distribution) for t,_ in distribution)
def drain(rate,follow):
    backlog=0
    for due in [20]*10+[follow]*5:
        backlog=max(0,backlog+due-rate)
    return backlog
if __name__=='__main__':
    if not __debug__:raise SystemExit('Disable optimization')
    r=screen([7,7,6],230000)
    assert r[0][1:5]==(1678000,1032840,532840,-467160)
    assert min(x[4] for x in r if x[0]=='uniform')==-1889192
    assert min(x[4] for x in r)==-2051480 and gap(r)==2145160
    assert min(x[4] for x in screen([7,6],250000))==-2389000
    lean=screen([7,7,6],230000,True)
    assert min(x[4] for x in lean)==59000 and min(x[5] for x in lean)==15000
    assert gap(lean)==0 and gap(lean,100000)==41001
    assert es(Q(1,2500))==6160 and es(Q(1,50))==10000
    assert drain(9,0)==65 and drain(13,0)>0 and drain(14,0)==0
    assert drain(16,10)>0 and drain(17,10)==0
    assert 19940*2+10000==49880 and 20240*2-49880==-9400
    assert 5*200*80//100==800
    print('Synthetic V7 cost, outage, queue, pricing and no-erosion tests passed.')
    root=Path(__file__).resolve().parents[1]
    with (root/'platform-costs.csv').open(encoding='utf-8-sig') as f:
        costs=list(csv.DictReader(f))
    required={'P%02d'%i for i in range(1,24)}
    complete=(len(costs)==len(required) and {c['cost_id'] for c in costs}==required and
              all(c['status']=='VERIFIED' and all((c.get(k) or '').strip() for k in
              ['owner','payer','evidence_ref','scenario','billing_basis','incremental_monthly_paise']) for c in costs))
    print('Cost evidence:', 'metadata populated, reconcile manually' if complete else 'HOLD, missing verification')
