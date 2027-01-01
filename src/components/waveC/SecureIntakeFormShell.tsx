import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { type ShellProps, Unavailable, useLocalRequest, FieldInput } from './ScopedDataTableShell';
import { hasE2eBinding, writeLocal, readReceipts, readSettlementExport, getPublicWaveCCsrf, e2eRequest, type LocalReceipt } from '../../domain/waveCBindingsClient';
import { fieldSchema, refSchema, type CellValue } from '../../navigation/waveC/contracts';
import { BATCH2_OPTIONS } from '../../navigation/waveC/batch2Contracts';
import { formCopy, formFailure, receiptText } from './wavecFormCopy';
import { type WaveCDraftExtras, type WaveCDraftHandle } from './waveCDraftBridge';
import type { DraftPrimitive } from '../../domain/waveCLocaleDraftPreserver';

const contactKeys = {VENUE_SECURITY:'venueSecurity',VENUE_MANAGER:'venueManager',AGENCY_DISPATCH:'agencyDispatch',MEDICAL_DESK:'medicalDesk',NATIONAL_EMERGENCY:'nationalEmergency'} as const;
type EmergencyContact = {kind:keyof typeof contactKeys;ref:string;id:string|null};
function emergencyContacts(raw:unknown):EmergencyContact[]|null {
  if(!Array.isArray(raw)||raw.length>101)return null;
  const contacts:EmergencyContact[]=[];
  for (const item of raw) {
    if(!item||typeof item!=='object')return null;
    const row=item as Record<string,unknown>;
    if(row.active!==true||typeof row.contactKind!=='string'||!Object.hasOwn(contactKeys,row.contactKind))return null;
    if(row.id===null && row.propertyRef===null && row.contactKind==='NATIONAL_EMERGENCY' && row.contactRefMasked==='112') {
      contacts.push({kind:'NATIONAL_EMERGENCY',ref:'112',id:null});
    } else if(typeof row.id==='string' && refSchema.safeParse(row.id).success && typeof row.contactRefMasked==='string' && /^\+\d{2}-\d{2}\*{4}\d{2}$/.test(row.contactRefMasked)) {
      // Do not render arbitrary labels or raw contact data; fixed local role and masked ref only.
      contacts.push({kind:row.contactKind as keyof typeof contactKeys,ref:row.contactRefMasked,id:row.id});
    } else return null;
  }
  return contacts;
}
export function SecureIntakeFormShell({contract,t,locale,draftBridge,draftRestore,onDraftCommitted}: ShellProps & WaveCDraftExtras) {
  const copy = formCopy(locale);
  const [receipts,setReceipts] = useState<LocalReceipt[]|null>(null);
  const [latest,setLatest] = useState<LocalReceipt|null>(null);
  const [values,setValues] = useState<Record<string,CellValue>>({});
  const [invalid,setInvalid] = useState<string[]>([]);
  const [status,setStatus] = useState('');
  const [tone,setTone] = useState<'neutral'|'warning'|'error'|'success'>('neutral');
  const [readIssue,setReadIssue] = useState('');
  const [busy,setBusy] = useState(false);
  const [loadingReceipts,setLoadingReceipts] = useState(true);
  const [directory,setDirectory] = useState<EmergencyContact[]|null>(null);
  const [directoryLoading,setDirectoryLoading] = useState(false);
  const [directoryIssue,setDirectoryIssue] = useState('');
  const receiptRequest = useLocalRequest();
  const directoryRequest = useLocalRequest();
  const readEpoch = useRef(0);
  const scopeEpoch = useRef(0);
  const [publicReady,setPublicReady] = useState(false);
  const req = useLocalRequest();
  const publicCsrf = useRef<string|null>(null);
  const fieldId = useId();
  // Draft preservation bridge: locale-switch dirty-edit survival, in-memory only (no PII/secrets).
  const pendingRestoreRef = useRef<typeof draftRestore>(draftRestore ?? null);
  const draftSnapshotRef = useRef<{dirty:boolean;fields:Record<string,DraftPrimitive>}>({dirty:false,fields:{}});
  useEffect(()=>{
    if(!draftBridge)return;
    const handle:WaveCDraftHandle={isDirty:()=>draftSnapshotRef.current.dirty,exportFields:()=>draftSnapshotRef.current.fields};
    draftBridge.register(handle);
    return ()=>draftBridge.register(null);
  },[draftBridge]);
  const isPublic = contract.surface === 'PUBLIC';
  const isInvite = contract.id === 'public.access.invite';
  const readOnly = contract.id === 'worker.appeals.sla';
  const isEmergency = contract.id === 'worker.safety.emergency';
  const context = (p?:unknown) => ({...req.context(p),...(isPublic?{resolveCsrfToken:()=>publicCsrf.current}:{})});
  const show = (message:string, kind:typeof tone = 'neutral') => {setStatus(message);setTone(kind);};

  const loadDirectory = async () => {
    setDirectoryLoading(true);setDirectoryIssue('');
    try {
      const r=await e2eRequest(contract,directoryRequest.context(),'GET',emergencyContacts,undefined,undefined,'/directory');
      if(r.ok)setDirectory(r.data);
      else if(r.kind!=='STALE_SESSION'){setDirectory(null);setDirectoryIssue(copy.readIssue);}
    } catch {setDirectory(null);setDirectoryIssue(copy.readIssue);}
    finally {setDirectoryLoading(false);}
  };
  const loadReceipts = async () => {
    const epoch=++readEpoch.current;
    setLoadingReceipts(true);setReadIssue('');
    try {
      const r = await readReceipts(contract,{...receiptRequest.context(),...(isPublic?{resolveCsrfToken:()=>publicCsrf.current}:{})});
      if (epoch!==readEpoch.current) return;
      if (r.ok) setReceipts(r.data);
      else if (r.kind !== 'STALE_SESSION') {
        setReceipts(null);
        setReadIssue(copy.readIssue+' '+formFailure(r,locale,t));
      }
    } catch {if(epoch===readEpoch.current){setReceipts(null);setReadIssue(copy.readIssue);}}
    finally {if(epoch===readEpoch.current)setLoadingReceipts(false);}
  };
  const refresh = async () => {
    if (loadingReceipts) return;
    const scope=scopeEpoch.current;
    setLoadingReceipts(true);
    try {
      if (isPublic) {
        setPublicReady(false);publicCsrf.current=null;
        const token=await getPublicWaveCCsrf();
        if(scope!==scopeEpoch.current)return;
        publicCsrf.current=token;
        setPublicReady(Boolean(publicCsrf.current));
        if (!publicCsrf.current) {setReceipts(null);setReadIssue(copy.unavailable);return;}
      }
      await loadReceipts();
    } catch {
      if(scope===scopeEpoch.current){if(isPublic)publicCsrf.current=null;setReceipts(null);setReadIssue(copy.readIssue);}
    } finally {if(scope===scopeEpoch.current)setLoadingReceipts(false);}
  };
  useEffect(() => {
    if (!hasE2eBinding(contract)) return;
    setValues({});setInvalid([]);setLatest(null);setReceipts(null);show('');
    // Rehydrate preserved dirty edits from the in-memory locale-draft snapshot (≤30m TTL, no PII).
    const saved=pendingRestoreRef.current;
    if(saved&&Object.keys(saved.fields).length>0){
      pendingRestoreRef.current=null;
      setValues(prev=>{
        const next={...prev};
        for(const [k,v] of Object.entries(saved.fields)){
          if(!contract.fields.some(f=>f.key===k))continue;
          next[k]=v as CellValue;
        }
        return next;
      });
      show(copy.draftRestored,'warning');
    }
    req.reset();setPublicReady(false);
    // Guard the anonymous-CSRF bootstrap separately from protected request generations:
    // its plain fetch has no gm25 session generation and may resolve after navigation.
    let active = true;
    setLoadingReceipts(true);
    if(isEmergency)void loadDirectory();
    const initialize = async () => {
      try {
        if (isPublic) {
          const token = await getPublicWaveCCsrf();
          if (!active) return;
          publicCsrf.current = token;setPublicReady(Boolean(token));
          if (!token) {setReadIssue(copy.unavailable);setLoadingReceipts(false);return;}
        }
        await loadReceipts();
      } catch {if (active) {setReadIssue(copy.readIssue);setLoadingReceipts(false);}}
    };
    void initialize();
    return () => {active=false;publicCsrf.current=null;readEpoch.current++;scopeEpoch.current++;};
  },[contract]);

  const change = (key:string,v:CellValue) => {
    setValues(old=>({...old,[key]:v}));
    setInvalid(old=>old.filter(k=>k!==key));
    if (isInvite) req.reset(); // do not retain the secret in the idempotency fingerprint
    if (tone==='error'||tone==='warning') show('');
  };
  const submit = async (e:FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || (isPublic&&!publicReady)) return;
    const payload = Object.fromEntries(contract.fields.map(f=>[f.key,values[f.key]??(f.kind==='boolean'?false:'')]));
    const bad = contract.fields.filter(f=>!fieldSchema(f.kind).safeParse(payload[f.key]).success ||
      (contract.id==='worker.safety.training'&&f.key==='acknowledged'&&payload[f.key]!==true)).map(f=>f.key);
    if (bad.length) {
      setInvalid(bad);show(copy.validation,'error');
      e.currentTarget.querySelector<HTMLElement>('[data-wavec-field="'+bad[0]+'"] input, [data-wavec-field="'+bad[0]+'"] select, [data-wavec-field="'+bad[0]+'"] textarea')?.focus();
      return;
    }
    setBusy(true);show(t('loading'));
    try {
      const r = await writeLocal(contract,context(isInvite ? {intent:'private-invite'} : payload),'POST',payload);
      if (!r.ok) {
        if (r.kind!=='STALE_SESSION') show(formFailure(r,locale,t),r.status===409||r.status===503?'warning':'error');
        return;
      }
      setLatest(r.data);
      show(copy.receipt+': '+receiptText(r.data.status,locale),'success');
      setValues({});setInvalid([]);req.reset();
      // Confirmed submission: clear the preserved draft snapshot (in-memory only).
      onDraftCommitted?.();
      await loadReceipts();
    } catch {show(copy.uncertain,'error');}
    finally {setBusy(false);}
  };

  const download = async (r:LocalReceipt) => {
    if (busy) return;
    const scope=scopeEpoch.current;
    setBusy(true);
    try {
      const result = await readSettlementExport(contract,context(),r.id);
      if (!result.ok) {if(result.kind!=='STALE_SESSION')show(formFailure(result,locale,t),'error');return;}
      // A returned digest is not proof of integrity until verified against the bytes.
      const bytes = new TextEncoder().encode(result.data.csv);
      const hash = await crypto.subtle.digest('SHA-256',bytes);
      // The HTTP result guard ends before hashing. Recheck the local route scope
      // so navigation/logout cannot initiate a delayed download on a shared device.
      if(scope!==scopeEpoch.current)return;
      const digest = Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
      if (digest!==result.data.digest) {show(copy.uncertain,'error');return;}
      const url = URL.createObjectURL(new Blob([bytes],{type:'text/csv;charset=utf-8'}));
      const a = document.createElement('a');a.href=url;a.download='settlement-'+r.id+'.csv';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch {show(copy.uncertain,'error');}
    finally {setBusy(false);}
  };
  const dispatch = async (r:LocalReceipt) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await writeLocal(contract,context({dispatch:r.id}),'POST',{},undefined,'/'+encodeURIComponent(r.id)+'/dispatch');
      if (!result.ok) {if(result.kind!=='STALE_SESSION')show(formFailure(result,locale,t),'warning');return;}
      show(copy.receipt+': '+receiptText(result.data.status,locale),'success');req.reset();
      await loadReceipts();
    } catch {show(copy.uncertain,'error');}
    finally {setBusy(false);}
  };

  if (!hasE2eBinding(contract)) return <Unavailable t={t}/>;
  // Snapshot of unsaved intake edits for the route-level locale-draft bridge (no PII export rules
  // are bypassed: the preserver strips Aadhaar/PAN/OTP/password/UPI/bank-like keys and values).
  const intakeDirty = contract.fields.some(f=>{const v=values[f.key];return v!==undefined&&v!==''&&v!==false&&v!==null;});
  draftSnapshotRef.current = {
    dirty: intakeDirty&&!readOnly,
    fields: Object.fromEntries(contract.fields
      .filter(f=>{const v=values[f.key];return v!==undefined&&v!==''&&v!==false&&v!==null;})
      .map(f=>[f.key,values[f.key] as DraftPrimitive])),
  };
  const rows = latest && !receipts?.some(r=>r.id===latest.id)
    ? [latest,...(receipts??[])] : (receipts??[]);
  return <section className="wavec-surface space-y-3">
    {isEmergency&&<section data-wavec-callout data-tone="warning" className="space-y-2">
      <h2 className="font-bold">{copy.directory}</h2>
      <p>{t('sosNotice')}</p>
      {directory?.some(r=>r.id===null)&&<a href="tel:112" className="ao-focus min-h-11 min-w-11 border rounded px-3 inline-flex items-center">{copy.emergencyCall}</a>}
      {directory?.some(r=>r.id!==null)&&<ul className="space-y-2">{directory.filter(r=>r.id!==null).map(r=><li key={r.id} className="break-words"><strong>{copy[contactKeys[r.kind]]}</strong> · {copy.maskedContact}: {r.ref}</li>)}</ul>}
      <p role="status">{directoryLoading?t('loading'):directoryIssue||(directory?.length===0?t('empty'):'')}</p>
      <button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={directoryLoading} onClick={()=>void loadDirectory()}>{t('refresh')}</button>
    </section>}
    {readOnly ? <p>{t('appealNotice')}</p> : <form className="wavec-form space-y-3" noValidate onSubmit={submit}>
      <header data-wavec-form-header>
        <h2 className="font-bold">{copy.form}</h2>
        {isEmergency ? null
          : contract.id==='worker.safety.training' ? <p data-wavec-callout data-tone="neutral">{t('safetyGuide')}</p>
          : contract.id==='agency.crew.csv-import' ? <p data-wavec-callout data-tone="neutral">{t('maskedRoster')}</p>
          : !isInvite && contract.fields.some(f=>['text','ref','csv'].includes(f.kind)) && <p>{copy.privacy}</p>}
      </header>
      <fieldset data-wavec-fields disabled={busy || (isPublic&&!publicReady)}>
        <legend className="sr-only">{copy.form}</legend>
        {contract.fields.map(f=><div key={f.key} data-wavec-field={f.key}>
          <FieldInput field={f} options={f.key==='disputeKind'?['SHORTFALL','ATTENDANCE','QUALITY','INVOICE','OTHER']:BATCH2_OPTIONS[f.key]} value={values[f.key]}
            onChange={v=>change(f.key,v)} t={t} invalid={invalid.includes(f.key)}
            describedBy={invalid.includes(f.key)?fieldId+'-'+f.key:undefined}/>
          {invalid.includes(f.key)&&<p id={fieldId+'-'+f.key} data-wavec-field-error>{copy.invalid}</p>}
        </div>)}
      </fieldset>
      <button className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={busy || (isPublic&&!publicReady)} type="submit">{t('submit')}</button>
    </form>}
    <div data-wavec-form-header className="flex flex-wrap items-center gap-2">
      <h2 className="font-bold">{copy.history}</h2>
      <button className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={busy||loadingReceipts} type="button" onClick={()=>void refresh()}>{t('refresh')}</button>
    </div>
    {readIssue&&<p data-wavec-callout data-tone="warning" role="alert">{readIssue}</p>}
    {!rows.length && <p>{loadingReceipts?t('loading'):receipts===null?t('unknown'):t('empty')}</p>}
    {rows.length>0&&<ul data-wavec-receipt-list className="space-y-2">
      {rows.map(r=><li key={r.id} data-wavec-receipt className="break-words">
        <div data-wavec-receipt-meta>
          <strong>{copy.receipt}</strong>
          <span className="wavec-status" data-state={r.status}>{receiptText(r.status,locale)}</span>
        </div>
        <dl className="space-y-2">
          <div><dt>{t('record')}</dt><dd>{r.id}</dd></div>
          {r.version!==undefined&&<div><dt>{t('version')}</dt><dd>{r.version}</dd></div>}
          {r.createdAt&&<div><dt>{t('start')}</dt><dd><time dateTime={r.createdAt}>{r.createdAt}</time></dd></div>}
          {r.updatedAt&&<div><dt>{t('date')}</dt><dd><time dateTime={r.updatedAt}>{r.updatedAt}</time></dd></div>}
        </dl>
        {contract.id==='agency.settlements.exports'&&<button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={busy} onClick={()=>void download(r)}>{t('download')}</button>}
        {(contract.id==='agency.onboarding.kyb'||contract.id==='agency.onboarding.bank')&&<button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={busy} onClick={()=>void dispatch(r)}>{t('dispatch')}</button>}
      </li>)}
    </ul>}
    <p role="status" aria-live="polite" data-wavec-callout={status?true:undefined} data-tone={tone} className="break-words">{status}</p>
  </section>;
}
