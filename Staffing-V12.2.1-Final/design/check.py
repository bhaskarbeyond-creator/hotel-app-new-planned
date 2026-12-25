"""Local structural checks only. Python 3.10+, no dependencies."""
from pathlib import Path
import json,re
root=Path(__file__).resolve().parent
def read(name):return (root/name).read_text(encoding='utf8')
def check(condition): 
    if not condition: raise ValueError('Contract or migration mismatch')
api=json.loads(read('openapi.json'))
check(api['security']==[{'trialSession':[]}])
ids=set()
for path,item in api['paths'].items():
    op=item['post']
    check(op['operationId'] not in ids and 'security' not in op)
    ids.add(op['operationId'])
    params=op['parameters']
    check(all(p['required'] for p in params))
    check([p['name'] for p in params if p['in']=='path']==re.findall(r'{(.*?)}',path))
    check([p['name'] for p in params if p['in']=='header']==['Idempotency-Key'])
    check(op['requestBody']['required'] and op['x-required-role'])
    for container in [op['requestBody'],*op['responses'].values()]:
        schema=container['content']['application/json']['schema']
        check(not schema['additionalProperties'] and set(schema['required'])==schema['properties'].keys())
        check(not {'tenant','actor','role'} & schema['properties'].keys())
sql=read('001.sql')
tables=set(re.findall(r'CREATE TABLE (\w+)',sql))
check(tables==set(re.findall(r"'(\w+)'",sql.split('FOREACH')[1].split('LOOP')[0])))
check(all('trial1221.'+t in read('down.sql') for t in tables))
check('FORCE ROW LEVEL SECURITY' in sql and 'WITH CHECK (tenant=current_user)' in sql)
check(len(tables)==9 and len(ids)==7)
print('PASS structural only | 7 operations | 9 RLS targets | SQL tested separately')
