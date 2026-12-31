import React from 'react';
import { GM25_PANELS } from '../../navigation/gm25Registry';
import { resolveGm25Entry } from '../../navigation/gm25Catalog';
import { useI18n } from '../../i18n';
import type { ClientSessionUser } from '../../domain/productApiClient';
import { Button, SurfaceCard } from '../../ui';

interface Props {
  destinationId: string;
  authToken: string | null;
  authUser: ClientSessionUser;
  onBack: () => void;
}

const unavailableMessage = {
  en: 'Integration pending. Live data and actions are not available for this destination.',
  te: 'అనుసంధానం పెండింగ్‌లో ఉంది. ఈ గమ్యస్థానానికి ప్రత్యక్ష డేటా మరియు చర్యలు అందుబాటులో లేవు.',
  hi: 'एकीकरण लंबित है। इस गंतव्य के लिए लाइव डेटा और कार्य उपलब्ध नहीं हैं।',
};

/** No anonymous or cross-role access. Adapters lacking matching backend contracts
 * remain fail-closed with no synthetic rows, HTTP status, timestamps or commits. */
export default function Gm25AuthenticatedRoute({ destinationId, authToken, authUser, onBack }: Props) {
  const { lang } = useI18n();
  const entry = resolveGm25Entry(destinationId);
  if (!entry || entry.surface === 'PUBLIC' || entry.surface !== authUser.role || !authToken) {
    return <SurfaceCard padding="md"><p role="alert">Access unavailable.</p><Button onClick={onBack} variant="secondary">Back</Button></SurfaceCard>;
  }
  const Panel = GM25_PANELS[entry.id];
  // Compliance and Payments panels own the fetch + validated response contract.
  // Other modules currently have presentation-only contracts, not a safe data
  // adapter. Their view may be inspected while all commits remain unavailable.
  const props = entry.group === 'compliance' || entry.group === 'payments'
    ? { authToken, authUser }
    : entry.group === 'offline'
      ? { httpError: { status: 0, code: 'INTEGRATION_PENDING', message: unavailableMessage[lang] } }
      : { lang, loadState: 'error' as const, errorMessage: unavailableMessage[lang] };
  // The lazy registry is discriminated by group; each group shares the supplied
  // props and its remaining panel-specific inputs are optional.
  const DestinationPanel = Panel as React.ComponentType<typeof props>;
  return (
    <div className="space-y-3" data-testid="gm25-authenticated-route" data-manifest-destination={entry.id}>
      <Button onClick={onBack} variant="secondary">{lang === 'te' ? 'వెనుకకు' : lang === 'hi' ? 'वापस' : 'Back'}</Button>
      <p role="status" className="text-sm text-[var(--ao-ink-soft)]">
        {entry.group === 'compliance' || entry.group === 'payments'
          ? (lang === 'te' ? 'ఇంటిగ్రేషన్ ధృవీకరణ పెండింగ్‌లో ఉంది.' : lang === 'hi' ? 'एकीकरण का सत्यापन लंबित है।' : 'Integration verification pending.')
          : unavailableMessage[lang]}
      </p>
      <DestinationPanel {...props} />
    </div>
  );
}
