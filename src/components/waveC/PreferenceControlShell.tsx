import {useEffect,useState} from 'react';
import {type ShellProps,Unavailable,useLocalRequest,FieldInput,failureText} from './ScopedDataTableShell';
import {hasE2eBinding,readPreference,writeLocal} from '../../domain/waveCBindingsClient';
import {fieldSchema,type CellValue} from '../../navigation/waveC/contracts';
import {BATCH3_OPTIONS} from '../../navigation/waveC/batch3Contracts';
import {BATCH2_OPTIONS} from '../../navigation/waveC/batch2Contracts';
export function PreferenceControlShell({contract,t}:ShellProps) {
 const [clientSecret,setClientSecret]=useState('');const [record,setRecord]=useState<string|null>(null);const [values,setValues]=useState<Record<string,CellValue>>({});const [ver,setVersion]=useState<number|null>(null);const [status,setStatus]=useState('');const [busy,setBusy]=useState(false);const req=useLocalRequest();
 const load=async()=>{setBusy(true);setVersion(null);const r=await readPreference(contract,req.context());if(r.ok){setValues(r.data.values??{});setRecord(r.data.recordRef??null);setVersion(r.data.version);setStatus(r.data.values?'':t('unknown'));}else if(r.kind!=='STALE_SESSION')setStatus(failureText(r,t));setBusy(false);};
 useEffect(()=>{if(hasE2eBinding(contract))void load();},[contract]);
 if(!hasE2eBinding(contract))return <Unavailable t={t}/>;
 const fields=contract.fields.filter(f=>f.key!=='version');
 const opts=(key:string)=>key==='locale'?(contract.id==='worker.account.language'?['en','te','hi','ta','kn']:['en','te','hi']):key==='windowCode'?['MORNING','AFTERNOON','EVENING','NIGHT','ANY','LATE_SHIFT']:key==='preferredRole'?['BANQUET_SERVER','STEWARD','KITCHEN_HELPER','HOUSEKEEPING','CAPTAIN','ALL']:key.endsWith('_value')?['ON','OFF']:BATCH2_OPTIONS[key]??BATCH3_OPTIONS[key];
 return <section className="wavec-surface space-y-3"><button className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={busy} onClick={()=>void load()}>{t('refresh')}</button><p>{t('version')}: {ver??t('unknown')}</p>
 <form className="wavec-form space-y-3" onSubmit={async e=>{e.preventDefault();if(ver===null||busy)return;const payload=Object.fromEntries(fields.map(f=>[f.key,values[f.key]??(f.kind==='boolean'?false:'')]));if(contract.id==='admin.adapters.api-clients')payload.clientSecret=clientSecret;if(fields.some(f=>!fieldSchema(f.kind).safeParse(payload[f.key]).success)){setStatus(t('error')+' (422)');return;}setBusy(true);try{const r=await writeLocal(contract,req.context({payload,ver}),'PATCH',payload,ver);if(!r.ok){if(r.kind!=='STALE_SESSION')setStatus(failureText(r,t));return;}req.reset();setClientSecret('');const read=await readPreference(contract,req.context());if(read.ok){setVersion(read.data.version);setRecord(read.data.recordRef??null);setValues(read.data.values??{});setStatus(t('record')+': '+r.data.status+' · '+t('version')+' '+read.data.version);}else if(read.kind!=='STALE_SESSION')setStatus(failureText(read,t));}finally{setBusy(false);}}}>
 {fields.map(f=><div key={f.key}><FieldInput field={f} options={opts(f.key)} value={values[f.key]} onChange={v=>setValues(old=>({...old,[f.key]:v}))} t={t}/></div>)}
 {contract.id==='admin.adapters.api-clients'&&<label>{t('clientSecret')}<input type="password" autoComplete="new-password" className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" minLength={values.clientState==='ACTIVE'?43:undefined} maxLength={43} required={values.clientState==='ACTIVE'} value={clientSecret} onChange={e=>setClientSecret(e.target.value)}/></label>}
 <button className="ao-focus min-h-11 min-w-11 border rounded px-3" type="submit" disabled={busy||ver===null}>{t('save')}</button></form>
 {record&&<p className="break-words">{t('record')}: {record}</p>}
 {record&&['admin.adapters.messaging','admin.access.invitations'].includes(contract.id)&&<button className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={busy} onClick={async()=>{setBusy(true);try{const r=await writeLocal(contract,req.context({dispatch:record}),'POST',{},undefined,'/'+record+'/dispatch');setStatus(r.ok?r.data.status:failureText(r,t));}finally{setBusy(false)}}}>{t('dispatch')}</button>}
 <p role="status" aria-live="polite" className="break-words">{status}</p></section>;
}
