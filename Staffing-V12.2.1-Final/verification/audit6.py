"""Synthetic tests only. Monetary inputs are integer paise unless explicitly noted."""
from itertools import product
from math import comb
from review import topup

def renewal(shares, alternatives):
    if len(shares)!=3 or len(alternatives)!=3 or any(type(x)!=int or x<0 for x in (*shares,*alternatives)):
        raise ValueError('Three nonnegative shares and outside values required')
    h,a,p=shares
    vmin=max(max(alternatives),(sum(alternatives)+1)//2)
    margins=tuple(x-y for x,y in zip((h+a,h+p,a+p),alternatives))
    return vmin,margins

def randomization(differences):
    if not 1<=len(differences)<=18 or any(type(x)!=int for x in differences):
        raise ValueError('Use 1 to 18 complete pair differences in paise')
    total=sum(differences)
    count=sum(sum(a*b for a,b in zip(differences,signs))>=total
              for signs in product((-1,1),repeat=len(differences)))
    return total,count,2**len(differences)

def receipts(invoices,bps):
    # (gross, earned protection, default). One common residual recovery rate.
    if type(bps)!=int or not 0<=bps<=10000:raise ValueError
    s=g=unsecured=0
    for gross,secured,bad in invoices:
        if type(gross)!=int or type(secured)!=int or type(bad)!=bool or not 0<=secured<=gross:
            raise ValueError('Check invoice, security and default')
        s+=secured
        if not bad:
            g+=gross
            unsecured+=gross-secured
    return s+unsecured*bps//10000,s+max(g-s,0)*bps//10000

def stress(price,groups,variable,fixed,loss,limit):
    # Independent enumeration of cancellation counts at each buyer. 80%/90% example.
    n=len(groups)
    best=[None,None]
    for gone in range(-1,n):
        book=[0 if i==gone else orders for i,orders in enumerate(groups)]
        for bad in range(-1,n):
            if bad>=0 and gone==bad:continue
            for dropped in product(*(range(min(q,limit)+1) for q in book)):
                k=sum(dropped)
                if k>limit:continue
                invoices=[(price,price*80//100,i==bad) for i,q in enumerate(book)
                          for _ in range(q-dropped[i])]
                for idx,cash in enumerate(receipts(invoices,9000)):
                    net=cash-fixed-len(invoices)*variable-loss*k
                    if best[idx] is None or net<best[idx]:best[idx]=net
    return best

if __name__=='__main__':
    if not __debug__:raise SystemExit('Use Python without optimization')
    alt=(90000,85000,80000)
    assert renewal((40000,40000,40000),alt)==(127500,(-10000,-5000,0))
    assert renewal((49000,44000,39000),alt)==(127500,(3000,3000,3000))
    assert renewal((0,0,0),(1,1,1))[0]==2
    assert randomization([20000]*10+[-150000]*2)==(-100000,2961,4096)
    assert sum(comb(12,i) for i in range(10,13))==79
    assert topup(84000,420,90000,6000,420,1000,200)==1400
    assert topup(84000,420,90000,15000,510,1000,200)==28700
    assert receipts([(1610000,1288000,True),(1150000,920000,False)],9000)==(2415000,2208000)
    assert receipts([(1610000,1058000,True),(1150000,1150000,False)],9000)==(2208000,2208000)
    try:receipts([(100,101,True)],9000)
    except ValueError:pass
    else:raise AssertionError
    # Cash schedule in whole INR, debits before credits in a tie.
    movements=[(1,-23900),(31,-23900),(32,22080),(45,2070),(62,22080),(75,2070)]
    bal=low=0
    for _,delta in sorted(movements):
        bal+=delta
        low=min(low,bal)
    assert (low,bal)==(-47800,500)
    for p,groups,want in [(2300,[7,7,6],[-2544,-4200]),(2500,[7,6],[-9160,-9160]),(2800,[6],[-12000,-12000])]:
        result=stress(p*100,groups,104000,1200000,50000,2)
        assert result==[100*x for x in want]
        print('Price INR',p,'worst uniform / aggregate INR',*[x/100 for x in result])
    assert stress(230000,[7,7,6],104000,1200000,50000,1)==[-83000,-290000]
    print('V6 synthetic checks passed. Field evidence remains unverified.')
