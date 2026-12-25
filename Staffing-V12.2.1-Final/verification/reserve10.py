"""Independent synthetic replay of the V19 3-hour peak reserve case. No external dependencies."""
from math import ceil, cos, exp, log, pi, sqrt, floor
def stream(state):
    mask = (1 << 32) - 1
    while True:
        state = (state + 0x6d2b79f5) & mask
        x = ((state ^ (state >> 15)) * (state | 1)) & mask
        x ^= (((x ^ (x >> 7)) * (x | 61)) + x) & mask
        yield (x ^ (x >> 14)) / (1 << 32)
K, events = 430, 24
def draw(r, shock, cover):
    rate = K * events * .0045 * shock
    # Reproduce V19 normal approximation for high rates, not an exact Poisson sampler.
    qty = max(0, floor(.5 + rate + sqrt(-2*rate*log(max(1e-12,next(r))))*cos(2*pi*next(r))))
    loss = sum(-950 * log(max(1e-9,next(r))) for _ in range(qty))
    cutoff = exp(-.06 * (K / 220) * shock)
    y, cats = next(r), 0
    while y > cutoff:
        cats += 1
        y *= next(r)
    for _ in range(cats):
        x = min(1-1e-9,max(1e-9,next(r)))
        gross = 18000 / .28 * ((1-x)**(-.28)-1)
        reimbursed = min(cover, max(0, gross-65000))
        cover -= reimbursed
        loss += gross - reimbursed
    return loss, cover
def replay():
    leads = ceil(K*2.6*1.08*.12/4/.60)
    fixed = 55979 + (K-250)*55 + leads*1050 + K*.02*(1-.75*.55)*1200
    r = stream(20261901 ^ (37*K + 13*events))
    monthly = sorted(draw(r,1,float('inf'))[0] for _ in range(10000))
    es = sum(monthly[-50:])/50
    reserve = max(3.5*fixed,4.5*.25*fixed,1.5*es)
    r = stream(7731921 ^ K)
    totals = []
    for _ in range(1500):
        shock, cover, total = 1, 500000, 0
        for _ in range(12):
            shock = 1.75 if next(r)<.08 else max(1,shock*.75)
            loss,cover = draw(r,shock,cover)
            total += loss
        totals.append(total)
    totals.sort()
    return (leads,round(fixed),round(es,2),round(reserve),sum(x>reserve for x in totals),round(totals[1484],2))
if __name__=='__main__':
    result=replay()
    if result != (61,135992,126321.97,475972,1493,778757.83):
        raise SystemExit(str(result))
    print('Peak repeated for 12 months, zero surplus. Leads, fixed, monthly ES, reserve, failures / 1500, annual p99:', result)
