import {useEffect, useRef, useState, type KeyboardEvent} from 'react';
import {type ShellProps, Unavailable, useLocalRequest, FieldInput} from './ScopedDataTableShell';
import {hasE2eBinding, readPlans, writeLocal, issuePreventionGrant, verifyWaveCMfa, formatWaveCPaise, maskWaveCRefForDisplay, waveCDecisionEvidence, type LocalPlan} from '../../domain/waveCBindingsClient';
import {formFailure, formCopy} from './wavecFormCopy';
import {BATCH3_QUEUE_FIELDS} from '../../navigation/waveC/batch3Contracts';
import {BATCH2_QUEUE_FIELDS} from '../../navigation/waveC/batch2Contracts';
import {fieldSchema, paiseSchema, safeTextSchema, statusSchema, dateSchema, refSchema, type CellValue, type WaveCLocale} from '../../navigation/waveC/contracts';

type Decision = 'APPROVED' | 'REJECTED';
type Review = {kind:'paise'|'count'|'digest'|'status'; options?:readonly string[]; min?:number; max?:number};

// Wave C's shared dictionaries are outside the polish lane. Keep queue-only labels together.
const queueCopy = {
 en:{maker:'Maker',checker:'Independent checker',source:'Source at submission',requested:'Requested value',review:'Review queue',pending:'PENDING',approved:'APPROVED',rejected:'REJECTED',submitted:'Proposal recorded',awaiting:'Awaiting decision',audit:'Decision SHA-256',mfaPolicy:'MFA · step-up grant ≤300s',mfaUnknown:'Session freshness unknown; checked by server',mfaChecking:'Checking with server…',mfaGranted:'Grant issued · recording decision…',invalid:'Check the reference, reason and requested value.',applies:'Approval applies the change only after server policy and version checks.',mixed:'A canonical worker appeal may change after server policy and version checks; other decisions may record only a local review.',you:'You submitted this request.',mfaVerified:'MFA verified',mfaNotRecorded:'MFA not recorded',writePending:'Recording request…'},
 te:{maker:'ప్రతిపాదకుడు',checker:'స్వతంత్ర సమీక్షకుడు',source:'సమర్పించినప్పటి విలువ',requested:'కోరిన విలువ',review:'సమీక్షల వరుస',pending:'నిర్ణయం పెండింగ్‌లో ఉంది',approved:'ఆమోదించబడింది',rejected:'తిరస్కరించబడింది',submitted:'ప్రతిపాదన నమోదైంది',awaiting:'నిర్ణయం కోసం వేచి ఉంది',audit:'నిర్ణయ SHA-256',mfaPolicy:'MFA · గ్రాంట్ ≤300s',mfaUnknown:'సెషన్ తాజాదనం తెలియదు; సర్వర్ తనిఖీ చేస్తుంది',mfaChecking:'సర్వర్ తనిఖీ చేస్తోంది…',mfaGranted:'గ్రాంట్ జారీ అయింది · నిర్ణయం నమోదు అవుతోంది…',invalid:'సూచిక, కారణం మరియు కోరిన విలువను తనిఖీ చేయండి.',applies:'సర్వర్ విధానం మరియు వెర్షన్ తనిఖీల తర్వాత మాత్రమే ఆమోదం మార్పును వర్తింపజేస్తుంది.',mixed:'సర్వర్ విధానం, వెర్షన్ తనిఖీల తర్వాత కార్మికుడి అసలు అప్పీల్ మారవచ్చు; ఇతర నిర్ణయాలు స్థానిక సమీక్షను మాత్రమే నమోదు చేయవచ్చు.',you:'ఈ అభ్యర్థనను మీరు సమర్పించారు.',mfaVerified:'MFA ధృవీకరించబడింది',mfaNotRecorded:'MFA నమోదు కాలేదు',writePending:'అభ్యర్థన నమోదు అవుతోంది…'},
 hi:{maker:'प्रस्तावक',checker:'स्वतंत्र समीक्षक',source:'प्रस्तुति के समय का मान',requested:'अनुरोधित मान',review:'समीक्षा कतार',pending:'निर्णय लंबित',approved:'स्वीकृत',rejected:'अस्वीकृत',submitted:'प्रस्ताव दर्ज',awaiting:'निर्णय की प्रतीक्षा',audit:'निर्णय SHA-256',mfaPolicy:'MFA · ग्रांट ≤300s',mfaUnknown:'सत्र की नवीनता अज्ञात; सर्वर जाँच करेगा',mfaChecking:'सर्वर जाँच रहा है…',mfaGranted:'ग्रांट जारी · निर्णय दर्ज हो रहा है…',invalid:'संदर्भ, कारण और अनुरोधित मान जाँचें।',applies:'स्वीकृति सर्वर नीति और संस्करण जाँच के बाद ही परिवर्तन लागू करती है।',mixed:'सर्वर नीति और संस्करण जाँच के बाद कर्मचारी की मूल अपील बदल सकती है; अन्य निर्णय केवल स्थानीय समीक्षा दर्ज कर सकते हैं।',you:'आपने यह अनुरोध प्रस्तुत किया है।',mfaVerified:'MFA सत्यापित',mfaNotRecorded:'MFA दर्ज नहीं हुआ',writePending:'अनुरोध दर्ज हो रहा है…'},
 ta:{maker:'முன்மொழிபவர்',checker:'சுயாதீன மதிப்பாய்வாளர்',source:'சமர்ப்பித்தபோதைய மதிப்பு',requested:'கோரிய மதிப்பு',review:'மதிப்பாய்வு வரிசை',pending:'முடிவு நிலுவையில்',approved:'அங்கீகரிக்கப்பட்டது',rejected:'நிராகரிக்கப்பட்டது',submitted:'முன்மொழிவு பதிவானது',awaiting:'முடிவுக்காக காத்திருக்கிறது',audit:'முடிவு SHA-256',mfaPolicy:'MFA · அனுமதி ≤300s',mfaUnknown:'அமர்வின் புதுப்பிப்பு தெரியவில்லை; சேவையகம் சரிபார்க்கும்',mfaChecking:'சேவையகம் சரிபார்க்கிறது…',mfaGranted:'அனுமதி வழங்கப்பட்டது · முடிவு பதிவாகிறது…',invalid:'குறிப்பு, காரணம் மற்றும் கோரிய மதிப்பைச் சரிபார்க்கவும்.',applies:'சேவையகக் கொள்கை மற்றும் பதிப்புச் சரிபார்ப்புக்குப் பின்னரே ஒப்புதல் மாற்றத்தைப் பயன்படுத்தும்.',mixed:'சேவையகக் கொள்கை மற்றும் பதிப்புச் சரிபார்ப்புக்குப் பிறகு தொழிலாளரின் அசல் மேல்முறையீடு மாறலாம்; பிற முடிவுகள் உள்ளூர் மதிப்பாய்வை மட்டுமே பதிவு செய்யலாம்.',you:'இந்தக் கோரிக்கையை நீங்கள் சமர்ப்பித்தீர்கள்.',mfaVerified:'MFA சரிபார்க்கப்பட்டது',mfaNotRecorded:'MFA பதிவு செய்யப்படவில்லை',writePending:'கோரிக்கை பதிவாகிறது…'},
 kn:{maker:'ಪ್ರಸ್ತಾಪಕ',checker:'ಸ್ವತಂತ್ರ ಪರಿಶೀಲಕ',source:'ಸಲ್ಲಿಸಿದಾಗಿನ ಮೌಲ್ಯ',requested:'ಕೋರಿದ ಮೌಲ್ಯ',review:'ಪರಿಶೀಲನಾ ಸರತಿ',pending:'ನಿರ್ಧಾರ ಬಾಕಿ',approved:'ಅನುಮೋದಿಸಲಾಗಿದೆ',rejected:'ತಿರಸ್ಕರಿಸಲಾಗಿದೆ',submitted:'ಪ್ರಸ್ತಾವನೆ ದಾಖಲಾಗಿದೆ',awaiting:'ನಿರ್ಧಾರಕ್ಕಾಗಿ ಕಾಯುತ್ತಿದೆ',audit:'ನಿರ್ಧಾರ SHA-256',mfaPolicy:'MFA · ಅನುಮತಿ ≤300s',mfaUnknown:'ಸೆಷನ್ ತಾಜಾತನ ತಿಳಿದಿಲ್ಲ; ಸರ್ವರ್ ಪರಿಶೀಲಿಸುತ್ತದೆ',mfaChecking:'ಸರ್ವರ್ ಪರಿಶೀಲಿಸುತ್ತಿದೆ…',mfaGranted:'ಅನುಮತಿ ನೀಡಲಾಗಿದೆ · ನಿರ್ಧಾರ ದಾಖಲಾಗುತ್ತಿದೆ…',invalid:'ಉಲ್ಲೇಖ, ಕಾರಣ ಮತ್ತು ಕೋರಿದ ಮೌಲ್ಯವನ್ನು ಪರಿಶೀಲಿಸಿ.',applies:'ಸರ್ವರ್ ನೀತಿ ಮತ್ತು ಆವೃತ್ತಿ ಪರಿಶೀಲನೆಗಳ ನಂತರವೇ ಅನುಮೋದನೆ ಬದಲಾವಣೆಯನ್ನು ಅನ್ವಯಿಸುತ್ತದೆ.',mixed:'ಸರ್ವರ್ ನೀತಿ ಮತ್ತು ಆವೃತ್ತಿ ಪರಿಶೀಲನೆಗಳ ನಂತರ ಕಾರ್ಮಿಕರ ಮೂಲ ಮೇಲ್ಮನವಿ ಬದಲಾಗಬಹುದು; ಇತರ ನಿರ್ಧಾರಗಳು ಸ್ಥಳೀಯ ಪರಿಶೀಲನೆಯನ್ನು ಮಾತ್ರ ದಾಖಲಿಸಬಹುದು.',you:'ನೀವು ಈ ವಿನಂತಿಯನ್ನು ಸಲ್ಲಿಸಿದ್ದೀರಿ.',mfaVerified:'MFA ದೃಢೀಕರಿಸಲಾಗಿದೆ',mfaNotRecorded:'MFA ದಾಖಲಾಗಿಲ್ಲ',writePending:'ವಿನಂತಿ ದಾಖಲಾಗುತ್ತಿದೆ…'},
} as const;

function statusLabel(status:string, locale:WaveCLocale, t:ShellProps['t']) {
 const labels=queueCopy[locale];
 return status==='PENDING'?labels.pending:status==='APPROVED'?labels.approved:status==='REJECTED'?labels.rejected:t('unknown');
}
function evidenceValue(value:string|null|undefined, kind:Review['kind'], contractId:string, locale:WaveCLocale, t:ShellProps['t']) {
 if(value==null) return t('unknown');
 // The prior string is not typed as paise by the current response validator. Parse it
 // defensively before formatting, never round via Number, and fail closed on malformed data.
 if(kind==='paise') return paiseSchema.safeParse(value).success?formatWaveCPaise(value,locale):t('unknown');
 if((kind==='digest'||contractId==='admin.compliance.certifications')&&/^[0-9a-f]{64}$/.test(value)) return <code>{value}</code>;
 if(statusSchema.safeParse(value).success||dateSchema.safeParse(value).success||/^(0|[1-9][0-9]{0,5})$/.test(value)) return value;
 return t('unknown');
}
function Evidence({plan,review,contractId,t,locale}:{plan:LocalPlan;review:Review;contractId:string;t:ShellProps['t'];locale:WaveCLocale}) {
 const copy=queueCopy[locale];
 const proposed=review.kind==='paise'?plan.amount_paise:plan.requestedValue;
 return <dl className="wavec-evidence">
  <div><dt>{copy.source}</dt><dd>{evidenceValue(plan.priorValue,review.kind,contractId,locale,t)}</dd></div>
  <div><dt>{review.kind==='digest'?t('shaDigest'):copy.requested}</dt><dd>{evidenceValue(proposed,review.kind,contractId,locale,t)}</dd></div>
 </dl>;
}
function decisionTime(iso:string,locale:WaveCLocale) {
 return new Intl.DateTimeFormat(locale+'-IN',{dateStyle:'medium',...(iso.includes('T')?{timeStyle:'short'}:{}),timeZone:'Asia/Kolkata'}).format(new Date(iso))+(iso.includes('T')?' IST':'');
}
/**
 * Real decision evidence from the strict bindings parser: the decision's intent
 * digest (masked chip, honest UNKNOWN when the backend row has none), the
 * server-issued decision timestamp, and the MFA state proven by the grant row.
 * Nothing is invented client-side; pending rows render no evidence at all.
 */
function DecisionEvidence({plan,t,locale}:{plan:LocalPlan;t:ShellProps['t'];locale:WaveCLocale}) {
 const copy=queueCopy[locale];
 const e=waveCDecisionEvidence(plan);
 return <div data-wavec-audit-chip="" data-wavec-decision-evidence="">
  <span>{copy.audit}: {e.digestDisplay?<code>{e.digestDisplay}</code>:t('unknown')}</span>
  {e.decidedAtUtc&&<span>{t('date')}: <time dateTime={e.decidedAtUtc}>{decisionTime(e.decidedAtUtc,locale)}</time></span>}
  <span className="wavec-status" data-state={e.mfaVerified===true?'APPROVED':'UNKNOWN'}>{e.mfaVerified===true?copy.mfaVerified:copy.mfaNotRecorded}</span>
 </div>;
}
function trapTab(e:KeyboardEvent<HTMLDialogElement>) {
 if(e.key!=='Tab')return;
 const dialog=e.currentTarget;
 const nodes=Array.from(dialog.querySelectorAll<HTMLElement>('input, button, select, textarea, a[href], [tabindex]'))
  .filter(node=>node.tabIndex>=0&&!node.matches(':disabled')&&node.getClientRects().length>0);
 const first=nodes[0],last=nodes[nodes.length-1],active=document.activeElement;
 if(!first) {e.preventDefault();dialog.querySelector<HTMLElement>('[data-modal-heading]')?.focus();return;}
 if((e.shiftKey&&(active===first||!nodes.includes(active as HTMLElement)))||
    (!e.shiftKey&&(active===last||!nodes.includes(active as HTMLElement)))){
  e.preventDefault();(e.shiftKey?last:first).focus();
 }
}
export function DualControlQueueShell(props:ShellProps) {
 // Navigation to another queue must not retain proposal/OTP/receipt or a stale action target.
 return <Queue key={props.contract.id} {...props}/>;
}
function Queue({contract,t,locale}:ShellProps) {
 const copy=queueCopy[locale];
 const review:Review|undefined=Object.hasOwn(BATCH3_QUEUE_FIELDS,contract.id)?BATCH3_QUEUE_FIELDS[contract.id]:BATCH2_QUEUE_FIELDS[contract.id];
 const [plans,setPlans]=useState<LocalPlan[]>([]);
 const [status,setStatus]=useState(t('loading'));
 const [notice,setNotice]=useState('');
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [ref,setRef]=useState('');
 const [description,setDescription]=useState('');
 const [value,setValue]=useState<CellValue>('');
 const [selected,setSelected]=useState<LocalPlan|null>(null);
 const [decision,setDecision]=useState<Decision>('APPROVED');
 const [reason,setReason]=useState('');
 const [phrase,setPhrase]=useState('');
 const [mfaCode,setMfaCode]=useState('');
 const [modalError,setModalError]=useState('');
 const [modalConflict,setModalConflict]=useState(false);
 const [mfaState,setMfaState]=useState<'unknown'|'checking'|'granted'>('unknown');
 const dlg=useRef<HTMLDialogElement>(null);
 const trigger=useRef<HTMLButtonElement|null>(null);
 const heading=useRef<HTMLHeadingElement>(null);
 const busyRef=useRef(false);
 const loadingRef=useRef(true);
 const loadSerial=useRef(0);
 const req=useLocalRequest();
 const locked=busy||loading;
 const applies=contract.id==='buyer.approvals.headcount-edits'||contract.id==='admin.tenants.rollouts';

 const load=async()=>{
  const serial=++loadSerial.current;
  loadingRef.current=true;setLoading(true);setStatus(t('loading'));
  try{
   const r=await readPlans(contract,req.context());
   if(serial!==loadSerial.current)return;
   if(r.ok){setPlans(r.data);setStatus(r.data.length?'':t('empty'));}
   else if(r.kind!=='STALE_SESSION'){setPlans([]);setStatus(r.status===401||r.status===403?formFailure(r,locale,t):formCopy(locale).readIssue+' '+t('retry'));}
  }finally{if(serial===loadSerial.current){loadingRef.current=false;setLoading(false);}}
 };
 useEffect(()=>{if(hasE2eBinding(contract))void load();},[contract]);
 useEffect(()=>{
  if(!selected||dlg.current?.open)return;
  dlg.current?.showModal();
  dlg.current?.querySelector<HTMLInputElement>('input')?.focus();
 },[selected]);
 useEffect(()=>{if(busy&&dlg.current?.open)dlg.current.querySelector<HTMLElement>('[data-modal-heading]')?.focus();},[busy]);
 if(!hasE2eBinding(contract))return <Unavailable t={t}/>;

 const begin=()=>{if(busyRef.current||loadingRef.current)return false;busyRef.current=true;setBusy(true);return true;};
 const finish=()=>{busyRef.current=false;setBusy(false);};
 const open=(p:LocalPlan,d:Decision,button:HTMLButtonElement)=>{
  if(busyRef.current||loadingRef.current||p.makerIsCurrentUser||p.status!=='PENDING')return;
  trigger.current=button;setDecision(d);setReason('');setPhrase('');setMfaCode('');setMfaState('unknown');setModalError('');setModalConflict(false);setSelected(p);
 };
 return <section className="wavec-surface space-y-4">
  <div className="wavec-independent">
   <div data-wavec-dual-strip="">
    <strong>{copy.maker}</strong><span aria-hidden="true">≠</span><strong>{copy.checker}</strong>
   </div>
   <p>{t('independent')}</p>
  </div>
  {review&&<p>{applies?copy.applies:contract.id==='agency.disputes.appeals'?copy.mixed:t('localReview')}</p>}
  <form className="wavec-form space-y-3" aria-busy={busy} onSubmit={async e=>{
   e.preventDefault();if(!begin())return;setNotice('');
   const validValue=!review||(review.options?review.options.includes(String(value)):fieldSchema(review.kind).safeParse(value).success)&&
    (review.kind!=='count'||(typeof value==='number'&&value>=(review.min??1)&&value<=(review.max??1000)))&&
    (review.kind!=='paise'||value!=='0');
   try{
    if(!refSchema.safeParse(ref).success||!safeTextSchema.safeParse(description).success||description.trim().length<3||!validValue){setNotice(copy.invalid);return;}
    const body=review?{targetRef:ref,reason:description,value}:{disputeRef:ref,description};
    const r=await writeLocal(contract,req.context(body),'POST',body);
     if(r.ok){req.reset();setRef('');setDescription('');setValue('');setNotice(t('record')+': '+(maskWaveCRefForDisplay(r.data.id)??r.data.id));await load();}
    else if(r.kind!=='STALE_SESSION')setNotice(formFailure(r,locale,t));
   }finally{finish();}
  }}>
   <h2 className="font-bold">{t('review')}</h2>
   <fieldset disabled={busy} className="space-y-3">
    <label>{t('record')}<input required className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" value={ref} onChange={e=>setRef(e.target.value)}/></label>
    <label>{t('reason')}<input required minLength={3} maxLength={240} className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" value={description} onChange={e=>setDescription(e.target.value)}/></label>
    {review&&<FieldInput field={{key:'value',kind:review.kind,label:review.kind==='paise'?'amountPaise':review.kind==='digest'?'shaDigest':'value',mobile:'detail'}} options={review.options} value={value} onChange={setValue} t={t}/>}
    <button className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={locked}>{t('submit')}</button>
   </fieldset>
  </form>
  <div data-wavec-queue-head="" className="flex flex-wrap items-center gap-2">
   <h2 ref={heading} tabIndex={-1} className="font-bold">{copy.review}</h2>
   <button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={locked} onClick={()=>{if(busyRef.current||loadingRef.current)return;setNotice('');void load();}}>{t('refresh')}</button>
  </div>
  <div role="status" aria-live="polite" className="break-words">
   {status&&<p>{status}</p>}{notice&&<p>{notice}</p>}
  </div>
  {plans.map(p=><article className="wavec-card space-y-3" key={p.id} data-wavec-self={p.makerIsCurrentUser||undefined}>
   <div data-wavec-queue-head="">
    <div><p>{t('record')}</p><h3 className="font-bold break-words">{p.disputeRef}</h3></div>
    <div data-wavec-queue-meta="" className="flex flex-wrap gap-2">
     <span className="wavec-status" data-state={p.status}>{statusLabel(p.status,locale,t)}</span>
     <span className="wavec-status" data-state="NEUTRAL">{t('version')} {p.version}</span>
    </div>
   </div>
   {review&&<Evidence plan={p} review={review} contractId={contract.id} locale={locale} t={t}/>}
   <ol data-wavec-timeline="">
    <li><strong>{copy.submitted}</strong><p>{p.description}</p>{p.makerIsCurrentUser&&<p>{copy.you}</p>}</li>
    <li><strong>{p.status==='PENDING'?copy.awaiting:statusLabel(p.status,locale,t)}</strong>{p.reason&&<p>{t('reason')}: {p.reason}</p>}</li>
   </ol>
   {/* The batch2 queue GET projects the decision's intent digest, decidedAt and MFA grant
       timestamps from the server row (see waveCBatch2Api.queuePaging R7). Evidence below renders
       only what the backend proved; absent fields stay honestly UNKNOWN. The requested-value
       digest shown above is never equated with this decision evidence. */}
   {p.status!=='PENDING'&&<DecisionEvidence plan={p} t={t} locale={locale}/>}
   {contract.id==='admin.approvals.payout-releases'&&p.status==='APPROVED'&&<button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={locked} onClick={async()=>{
    if(!begin())return;setNotice('');
    try{
     const r=await writeLocal(contract,req.context({dispatch:p.id}),'POST',{},undefined,'/'+p.id+'/dispatch');
     if(r.ok){req.reset();setNotice(t('record')+': '+r.data.status);await load();}
     else if(r.kind!=='STALE_SESSION')setNotice(formFailure(r,locale,t));
    }finally{finish();}
   }}>{t('dispatch')}</button>}
   {p.makerIsCurrentUser?<p>{t('independent')}</p>:p.status==='PENDING'&&<div className="flex flex-wrap gap-2">
    <button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={e=>open(p,'APPROVED',e.currentTarget)} disabled={locked}>{t('approve')}</button>
    <button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={e=>open(p,'REJECTED',e.currentTarget)} disabled={locked}>{t('reject')}</button>
   </div>}
  </article>)}
  <dialog ref={dlg} aria-label={t('confirm')} className="wavec-dialog p-4" onKeyDown={trapTab}
   onCancel={e=>{if(busyRef.current)e.preventDefault();}}
   onClose={()=>{const button=trigger.current;trigger.current=null;setSelected(null);setReason('');setPhrase('');setMfaCode('');setMfaState('unknown');setModalError('');setModalConflict(false);if(button?.isConnected&&!button.disabled)button.focus();else heading.current?.focus();}}>
   {selected&&<form className="wavec-form space-y-3" aria-busy={busy} onSubmit={async e=>{
    e.preventDefault();if(modalConflict||phrase!==decision||!selected||!begin())return;
    if(!safeTextSchema.safeParse(reason).success||reason.trim().length<3){setModalError(copy.invalid);finish();return;}
    const payload={version:selected.version,decision,reason};
    const suffix='/'+selected.id+'/decide';
    const code=mfaCode;setMfaCode('');setModalError('');setMfaState('checking');
    try{
     if(code){const verified=await verifyWaveCMfa(req.context(),code);if(!verified.ok){setModalError(formFailure(verified,locale,t)+' '+t('mfaFreshHint'));return;}}
     const grant=await issuePreventionGrant(contract,req.context(),selected.id,payload);
     if(!grant.ok){setModalError(formFailure(grant,locale,t)+' '+t('mfaFreshHint'));return;}
     setMfaState('granted');
     const r=await writeLocal(contract,req.context({payload,suffix}),'POST',payload,selected.version,suffix,grant.data);
     if(r.ok){
      req.reset();setNotice(t('record')+': '+statusLabel(r.data.status,locale,t));trigger.current=null;
      await load();dlg.current?.close();
     }else if(r.kind!=='STALE_SESSION'){setModalConflict(r.status===409);setModalError(formFailure(r,locale,t));}
    }finally{setMfaState('unknown');finish();}
   }}>
    <header data-wavec-dialog-head="" className="space-y-2">
     <h2 className="font-bold" tabIndex={-1} data-modal-heading>{t('confirm')}</h2>
     <p>{statusLabel(selected.status,locale,t)} → {statusLabel(decision,locale,t)}</p>
     <p className="break-words">{selected.description}</p>
     <p>{t('version')} {selected.version}</p>
    </header>
    {review&&<Evidence plan={selected} review={review} contractId={contract.id} t={t} locale={locale}/>}
    <fieldset disabled={busy} className="space-y-3">
     <label>{t('reason')}<input required minLength={3} maxLength={240} className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" value={reason} onChange={e=>setReason(e.target.value)}/></label>
     <label>{t('phrase')}: <code>{decision}</code><input required className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" value={phrase} onChange={e=>setPhrase(e.target.value)} autoComplete="off" spellCheck={false}/></label>
     <div><span className="wavec-status" data-state={mfaState==='granted'?'APPROVED':'NEUTRAL'}>{copy.mfaPolicy}</span>
      <p role="status" aria-live="polite">{mfaState==='granted'?copy.mfaGranted:mfaState==='checking'?copy.mfaChecking:copy.mfaUnknown}</p></div>
     <label>{t('mfaCode')}<input type="password" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} className="ao-focus min-h-11 min-w-11 border rounded px-2 w-full" value={mfaCode} onChange={e=>setMfaCode(e.target.value)}/></label>
     <p>{t('mfaFreshHint')}</p>
    </fieldset>
    {modalError&&<p role="alert" className="break-words">{modalError}</p>}
    {busy&&<p role="status">{copy.writePending}</p>}
    <div data-wavec-modal-actions="" className="flex flex-wrap gap-2">
     <button className="ao-focus min-h-11 min-w-11 border rounded px-3" type="button" disabled={busy} onClick={()=>{if(!busyRef.current)dlg.current?.close();}}>{t('cancel')}</button>
     {modalConflict&&<button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={busy} onClick={()=>{trigger.current=null;dlg.current?.close();void load();}}>{t('refresh')}</button>}
     <button className="ao-focus min-h-11 min-w-11 border rounded px-3" disabled={busy||modalConflict||phrase!==decision}>{t('confirm')}</button>
    </div>
   </form>}
  </dialog>
 </section>;
}
