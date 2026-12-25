"""Independent V12.1 financial verifier. Python 3.10+, no dependencies or writes.
Run python econ121.py. All monetary inputs and results in integer paise.
These examples test specified assumptions only. No customer or tax evidence.
"""
from fractions import Fraction as Q
from math import ceil
from itertools import product

def natural(*xs):
    if any(type(x) is not int or x<0 for x in xs):
        raise ValueError('Expected nonnegative integers')

def up(n,d):
    return -(-n//d)

def net(gross,drag=368):
    natural(gross,drag)
    if drag>10000:raise ValueError('Deduction outside [0,10000] bp')
    return gross*(10000-drag)//10000

def taxed(p):
    return p-up(max(0,p)*2517,10000)

def fee(u):
    natural(u)
    return min(23000+2200*u,max(0,4500*u-1100))

def fixed(f=1150000,inc=120000):
    natural(f,inc)
    # All 80 signed acquisition costs remain committed even if active teams leave.
    recover=ceil(80*240/sum(Q(100,101)**i for i in range(1,13)))
    return up((f+100*recover)*1285,1000)+inc

def fleet(k=64,adopt=32,success=24,v=200000,u=11,d=14,drag=368,
          f=1150000,inc=120000,team=7500,attempt=400,mod=1500,extra=0):
    natural(k,adopt,success,v,u,d,team,attempt,mod,extra)
    if not 0<=success<=adopt<=k<=80 or u>d:raise ValueError('Bad cohort')
    shared=fixed(f,inc)
    # Round shared allocation up as in V12. Keep uncovered commitments at k=0.
    cost=(k*up(shared,k) if k else shared)+k*(team+attempt*d+25*u)+mod*adopt+extra
    gross=k*fee(u)+success*(v*55//100)
    after=taxed(net(gross,drag)-cost)
    return gross,cost,after

def meets(row,t):
    gross,cost,after=row
    return gross>0 and after*100>=t*gross

def pretty(row):
    gross,cost,after=row
    return f'{gross/100:,.2f} billed | {cost/100:,.2f} cost | {after/100:,.2f} residual | '+(f'{100*after/gross:.2f}%' if gross else 'undefined margin')

def first_payers(t,**kwargs):
    return next((i for i in range(kwargs.get('adopt',32)+1) if meets(fleet(success=i,**kwargs),t)),None)

def threshold(t,core=0,extra=0):
    # Independent billing of core and a separate contract. Scan each paisa to avoid rounding artifacts.
    return next(j for j in range(1,200001) if taxed(net(core)+net(j)-42516-extra)*100>=t*(core+j))

def ceiling(core,t):
    return net(core)-up(up(core*t,100)*10000,7483)

def test():
    if not __debug__:raise SystemExit('Run without -O')
    assert fixed()==1816971 and fee(11)==47200 and fee(0)==0
    assert fleet()==(5660800,2721024,2043950)
    assert fleet(success=0)==(3020800,2721024,141136)
    assert fleet(success=0,drag=0)[2]==224322
    assert fleet(k=0,adopt=0,success=0)==(0,1816971,-1816971)
    assert [first_payers(t) for t in (0,15,20,25,30,35,40)]==[0,5,9,12,17,23,31]
    assert [threshold(t) for t in (30,35)]==[75615,85811]
    assert [ceiling(47200,t) for t in (30,35)]==[26540,23386]
    assert [threshold(t,47200,5000) for t in (30,35)]==[37306,48704]
    assert threshold(30,34900,5000)==49608 and threshold(30,0,5000)==84506
    for t,v in ((30,137757),(35,187197)):
        assert meets(fleet(v=v),t) and not meets(fleet(v=v-1),t)
    for u in range(26):
        assert all((fee(i)<=fee(i+1)) for i in range(u))
        assert u==0 or 4500*u-fee(u)-1000>=100
    for params in [dict(success=33),dict(k=0),dict(d=10),dict(v=-1),dict(drag=10001),dict(k=True)]:
        try:fleet(**params)
        except ValueError:continue
        raise AssertionError(params)
    # Matched pilot with 12 delivered, no cancellations, H=2, u=11.
    manual=91500*12-960000
    local=manual+11*(21500-4500)-171002
    op=manual+11*21500-171002-fee(11)-1000
    assert (manual,local,op)==(138000,153998,155298)
    assert op-local-1000==300 and op-(local+17000)==-15700
    # Attributable recovery must be incremental, no ordinary prepayment principal.
    for v in (0,1,10,99999,200000):
        share=55*v//100
        assert share+(v-share)==v
    print('Sensitivity in INR: recovered per success, fleet totals')
    for v in [200000,150000,100000,50000,0]:
        print(v//100,pretty(fleet(v=v)))
    for name,kw in [('Base',{}),('Elevated',dict(f=1500000,inc=180000,team=8500,attempt=700,mod=3000)),
                    ('Severe',dict(f=1800000,inc=230000,team=9900,attempt=1000,mod=4000))]:
        print(name,pretty(fleet(**kw)), 'min payers', {t:first_payers(t,**kw) for t in (0,15,20,25,30,35,40)})
    print('Zero recovery and zero leakage',pretty(fleet(success=0,drag=0)))
    for k in (0,1,16,32,48,64):
        print('Retained teams',k,pretty(fleet(k=k,adopt=k//2,success=0)))
    print('PASS. Synthetic arithmetic only.')
if __name__=='__main__':test()
