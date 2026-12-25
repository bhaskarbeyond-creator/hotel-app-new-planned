"""Offline package checks. Reads only."""
from html.parser import HTMLParser
from pathlib import Path
import csv
root=Path(__file__).resolve().parents[1]
class Guide(HTMLParser):
    def __init__(self):
        super().__init__();self.ids=set();self.links=set()
    def handle_starttag(self,tag,attrs):
        kv=dict(attrs)
        if 'id' in kv:
            assert kv['id'] not in self.ids,kv['id']
            self.ids.add(kv['id'])
        if tag=='a' and 'href' in kv:self.links.add(kv['href'])
if __name__=='__main__':
    if not __debug__:raise SystemExit('Disable -O')
    for name in ['START-HERE.html','Roadmap121.html','Practice.html']:
        g=Guide();g.feed((root/name).read_text(encoding='utf8'))
        for k in g.links:
            if k.startswith('#'):assert k[1:] in g.ids,k
            elif not k.startswith(('http://','https://')):assert (root/k).is_file(),k
        if name=='START-HERE.html':assert all('c'+str(i) in g.ids for i in range(64))
    with (root/'new-drills.csv').open(encoding='utf8') as f:assert len(list(csv.DictReader(f)))==10
    print('All 64 chapters, local references and 10 new drill entries verified.')
