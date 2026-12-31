import type { LocalCopy } from '../../navigation/waveC/contracts';
export function ContentPolicyPageShell({copy, t}: {copy: LocalCopy; t: (key: string) => string}) {
  return <article className="wavec-surface space-y-3"><p role="status">{t('draft')}</p>{copy.paragraphs?.map((p,i) => <p key={i} className="break-words">{p}</p>)}</article>;
}
