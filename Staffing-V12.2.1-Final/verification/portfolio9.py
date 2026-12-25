"""V9 independent regression. All money is in paise. No private data required."""
from fractions import Fraction as Q
from math import ceil
from itertools import combinations
from functools import lru_cache
@lru_cache(None)
def books(n):
    if n==0:return {()}
    return {tuple(sorted((i,)+t,reverse=True)) for i in range(1,n+1) for t in books(n-i)}

annual=sum(Q(100,101)**i for i in range(1,13))
charge=ceil(120000/annual)
@lru_cache(None)
def outcome(n,g,protection=85,remove=17500,use=5000,replays=2,maintenance=30000):
    M=[];T=[];G=[]
    for cancel in range(min(n,2)+1):
        d=n-cancel
        manual=d*(2300*protection-104000)-750000-30000*(g-3)-50000*cancel
        M.append(manual)
        for failed in range(min(replays,d)+1):
            edge=(d-failed)*(remove-use)-maintenance-50000-40170-charge
            T.append(manual+edge);G.append(edge)
    return min(M),min(T),min(G)
def score(book,**opts):
    possible={sum(book)-sum(gone)-lost for q in range(3)
              for gone in combinations(book,q) for lost in (0,1) if sum(book)-sum(gone)>=lost}
    return tuple(map(min,zip(*(outcome(n,len(book),**opts) for n in possible))))
if __name__=='__main__':
    if not __debug__:raise SystemExit('Disable -O')
    assert charge==10662 and len(books(20))==627
    result={b:score(b) for b in books(20) if len(b)>=3}
    assert len(result)==616
    w=max(result,key=lambda b:result[b][1])
    assert w==(2,)*10 and result[w]==(129500,136168,6668)
    assert max(row[0] for row in result.values())==129500
    assert score(w,remove=15000)==(129500,108668,-20832)
    assert score(w,replays=3)[2]==-5832
    assert score(w,protection=80)[1]==-13332
    assert score(w,maintenance=90000)[2]==-53332
    assert score(w,use=5606)[2]>=0>score(w,use=5607)[2]
    assert score(w,remove=16894)[2]>=0>score(w,remove=16893)[2]
    assert (17330*annual-120000)//1==75050
    assert 13*104000+960000+100000-11*17500+11*5000+30000+50000+40170+120000==2514670
    print('627 partitions. Best book',w,'manual, assisted, change (paise)',result[w])
    print('Independent synthetic checks passed. Input assumptions remain unverified.')
