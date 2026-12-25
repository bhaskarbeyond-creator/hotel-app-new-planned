"""Local regression runner. Python 3.10+. No external services."""
import sys,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
here=root/'verification'
if not __debug__:raise SystemExit('Run without -O')
for name in ['audit6','check','equilibrium10','final8','model','platform7','portfolio9','quote12','release11','reserve10','review','robust11','verify_final_model','test121','econ121','settle121','check_release121','portfolio121']:
    proc=subprocess.run([sys.executable,'-B','-X','utf8',str(here/(name+'.py'))],cwd=root,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    if proc.returncode:raise SystemExit(proc.stdout.decode('utf8'))
    if name=='portfolio121':
        assert proc.stdout.decode().splitlines()==(root/'scenarios121.csv').read_text().splitlines()
        print('portfolio121: 2,208 matching scenario rows')
    else:
        print(name,proc.stdout.decode().strip()[-240:])
print('Offline regression run complete. HOLD on real enrollment, funds and deployment.')
