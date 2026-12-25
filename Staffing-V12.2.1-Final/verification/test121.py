"""Independent entry-point tests using isolated, disposable inputs."""
import tempfile,sqlite3,json,datetime,unittest,concurrent.futures
from pathlib import Path
import pilot121 as p
def fixture():
    a=p.read(p.ROOT/'forms121/request.json')
    a.update(exit_cash=4000000,acquisition_cash=1920000,operating_cash=3000000,operating_need=2700000,unpaid=False,signed_terms=True)
    return a
def stage(folder,x):
    folder.mkdir(exist_ok=True)
    (folder/'request.json').write_text(json.dumps(x))
    for f in p.DOCS:(folder/(f+'.txt')).write_text('SYNTHETIC TEST ONLY — no real supporting evidence. '+f,encoding='utf8')
    rev=dict(sha256=p.seal(folder)[2],reviewer='AUDITOR',preparer='OPS',status='VERIFIED',reviewed='2025-01-01',expires='2099-12-31')
    (folder/'approval.json').write_text(json.dumps(rev))
class Check(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup);self.root=Path(t.name)
        self.db=self.root/'one.sqlite';self.f=self.root/'input';self.x=fixture();p.init(self.db)
    def send(self,x):
        stage(self.f,x);return p.record(self.f,self.db)
    def test_reserve(self):
        x=self.x;a=x['exposure']
        self.assertEqual(sum(p.reserve(a).values()),3711840)
        self.assertEqual(sum(p.reserve(a|dict(claims=64)).values()),6202380)
        a.update(fixed=1500000,team=8500,attempt=700,module=3000)
        self.assertEqual(p.evaluate(x)['required_exit'],4530140)
        for c in [1,4000000,4530139]:
            with self.assertRaises(ValueError):self.send(x|dict(exit_cash=c))
        self.assertEqual(self.send(x|dict(exit_cash=4530140))['revision'],1)
    def test_evidence(self):
        for field,val in [('expires','2025-01-02'),('reviewer','OPS'),('status','PENDING'),('sha256','bogus')]:
            stage(self.f,self.x);a=self.f/'approval.json';a.write_text(json.dumps(p.read(a)|{field:val}))
            with self.assertRaises(ValueError):p.record(self.f,self.db)
        for f in ['costs.txt','request.json']:
            stage(self.f,self.x);a=self.f/f
            a.write_text('altered document after independent review' if f.endswith('txt') else json.dumps(self.x|dict(operator_extra=1)))
            with self.assertRaises(ValueError):p.record(self.f,self.db)
    def test_reject(self):
        x=self.x
        for patch in [dict(exit_cash=1),dict(operating_need=0),dict(signed_terms=False),dict(state='RED'),dict(unpaid=True),dict(operator_extra=301),dict(local_extra=301),dict(events=x['events'][:1]*12),dict(events=x['events']+[dict(id='LAST',outcome='MANUAL',local=False)]),dict(required_exit=1)]:
            with self.assertRaises(ValueError):self.send(x|patch)
    def test_history(self):
        x=self.x;self.assertEqual(self.send(x)['tier1'],155298)
        self.assertTrue(self.send(x)['duplicate'])
        self.assertTrue(self.send(x|dict(events=list(reversed(x['events']))))['duplicate'])
        x.update(stage='ACTUAL',previous=1,exit_cash=1,unpaid=True)
        x['events'][-1]['local']=True
        for bad in [x['events'][:-1],x['events'][:-1]+[dict(id='OTHER',outcome='MANUAL',local=True)]]:
            with self.assertRaises(ValueError):self.send(x|dict(events=bad))
        r=self.send(x);self.assertEqual((r['status'],r['local_edge']),('HOLD',-15700))
        self.assertTrue(self.send(x)['duplicate'])
        self.assertTrue(self.send(x|dict(events=list(reversed(x['events']))))['duplicate'])
        x.update(stage='CORRECTION',reason='Independent review of final local outcome',previous=2)
        x['events'][-1]['local']=False
        self.assertEqual(self.send(x)['revision'],3)
        with self.assertRaises(ValueError):self.send(x|dict(h=1))
        with sqlite3.connect(self.db) as db:
            self.assertEqual(db.execute('select count(*) from history').fetchone()[0],3)
            with self.assertRaises(sqlite3.IntegrityError):db.execute('delete from history')
    def test_race(self):
        def job(i):
            f=self.root/str(i);stage(f,self.x|dict(operator='OP'+str(i),events=[r|dict(id=r['id']+str(i)) for r in self.x['events']]))
            try:return p.record(f,self.db)['revision']
            except ValueError:return 0
        with concurrent.futures.ThreadPoolExecutor(2) as pool:self.assertEqual(sum(pool.map(job,[1,2])),1)
        with sqlite3.connect(self.db) as db:self.assertEqual(db.execute('select count(*) from events').fetchone()[0],12)
if __name__=='__main__':unittest.main(verbosity=2)
