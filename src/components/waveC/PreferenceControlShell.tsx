import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { type ShellProps, Unavailable, useLocalRequest, FieldInput } from './ScopedDataTableShell';
import { hasE2eBinding, readPreference, writeLocal, type LocalReceipt } from '../../domain/waveCBindingsClient';
import { fieldSchema, type CellValue } from '../../navigation/waveC/contracts';
import { BATCH3_OPTIONS } from '../../navigation/waveC/batch3Contracts';
import { BATCH2_OPTIONS } from '../../navigation/waveC/batch2Contracts';
import { formCopy, formFailure, receiptText } from './wavecFormCopy';
import { type WaveCDraftExtras, type WaveCDraftHandle } from './waveCDraftBridge';
import type { DraftPrimitive } from '../../domain/waveCLocaleDraftPreserver';

export function PreferenceControlShell({contract,t,locale,draftBridge,draftRestore,onDraftCommitted}:ShellProps & WaveCDraftExtras) {
  const copy = formCopy(locale);
  const [clientSecret,setClientSecret] = useState('');
  const [record,setRecord] = useState<string|null>(null);
  const [receipt,setReceipt] = useState<LocalReceipt|null>(null);
  const [values,setValues] = useState<Record<string,CellValue>>({});
  const [baseline,setBaseline] = useState<Record<string,CellValue>|null>(null);
  const [ver,setVersion] = useState<number|null>(null);
  const [status,setStatus] = useState('');
  const [tone,setTone] = useState<'neutral'|'warning'|'error'|'success'>('neutral');
  const [busy,setBusy] = useState(true);
  const [invalid,setInvalid] = useState<string[]>([]);
  const [confirmReload,setConfirmReload] = useState(false);
  const req = useLocalRequest();
  const fieldId = useId();
  const isClient = contract.id === 'admin.adapters.api-clients';
  const fields = contract.fields.filter(f=>f.key!=='version');
  // Draft preservation bridge: locale-switch dirty-edit survival, in-memory only (no PII/secrets).
  const pendingRestoreRef = useRef<typeof draftRestore>(draftRestore ?? null);
  const draftSnapshotRef = useRef<{dirty:boolean;fields:Record<string,DraftPrimitive>}>({dirty:false,fields:{}});
  const fieldValue = (f:typeof fields[number],v:Record<string,CellValue>)=>v[f.key]??(f.kind==='boolean'?false:'');
  const dirty = clientSecret.length>0 || fields.some(f=>fieldValue(f,values)!==fieldValue(f,baseline??{}));
  // Only dirty edits (differing from server baseline) are exported; `clientSecret` is never exported.
  draftSnapshotRef.current = {
    dirty,
    fields: Object.fromEntries(fields
      .filter(f=>fieldValue(f,values)!==fieldValue(f,baseline??{}))
      .map(f=>[f.key,fieldValue(f,values) as DraftPrimitive])),
  };
  useEffect(()=>{
    if(!draftBridge)return;
    const handle:WaveCDraftHandle={isDirty:()=>draftSnapshotRef.current.dirty,exportFields:()=>draftSnapshotRef.current.fields};
    draftBridge.register(handle);
    return ()=>draftBridge.register(null);
  },[draftBridge]);
  const show = (message:string, kind:typeof tone = 'neutral')=>{setStatus(message);setTone(kind);};
  const updateFromServer = (server: {values:Record<string,CellValue>|null;recordRef?:string;version:number}) => {
    setValues(server.values??{});setBaseline(server.values);setRecord(server.recordRef??null);
    setVersion(server.version);setInvalid([]);
  };
  const load = async () => {
    setBusy(true);setVersion(null);setConfirmReload(false);setInvalid([]);setClientSecret('');
    show(t('loading'));req.reset();
    try {
      const r=await readPreference(contract,req.context());
      if(r.ok){
        updateFromServer(r.data);setReceipt(null);
        const saved=pendingRestoreRef.current;
        if(saved&&Object.keys(saved.fields).length>0){
          pendingRestoreRef.current=null;
          // Overlay preserved dirty edits on the freshly read server baseline.
          setValues(prev=>{
            const next={...prev};
            for(const [k,v] of Object.entries(saved.fields)){
              if(k==='version'||!fields.some(f=>f.key===k))continue;
              next[k]=v as CellValue;
            }
            return next;
          });
          show(copy.draftRestored,'warning');
        } else show(r.data.values?'':copy.initial);
      }
      else if(r.kind!=='STALE_SESSION')show(copy.readIssue+' '+formFailure(r,locale,t),'error');
    } catch {show(copy.readIssue,'error');}
    finally {setBusy(false);}
  };
  useEffect(()=>{
    setClientSecret('');setRecord(null);setValues({});setBaseline(null);setReceipt(null);setConfirmReload(false);
    if(hasE2eBinding(contract))void load();
  },[contract]);

  const opts=(key:string)=>key==='locale'?(contract.id==='worker.account.language'?['en','te','hi','ta','kn']:['en','te','hi']):key==='windowCode'?['MORNING','AFTERNOON','EVENING','NIGHT','ANY','LATE_SHIFT']:key==='preferredRole'?['BANQUET_SERVER','STEWARD','KITCHEN_HELPER','HOUSEKEEPING','CAPTAIN','ALL']:key.endsWith('_value')?['ON','OFF']:BATCH2_OPTIONS[key]??BATCH3_OPTIONS[key];
  const change=(key:string,v:CellValue)=>{
    setValues(old=>({...old,[key]:v}));setInvalid(old=>old.filter(k=>k!==key));
    if(isClient){req.reset();if(key==='clientState'&&v!=='ACTIVE')setClientSecret('');}
    // If already blocked by a stale policy, do not conceal the reload requirement.
    if(ver!==null&&(tone==='error'||tone==='warning'||tone==='success'))show('');
  };
  const changeSecret=(v:string)=>{
    setClientSecret(v);setInvalid(old=>old.filter(k=>k!=='clientSecret'));req.reset();
    if(ver!==null)show('');
  };
  const save=async(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();if(ver===null||busy||(!dirty&&baseline!==null))return;
    const payload=Object.fromEntries(fields.map(f=>[f.key,fieldValue(f,values)]));
    if(isClient)payload.clientSecret=clientSecret;
    const bad=fields.filter(f=>!fieldSchema(f.kind).safeParse(payload[f.key]).success).map(f=>f.key);
    if(isClient && (payload.clientState==='ACTIVE'?!/^[A-Za-z0-9_-]{43}$/.test(clientSecret):clientSecret!==''))bad.push('clientSecret');
    if(bad.length){
      setInvalid(bad);show(copy.validation,'error');
      e.currentTarget.querySelector<HTMLElement>('[data-wavec-field="'+bad[0]+'"] input, [data-wavec-field="'+bad[0]+'"] select, [data-wavec-field="'+bad[0]+'"] textarea')?.focus();return;
    }
    setBusy(true);show(t('loading'));setReceipt(null);
    try{
      // Keep the secret out of the request helper's retained JSON fingerprint.
      const identity = isClient ? {payload:Object.fromEntries(Object.entries(payload).filter(([k])=>k!=='clientSecret')),ver} : {payload,ver};
      const r=await writeLocal(contract,req.context(identity),'PATCH',payload,ver);
      if(!r.ok){
        if(r.kind==='STALE_SESSION')return;
        if(r.status===409&&r.code==='STALE_VERSION')setVersion(null);
        show(formFailure(r,locale,t,true),r.status===409||r.status===503?'warning':'error');
        return;
      }
      // A successful write receipt is real evidence of acceptance, not proof that
      // the latest policy is visible. Block another mutation until read-back.
      req.reset();setClientSecret('');setReceipt(r.data);setVersion(null);
      // The unsaved edits are now server-accepted: clear the preserved draft snapshot.
      onDraftCommitted?.();
      const read=await readPreference(contract,req.context());
      if(!read.ok){if(read.kind!=='STALE_SESSION')show(copy.confirmRead,'warning');return;}
      updateFromServer(read.data);
      if(read.data.version!==r.data.version){
        if(read.data.version < (r.data.version??0))setVersion(null);
        show(copy.changed,'warning');return;
      }
      show(receiptText(r.data.status,locale)+' · '+t('version')+' '+read.data.version+' · '+copy.confirmed,'success');
    }catch{show(copy.uncertain,'error');}
    finally{setBusy(false);}
  };
  const dispatch=async()=>{
    if(busy||!record||ver===null||dirty)return;
    setBusy(true);show(t('loading'));
    try{
      const r=await writeLocal(contract,req.context({dispatch:record}),'POST',{},undefined,'/'+encodeURIComponent(record)+'/dispatch');
      if(!r.ok){if(r.kind!=='STALE_SESSION')show(formFailure(r,locale,t),'warning');return;}
      show(receiptText(r.data.status,locale),'success');req.reset();
    }catch{show(copy.uncertain,'error');}
    finally{setBusy(false);}
  };

  if (!hasE2eBinding(contract)) return <Unavailable t={t}/>;
  const disabled=busy||ver===null||confirmReload;
  return <section className="wavec-surface space-y-3">
    <header data-wavec-policy-strip className="flex flex-wrap items-center gap-2">
      <h2 className="font-bold">{copy.policy}</h2>
      <span className="wavec-status" data-state={ver===null?'UNKNOWN':'AVAILABLE'}>{t('version')}: {ver??t('unknown')}</span>
      <button className="ao-focus min-h-11 min-w-11 border rounded px-3" type="button" disabled={busy||confirmReload} onClick={()=>dirty?setConfirmReload(true):void load()}>{t('refresh')}</button>
    </header>
    {confirmReload&&<div data-wavec-callout data-tone="warning" className="space-y-2">
      <p>{copy.reload}</p>
      <button className="ao-focus min-h-11 min-w-11 border rounded px-3" type="button" onClick={()=>void load()}>{copy.discardReload}</button>
      <button className="ao-focus min-h-11 min-w-11 border rounded px-3" type="button" onClick={()=>setConfirmReload(false)}>{t('cancel')}</button>
    </div>}
    <form className="wavec-form space-y-3" noValidate onSubmit={save}>
      <fieldset data-wavec-fields disabled={disabled}>
        <legend className="sr-only">{copy.policy}</legend>
        {fields.map(f=><div key={f.key} data-wavec-field={f.key}>
          <FieldInput field={f} options={opts(f.key)} value={values[f.key]} onChange={v=>change(f.key,v)} t={t}
            invalid={invalid.includes(f.key)} describedBy={invalid.includes(f.key)?fieldId+'-'+f.key:undefined}/>
          {invalid.includes(f.key)&&<p data-wavec-field-error id={fieldId+'-'+f.key}>{copy.invalid}</p>}
        </div>)}
        {isClient&&<div data-wavec-field="clientSecret">
          <label className="space-y-2">{t('clientSecret')}
            <input type="password" autoComplete="new-password" className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full"
              minLength={values.clientState==='ACTIVE'?43:undefined} maxLength={43} required={values.clientState==='ACTIVE'}
              disabled={values.clientState!=='ACTIVE'} value={clientSecret}
              aria-invalid={invalid.includes('clientSecret')||undefined}
              aria-describedby={invalid.includes('clientSecret')?fieldId+'-clientSecret':undefined}
              onChange={e=>changeSecret(e.target.value)}/>
          </label>
          {invalid.includes('clientSecret')&&<p data-wavec-field-error id={fieldId+'-clientSecret'}>{copy.privateSecret}</p>}
        </div>}
      </fieldset>
      <div data-wavec-savebar>
        <p data-wavec-savebar-copy>{dirty?copy.dirty:baseline===null?copy.initial:copy.clean}</p>
        <button className="ao-focus min-h-11 min-w-11 border rounded px-3" type="submit" disabled={disabled||(!dirty&&baseline!==null)}>{t('save')}</button>
      </div>
    </form>
    {(receipt||record)&&<section data-wavec-receipt className="space-y-2">
      <div data-wavec-receipt-meta>
        <h3 className="font-bold">{receipt?copy.receipt:t('record')}</h3>
        {receipt&&<span className="wavec-status" data-state={receipt.status}>{receiptText(receipt.status,locale)}</span>}
      </div>
      <p className="break-words">{t('record')}: {receipt?.id??record}</p>
      {receipt?.version!==undefined&&<p>{t('version')}: {receipt.version}</p>}
    </section>}
    {record&&['admin.adapters.messaging','admin.access.invitations'].includes(contract.id)&&
      <button className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={disabled||dirty} onClick={()=>void dispatch()}>{t('dispatch')}</button>}
    <p role="status" aria-live="polite" className="break-words" data-wavec-callout={status?true:undefined} data-tone={tone}>{status}</p>
  </section>;
}
