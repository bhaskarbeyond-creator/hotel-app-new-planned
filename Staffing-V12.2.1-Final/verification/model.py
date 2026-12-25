"""Synthetic examples. Money is integer paise, readiness probabilities are hypothetical."""
from math import comb,ceil
def lower(x,n):
    if not 0<=x<=n or not n: raise ValueError
    if not x:return 0
    a,b=0.,1.
    for _ in range(65):
        p=(a+b)/2
        tail=sum(comb(n,k)*p**k*(1-p)**(n-k) for k in range(x,n+1))
        if tail<.05:a=p
        else:b=p
    return a

def match(edges):
    # For a single simultaneous start. Input is a map from seat to eligible people.
    owner={}
    def assign(seat,seen):
        for w in edges[seat]:
            if w in seen:continue
            seen.add(w)
            if w not in owner or assign(owner[w],seen):
                owner[w]=seat
                return True
        return False
    for seat in edges:assign(seat,set())
    return {seat:w for w,seat in owner.items()}

def price(cost,units,bps,buffer=0):
    if min(cost,units,bps,buffer)<0 or bps>10000:raise ValueError
    d=units*bps
    return ((cost+buffer+1)*10000+d-1)//d if d else None

def remedy(net,minutes,gross,expenses,total_minutes):
    if min(net,gross,expenses)<0 or min(minutes,total_minutes)<=0:raise ValueError
    return max(0,max(net,(net*total_minutes+minutes-1)//minutes)+expenses-gross)

def reverse(paid,seen,key,amount):
    if key in seen:
        if seen[key]!=amount:raise ValueError
        return False
    if amount<=0 or sum(seen.values())+amount>paid:raise ValueError
    seen[key]=amount
    return True

if __name__=='__main__':
    if not __debug__:raise SystemExit('Disable optimization')
    for x,n in [(10,12),(11,12),(12,12),(2,3),(28,28),(29,29)]:
        print(x,n,'lower limit %.4f'%lower(x,n))
    assert lower(28,28)<.9<lower(29,29)
    assert len(match({1:['a','b'],2:['a']}))==2
    assert len(match({i:range(6) for i in range(10)}))==6
    for r in range(4):
        p=sum(comb(10+r,k)*.95**k*.05**(10+r-k) for k in range(10,11+r))
        print(r,'reserves %.2f%% with outage %.2f%%'%(100*p,92*p))
    assert price(4165000,19,9000)==243568
    assert price(4165000,12,10000)==347084
    assert price(4165000,0,10000) is None
    for n in range(1,26):
        for b in [1,3333,9000,10000]:
            k=4165000
            v=price(k,n,b)
            assert (v-1)*n*b//10000<=k<v*n*b//10000
    assert remedy(84000,420,90000,15000,510)==27000
    assert 10/11>=.9 and 109/120>=.9 and 10/12<.9
    journal={}
    assert reverse(60000,journal,'a',40000)
    assert not reverse(60000,journal,'a',40000)
    try:reverse(60000,journal,'b',30000)
    except ValueError:pass
    else:raise AssertionError
    assert 90000-(60000+30000-sum(journal.values()))==40000
    print('Synthetic boundary checks passed')
