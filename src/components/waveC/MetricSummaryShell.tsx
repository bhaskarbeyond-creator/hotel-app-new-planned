import {useEffect,useState} from 'react';
import {type ShellProps,Unavailable,useLocalRequest} from './ScopedDataTableShell';
import {hasE2eBinding,readMetric,formatWaveCPaise,type LocalMetric} from '../../domain/waveCBindingsClient';
import {formCopy,formFailure} from './wavecFormCopy';

/** Only server-issued ranges are rendered. No inferred totals, percentages, targets or time series. */
export function MetricSummaryShell({contract,t,locale}:ShellProps) {
  const [data,setData] = useState<LocalMetric|null>(null);
  const [status,setStatus] = useState(t('loading'));
  const req = useLocalRequest();
  const copy = formCopy(locale);
  const load = async () => {
    setData(null); setStatus(t('loading'));
    const result=await readMetric(contract,req.context());
    if (result.ok) {setData(result.data);setStatus('');}
    else if (result.kind!=='STALE_SESSION') setStatus(formCopy(locale).readIssue+' '+formFailure(result,locale,t));
  };
  useEffect(()=>{if(hasE2eBinding(contract))void load();},[contract]);
  const bandLabel = (band:LocalMetric['band']) => {
    switch(band) {
      case 'AVAILABLE': return t('available');
      case 'UNKNOWN': return t('unknown');
      case 'SUPPRESSED': return t('unknown');
      case 'INR_LT_10K': return '< '+formatWaveCPaise('1000000',locale);
      case 'INR_10K_100K': return '≥ '+formatWaveCPaise('1000000',locale)+' · < '+formatWaveCPaise('10000000',locale);
      case 'INR_100K_1M': return '≥ '+formatWaveCPaise('10000000',locale)+' · < '+formatWaveCPaise('100000000',locale);
      case 'INR_GE_1M': return '≥ '+formatWaveCPaise('100000000',locale);
      default: return band;
    }
  };
  const bucketLabel = (label:string) => label==='UNDER_2H'?'< 2h':label==='BETWEEN_2_24H'?'2–24h':label==='OVER_24H'?'> 24h':label;
  if (!hasE2eBinding(contract)) return <Unavailable t={t}/>;
  const privacyApplies = contract.id!=='public.access.status';
  return <section className="wavec-surface space-y-3">
    <div data-wavec-section-toolbar className="flex flex-wrap items-center gap-2">
      {privacyApplies&&<span data-wavec-privacy-badge>{copy.privacyPolicy} · k ≥ 5</span>}
      <button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3" onClick={()=>void load()}>{t('refresh')}</button>
    </div>
    <p role="status" aria-live="polite">{status}</p>
    {data&&<>
      <dl className="wavec-metric">
        {(data.buckets?.length?data.buckets:[{label:t('band'),band:data.band}]).map((bucket,i)=><div data-wavec-metric-card data-band={bucket.band} key={i}>
          <dt>{bucketLabel(bucket.label)}</dt>
          <dd data-wavec-kpi className="text-2xl font-bold">{bandLabel(bucket.band)}</dd>
          {(bucket.band==='UNKNOWN'||bucket.band==='SUPPRESSED')&&<dd data-wavec-metric-band data-state={bucket.band}>{bucket.band==='SUPPRESSED'?copy.privacySuppressed:t('noMetrics')}</dd>}
        </div>)}
      </dl>
      <dl data-wavec-metric-context><dt>{t('date')}</dt><dd><time dateTime={data.asOf}>{new Intl.DateTimeFormat(locale+'-IN', {dateStyle:'medium',...(data.asOf.includes('T')?{timeStyle:'short'}:{}),timeZone:'Asia/Kolkata'}).format(new Date(data.asOf))}{data.asOf.includes('T')?' IST':''}</time></dd></dl>
    </>}
  </section>;
}
