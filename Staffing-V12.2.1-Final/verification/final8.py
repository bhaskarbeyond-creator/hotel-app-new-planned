"""Independent V8 regression tests. Monetary integers are paise except the NPV example."""
from itertools import product
from fractions import Fraction as Q
from math import ceil
from review import topup

def enumerate_books(missing=1,exits=1):
    # Enumerate the identity of every lost and cancelled booking by group count.
    for departed in product((0,1),repeat=3):
        if sum(departed)>exits:continue
        dates=[q*(1-x) for q,x in zip((7,7,6),departed)]
        for lost in product(*(range(min(missing,v)+1) for v in dates)):
            if sum(lost)>missing:continue
            active=[a-b for a,b in zip(dates,lost)]
            for can in product(*(range(min(2,a)+1) for a in active)):
                k=sum(can)
                if k>2:continue
                rem=[a-b for a,b in zip(active,can)]
                d=sum(rem)
                for bad in [0]+rem:
                    yield d,k,bad

def score(book,p,vendor,uniform=False):
    d,k,b=book
    r=(p*(80*d*100+90*((d-b)*20 if uniform else max(0,(d-b)*100-80*d))))//10000
    manual=r-750000-104000*d-50000*k
    net=manual+600000-vendor-50000-10170*d
    return net,net-manual

def npv(delay,h):
    # INR, exact rational discounting.
    return sum(Q(6000*(m>delay)-3550-400-600*h-1200*(m%3==0)-500*(m==1))*
               Q(100,101)**m for m in range(1,13))-12000

def interval_test():
    # All paise up to 2300 rupees using the two analytical envelopes, not bisection.
    lo=hi=None
    for p in range(1,230001):
        low=88*p//10
        full=196*p//10
        if low-(low+49)//50>1890000 and (full+49)//50<=90000:
            if lo is None:lo=p
            hi=p
    assert (lo,hi)==(219157,229591)
    for p in (lo-1,lo,229000,hi,hi+1,230000):
        net=[];change=[]
        for d,k,b in enumerate_books(0):
            cash=p*(8000*d+90*max(0,100*(d-b)-80*d))//10000
            manual=cash-750000-104000*d-50000*k
            delta=675000-395000-(d+k)*2000-100000-50000-(cash+49)//50
            net.append(manual+delta)
            change.append(delta)
        assert (min(net)>0 and min(change)>=0)==(lo<=p<=hi)
        if p==229000:assert (min(net),min(change))==(84896,232)

if __name__=='__main__':
    if not __debug__:raise SystemExit('Run without -O')
    interval_test()
    cases=set(enumerate_books())
    def test(p=230000,v=280000,pool=cases,uniform=False):
        values=[score(s,p,v,uniform) for s in pool]
        return tuple(map(min,zip(*values)))
    assert test()==(118300,66600)
    assert test(uniform=True)[0]==242500
    assert test(v=298299)[0]==100001 and test(v=298300)[0]==100000
    assert test(227712)[0]<=100000<test(227713)[0]
    assert test(v=340000)[0]==58300
    assert test(pool=set(enumerate_books(1,2)))[0]<0
    assert topup(84000,420,90000,6000,425,1000,200)==2417
    assert ceil(1200000/sum(Q(100,101)**m for m in range(1,13)))==106619
    assert [round(100*npv(d,h)) for d,h in product((0,1),repeat=2)]==[612055,-63250,17996,-657309]
    pv=npv(1,1)-sum(2034*Q(100,101)**m for m in range(1,13))
    assert int(pv*100//1)==-2946592
    print('Final tests passed. Conditional worst result INR',test()[0]/100)
    print('Second exit INR',test(pool=set(enumerate_books(1,2)))[0]/100)
    print('No observed commitments or actual prices inferred.')
