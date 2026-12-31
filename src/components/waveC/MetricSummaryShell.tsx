import {useEffect,useState} from 'react';
import {type ShellProps,Unavailable,useLocalRequest,failureText} from './ScopedDataTableShell';
import {hasE2eBinding,readMetric,formatWaveCPaise,type LocalMetric} from '../../domain/waveCBindingsClient';
export function MetricSummaryShell({contract,t,locale}:ShellProps) {
 const [data,setData]=useState<LocalMetric|null>(null);const [status,setStatus]=useState('');const req=useLocalRequest();
 const load=async()=>{setData(null);setStatus(t('loading'));const r=await readMetric(contract,req.context());if(r.ok){setData(r.data);setStatus('');}else if(r.kind!=='STALE_SESSION')setStatus(failureText(r,t));};
 useEffect(()=>{if(hasE2eBinding(contract))void load();},[contract]);
 const bandLabel=(band:LocalMetric['band'])=>band==='AVAILABLE'?t('available'):band==='UNKNOWN'||band==='SUPPRESSED'?t('unknown')+' ('+band+')':band==='INR_LT_10K'?'< '+formatWaveCPaise('1000000',locale):band==='INR_10K_100K'?formatWaveCPaise('1000000',locale)+' – '+formatWaveCPaise('10000000',locale):band==='INR_100K_1M'?formatWaveCPaise('10000000',locale)+' – '+formatWaveCPaise('100000000',locale):band==='INR_GE_1M'?'≥ '+formatWaveCPaise('100000000',locale):band;
 if(!hasE2eBinding(contract))return <Unavailable t={t}/>;
 return <section className="wavec-surface space-y-3"><button className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={()=>void load()}>{t('refresh')}</button><p role="status" aria-live="polite">{status}</p>{data&&<dl className="wavec-metric">{data.buckets?.length?data.buckets.map(b=><div key={b.label} className="space-y-2"><dt>{b.label}</dt><dd className="text-2xl font-bold">{bandLabel(b.band)}</dd></div>):<><dt>{t('band')}</dt><dd className="text-2xl font-bold">{bandLabel(data.band)}</dd></>}<dt>{t('date')}</dt><dd>{data.asOf}</dd></dl>}</section>;
}
