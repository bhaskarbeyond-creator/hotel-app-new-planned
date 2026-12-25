"""Independent integer enumeration. No network, Python 3.10+. Values in paise."""
from math import ceil
from pathlib import Path
import csv
def up(n,d):return -(-n//d)
def bounds(n=80,loss=20,d=14,u=11,b=215,h=2,t=1000,retry=0,inc=2300,extra=10,rival=0,protection=85,fixed=5450,local=4500,drag=368,opcost=10):
    k=n*(100-loss)//100
    if not k or not u:return None
    F=fixed+up(2133*n,100)
    m=d*(2300*protection-104000)-1060000
    q=90662+40170*h
    l=u*(100*b-local)-q+rival*100
    C=8900+extra*100+t*(d+retry)+25*u+up(1285*F+inc*1000,10*k)
    def value(f):
        g=u*(100*b-f)-q-opcost*100
        p=u*f*(10000-drag)//10000-C
        return (min(g-10000,m+g-100001,g-l-1000,p-2500),-f,g,p,g-l,m+g)
    feasible=[v for v in map(value,range(100*b+1)) if v[0]>=0]
    if feasible:
        s,f,g,p,diff,profit=max(feasible)
        return (-feasible[0][1],-feasible[-1][1],-f,g,p,diff,profit,s)
def locked(n=80,t=1000,f=4267):
    rows=[]
    for k in range(n*4//5,n+1):
        for exits in range(3):
            for cancels in range(3):
                d=20-2*exits-cancels
                m=d*91500-960000-50000*cancels
                for failed in range(4):
                    u=d-failed
                    for h in range(3):
                        for cost in (0,2300):
                            for saving in (17500,21500):
                                q=90662+h*40170
                                g=u*(saving-f)-q-1000
                                local=u*(saving-4500)-q
                                F=5450+up(2133*n,100)
                                p=u*f*9632//10000-9900-t*d-25*u-up(1285*F+cost*1000,10*k)
                                slack=min(g-10000,g+m-100001,g-local-1000,p-2500)
                                rows.append((n,k,exits,cancels,d,u,h,cost,saving,g,m+g,g-local,p,slack))
    return rows
if __name__=='__main__':
    if not __debug__:raise SystemExit('Disable -O')
    assert bounds()==(4214,4318,4267,17561,3070,1563,238561,563)
    assert bounds(b=175,h=1)[2:5]==(4267,13731,3070)
    for case in [dict(b=175),dict(t=1400),dict(d=13,u=10),dict(rival=107),dict(retry=2),dict(u=0),dict(extra=30)]:
        assert not bounds(**case),case
    assert not bounds(protection=80)
    a=locked()
    assert len(a)==7344
    assert min(r[-1] for r in a if r[8]==21500)==563
    assert min(r[-1] for r in a if r[8]==17500 and r[6]<=1)==563
    assert min(r[-1] for r in a)==-36439
    assert min(r[-1] for r in locked(123,1400) if r[8]==21500)>=0
    assert all(11*4267*9632//10000-29775-up(1285*(5450+up(2133*n,100))+2300000,10*(n*4//5))<2500 for n in range(2,123))
    with (Path(__file__).resolve().parents[1]/'joint11.csv').open() as src:
        rd=csv.reader(src);next(rd);assert [tuple(map(int,r)) for r in rd]==a
    print('V11 boundaries verified',bounds(),len(a),'cases, failures retained',sum(r[-1]<0 for r in a))
