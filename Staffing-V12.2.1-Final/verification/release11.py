"""V11 private quote register. Screen complete, externally signed scenarios only."""
import csv
from decimal import Decimal as D
from pathlib import Path
from math import ceil
root=Path(__file__).resolve().parents[1]
def screen(rows):
    if not rows:return 'HOLD pending signed scenarios'
    seen=set();fees=set();lo=0;hi=10**9
    try:
        for r in rows:
            key=r['scenario'].strip(),r['team'].strip()
            assert all(key) and key not in seen and r['status']=='VERIFIED'
            seen.add(key)
            assert all(r[k].strip() for k in ('supplier_signoff','owner','firm_dates_proof'))
            assert 0<int(r['accepted'])<=int(r['dates'])<=20
            assert int(r['attempts'])==int(r['dates'])+int(r['retries']) and int(r['retries'])>=0
            assert all(D(r[k]).is_finite() for k in ('shared_incident_inr','pooled_actual_gain_inr','local_actual_gain_inr','platform_actual_inr','capital_gap_inr'))
            assert D(r['shared_incident_inr'])>=0
            assert D(r['pooled_actual_gain_inr'])>=max(D(100),D(r['local_actual_gain_inr'])+10)
            assert D(r['platform_actual_inr'])>=25 and D(r['capital_gap_inr'])<=0
            assert int(r['min_slack_paise'])>=0
            lo=max(lo,int(r['fee_floor_paise']));hi=min(hi,int(r['fee_ceiling_paise']))
            fees.add(int(r['locked_fee_paise']))
        assert len(fees)==1 and lo<=next(iter(fees))<=hi
        return f'Numeric rows consistent at {lo} to {hi} paise. Verify completeness, absolute profit, people and signatures separately.'
    except (AssertionError,ValueError,ArithmeticError,KeyError,AttributeError,TypeError):
        return 'HOLD inconsistent or missing evidence'
if __name__=='__main__':
    if not __debug__:raise SystemExit('Use normal Python without -O')
    with (root/'quote11.csv').open() as f:
        reader=csv.DictReader(f); rows=list(reader); keys=reader.fieldnames
    demo=dict(zip(keys,'base T01 14 dummy 11 14 0 2300 159.98 175.61 30.70 4214 4318 4267 563 0 dummy dummy VERIFIED'.split()))
    assert screen([demo]).startswith('Numeric')
    for change in [dict(locked_fee_paise='4266'),dict(capital_gap_inr='1'),dict(fee_floor_paise='4270'),dict(platform_actual_inr='24.99'),dict(supplier_signoff=''),dict(local_actual_gain_inr='166')]:
        assert screen([demo,dict(demo,scenario='second',**change)]).startswith('HOLD')
    assert screen([demo,demo]).startswith('HOLD')
    assert (45209-2500-9900-275-17964)//14==1040
    assert 64*570==36480 and ceil((1285*7157+2300000)/10)+80*29900<=3544950
    assert 2504950+1920000+625000+178925+25050+230000+240000+80*28000==7963925
    assert 7963925+505000+178925+25050+230000+240000+80*28000==11382900
    print(screen(rows))
