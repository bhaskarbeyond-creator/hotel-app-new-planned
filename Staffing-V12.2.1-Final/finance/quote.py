"""Standalone project alternative only. Integer INR quote, costs and buyer ceilings in paise."""
from model import check,up

def floor(cost,drag=500,tax=2517,target=3000):
    check(cost,drag,tax,target)
    if cost==0 or max(drag,tax,target)>10000: raise ValueError('Require full cost and valid basis points')
    denom=(10000-drag)*(10000-tax)-target*10000
    if denom<=0:return None
    q=up(cost*10000*(10000-tax),100*denom)
    while True:
        p=q*100*(10000-drag)//10000-cost
        if (p-up(p*tax,10000))*10000>=target*q*100:return q
        q+=1

def screen(cost,buyer_value=None,buyer_retains=None,signed_ceiling=None,**options):
    q=floor(cost,**options)
    if q is None or None in (buyer_value,buyer_retains,signed_ceiling):return q,'HOLD'
    check(buyer_value,buyer_retains,signed_ceiling)
    if buyer_retains<=0 or q*100>min(signed_ceiling,buyer_value-buyer_retains):return q,'HOLD'
    return q,'ECONOMICS ONLY'

if __name__=='__main__':
    if not __debug__:raise SystemExit('Disable optimization')
    assert floor(315000)==5737 and floor(315000,target=3500)==6532
    assert floor(315000,target=8000) is None
    assert screen(315000)[1]=='HOLD'
    assert screen(315000,600000,26301,600000)[1]=='HOLD'
    assert screen(315000,600000,26300,573700)[1]=='ECONOMICS ONLY'
    print('Project thresholds and buyer protections PASS. Missing real evidence ->',screen(315000))
