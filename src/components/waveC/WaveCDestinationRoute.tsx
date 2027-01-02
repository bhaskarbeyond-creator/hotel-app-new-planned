import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import './wavec-executive.css';
import {loadWaveCFormCopy, formCopy} from './wavecFormCopy';
import type { AppSurface } from '../../navigation/types';
import { getWaveCContract, loadWaveCDictionary, WAVE_C_REGISTRY } from '../../navigation/waveC/registry';
import { WAVE_C_LOCALES, type WaveCLocale, type WaveCDictionary } from '../../navigation/waveC/contracts';
import { ContentPolicyPageShell } from './ContentPolicyPageShell';
import { ScopedDataTableShell } from './ScopedDataTableShell';
import { SecureIntakeFormShell } from './SecureIntakeFormShell';
import { DualControlQueueShell } from './DualControlQueueShell';
import { MetricSummaryShell } from './MetricSummaryShell';
import { PreferenceControlShell } from './PreferenceControlShell';
import { createWaveCDraftBridge, type WaveCDraftBridge, type WaveCDraftRestore } from './waveCDraftBridge';
import { waveCLocaleDrafts, type WaveCRestoreDraftResult, type WaveCPreservedDraftSnapshot } from '../../domain/waveCLocaleDraftPreserver';
import { useI18n } from '../../i18n';
const names = {en:'English',te:'తెలుగు',hi:'हिन्दी',ta:'தமிழ்',kn:'ಕನ್ನಡ'} as const;
const loadingCopy = {en:'Loading language content…',te:'భాషా కంటెంట్ లోడ్ అవుతోంది…',hi:'भाषा सामग्री लोड हो रही है…',ta:'மொழி உள்ளடக்கம் தரவிறக்கமாகிறது…',kn:'ಭಾಷೆಯ ವಿಷಯ ಲೋಡ್ ಆಗುತ್ತಿದೆ…'} as const;
/** Authenticated principal scoping for in-memory locale-draft preservation (never persisted). */
export interface WaveCDraftPrincipal {tenantId:string;userId:string;role:string}
export default function WaveCDestinationRoute({navKey,surface,onBack,onNavigate,sessionsPanel,draftPrincipal}: {navKey:string;surface:AppSurface;onBack:()=>void;onNavigate?:(path:string)=>void;sessionsPanel?:ReactNode;draftPrincipal?:WaveCDraftPrincipal}) {
  const {locale:preferredLocale,pendingLocale}=useI18n();
  const [locale,setLocale]=useState<WaveCLocale>(pendingLocale??preferredLocale);
  const [dictionary,setDictionary]=useState<WaveCDictionary|null>(null);
  const [failed,setFailed]=useState(false);
  const id=navKey.startsWith('wave-c:')?navKey.slice(7):'';
  const contract=getWaveCContract(id);
  // Draft bridge: the currently mounted stateful form shell registers itself here so the route can
  // snapshot dirty edits synchronously during a locale switch (before the shell unmounts).
  const draftBridgeRef=useRef<WaveCDraftBridge|null>(null);
  if(!draftBridgeRef.current)draftBridgeRef.current=createWaveCDraftBridge();
  const draftBridge=draftBridgeRef.current;
  const draftCapable=Boolean(draftPrincipal&&(contract?.shell==='preference'||contract?.shell==='intake'));
  useEffect(()=>{let active=true;setDictionary(null);setFailed(false);Promise.all([loadWaveCDictionary(locale),loadWaveCFormCopy(locale)]).then(([d])=>{if(active)setDictionary(d);},()=>{if(active)setFailed(true);});return()=>{active=false;};},[locale]);
  // Preserve unsaved edits for this contract before the locale-driven shell remount drops them.
  // Storage is the server-mirrored in-memory preserver: PII/secret keys+values stripped fail-closed,
  // optimistic version, TTL <= 30m, cleared on submit success / logout / tenant change. Nothing is
  // written to disk and no snapshot outlives its session.
  const saveDraftForLocaleSwitch=(fromLocale:WaveCLocale)=>{
    if(!draftPrincipal||!draftCapable)return;
    const handle=draftBridge.current();
    if(!handle||!handle.isDirty())return;
    const fields=handle.exportFields();
    if(Object.keys(fields).length===0)return;
    waveCLocaleDrafts.saveDraft({tenantId:draftPrincipal.tenantId,userId:draftPrincipal.userId,role:draftPrincipal.role,routeId:id,formId:contract!.shell,locale:fromLocale,dirty:true,nowUtc:new Date().toISOString(),fields});
  };
  // Snapshot lookup for the freshly mounted shell (same strict contract; integrity-checked, TTL-aware).
  const draftRestore=useMemo<WaveCDraftRestore|null>(()=>{
    if(!draftPrincipal||!draftCapable||!dictionary||!contract)return null;
    const r:WaveCRestoreDraftResult=waveCLocaleDrafts.restoreDraft({tenantId:draftPrincipal.tenantId,userId:draftPrincipal.userId,role:draftPrincipal.role,routeId:id,formId:contract.shell,targetLocale:locale,nowUtc:new Date().toISOString()});
    const snap:WaveCPreservedDraftSnapshot|undefined=r.snapshot;
    if(!r.found||!snap||Object.keys(snap.fields).length===0)return null;
    return {fields:{...snap.fields},savedInLocale:snap.savedInLocale};
  },[dictionary,locale,id,draftPrincipal,draftCapable,contract]);
  const clearDraft=useCallback(()=>{
    if(!draftPrincipal||!contract)return;
    waveCLocaleDrafts.clearDraft({tenantId:draftPrincipal.tenantId,userId:draftPrincipal.userId,role:draftPrincipal.role,routeId:id,formId:contract.shell});
  },[draftPrincipal,id,contract]);
  if (!dictionary) return <div role="status" aria-live="polite" aria-busy={!failed||undefined} lang={locale} className="wavec-root wavec-surface">{failed ? ({en:'Language content unavailable. Return and try again.',te:'భాషా కంటెంట్ అందుబాటులో లేదు. తిరిగి ప్రయత్నించండి.',hi:'भाषा सामग्री उपलब्ध नहीं है। वापस जाकर पुनः प्रयास करें।',ta:'மொழி உள்ளடக்கம் கிடைக்கவில்லை. திரும்பிச் சென்று மீண்டும் முயலவும்.',kn:'ಭಾಷೆಯ ವಿಷಯ ಲಭ್ಯವಿಲ್ಲ. ಹಿಂದಿರುಗಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.'}[locale]) : loadingCopy[locale]}{failed&&<button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={onBack}>{names[locale]} · ←</button>}</div>;
  const t=(key:string)=>{const entry=dictionary['ui.'+key];if(!entry)throw new Error('Missing Wave C translation');return entry.title;};
  if ((!contract || contract.surface!==surface) && !(id==='public'&&surface==='PUBLIC'&&onNavigate)) return <p role="status" lang={locale} className="wavec-root wavec-surface">{t('unavailable')}</p>;
  const copy=dictionary[id];
  const props=contract?{contract,t,locale}:null;
  const draftExtras=draftCapable?{draftBridge,draftRestore,onDraftCommitted:clearDraft}:{};
  return <main lang={locale} className="wavec-root p-4 space-y-4 mx-auto">
    <nav aria-label={t('preview')} className="wavec-toolbar flex flex-wrap items-center gap-2"><button className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={onBack}>{t('back')}</button><label>{t('language')} <select className="ao-focus min-h-11 min-w-11 border rounded px-2" value={locale} onChange={e=>{const next=e.target.value as WaveCLocale;if (next !== locale) {saveDraftForLocaleSwitch(locale);setDictionary(null);setLocale(next);}}}>{WAVE_C_LOCALES.map(l=><option lang={l} key={l} value={l}>{names[l]}</option>)}</select></label></nav>
    {props&&copy?<><header className="wavec-header"><h1 className="text-2xl font-bold break-words">{copy.title}</h1><p>{copy.description}</p><p role="status" className="wavec-unverified">{t('unverified')}</p>{contract!.surface==='WORKER'&&<p data-wavec-trust-badge className="wavec-status">{formCopy(locale).trustBadge}</p>}</header>
      {sessionsPanel??(contract!.shell==='content'?<ContentPolicyPageShell copy={copy} t={t}/>:contract!.shell==='table'?<ScopedDataTableShell key={id+locale} {...props}/>:contract!.shell==='queue'?<DualControlQueueShell key={id+locale} {...props}/>:contract!.shell==='intake'?<SecureIntakeFormShell key={id+locale} {...props} {...draftExtras}/>:contract!.shell==='metric'?<MetricSummaryShell key={id+locale} {...props}/>:<PreferenceControlShell key={id+locale} {...props} {...draftExtras}/>)}
    </>:<><header className="wavec-header"><h1>{t('preview')}</h1><p className="wavec-unverified">{t('unverified')}</p></header><ul data-wavec-policy-index="">{WAVE_C_REGISTRY.filter(c=>c.surface==='PUBLIC').map(c=><li key={c.id}><a className="ao-focus min-h-11 min-w-11 inline-flex items-center" href={'/wave-c/'+c.id} onClick={e=>{if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();onNavigate?.('/wave-c/'+c.id);}}>{dictionary[c.id].title}</a></li>)}</ul></>}
  </main>;
}
