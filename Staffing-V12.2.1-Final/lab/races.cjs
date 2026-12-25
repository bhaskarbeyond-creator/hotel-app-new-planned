// Run only against a new, disposable cluster. This test creates and drops trial1221.
const {Client}=require('pg'),fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const sql=f=>fs.readFileSync(path.join(__dirname,'../design',f+'.sql'),'utf8');
const conn=async()=>{let c=new Client();await c.connect();return c};
async function race(name,statement){
 const cs=await Promise.all([conn(),conn()]);
 try{
 await Promise.all(cs.map(c=>c.query('BEGIN ISOLATION LEVEL SERIALIZABLE')));
 const result=await Promise.all(cs.map(async(c,i)=>{
 for(let attempt=0;attempt<=2;attempt++){
 if(attempt)await c.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
 try{assert.equal((await c.query(Array.isArray(statement)?statement[i]:statement)).rowCount,1);await c.query('commit');return 'win'}
 catch(e){await c.query('rollback');
 if(['40P01','40001'].includes(e.code)&&attempt<2){console.log(name,e.code,'retry after rollback');continue}
 return e.code==="P0001" && name==="Cancel vs assign" && ["Already assigned","Cancelled"].includes(e.message)?"blocked":e.code}
 }
 }));
 assert.equal(result.filter(x=>x==='win').length,1);
 assert.ok(result.some(x=>['23505','23P01','blocked'].includes(x)),String(result));
 console.log(name,'PASS',result.join(' / '))
 }finally{await Promise.all(cs.map(c=>c.end()))}
}
(async()=>{
 assert.equal(process.env.DISPOSABLE_TRIAL,'YES');
 let c=await conn();
 try{
 console.log((await c.query('show server_version')).rows[0]);
 for(let f of ['001','seed','probe']){await c.query(sql(f));console.log(f,'PASS')}
 const base="FROM trial1221.bookings WHERE slot=1";
 await race('Slot 12', "INSERT INTO trial1221.bookings SELECT tenant,site,gen_random_uuid(),12,starts,ends,1 "+base);
 await c.query("INSERT INTO trial1221.bookings SELECT tenant,site,gen_random_uuid(),11,starts+interval '1 day',ends+interval '1 day',1 "+base);
 await race('Cancel vs assign',["INSERT INTO trial1221.cancellations(tenant,booking) SELECT tenant,id FROM trial1221.bookings WHERE slot=11","INSERT INTO trial1221.assignments SELECT tenant,gen_random_uuid(),id,2,1,seats,starts,ends FROM trial1221.bookings WHERE slot=11"]);
 await race('Same seat' , "INSERT INTO trial1221.assignments SELECT tenant,gen_random_uuid(),id,2,1,seats,starts,ends FROM trial1221.bookings WHERE slot=12");
 await c.query("INSERT INTO trial1221.roster VALUES ('trial_alpha',3)");
 for(let slot of [8,9]) await c.query("INSERT INTO trial1221.bookings SELECT tenant,site,gen_random_uuid(),"+slot+",starts,ends,1 "+base);
 await race('Overlapping worker',[8,9].map(i=>"INSERT INTO trial1221.assignments SELECT tenant,gen_random_uuid(),id,3,1,seats,starts,ends FROM trial1221.bookings WHERE slot="+i));
 const spend="INSERT INTO trial1221.applications (tenant,booking,line,original,used_before,paise,kind,evidence) SELECT tenant,booking,2,paise,4000,6000,'REFUND',gen_random_uuid() FROM trial1221.advances";
 await race('Refund vs earning',[spend,spend.replace("REFUND","EARN")]);
 assert.equal((await c.query("select sum(paise) as used from trial1221.pairs where debit='UNEARNED'")).rows[0].used,'10000');
 const key="INSERT INTO trial1221.commands SELECT tenant,'00000000-0000-4000-8000-000000000099',site,'SIM',repeat('a',64),gen_random_uuid(),now() FROM trial1221.sites";
 await race('Same key changed payload',[key,key.replace("'a'","'b'")]);
 await c.query('BEGIN');
 await c.query(key.replace('0099','0098'));
 await c.query('ROLLBACK');
 assert.equal((await c.query('SELECT * FROM trial1221.commands')).rowCount,1);
 console.log('Command rollback PASS');
 await c.query(sql('down'));console.log('down PASS')
 }finally{await c.end()}
})().catch(e=>{console.error(e);process.exitCode=1})
