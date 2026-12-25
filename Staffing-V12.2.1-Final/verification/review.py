"""V5 deterministic counterexamples. All probabilities here are assumed."""
from fractions import Fraction as Q
from math import ceil
def first_design(alt, alpha=Q(1,20)):
    # Exact integer binomial masses with common denominator 100**n.
    from math import comb
    for n in range(1,401):
        total=100**n
        null=power=0
        for j in range(n+1):
            null+=comb(n,j)*10**j*90**(n-j)
            if null*alpha.denominator>total*alpha.numerator:break
            power+=comb(n,j)*(100-alt)**j*alt**(n-j)
            if 5*power>=4*total:return n,j,null/total,power/total
    raise ValueError('extend search')
def topup(base,minutes,offered,expenses,actual,gain,hour_gain):
    # Paise. Additional safety / contractual floors must be checked separately.
    if any(type(x)!=int or x<0 for x in (base,minutes,offered,expenses,actual,gain,hour_gain)) or min(minutes,actual,gain,hour_gain)==0:raise ValueError
    floor=max(base+gain,ceil(actual*(Q(base,minutes)+Q(hour_gain,60))))
    return max(0,floor+expenses-offered)
def robust(actions):
    # rows = choices at a shared decision node, columns = indistinguishable branches
    if not actions or not actions[0] or any(len(row)!=len(actions[0]) or None in row for row in actions):raise ValueError
    return max(map(min,actions)),min(map(max,zip(*actions)))
def book(p,secured,extra,fixed,exit_case,default_case):
    from itertools import product
    groups=[(i,n) for i,(n,limit) in enumerate([(7,2300),(7,2500),(6,2800)]) if p<=limit]
    results=[]
    for gone in groups if exit_case else [None]:
        remaining=[g for g in groups if g!=gone]
        if not remaining:results.append(-fixed)
        for bad,cancel in product(remaining if default_case else [None],remaining):
            d=sum(x[1] for x in remaining)-1
            j=bad[1]-int(bad==cancel) if bad else 0
            cash=p*(d*secured+(d-j)*(1-secured)*Q(9,10))
            results.append(cash-fixed-500-d*(850+extra))
    return min(results)
if __name__=='__main__':
    if not __debug__:raise SystemExit('Run without -O')
    for alt,expected in [(95,(179,11)),(98,(61,2))]:
        answer=first_design(alt)
        print('Trial design',alt,answer)
        assert answer[:2]==expected
    assert round((1-(1-.9**29)**4)*100,2)==17.55
    assert robust([[10,9],[9,10]])==(9,10)
    assert robust([[10,9],[9,10],[10,10]])==(10,10)
    assert topup(84000,420,90000,15000,510,1000,200)==28700
    assert [book(p,0,0,25000,False,False) for p in [2300,2500,2800]]==[-2320,-8700,-17150]
    for a,b,c,d,expected in [(0,25000,0,0,-4220),(80,25000,0,1,-3622),(80,25000,1,1,-12750),(80,12000,1,1,250)]:
        v=book(2300,Q(a,100),100,b,c,d)
        print('Stress result',v)
        assert v==expected
    print('V5 synthetic cases passed')
