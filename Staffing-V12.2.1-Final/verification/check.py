"""Run python verification/check.py. Numeric screen only, with no network calls."""
from pathlib import Path
from math import ceil,isfinite
import csv
root=Path(__file__).resolve().parents[1]
def read(name):
    with (root/(name+'.csv')).open(encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))
loads={'normal':(1800,{'board':600,'poll':3600,'write':300}),
       'stress':(600,{'board':400,'poll':2400,'write':200})}
required={(str(w),m,t) for w in range(1,4) for m in loads for t in loads[m][1]}
nums='attempts success conflict throttle failure p50_ms p95_ms p99_ms process_spare_pct db_spare_pct internal_lag_s external_lag_s escalated drain_s duplicates lost rpo_min rto_min duration_s'.split()
fields='stage window mode route provider_plan build trial_id evidence'.split()+nums
def assess(r):
    try:
        if set(r)!=set(fields) or any(not isinstance(v,str) or not v.strip() for v in r.values()):return False
        if r['stage'] not in ('B','C') or (r['window'],r['mode'],r['route']) not in required:return False
        d={k:float(r[k]) for k in nums}
        if any(not isfinite(x) or x<0 for x in d.values()):return False
        if any(not d[k].is_integer() for k in 'attempts success conflict throttle failure escalated duplicates lost duration_s'.split()):return False
        n=d['attempts']
        span,minimum=loads[r['mode']]
        if d['duration_s']!=span or n<minimum[r['route']] or d['conflict']!=0:return False
        if d['success']==0 or sum(d[k] for k in ('success','conflict','throttle','failure'))!=n:return False
        if not 0<d['p50_ms']<=d['p95_ms']<=d['p99_ms']:return False
        if max(d['process_spare_pct'],d['db_spare_pct'])>100 or d['escalated'] not in (0,1):return False
        if d['duplicates'] or d['lost'] or d['rpo_min']>60 or not 0<d['rto_min']<=240:return False
        if r['mode']=='stress':return d['success']/n>=.95 and d['failure']/n<.005 and d['drain_s']<=300
        return (d['throttle']==0 and d['failure']/n<.005 and d['p95_ms']<=(1500 if r['route']=='write' else 800) and min(d['process_spare_pct'],d['db_spare_pct'])>=30 and d['internal_lag_s']<120 and (d['external_lag_s']<600 or d['escalated']==1))
    except (KeyError,TypeError,ValueError):return False
def complete(rs):
    return (len(rs)==len(required) and all(map(assess,rs))
        and {(r['window'],r['mode'],r['route']) for r in rs}==required
        and len({(r['stage'],r['provider_plan'],r['build'],r['trial_id']) for r in rs})==1)
def demo(w,m,t):
    span,counts=loads[m]
    r=dict.fromkeys(fields,'0')
    r.update(stage='C',window=w,mode=m,route=t,provider_plan='synthetic',build='test',trial_id='test',evidence='example',
        attempts=str(counts[t]),success=str(counts[t]),duration_s=str(span),p50_ms='210',p95_ms='350',p99_ms='510',
        process_spare_pct='35',db_spare_pct='40',rpo_min='46',rto_min='150')
    return r
if __name__=='__main__':
    if not __debug__:raise SystemExit('Use normal Python without -O')
    for f in root.glob('*.csv'):
        with f.open(encoding='utf-8-sig') as stream:
            h,*rows=csv.reader(stream)
            assert len(h)==len(set(h)) and all(len(row)==len(h) for row in rows),f
    assert [r['id'] for r in read('test-register-C')]==['T%02d'%i for i in range(1,39)]
    assert len(read('test-register-B'))==32 and len(read('rehearsal'))==46
    assert ceil(25000/36.5)==685 and 250*36.5-25000==-15875
    assert 198*235*.9-200*85-25000==-123 and 19*(2400*.9-850)-500-25000==-610
    assert min(2000,2000-8000,2000-8000+10000)==-6000
    good=[demo(*k) for k in sorted(required)]
    assert complete(good) and not complete(good+good[:1])
    assert not complete([dict(x,attempts='1',success='1') for x in good])
    assert not complete([dict(x,attempts='10000',success='1',conflict='9999') for x in good])
    assert not complete([x for x in good if x['route']!='poll'])
    assert not complete(good[:-1]+[dict(good[-1],stage='B')])
    r=demo('1','stress','board')
    assert assess(dict(r,success='380',throttle='20',drain_s='300'))
    for change in [dict(success='376',throttle='24'),dict(drain_s='301'),dict(evidence=''),dict(duration_s='1'),dict(p50_ms='nan')]:
        assert not assess(dict(r,**change))
    assert not assess(dict(demo('2','normal','poll'),db_spare_pct='29'))
    print('Synthetic regression checks passed. No live tests executed.')
    for stage in 'BC':
        rs=read('hosting-trials-'+stage)
        result=complete(rs) and all(r['stage']==stage for r in rs)
        print(stage,'host numeric screen only:', 'PASS, independent logs still required' if result else 'BLOCKED, missing or failed readings')
