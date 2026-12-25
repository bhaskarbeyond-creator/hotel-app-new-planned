"""Regenerate risk scenarios on stdout. k falls but original 80 acquisition commitments remain."""
import csv,sys
from econ121 import fleet,meets
def rows():
    for label,f,inc,team,attempt,mod in [('base',11500,1200,75,4,15),('elevated',15000,1800,85,7,30),('severe',18000,2300,99,10,40)]:
        for k in [0,16,32,48,64,80]:
            for d,u in [(14,0),(11,8),(14,11),(14,14)]:
                for a in sorted({0,k//2,k}):
                    for v in [500,1000,1500,2000]:
                        samples=[fleet(k,a,s,v*100,u,d,368,f*100,inc*100,team*100,attempt*100,mod*100) for s in range(a+1)]
                        limits=[next((j for j,x in enumerate(samples) if meets(x,t)),'NA') for t in (0,15,20,25,30,35,40)]
                        for s in sorted({0,a//2,a*3//4,a}):
                            g,c,p=samples[s]
                            yield [label,k,d,u,a,s,v,g,c,p,'NA' if not g else f'{100*p/g:.3f}',*limits]
if __name__=='__main__':
    out=csv.writer(sys.stdout)
    out.writerow('regime active deliveries accepted adopters successful recovery_inr gross_paise cost_paise post_paise margin_pct min0 min15 min20 min25 min30 min35 min40'.split())
    out.writerows(rows())
