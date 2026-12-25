from pathlib import Path
import sys,subprocess,re,hashlib
root=Path(__file__).resolve().parent
if not __debug__:raise SystemExit('Disable optimization')
for l in (root/'SHA256SUMS.txt').read_text().splitlines():
 h,f=l.split('  ',1)
 assert hashlib.sha256((root/f).read_bytes()).hexdigest()==h,f
for link in re.findall('href="([^"]+)"',(root/'START-HERE.html').read_text(encoding='utf8')):
 assert link.startswith(('#','https://','http://')) or (root/link).is_file(),link
for test in ('verification/run121','finance/test_finance','finance/quote','operations/checks','design/check','finance/model'):
 subprocess.run([sys.executable,'-B','-X','utf8',test+'.py'],cwd=root,check=True)
import csv
rows=list(csv.DictReader((root/'source-map.csv').open(encoding='utf8')))
for row in rows:
 f=root/row['location']
 assert f.is_file(),f
 if row['handling']=='preserved':assert hashlib.sha256(f.read_bytes()).hexdigest()==row['original_sha256']
assert not list(root.rglob('*.zip'))
print(len(rows),'source records accounted for.')
print('Checks complete. Real use HOLD.')
