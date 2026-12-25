"""Simulation only. Full-month, single-account batch. No payment initiation."""
from econ121 import fee,natural
def settlement(events,receipts,advance=0,credit=0,previous=0):
    natural(advance,credit,previous)
    if any(type(x)!=str or not x.strip() or x!=x.strip().upper() for x in events) or len(set(events))!=len(events):
        raise ValueError('Require distinct accepted event IDs')
    core=fee(len(events))
    if credit>core:raise ValueError('Check credits')
    earned=core-credit
    seen=set();back=0
    for r in receipts:
        # A whole reviewed invoice is counted once and one bank row cannot fund two invoices.
        for key in ('invoice','bank'):
            ref=r[key]
            if type(ref)!=str or not ref.strip() or ref!=ref.strip().upper() or (key,ref) in seen:
                raise ValueError('Duplicate or invalid evidence')
            seen.add((key,ref))
        paid,ordinary,prepaid,expense,reversed_cash=[r[k] for k in ('paid','ordinary','prepaid','expense','reversed')]
        natural(paid,ordinary,prepaid,expense,reversed_cash)
        if r['status'] not in ('VERIFIED','FAILED','DISPUTED','UNVERIFIED'):raise ValueError('Review status')
        if ordinary+prepaid>paid:raise ValueError('Overlapping payment attribution')
        back-=expense+reversed_cash
        if r['status']=='VERIFIED':back+=paid-ordinary-prepaid
    signed_net=back
    back=max(0,back)
    share=back*55//100
    return dict(core=earned,refund_due=max(0,advance-earned),core_due=max(0,earned-advance),
                signed_net=signed_net,incremental=back,recovery_fee=share,operator_retains=signed_net-share,
                recovery_adjustment=share-previous)
if __name__=='__main__':
    ids=['E'+str(i) for i in range(11)]
    r=dict(invoice='I1',bank='B1',paid=400000,ordinary=100000,prepaid=90000,expense=10000,reversed=0,status='VERIFIED')
    positive=dict(r,paid=10000,ordinary=0,prepaid=0,expense=0)
    for status in ('VERIFIED','FAILED','UNVERIFIED','DISPUTED'):
        loss=dict(positive,status=status,paid=0,invoice='I2',bank='B2',expense=10000)
        assert settlement(ids,[positive,loss])['recovery_fee']==0
    assert settlement(ids,[loss])["operator_retains"]==-10000
    assert settlement(ids,[r],49400)==dict(core=47200,refund_due=2200,core_due=0,signed_net=200000,incremental=200000,
                  recovery_fee=110000,operator_retains=90000,recovery_adjustment=110000)
    assert settlement(ids,[r|dict(status='DISPUTED')],previous=110000)['recovery_adjustment']==-110000
    assert settlement(ids,[r|dict(reversed=200000)])['recovery_fee']==0
    assert settlement(ids,[r|dict(prepaid=300000)])['recovery_fee']==0
    assert settlement(ids,[],49400,47200)['refund_due']==49400
    assert settlement([],[],49400)['refund_due']==49400
    for a,b in [(ids+ids,[]),(ids,[r,r]),(ids,[r,r|dict(invoice='I2')])]:
        try:settlement(a,b)
        except ValueError:pass
        else:raise AssertionError()
    print('Advance, refund, adjustment, duplicate and full reversal arithmetic passed. No money moved.')
