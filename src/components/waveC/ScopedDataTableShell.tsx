import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { createSessionGenRef, generateCsprngIdempotencyKey, type Gm25ApiFailure } from '../../domain/gm25/gm25HttpCore';
import { getClientCsrfToken } from '../../domain/productApiClient';
import { formatWaveCPaise, hasReadBinding, maskWaveCRefForDisplay, readWaveC, waveCPath, writeLocal } from '../../domain/waveCBindingsClient';
import { BATCH3_TABLE_INPUTS, BATCH3_OPTIONS } from '../../navigation/waveC/batch3Contracts';
import { BATCH2_TABLE_INPUTS, BATCH2_OPTIONS } from '../../navigation/waveC/batch2Contracts';
import { fieldSchema, refSchema } from '../../navigation/waveC/contracts';
import { formCopy, formFailure, receiptText } from './wavecFormCopy';
import type { DataPage, Row, WaveCContract, WaveCLocale, FieldContract, CellValue } from '../../navigation/waveC/contracts';

export interface ShellProps { contract: WaveCContract; t: (key: string) => string; locale: WaveCLocale }
export function Unavailable({t}: Pick<ShellProps,'t'>) {
  return <div role="status" data-wavec-empty-state className="space-y-2"><strong>{t('unavailable')}</strong><p>{t('blocked')}</p></div>;
}

function trapSheetFocus(e: KeyboardEvent<HTMLDialogElement>) {
  if (e.key !== 'Tab') return;
  const available = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]'));
  const first = available[0], last = available[available.length - 1];
  if (!first || !last) {
    e.preventDefault();
    e.currentTarget.querySelector<HTMLElement>('[data-sheet-heading]')?.focus();
  } else if (e.shiftKey && (document.activeElement === first || !available.includes(document.activeElement as HTMLElement))) {
    e.preventDefault(); last.focus();
  } else if (!e.shiftKey && (document.activeElement === last || !available.includes(document.activeElement as HTMLElement))) {
    e.preventDefault(); first.focus();
  }
}

export function ScopedDataTableShell({contract,t,locale}: ShellProps) {
  const [page,setPage] = useState<DataPage|null>(null);
  const [status,setStatus] = useState('loading');
  const [readIssue,setReadIssue] = useState('');
  const copy = formCopy(locale);
  const [detail,setDetail] = useState<Row|null>(null);
  const inputFields = BATCH2_TABLE_INPUTS[contract.id] ?? BATCH3_TABLE_INPUTS[contract.id] ?? (contract.id === 'buyer.analytics.exports' ? [
    {key:'fromDate',kind:'date',label:'start',mobile:'detail'},
    {key:'toDate',kind:'date',label:'end',mobile:'detail'},
  ] as const : undefined);
  const [input,setInput] = useState<Record<string,CellValue>>({});
  const [invalid,setInvalid] = useState<string[]>([]);
  const [editing,setEditing] = useState<Row|null>(null);
  const [saving,setSaving] = useState(false);
  const [writeStatus,setWriteStatus] = useState('');
  const [writeError,setWriteError] = useState(false);
  const request = useLocalRequest();
  const fieldId = useId();
  const dialogId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement|null>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const busyRef = useRef(false);
  const activeRef = useRef(true);
  const pendingFocus = useRef(false);
  const editingFocus = useRef(false);
  const downloadAbort = useRef<AbortController|null>(null);
  const generation = useRef(createSessionGenRef());
  const load = async (cursor?: string) => {
    generation.current.bump(); setStatus('loading'); setReadIssue(''); setPage(null);
    const result = await readWaveC(contract, { sessionGenRef: generation.current, resolveCsrfToken: getClientCsrfToken },cursor);
    if (!result.ok && result.kind === 'STALE_SESSION') return;
    if (result.ok) { setPage(result.data); setStatus(result.data.items.length ? '' : 'empty'); }
    else { setStatus(''); setReadIssue(copy.readIssue+' '+formFailure(result,locale,t)); }
  };
  useEffect(() => {
    activeRef.current = true;
    if (hasReadBinding(contract)) void load();
    return () => { generation.current.bump(); activeRef.current = false; downloadAbort.current?.abort(); };
  },[contract]);
  useEffect(() => {
    if (detail && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
      heading.current?.focus();
    }
  },[detail]);
  const begin = () => {
    if (busyRef.current) return false;
    busyRef.current = true;
    if (dialog.current?.open) heading.current?.focus();
    setSaving(true); setWriteStatus(''); setWriteError(false);
    return true;
  };
  const finish = () => { busyRef.current = false; setSaving(false); };
  const fail = (failure: number|Gm25ApiFailure) => {
    setWriteError(true);
    if (typeof failure!=='number') { setWriteStatus(formFailure(failure,locale,t)); return; }
    setWriteStatus(failure===401?t('session'):failure===403?copy.forbidden:failure===503?copy.unavailable:failure===409?copy.conflict:failure===422?copy.serverValidation:copy.uncertain);
  };
  const fields = contract.fields.filter(f => f.mobile !== 'hidden');
  const cardFields = fields.filter(f => f.mobile === 'primary' || f.kind === 'paise');
  const desktopFields = inputFields ? fields.filter(f=>f.mobile==='primary'||f.kind==='paise'||f.key==='headcount'||f.key==='version') : fields;
  const fieldLabel = (f: FieldContract) => t(f.kind === 'paise' && f.label === 'amountPaise' ? 'amount' : f.label);
  const cell = (row: Row, f: FieldContract) => {
    const v = row[f.key];
    if (v===null||v===undefined) return <span data-wavec-row-value>{t('unknown')}</span>;
    if (f.kind==='paise') return <span data-wavec-row-value data-wavec-kpi>{formatWaveCPaise(String(v),locale)}</span>;
    if (f.kind==='status' && f.label==='status') return <span className="wavec-status" data-state={String(v)}>{receiptText(String(v),locale)}</span>;
    if (f.kind==='date') return <time data-wavec-row-value dateTime={String(v)}>{new Intl.DateTimeFormat(locale+'-IN',{dateStyle:'medium',...(String(v).includes('T')?{timeStyle:'short'}:{}),timeZone:'Asia/Kolkata'}).format(new Date(String(v)))}{String(v).includes('T')?' IST':''}</time>;
    // Opaque references (UUIDs/hashes) stay exact for tooling and lookups, but render muted-mono
    // so a raw technical identifier never dominates the row hierarchy.
    if (f.kind==='ref'||f.key==='recordRef') return <span data-wavec-row-value data-wavec-uuid-muted>{String(v)}</span>;
    return <span data-wavec-row-value>{typeof v==='boolean'?t(v?'yes':'no'):f.kind==='count'?new Intl.NumberFormat(locale+'-IN').format(Number(v)):String(v)}</span>;
  };
  const rowFields = (row:Row, visible:readonly FieldContract[]) => <dl data-wavec-row-fields>{visible.map(f=><div data-wavec-row-field key={f.key}><dt>{fieldLabel(f)}</dt><dd>{cell(row,f)}</dd></div>)}</dl>;
  const openDetail = (row:Row, button:HTMLButtonElement) => { trigger.current = button; setDetail(row); };
  const closeSheet = () => dialog.current?.close();
  const restoreFocus = () => {
    pendingFocus.current = false;
    const opener = trigger.current; trigger.current = null;
    if (editingFocus.current) {
      editingFocus.current = false;
      form.current?.querySelector<HTMLElement>('input,select,textarea')?.focus();
    } else if (opener?.isConnected && !opener.disabled) opener.focus();
    else refreshButton.current?.focus();
  };
  useEffect(()=>{ if (!saving && pendingFocus.current && !dialog.current?.open) restoreFocus(); },[saving]);
  const onClose = () => {
    setDetail(null);
    if (busyRef.current || saving) pendingFocus.current = true;
    else restoreFocus();
  };
  const rowAction = async (row:Row, suffix:string, version?:number) => {
    if (!begin()) return;
    try {
      const result=await writeLocal(contract,request.context({id:row.recordRef,suffix,version}),'POST',{},version,'/'+String(row.recordRef)+'/'+suffix);
      if (!result.ok && result.kind === 'STALE_SESSION') return;
      closeSheet();
      if (result.ok) {
        request.reset();
        if (suffix==='submit' && editing?.recordRef===row.recordRef) { setEditing(null); setInput({}); setInvalid([]); }
        await load(); setWriteStatus((maskWaveCRefForDisplay(result.data.id)??result.data.id)+' · '+receiptText(result.data.status,locale));
      } else fail(result);
    } finally { finish(); }
  };
  const draft = contract.id === 'buyer.bookings.drafts';
  const canDownload = contract.id === 'buyer.invoices.gst-downloads' || contract.id === 'buyer.analytics.exports';
  const download = async (row:Row) => {
    if (!canDownload || !refSchema.safeParse(row.recordRef).success || !begin()) return;
    const controller = new AbortController(); downloadAbort.current = controller;
    try {
      // This binding delivers a server-generated CSV attachment, not JSON.
      // Cookie-only same-origin GET, no untrusted URL or filename, no client-generated records.
      const response = await fetch(waveCPath(contract)+'/'+encodeURIComponent(String(row.recordRef))+'/download', {credentials:'same-origin', cache:'no-store', redirect:'error', signal:controller.signal, headers:{Accept:'text/csv'}});
      if (!response.ok) { closeSheet(); fail(response.status); return; }
      const filename = /^attachment;\s*filename="([A-Za-z0-9._-]{5,64}\.csv)"$/i.exec(response.headers.get('Content-Disposition')??'')?.[1];
      if (!filename || !/^text\/csv(?:;|$)/i.test(response.headers.get('Content-Type')??'') || Number(response.headers.get('Content-Length')) > 1024*1024) { closeSheet(); fail(422); return; }
      const blob = await response.blob();
      if (!activeRef.current || controller.signal.aborted) return;
      if (blob.size > 1024*1024) {closeSheet(); fail(422); return;}
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href=href; link.download=filename;
      link.click(); setTimeout(()=>URL.revokeObjectURL(href),1000);
      closeSheet();
      if (contract.id === 'buyer.invoices.gst-downloads') await load();
    } catch { if (!controller.signal.aborted && activeRef.current) { closeSheet(); fail(0); } }
    finally { if (activeRef.current) finish(); }
  };
  const startEdit = (row:Row) => {
    if (!inputFields || saving) return;
    setEditing(row); setInvalid([]); setInput(Object.fromEntries(inputFields.map(f=>[f.key,row[f.key]??''])));
    editingFocus.current = true; closeSheet();
  };
  const propertyVersion = contract.id==='buyer.venues.multi-property' ? page?.items[0]?.version : undefined;
  const unknownPropertyVersion = contract.id==='buyer.venues.multi-property' && typeof propertyVersion!=='number';
  const submit = async (e:FormEvent<HTMLFormElement>) => {
    e.preventDefault(); if (!inputFields || saving || unknownPropertyVersion) return;
    const errors=inputFields.filter(f=>!fieldSchema(f.kind).safeParse(input[f.key]).success).map(f=>f.key);
    if (contract.id==='buyer.analytics.exports' && typeof input.fromDate==='string' && typeof input.toDate==='string' && (input.toDate<input.fromDate || Date.parse(input.toDate)-Date.parse(input.fromDate)>92*86400000)) errors.push('toDate');
    if (errors.length) { setInvalid(errors); setWriteError(true); setWriteStatus(copy.validation); form.current?.querySelector<HTMLElement>('[data-wavec-field="'+errors[0]+'"] input, [data-wavec-field="'+errors[0]+'"] select')?.focus(); return; }
    if (!begin()) return;
    const suffix=editing?'/'+String(editing.recordRef):'';
    const cas=typeof propertyVersion==='number'?propertyVersion:editing?.version as number|undefined;
    try {
      const result=await writeLocal(contract,request.context({input,suffix,version:cas}),editing?'PATCH':'POST',input,cas,suffix);
      if (result.ok) { request.reset(); setInput({}); setEditing(null); setInvalid([]); setWriteStatus((maskWaveCRefForDisplay(result.data.id)??result.data.id)+' · '+receiptText(result.data.status,locale)); await load(); }
      else if (result.kind!=='STALE_SESSION') fail(result);
    } finally { finish(); }
  };
  if (!hasReadBinding(contract)) return <Unavailable t={t}/>;
  const detailsButton = (row:Row) => <button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving} aria-haspopup="dialog" onClick={e=>openDetail(row,e.currentTarget)}>{t('details')}</button>;
  const visibleCardFields = cardFields.length ? cardFields : fields.slice(0,2);
  return <section className="wavec-surface space-y-3">
    <div data-wavec-section-toolbar className="flex flex-wrap items-center gap-2">
      <p role="status" aria-live="polite" data-wavec-empty-state={status==='empty'?true:undefined}>{readIssue||(status&&t(status))}</p>
      <button ref={refreshButton} type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving} onClick={()=>void load()}>{t('refresh')}</button>
    </div>
    {inputFields && <form ref={form} className="wavec-form space-y-3" noValidate onSubmit={submit}>
      {inputFields.map(f=><div key={f.key} data-wavec-field={f.key}>
        <FieldInput field={f} options={BATCH2_OPTIONS[f.key]??BATCH3_OPTIONS[f.key]} value={input[f.key]} onChange={v=>{setInput(old=>({...old,[f.key]:v}));setInvalid(old=>old.filter(k=>k!==f.key));}} t={t} disabled={saving} invalid={invalid.includes(f.key)} describedBy={invalid.includes(f.key)?fieldId+f.key:undefined}/>
        {invalid.includes(f.key)&&<p id={fieldId+f.key} data-wavec-field-error>{copy.invalid}</p>}
      </div>)}
      <div data-wavec-row-actions className="flex flex-wrap gap-2"><button className="ao-focus min-h-11 min-w-11 border rounded px-3" type="submit" disabled={saving||unknownPropertyVersion}>{t('save')}</button>{editing&&<button className="ao-focus min-h-11 min-w-11 border rounded px-3" type="button" onClick={()=>{setEditing(null);setInput({});setInvalid([]);}} disabled={saving}>{t('cancel')}</button>}</div>
    </form>}
    <p role="status" aria-live="polite" className="break-words" data-wavec-write-error={writeError||undefined}>{writeStatus}</p>
    {page && page.items.length>0 && <>
      <div className="wavec-table hidden sm:block"><table className="w-full text-left"><caption className="sr-only">{t('details')}</caption>
        <thead><tr>{desktopFields.map(f=><th scope="col" key={f.key} className="p-2 break-words">{fieldLabel(f)}</th>)}<th scope="col" className="p-2">{t('details')}</th></tr></thead>
        <tbody>{page.items.map((row,i)=><tr key={String(row.recordRef??'')+':'+i} data-artifact-ref={canDownload&&refSchema.safeParse(row.recordRef).success?String(row.recordRef):undefined}>{desktopFields.map(f=><td key={f.key} className="p-2 break-words">{cell(row,f)}</td>)}<td>{detailsButton(row)}</td></tr>)}</tbody>
      </table></div>
      <div data-wavec-rows-mobile className="sm:hidden space-y-3">{page.items.map((row,i)=><article key={String(row.recordRef??'')+':'+i} data-wavec-row-card data-artifact-ref={canDownload&&refSchema.safeParse(row.recordRef).success?String(row.recordRef):undefined}>
        {rowFields(row,visibleCardFields)}<div data-wavec-row-actions>{detailsButton(row)}</div>
      </article>)}</div>
      {page.nextCursor && <button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving} onClick={()=>void load(page.nextCursor!)}>{t('next')}</button>}
    </>}
    <dialog ref={dialog} aria-labelledby={dialogId} aria-busy={saving||undefined} data-wavec-row-sheet className="wavec-dialog p-4 rounded bg-[var(--ao-surface)] text-[var(--ao-ink)]" onClose={onClose} onCancel={e=>{if (busyRef.current) e.preventDefault();}} onKeyDown={trapSheetFocus}>
      <header data-wavec-sheet-header><h2 id={dialogId} tabIndex={-1} data-sheet-heading ref={heading}>{t('details')}</h2></header>
      {detail&&rowFields(detail,fields)}
      <div data-wavec-sheet-actions className="flex flex-wrap gap-2">
        {draft&&detail&&detail.drafts_status==='DRAFT'&&<><button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={()=>startEdit(detail)} disabled={saving}>{t('editDraft')}</button><button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving} onClick={()=>void rowAction(detail,'submit',detail.version as number)}>{t('submitDraft')}</button></>}
        {detail&&contract.id==='admin.finance.payout-batches'&&<button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving} onClick={()=>void rowAction(detail,'dispatch')}>{t('dispatch')}</button>}
        {detail&&contract.id==='agency.settlements.holds'&&<button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving} onClick={()=>void rowAction(detail,detail.holds_status==='HOLD_REQUESTED'?'release':'dispatch',detail.holds_status==='HOLD_REQUESTED'?detail.version as number:undefined)}>{t(detail.holds_status==='HOLD_REQUESTED'?'requestRelease':'dispatch')}</button>}
        {detail&&canDownload&&<button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving} onClick={()=>void download(detail)}>{t('download')}</button>}
        <button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={saving} onClick={closeSheet}>{t('close')}</button>
      </div>
    </dialog>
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
export function FieldInput({field,value,onChange,t,options,invalid,describedBy,disabled}:{field:FieldContract;value:CellValue|undefined;onChange:(v:CellValue)=>void;t:ShellProps['t'];options?:readonly string[];invalid?:boolean;describedBy?:string;disabled?:boolean}) {
 return <label className="space-y-2"><span>{t(field.label)}</span>{field.kind==='csv'?<textarea disabled={disabled} aria-invalid={invalid||undefined} aria-describedby={describedBy} className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" required maxLength={12000} placeholder="AB-01AF,STEWARD,1" value={String(value??'')} onChange={e=>onChange(e.target.value)}/>:field.kind==='boolean'?<input disabled={disabled} aria-invalid={invalid||undefined} aria-describedby={describedBy} className="min-h-11 min-w-11" type="checkbox" checked={value===true} onChange={e=>onChange(e.target.checked)}/>:options?<select disabled={disabled} aria-invalid={invalid||undefined} aria-describedby={describedBy} className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" required value={String(value??'')} onChange={e=>onChange(e.target.value)}><option value="">{t('unknown')}</option>{options.map(o=><option value={o} key={o}>{o}</option>)}</select>:<input disabled={disabled} aria-invalid={invalid||undefined} aria-describedby={describedBy} className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" type={field.key==='inviteCode'?'password':field.kind==='date'?'date':'text'} required inputMode={field.kind==='count'||field.kind==='paise'?'numeric':undefined} maxLength={field.kind==='ref'?36:240} value={String(value??'')} onChange={e=>onChange(field.kind==='count'&&/^\d+$/.test(e.target.value)?Number(e.target.value):e.target.value)}/>}</label>;
}
