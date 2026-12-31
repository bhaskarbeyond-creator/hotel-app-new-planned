import { useEffect, useRef, useState } from 'react';
import { createSessionGenRef, generateCsprngIdempotencyKey, type Gm25ApiFailure } from '../../domain/gm25/gm25HttpCore';
import { getClientCsrfToken } from '../../domain/productApiClient';
import { formatWaveCPaise, hasReadBinding, readWaveC,writeLocal } from '../../domain/waveCBindingsClient';
import { BATCH3_TABLE_INPUTS,BATCH3_OPTIONS } from '../../navigation/waveC/batch3Contracts';
import { BATCH2_TABLE_INPUTS,BATCH2_OPTIONS } from '../../navigation/waveC/batch2Contracts';
import {fieldSchema} from '../../navigation/waveC/contracts';
import type { DataPage, Row, WaveCContract, WaveCLocale, FieldContract, CellValue } from '../../navigation/waveC/contracts';
export interface ShellProps {contract: WaveCContract; t: (key: string) => string; locale: WaveCLocale}
export function Unavailable({t}: Pick<ShellProps,'t'>) { return <div role="status" aria-live="polite" className="space-y-2"><strong>{t('unavailable')} (503)</strong><p>{t('blocked')}</p></div>; }
export function ScopedDataTableShell({contract,t,locale}: ShellProps) {
  const [page,setPage] = useState<DataPage|null>(null);
  const [status,setStatus] = useState('loading');
  const [detail,setDetail] = useState<Row|null>(null);
  const inputFields=BATCH2_TABLE_INPUTS[contract.id]??BATCH3_TABLE_INPUTS[contract.id];const [input,setInput]=useState<Record<string,CellValue>>({});const [editing,setEditing]=useState<Row|null>(null);const [saving,setSaving]=useState(false);const [writeStatus,setWriteStatus]=useState('');const request=useLocalRequest();
  const dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(createSessionGenRef());
  const load = async (cursor?: string) => {
    generation.current.bump(); setStatus('loading'); setPage(null);
    const result = await readWaveC(contract, { sessionGenRef: generation.current, resolveCsrfToken: getClientCsrfToken },cursor);
    if (!result.ok && result.kind === 'STALE_SESSION') return;
    if (result.ok) {setPage(result.data);setStatus(result.data.items.length ? '' : 'empty');}
    else setStatus(result.status === 503 ? 'blocked' : result.kind === 'OFFLINE' ? 'offline' : result.status === 401 ? 'session' : 'error');
  };
  useEffect(() => {if (hasReadBinding(contract)) void load(); return () => {generation.current.bump();};},[contract]);
  const fields = contract.fields.filter(f => f.mobile !== 'hidden');
  const cell = (row: Row, f: FieldContract) => {const v=row[f.key]; return v===null||v===undefined?t('unknown'):f.kind==='paise'?formatWaveCPaise(String(v),locale):typeof v==='boolean'?t(v?'yes':'no'):String(v);};
  const dispatch=async(row:Row,suffix:string)=>{setSaving(true);try{const r=await writeLocal(contract,request.context({id:row.recordRef,suffix,version:row.version}),'POST',{},suffix==='release'?row.version as number:undefined,'/'+String(row.recordRef)+'/'+suffix);dialog.current?.close();if(r.ok){request.reset();await load();setWriteStatus(r.data.status);}else setWriteStatus(failureText(r,t));}finally{setSaving(false);}};
  const draft=contract.id==='buyer.bookings.drafts';const desktopFields=inputFields?fields.filter(f=>f.mobile==='primary'||f.key==='headcount'||f.key==='version'):fields;
  const startEdit=(row:Row)=>{setEditing(row);setInput(Object.fromEntries(inputFields.map(f=>[f.key,row[f.key]??''])));dialog.current?.close();};
  const submitDraft=async(row:Row)=>{if(saving)return;setSaving(true);try{const suffix='/'+String(row.recordRef)+'/submit';const r=await writeLocal(contract,request.context({suffix,version:row.version}),'POST',{},row.version as number,suffix);if(r.ok){request.reset();dialog.current?.close();setEditing(null);setInput({});await load();setWriteStatus(r.data.id+' · '+r.data.status);}else setWriteStatus(failureText(r,t));}finally{setSaving(false);}};
  if (!hasReadBinding(contract)) return <Unavailable t={t}/>;
  return <section className="wavec-surface space-y-3">
    <p role="status" aria-live="polite">{status && t(status)}</p>
    <button className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={()=>void load()}>{t('refresh')}</button>
    {inputFields&&<form className="wavec-form space-y-3" onSubmit={async e=>{e.preventDefault();if(saving)return;if(inputFields.some(f=>!fieldSchema(f.kind).safeParse(input[f.key]).success)){setWriteStatus(t('error')+' (422)');return;}setSaving(true);const suffix=editing?'/'+String(editing.recordRef):'';const cas=contract.id==='buyer.venues.multi-property'?(page?.items[0]?.version as number??0):editing?.version as number|undefined;try{const r=await writeLocal(contract,request.context({input,suffix,version:cas}),editing?'PATCH':'POST',input,cas,suffix);if(r.ok){request.reset();setInput({});setEditing(null);setWriteStatus(r.data.id+' · '+r.data.status);await load();}else setWriteStatus(failureText(r,t));}finally{setSaving(false);}}}>{inputFields.map(f=><FieldInput key={f.key} field={f} options={BATCH2_OPTIONS[f.key]??BATCH3_OPTIONS[f.key]} value={input[f.key]} onChange={v=>setInput(old=>({...old,[f.key]:v}))} t={t}/>)}<button className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving}>{t('save')}</button>{editing&&<button className="ao-focus min-h-11 min-w-11 border rounded px-3" type="button" onClick={()=>{setEditing(null);setInput({});}}>{t('cancel')}</button>}</form>}
    <p role="status" aria-live="polite" className="break-words">{writeStatus}</p>
    {page && <>
      <div className="wavec-table hidden sm:block"><table className="w-full text-left"><caption className="sr-only">{t('details')}</caption><thead><tr>{desktopFields.map(f=><th scope="col" key={f.key} className="p-2 break-words">{t(f.label)}</th>)}{inputFields&&<th scope="col">{t('details')}</th>}</tr></thead><tbody>{page.items.map((row,i)=><tr key={i}>{desktopFields.map(f=><td key={f.key} className="p-2 break-words">{cell(row,f)}</td>)}{inputFields&&<td><button className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={()=>{setDetail(row);dialog.current?.showModal();}}>{t('details')}</button></td>}</tr>)}</tbody></table></div>
      <div className="sm:hidden space-y-3">{page.items.map((row,i)=><article key={i} className="border rounded p-3 space-y-2">{fields.filter(f=>f.mobile==='primary').map(f=><p className="break-words" key={f.key}><strong>{t(f.label)}: </strong>{cell(row,f)}</p>)}<button className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={()=>{setDetail(row);dialog.current?.showModal();}}>{t('details')}</button></article>)}</div>
      {page.nextCursor && <button className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={()=>void load(page.nextCursor!)}>{t('next')}</button>}
    </>}
    <dialog ref={dialog} aria-label={t('details')} className="wavec-dialog p-4 rounded bg-[var(--ao-surface)] text-[var(--ao-ink)]" onClose={()=>setDetail(null)}><div className="space-y-2">{detail&&fields.map(f=><p key={f.key} className="break-words"><strong>{t(f.label)}: </strong>{cell(detail,f)}</p>)}{draft&&detail&&detail.drafts_status==='DRAFT'&&<><button className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={()=>startEdit(detail)}>{t('editDraft')}</button><button className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving} onClick={()=>void submitDraft(detail)}>{t('submitDraft')}</button></>}{detail&&contract.id==='admin.finance.payout-batches'&&<button className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving} onClick={()=>void dispatch(detail,'dispatch')}>{t('dispatch')}</button>}{detail&&contract.id==='agency.settlements.holds'&&<button className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving} onClick={()=>void dispatch(detail,detail.holds_status==='HOLD_REQUESTED'?'release':'dispatch')}>{t(detail.holds_status==='HOLD_REQUESTED'?'requestRelease':'dispatch')}</button>}<button autoFocus className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={()=>dialog.current?.close()}>{t('close')}</button></div></dialog>
  </section>;
}

export const actionClass='ao-focus min-h-11 min-w-11 border rounded px-3';

export function useLocalRequest() {
 const generation=useRef(createSessionGenRef());
 const attempt=useRef<{fingerprint:string,key:string}|null>(null);
 useEffect(()=>()=>{generation.current.bump();},[]);
 const context=(payload?:unknown)=>{
   generation.current.bump();
   if(payload!==undefined){const fingerprint=JSON.stringify(payload);if(attempt.current?.fingerprint!==fingerprint)attempt.current={fingerprint,key:generateCsprngIdempotencyKey()};}
   return {sessionGenRef:generation.current,resolveCsrfToken:getClientCsrfToken,...(payload!==undefined&&attempt.current?{idempotencyKey:attempt.current.key}:{})};
 };
 return {context,reset:()=>{attempt.current=null;}};
}
export function failureText(r:Gm25ApiFailure,t:ShellProps['t']) {return (r.status===503?t('blocked'):r.kind==='OFFLINE'?t('offline'):r.status===401?t('session'):t('error'))+' ('+r.status+' '+r.code+')';}
export function FieldInput({field,value,onChange,t,options}:{field:FieldContract;value:CellValue|undefined;onChange:(v:CellValue)=>void;t:ShellProps['t'];options?:readonly string[]}) {
 return <label className="space-y-2"><span>{t(field.label)}</span>{field.kind==='csv'?<textarea className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" required maxLength={12000} placeholder="AB-01AF,STEWARD,1" value={String(value??'')} onChange={e=>onChange(e.target.value)}/>:field.kind==='boolean'?<input className="min-h-11 min-w-11" type="checkbox" checked={value===true} onChange={e=>onChange(e.target.checked)}/>:options?<select className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" required value={String(value??'')} onChange={e=>onChange(e.target.value)}><option value="">{t('unknown')}</option>{options.map(o=><option value={o} key={o}>{o}</option>)}</select>:<input className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" type={field.key==='inviteCode'?'password':field.kind==='date'?'date':'text'} required maxLength={field.kind==='ref'?36:240} value={String(value??'')} onChange={e=>onChange(field.kind==='count'?parseInt(e.target.value,10):e.target.value)}/>}</label>;
}
