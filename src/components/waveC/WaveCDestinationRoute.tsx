import { useEffect, useState, type ReactNode } from 'react';
import './wavec-executive.css';
import {loadWaveCFormCopy} from './wavecFormCopy';
import type { AppSurface } from '../../navigation/types';
import { getWaveCContract, loadWaveCDictionary, WAVE_C_REGISTRY } from '../../navigation/waveC/registry';
import { WAVE_C_LOCALES, type WaveCLocale, type WaveCDictionary } from '../../navigation/waveC/contracts';
import { ContentPolicyPageShell } from './ContentPolicyPageShell';
import { ScopedDataTableShell } from './ScopedDataTableShell';
import { SecureIntakeFormShell } from './SecureIntakeFormShell';
import { DualControlQueueShell } from './DualControlQueueShell';
import { MetricSummaryShell } from './MetricSummaryShell';
import { PreferenceControlShell } from './PreferenceControlShell';
import { useI18n } from '../../i18n';
const names = {en:'English',te:'తెలుగు',hi:'हिन्दी',ta:'தமிழ்',kn:'ಕನ್ನಡ'} as const;
export default function WaveCDestinationRoute({navKey,surface,onBack,onNavigate,sessionsPanel}: {navKey:string;surface:AppSurface;onBack:()=>void;onNavigate?:(path:string)=>void;sessionsPanel?:ReactNode}) {
  const {lang}=useI18n();
  const [locale,setLocale]=useState<WaveCLocale>(lang);
  const [dictionary,setDictionary]=useState<WaveCDictionary|null>(null);
  const [failed,setFailed]=useState(false);
  const id=navKey.startsWith('wave-c:')?navKey.slice(7):'';
  const contract=getWaveCContract(id);
  useEffect(()=>{let active=true;setDictionary(null);setFailed(false);Promise.all([loadWaveCDictionary(locale),loadWaveCFormCopy(locale)]).then(([d])=>{if(active)setDictionary(d);},()=>{if(active)setFailed(true);});return()=>{active=false;};},[locale]);
  if (!dictionary) return <div role="status" aria-live="polite" className="wavec-root wavec-surface">{failed ? ({en:'Language content unavailable. Return and try again.',te:'భాషా కంటెంట్ అందుబాటులో లేదు. తిరిగి ప్రయత్నించండి.',hi:'भाषा सामग्री उपलब्ध नहीं है। वापस जाकर पुनः प्रयास करें।',ta:'மொழி உள்ளடக்கம் கிடைக்கவில்லை. திரும்பிச் சென்று மீண்டும் முயலவும்.',kn:'ಭಾಷೆಯ ವಿಷಯ ಲಭ್ಯವಿಲ್ಲ. ಹಿಂದಿರುಗಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.'}[locale]) : '…'}{failed&&<button type="button" className="ao-focus border rounded px-2" onClick={onBack}>{names[locale]} · ←</button>}</div>;
  const t=(key:string)=>{const entry=dictionary['ui.'+key];if(!entry)throw new Error('Missing Wave C translation');return entry.title;};
  if ((!contract || contract.surface!==surface) && !(id==='public'&&surface==='PUBLIC'&&onNavigate)) return <p role="status" className="wavec-root wavec-surface">{t('unavailable')}</p>;
  const copy=dictionary[id];
  const props=contract?{contract,t,locale}:null;
  return <main lang={locale} className="wavec-root p-4 space-y-4 mx-auto">
    <nav aria-label={t('preview')} className="wavec-toolbar flex flex-wrap items-center gap-2"><button className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={onBack}>{t('back')}</button><label>{t('language')} <select className="ao-focus min-h-11 min-w-11 border rounded px-2" value={locale} onChange={e=>{if (e.target.value !== locale) {setDictionary(null);setLocale(e.target.value as WaveCLocale);}}}>{WAVE_C_LOCALES.map(l=><option lang={l} key={l} value={l}>{names[l]}</option>)}</select></label></nav>
    {props&&copy?<><header className="wavec-header"><h1 className="text-2xl font-bold break-words">{copy.title}</h1><p>{copy.description}</p><p role="status" className="wavec-unverified">{t('unverified')}</p></header>
      {sessionsPanel??(contract!.shell==='content'?<ContentPolicyPageShell copy={copy} t={t}/>:contract!.shell==='table'?<ScopedDataTableShell key={id+locale} {...props}/>:contract!.shell==='queue'?<DualControlQueueShell key={id+locale} {...props}/>:contract!.shell==='intake'?<SecureIntakeFormShell key={id+locale} {...props}/>:contract!.shell==='metric'?<MetricSummaryShell key={id+locale} {...props}/>:<PreferenceControlShell key={id+locale} {...props}/>)}
    </>:<><header className="wavec-header"><h1>{t('preview')}</h1><p className="wavec-unverified">{t('unverified')}</p></header><ul data-wavec-policy-index="">{WAVE_C_REGISTRY.filter(c=>c.surface==='PUBLIC').map(c=><li key={c.id}><a className="ao-focus min-h-11 min-w-11 inline-flex items-center" href={'/wave-c/'+c.id} onClick={e=>{if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();onNavigate?.('/wave-c/'+c.id);}}>{dictionary[c.id].title}</a></li>)}</ul></>}
  </main>;
}
