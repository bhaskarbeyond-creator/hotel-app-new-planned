# Optional independent replay of the historical TypeScript cases
import tempfile,hashlib,pathlib,subprocess,sys,re,shutil
root=pathlib.Path(__file__).resolve().parent/'reference/v122'
if not __debug__:raise SystemExit('Disable optimization')
lines=next(root.glob('02-*/SHA*')).read_text().splitlines()
assert len(lines)==63
for line in lines:
 h,path=line.split('  ',1)
 assert hashlib.sha256((root/path).read_bytes()).hexdigest()==h,path
print('Matched all 63 V12.2 manifest entries',flush=True)
with tempfile.TemporaryDirectory() as t:
 d=pathlib.Path(t)/'domain'
 shutil.copytree(next(root.glob('14-*/src/domain')),d)
 for p in d.glob('*.ts'):
  p.write_text(re.sub(r"from '(\./\w+)'",r"from '\1.ts'",p.read_text(encoding='utf8')),encoding='utf8')
 subprocess.run(['node','--test','domain.test.ts'],cwd=d,check=True)
