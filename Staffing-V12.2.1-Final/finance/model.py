"""Staffing V12.2.1 scenario calculator. Python 3.10+. Paise only. No authorization."""
from fractions import Fraction
from math import ceil

def check(*values):
    if any(type(n) is not int or n<0 for n in values):
        raise ValueError("Use nonnegative integers")

def up(v,d):
    return -(-v//d)

def core(u):
    check(u)
    return min(23000+2200*u,max(0,4500*u-1100))

def operator(delivered=12,accepted=11,local=11,cancel=0,h=2,extra=0,
             saving=21500,manual_uplift=0,local_uplift=0):
    check(delivered,accepted,local,cancel,h,extra,saving,manual_uplift,local_uplift)
    if not 1<=delivered+cancel<=12 or max(local,accepted)>delivered or saving>35000:
        raise ValueError('Invalid operator scenario')
    manual=91500*delivered-960000-50000*cancel
    fixed=90662+40170*h
    alt=manual+local*(saving-4500)-fixed+local_uplift
    ours=manual+accepted*saving-fixed-core(accepted)-1000*(accepted>0)-extra
    ref=manual+manual_uplift
    return ref,alt,ours,h<=2 and ours>100000 and ours-ref>=10000 and ours-alt>=1000

def split(incremental,direct=0,offset=0,prior=0,*,classification='UNVERIFIED'):
    """Pure scenario, inputs cumulative through cutoff, prior = net basis already recognized."""
    check(incremental,direct,offset,prior)
    if classification!='VERIFIED_INCREMENTAL':
        return 0,0
    gain=max(0,incremental-direct-offset-prior)
    return gain*55//100,gain-gain*55//100

def reserve(k=64,signed=80,adopt=32,d=14,u=11,retries=0,claims=2,
            f=1150000,team=7500,attempt=400,mod=1500,additional=0):
    check(k,signed,adopt,d,u,retries,claims,f,team,attempt,mod,additional)
    if not 1<=k<=signed or adopt>k or u>d or min(f,team,attempt,mod)==0:
        raise ValueError("Invalid reserve inputs")
    raw=(up(125*f,100)+k*(team+(d+retries)*attempt+25*u)+adopt*mod+
        230000*up(k,64)+600000+2500*max(0,k-64)+300000+2500*k+
        40170*max(2,up(k,32),claims)+additional)
    return raw,max(4000000,raw),max(1920000,24000*signed)

def fleet(k=64,signed=80,adopt=32,d=14,u=11,retries=0,success=0,v=200000,
          f=1150000,inc=120000,team=7500,attempt=400,mod=1500,
          extra=0,a=0,b=0,drag=368,tax=2517):
    """Independent contracts. a,b count distinct property × SKU purchases, never fractions."""
    check(k,signed,adopt,d,u,retries,success,v,f,inc,team,attempt,mod,extra,a,b,drag,tax)
    if not success<=adopt<=k<=signed or u>d or max(tax,drag)>10000 or (not k and a+b):
        raise ValueError('Invalid scenario')
    cac=100*ceil(signed*240/sum(Fraction(100,101)**i for i in range(1,13)))
    shared=up((f+cac)*1285,1000)+inc
    spend=(up(shared,k)*k if k else shared)+k*(team+attempt*(d+retries)+25*u)+mod*adopt+extra
    # Catalog costs including a conservative per-purchase refund provision.
    spend+=a*(87000+4998)+b*(35000+1799)
    rev=k*core(u)+success*(v*55//100)+a*249900+b*119900
    profit=rev*(10000-drag)//10000-spend
    return rev,spend,profit-up(max(0,profit)*tax,10000)

def meets(result,target):
    check(target)
    return result[0]>0 and result[2]*100>=target*result[0]

def minimum(states,target,max_a,max_b):
    """Least total monthly gross add-on spend subject to every state passing.
    Ties prefer lower contract count. Explicit caps are hypothetical paid property counts.
    All states use the same contract counts. Tier 2 and setup revenue excluded."""
    check(max_a,max_b,target)
    if not states or any(set(s)&{'a','b','success'} for s in states):
        raise ValueError('Need core states without add-ons or recovery')
    return min(((a*249900+b*119900,a,b) for a in range(max_a+1) for b in range(max_b+1)
        if all(meets(fleet(**s,a=a,b=b),target) for s in states)),
        key=lambda v:(v[0],v[1]+v[2]),default=None)

ELEVATED=dict(f=1500000,inc=180000,team=8500,attempt=700,mod=3000)
STRESS=[{},dict(k=48,adopt=24,u=8,extra=300000,retries=2,**ELEVATED)]

def show():
    print('Scenario | gross INR | costs before drag | after tax | margin')
    for label,scenario in [('Base',{}),('24 recoveries',dict(success=24)),('Extra INR 2k',dict(extra=200000)),
        ('48 retained',dict(k=48,adopt=24)),('One property A+B',dict(a=1,b=1)),('Single team A+B',dict(k=1,adopt=0,signed=1,d=12,a=1,b=1)),
        ('No active',dict(k=0,adopt=0)),('Joint stress',STRESS[1])]:
        r,c,p=fleet(**scenario)
        print(label,*(f'{x/100:.2f}' for x in [r,c,p]),f'{100*p/r:.3f}%' if r else 'undefined',sep=' | ')
    print('Target | states | least add-on paise, A count, B count')
    for t in [30,35]:
        for title,states in [('Base',[{}]),('Joint',STRESS)]:
            limit=64 if title=='Base' else 48
            print(t,title,minimum(states,t,limit,limit))
            print('A only',minimum(states,t,limit,0),'B only',minimum(states,t,0,limit))
if __name__=='__main__':
    show()
