import type { LocalCopy } from '../../navigation/waveC/contracts';

export function ContentPolicyPageShell({copy,t}:{copy:LocalCopy;t:(key:string)=>string}) {
  return <article className="wavec-surface space-y-3" data-wavec-editorial>
    <header data-wavec-policy-strip>
      {/* Trust means an honest review state, never an invented certification. */}
      <p role="status" className="wavec-status" data-state="DRAFT">{t('draft')}</p>
    </header>
    <div data-wavec-editorial-body className="space-y-3">
      {copy.paragraphs?.map((p,i)=><p key={i} className="break-words">{p}</p>)}
    </div>
  </article>;
}
