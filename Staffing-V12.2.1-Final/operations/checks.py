"""Offline fictional decision examples only. No data persistence or authorization."""
from datetime import datetime,timezone
from fractions import Fraction
from math import ceil
from pathlib import Path
import csv

def natural(value):
    if type(value) is not int or value < 0:
        raise ValueError("Nonnegative integer required")
    return value

def worker_minimum(alternative_paise, old_minutes, new_minutes, agreed_paise):
    a,t,n,b = map(natural,(alternative_paise,old_minutes,new_minutes,agreed_paise))
    if min(t,n)==0:
        raise ValueError("Independent comparison needed")
    return max(b, a+1400, ceil(n*(Fraction(a,t)+Fraction(200,60))))

def elapsed(start,end):
    x,y = (datetime.fromisoformat(s) for s in (start,end))
    if x.utcoffset() is None or y.utcoffset() is None or y<=x:
        raise ValueError("Missing offset or reversed dates")
    span = y.astimezone(timezone.utc)-x.astimezone(timezone.utc)
    return span.total_seconds()

def uses(rows):
    # One final row per booking, after witnessed correction and deduplication.
    # (fictional order, cancelled, timely accepted service, software qualified)
    if len(rows)>12:
        raise ValueError("Shared capacity")
    seen=set()
    total=0
    for key,cancelled,signed,software in rows:
        if not isinstance(key,str) or not key.isascii() or not key.isalnum() or key!=key.upper() or key in seen:
            raise ValueError("Check canonical order")
        if any(type(x) is not bool for x in (cancelled,signed,software)):
            raise ValueError("Review unknown flags")
        if (cancelled and signed) or (software and not signed):
            raise ValueError("Conflicting evidence")
        total+=int(software)
        seen.add(key)
    return total

def test():
    def expect(got,want):
        if got!=want:
            raise AssertionError((got,want))
    def reject(fn,*args):
        try:
            fn(*args)
        except ValueError:
            return
        raise AssertionError("Invalid case accepted")
    expect(worker_minimum(84000,420,425,85400),86417)
    expect(worker_minimum(84000,420,425,90000),90000)
    reject(worker_minimum,84000,0,425,85400)
    reject(worker_minimum,True,420,425,85400)
    start='2026-12-01T23:30:00+05:30'
    expect(elapsed(start,'2026-12-02T00:30:00+05:30'),3600)
    expect(elapsed(start,'2026-12-01T19:00:00+00:00'),3600)
    reject(elapsed,start,start)
    reject(elapsed,start,'2026-12-02T00:30:00')
    rows=[(f'B{i}',False,True,True) for i in range(11)]
    expect(uses([]),0)
    expect(uses(rows+[('B11',False,True,False)]),11)
    expect(uses(rows+[('B11',True,False,False)]),11)
    reject(uses,rows+[rows[0]])
    reject(uses,rows+[('B11',False,True,True),('B12',True,False,False)])
    reject(uses,[('B1',True,True,True)])
    reject(uses,[('B1',False,False,True)])
    reject(uses,[('B1',False,True,1)])
    for name,num in [('gates',12),('drills',10)]:
        with Path(__file__).with_name(name+'.csv').open(encoding='utf-8',newline='') as f:
            table=list(csv.DictReader(f))
        expect(len(set(r['id'] for r in table)),num)
        expect(len(table),num)
        expect(all(None not in r and None not in r.values() for r in table),True)
    print("PASS synthetic operations examples and register structure. Live release HOLD. No witnessed drill executed.")
if __name__=='__main__':
    test()
