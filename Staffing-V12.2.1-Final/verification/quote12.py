"""Offline quote and evidence screen, Python 3.10+. Integer paise; bids in whole rupees."""
from pathlib import Path
import csv
root=Path(__file__).resolve().parents[1]
def up(a,b):return -(-a//b)
def quote(v,c,d,cap,m=3000,b=2000):
    if not (0<=v<=10**12 and 0<=c<=10**12 and 0<=cap<=10**12 and 0<=d<=2500 and 3000<=m<=6000 and 2000<=b<=9000):
        raise ValueError('Out of range')
    high=min(cap,v-up(v*b,10000))//100
    def passes(f):
        return (10000-d)*f//100-c>=up(m*f,100)
    low=max(1,up(100*c,10000-d-m))
    while not passes(low):low+=1
    if high<low:return low,high,None
    return low,high,((10000-d)*high//100-c,v-100*high)
def read(name):
    with (root/name).open(encoding='utf-8-sig') as f:return list(csv.DictReader(f))
def screen(rows,costs):
    if not rows:return 'HOLD • no signed buyer or costs'
    seen=set(); totals={}
    keys='labour tools maintenance sales remediation funding overhead exit'.split()
    for row in rows:
        k=row['stage'].strip()
        assert k and k not in seen
        seen.add(k)
        values={}
        for x in costs:
            if x['stage'].strip()!=k:continue
            tag=x['cost_type']
            assert tag in keys and tag not in values and x['evidence'].strip() and x['owner'].strip()
            values[tag]=int(x['cap_paise'])
            assert values[tag]>=0
        assert set(values)==set(keys)
        assert all(row[x].strip() for x in ('buyer_ref','value_ref','outside_option_ref','participation_ref','acceptance_ref','funding_ref','reviewer'))
        assert row['status']=='VERIFIED'
        c=sum(values.values()); v=int(row['value_paise']); d=int(row['drag_bp'])
        lo,hi,_=quote(v,c,d,int(row['signed_ceiling_paise']))
        f=int(row['price_inr'])
        assert lo<=f<=hi
        totals[k]=(f,c,(10000-d)*f//100-c,v-f*100)
    assert all(r['stage'].strip() in seen for r in costs)
    return 'Numeric conditions met. Verify signed obligations, completeness and cash separately. '+str(totals)
if __name__=='__main__':
    if not __debug__:raise SystemExit('Disable -O')
    assert quote(250000,126000,500,200000)==(1939,2000,(64000,50000))
    assert quote(375000,189000,500,300000)==(2908,3000,(96000,75000))
    assert quote(625000,300000,368,500000)==(4524,5000,(181600,125000))
    assert quote(625000,315000,500,500000)==(4847,5000,(160000,125000))
    assert quote(625000,325001,500,500000)[2] is None
    assert quote(600000,315000,500,500000)[2] is None
    assert quote(0,0,0,0)[2] is None
    assert 11*4318*9632//10000-42139==3611
    assert next(g for g in range(1,70000) if g*9632//10000-42139>=up(3*g,10))==63540
    assert 11*4318*9632//10000-up(11*4318*3,10)==31500
    for d in (0,368,500,1500,2500):
        for c in (0,100,125999,189000,315000,325001,545000):
            for m in (3000,3333,4000,6000):
                lo,hi,result=quote(625000,c,d,500000,m)
                ok=[x for x in range(1,5001) if x*(10000-d)//100-c>=up(m*x,100)]
                assert ok==list(range(lo,hi+1))
                assert bool(ok)==bool(result)
    for gross,c30,c32 in [(47300,30745,29799),(32998,21448,20788),(26000,16900,16380)]:
        assert [gross*95//100-up(gross*r,100) for r in (30,32)]==[c30,c32]
    demo=dict.fromkeys('buyer_ref value_ref outside_option_ref participation_ref acceptance_ref funding_ref reviewer'.split(),'test')
    demo.update(stage='A',status='VERIFIED',value_paise=250000,drag_bp=500,signed_ceiling_paise=200000,price_inr=2000)
    cs=[dict(r,evidence='test',owner='test',cap_paise=x) for r,x in zip(read('cost12.csv')[:8],[54000,7000,9000,14000,15000,6000,13000,8000])]
    assert screen([demo],cs).startswith('Numeric')
    for bad in [cs[:-1],cs+cs[:1],cs[1:]+[dict(cs[0],cap_paise=58001)]]:
        try:screen([demo],bad)
        except AssertionError:continue
        raise AssertionError('Invalid register accepted')
    cases=read('sensitivity12.csv')
    for row in cases:
        v,c,d,cap,lo,hi,passed=map(int,row.values())
        a,b,r=quote(v,c,d,cap)
        assert (a,b,int(bool(r)))==(lo,hi,passed)
    print('140 exhaustive independent price grids and',len(cases),'scenario rows verified.')
    try:print(screen(read('order12.csv'),read('cost12.csv')))
    except (KeyError,ValueError,AssertionError,TypeError,AttributeError): print('HOLD • evidence missing or quote infeasible')
