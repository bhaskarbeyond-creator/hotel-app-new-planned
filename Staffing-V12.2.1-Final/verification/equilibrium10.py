"""V10. Integer paise. Exhaustive fee enumeration independent of browser search."""
from pathlib import Path
import csv
root=Path(__file__).resolve().parents[1]
def read(name):
    with (root/(name+'.csv')).open(encoding='utf-8-sig') as f:return list(csv.DictReader(f))
def solve(n=50,shock=20,fixed=5450,minutes=35,u=11,protect=85,local=300,drag=368,extra=0):
    k=n*(100-shock)//100
    if not k:return None
    m=13*(2300*protect-104000)-1060000
    cost=27000+100+25*u+extra*100+(1285*(fixed+55*max(n-250,0))+10*k-1)//(10*k)
    gross=u*minutes*500-100832-local*100
    def result(f):
        op=gross-u*f
        p=u*f*(10000-drag)//10000-cost
        return min(op-10000,op+m-100001,p-2500),-f,op,p
    rows=[result(f) for f in range(minutes*500+1) if result(f)[0]>=0]
    if rows:
        slack,neg,op,p=max(rows)
        return -rows[0][1],-rows[-1][1],-neg,m+op,op,p,slack
if __name__=='__main__':
    if not __debug__:raise SystemExit('Use normal Python without -O')
    assert solve()==(4473,4697,4587,140711,11211,3716,1211)
    assert solve(80,fixed=7157)==(4176,4697,4441,142317,12817,5308,2808)
    count=0
    for n,F,f,minimum in [(50,5450,4587,(140711,11211,3716)),(80,7157,4441,(142317,12817,5308))]:
        checks=[]
        for k in range(n*4//5,n+1):
            for exits in range(3):
                for missing in range(2):
                    for cancelled in range(3):
                        for failed in range(3):
                            d=20-2*exits-missing-cancelled
                            u=d-failed
                            m=d*91500-960000-50000*cancelled
                            gain=u*(17500-f)-130832
                            net=u*f*9632//10000-1400*d-8900-25*u-(1285*F+10*k-1)//(10*k)
                            checks.append((m+gain,gain,net))
        assert tuple(map(min,zip(*checks)))==minimum
        count+=len(checks)
    assert count==1512
    print('Locked fee cases',count)
    assert solve(n=45) and not solve(n=44)
    assert solve(n=49)[2]==4608
    for opts in [dict(minutes=30),dict(u=10),dict(protect=80),dict(local=900),dict(fixed=55979+12600,n=430),dict(extra=25),dict(shock=30)]:
        assert solve(**opts) is None,opts
    assert 130832+11*4587+11211==192500
    assert 13*104000+1060000-192500+11*4587+30000+50000+40170+120000==2510127
    r=read('v19-replay')
    assert len(r)==len(set(tuple(list(a.values())[:5]) for a in r))==2352
    assert [sum(int(a[c]) for a in r) for c in list(r[0])[5:9]+list(r[0])[12:]]==[2352,958,0,278,1344,0,0,2350]
    z=read('ramp-recheck')
    assert len(z)==18 and max((round(float(a['reserve_inr'])-float(a['cumulative_net_proxy_inr']),2),a['month']) for a in z)==(257936.52,'7')
    assert sum(int(a['monthly_inr']) for a in read('v19-cost-crosswalk'))==55979
    print('Verified fee bounds, maximin price, failure boundaries, acquisition scale, replay totals and capital peak.',solve())
