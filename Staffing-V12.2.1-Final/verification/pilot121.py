"""Offline one-register pilot 12.1. No live integration. Uses integer paise."""
import datetime as dt, hashlib, json, sqlite3, re, sys
from pathlib import Path
from verify_final_model import pilot_case
ROOT=Path(__file__).resolve().parents[1]
DB=ROOT/'pilot121.sqlite'
VERSION='12.1'
DOCS='funding costs welfare alternate outcomes'.split()
def require(x,msg):
    if not x: raise ValueError(msg)
def code(x):
    require(type(x)==str and re.fullmatch('[A-Z0-9][A-Z0-9_-]{0,47}',x),'Use uppercase coded IDs')
    return x
def exact(o,s):
    require(type(o)==dict and set(o)==set(s.split()),'Fields must match '+s)
def number(n,lo=0,hi=10**12):
    require(type(n)==int and lo<=n<=hi,'Integer outside allowed range')
    return n
def unique(pairs):
    require(len(dict(pairs))==len(pairs),'Duplicate JSON field')
    return dict(pairs)
def read(f):return json.loads(f.read_text(encoding='utf-8-sig'),object_pairs_hook=unique)
def pack(x):return json.dumps(x,sort_keys=True,separators=(',',':'),allow_nan=False)
def digest(data):return hashlib.sha256(data).hexdigest()
def up(x,y):return (x+y-1)//y
def reserve(a):
    exact(a,'signed active fixed team attempt module adopters deliveries accepted retries claims additional')
    for x in a.values():number(x)
    k=number(a['active'],1,100000)
    number(a['signed'],k,100000)
    require(a['adopters']<=k and a['accepted']<=a['deliveries'],'Invalid cohort')
    require(all(a[x]>0 for x in ['fixed','team','attempt','module']),'Require positive quoted unit costs')
    return {'fixed':up(125*a['fixed'],100),
        'runoff':k*(a['team']+(a['deliveries']+a['retries'])*a['attempt']+25*a['accepted'])+a['adopters']*a['module'],
        'incident':230000*up(k,64),'filings_legal':600000+2500*max(0,k-64),
        'export':300000+2500*k,'remedies':40170*max(2,up(k,32),a['claims']),
        'additional':a['additional']}
def evaluate(x):
    exact(x,'operator stage previous reason events h saving local_extra operator_extra manual_extra exposure exit_cash acquisition_cash operating_cash operating_need unpaid signed_terms state')
    code(x['operator']);number(x['previous'])
    require(x['stage'] in ('PLAN','ACTUAL','CORRECTION'),'Bad stage')
    require(isinstance(x['reason'],str) and (x['stage']!='CORRECTION' or len(x['reason'].strip())>=10),'Correction needs reason')
    for f in ['h','saving','local_extra','operator_extra','manual_extra','exit_cash','acquisition_cash','operating_cash','operating_need']:number(x[f])
    require(type(x['unpaid'])==bool and type(x['signed_terms'])==bool and x['state'] in ('REHEARSAL','GREEN','AMBER','RED','EXIT'),'Bad flags')
    rows=x['events'];require(type(rows)==list and 1<=len(rows)<=12,'Use 1–12 bookings')
    ids=set()
    for r in rows:
        exact(r,'id outcome local')
        i=code(r['id']); require(i not in ids,'Duplicate booking');ids.add(i)
        require(r['outcome'] in ('ACCEPT','MANUAL','CANCEL') and type(r['local'])==bool and not (r['outcome']=='CANCEL' and r['local']),'Invalid event')
    c=sum(r['outcome']=='CANCEL' for r in rows); d=len(rows)-c; u=sum(r['outcome']=='ACCEPT' for r in rows)
    l=sum(r['local'] for r in rows)
    p=pilot_case(allocation=len(rows),d=d,u=u,cancellations=c,local_u=l,h=x['h'],
        b_paise=x['saving'],local_extra_paise=x['local_extra'],extra_cost_paise=x['operator_extra'])
    p['manual']+=x['manual_extra'];p['manual_edge']-=x['manual_extra']
    a=x['exposure'];parts=reserve(a);need=max(4000000,sum(parts.values()))
    acq=max(1920000,24000*a['signed'])
    checks={'operator':p.pop('decision')=='PASS' and p['manual_edge']>=10000,
       'exit_cash':x['exit_cash']>=need,'acquisition':x['acquisition_cash']>=acq,
       'operations':x['operating_cash']>=x['operating_need']>0,
       'coverage':a['deliveries']>=d and a['accepted']>=u,
       'claims':not x['unpaid'],'terms':x['signed_terms'],'state':x['state'] in ('REHEARSAL','GREEN')}
    failed=[k for k,v in checks.items() if not v]
    return dict(p,required_exit=need,exposure=parts,required_acquisition=acq,failed=failed,
                status='HOLD' if failed else 'SCREEN_PASS',scope=x['state'],accepted=u,delivered=d)
def seal(data):
    x=read(data/'request.json')
    evaluate(x)
    x['events'].sort(key=lambda r:r['id'])
    ev={}
    for key in DOCS:
        f=data/(key+'.txt')
        require(not f.is_symlink() and f.is_file() and 32<=f.stat().st_size<=1000000,'Missing or empty '+key)
        b=f.read_bytes(); require(len(b.strip())>=32,'Empty '+key);ev[key]=digest(b)
    return x,ev,digest(pack([VERSION,x,ev]).encode())
def init(path):
    require(not path.exists() and not (path.parent/'pilot12.sqlite').exists(),'Register exists. Reconcile any older register first.')
    with path.open('xb'):pass
    con=sqlite3.connect(path)
    try:
        con.executescript("""BEGIN;
        CREATE TABLE events(id TEXT PRIMARY KEY,op TEXT NOT NULL);
        CREATE TABLE history(op TEXT,rev INTEGER,stamp TEXT,body TEXT,hash TEXT UNIQUE,PRIMARY KEY(op,rev));
        CREATE TRIGGER locked BEFORE UPDATE ON history BEGIN SELECT RAISE(ABORT,'append only'); END;
        CREATE TRIGGER immutable BEFORE DELETE ON history BEGIN SELECT RAISE(ABORT,'append only'); END;
        PRAGMA user_version=121; COMMIT;""")
    finally:con.close()
def record(data,path):
    x,ev,fingerprint=seal(data);result=evaluate(x)
    review=read(data/'approval.json')
    exact(review,'sha256 reviewer preparer reviewed expires status')
    today=dt.date.today()
    require(review['sha256']==fingerprint and review['status']=='VERIFIED','Evidence changed or unapproved')
    require(dt.date.fromisoformat(review['reviewed'])<=today<=dt.date.fromisoformat(review['expires']),'Review expired or future dated')
    require(code(review['reviewer']) not in (code(review['preparer']),x['operator']),'Independent reviewer required')
    op=x['operator'];stage=x['stage']
    if stage=='PLAN':require(not result['failed'],'HOLD '+str(result['failed']))
    db=sqlite3.connect(path.resolve().as_uri()+'?mode=rw',uri=True,timeout=8)
    try:
        db.execute('BEGIN IMMEDIATE')
        require(db.execute('PRAGMA user_version').fetchone()[0]==121,'Wrong database')
        existing=db.execute('SELECT rev FROM history WHERE hash=?',(fingerprint,)).fetchone()
        if existing:return {'duplicate':True,'revision':existing[0],'status':'NO_CHANGE'}
        last=db.execute('SELECT rev,body FROM history WHERE op=? ORDER BY rev DESC LIMIT 1',(op,)).fetchone()
        ids={r['id'] for r in x['events']}
        if stage=='PLAN':
            require(not last and not x['previous'],'Existing operator or wrong revision')
            require(db.execute('SELECT COUNT(*) FROM events').fetchone()[0]+len(ids)<=12,'12 total bookings exceeded')
            db.executemany('INSERT INTO events VALUES(?,?)',[(i,op) for i in ids]);rev=1
        else:
            require(last and last[0]==x['previous'],'Missing plan or stale correction')
            require(stage==('ACTUAL' if last[0]==1 else 'CORRECTION'),'Wrong closeout stage')
            require(ids=={r[0] for r in db.execute('SELECT id FROM events WHERE op=?',(op,))},'Unexpected event set')
            prior=json.loads(last[1])['request']
            require(any(x[k]!=prior[k] for k in x if k not in ('stage','previous','reason')) or stage=='ACTUAL','No correction to record')
            rev=last[0]+1
        body=pack(dict(version=VERSION,request=x,files=ev,approval=review,results=result))
        db.execute('INSERT INTO history VALUES(?,?,datetime("now"),?,?)',(op,rev,body,fingerprint))
        db.commit()
        return dict(result,revision=rev)
    finally:db.close()
if __name__=='__main__':
    try:
        mode=sys.argv[1]; path=DB
        if mode=='init':init(path);print('Initialized offline register')
        elif mode=='history':
            with sqlite3.connect(path.as_uri()+'?mode=ro',uri=True) as con:
                for r in con.execute('SELECT * FROM history ORDER BY op,rev'):print(pack(r))
        elif mode in ('preview','record'):
            folder=Path(sys.argv[2])
            if mode=='preview':
                x,ev,fp=seal(folder);print(pack(dict(evaluate(x),sha256=fp)))
            else:print(pack(record(folder,path)))
        else:raise ValueError('Use init, preview DIR, record DIR or history')
    except (IndexError,ValueError,TypeError,KeyError,OSError,sqlite3.Error) as err:
        raise SystemExit('HOLD • '+str(err))
