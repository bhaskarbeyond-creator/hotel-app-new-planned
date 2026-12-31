import React, { useId, useMemo, useState } from 'react';
import { DoorOpen, RefreshCw, Send } from 'lucide-react';
import type { SupportedLang } from '../../../i18n';
import { Button, SurfaceCard } from '../../../ui';
import {
  DispatchStatusSection,
  containsRawPiiOrGps,
  getSharedDispatchCopy,
  resolveDispatchStatusKind,
  resolveEffectiveLang,
  sanitizeDispatchText,
  type DispatchPanelStateProps,
} from './dispatchShared';

export interface DispatchTransportBrief {
  readonly briefId: string;
  readonly shiftId: string;
  readonly propertyLabel: string;
  readonly cityCode: string;
  readonly hallName: string;
  readonly reportingTimeLabel: string;
  readonly serviceGateLabel: string;
  readonly transitHubCoarse: string;
  readonly uniformCode: string;
  readonly groomingNotes: string;
  readonly ackCount: number;
  readonly totalDispatchedCount: number;
  readonly publishedAtLabel?: string | null;
}

export interface AgencyDispatchTransportPanelProps extends DispatchPanelStateProps {
  briefs?: readonly DispatchTransportBrief[];
  onPublishBrief?: (briefId: string, updated: { serviceGateLabel: string; groomingNotes: string }) => void;
}

interface TransportCopy {
  heading: string;
  subtitle: string;
  emptyTitle: string;
  emptyDesc: string;
  cityFilterLabel: string;
  allCitiesLabel: string;
  reportingTimeLabel: string;
  gateLabel: string;
  transitLabel: string;
  uniformLabel: string;
  ackLabel: string;
  gateInputLabel: string;
  notesInputLabel: string;
  publishLabel: string;
  piiBlockedNotice: string;
}

const TRANSPORT_COPY: Readonly<Record<SupportedLang, TransportCopy>> = {
  en: {
    heading: 'Gate & Uniform Logistics',
    subtitle: 'Service entrance notes, reporting times, and uniform briefings (coarse zone text only — zero raw GPS).',
    emptyTitle: 'No reporting logistics published',
    emptyDesc: 'Service gate instructions and dress-code briefs for active shifts will appear here.',
    cityFilterLabel: 'Filter by city',
    allCitiesLabel: 'All Cities',
    reportingTimeLabel: 'Report at',
    gateLabel: 'Service gate',
    transitLabel: 'Nearest transit hub',
    uniformLabel: 'Uniform & grooming',
    ackLabel: 'Crew acknowledged',
    gateInputLabel: 'Service entrance label (no GPS coordinates)',
    notesInputLabel: 'Gate & uniform note (no phone/ID numbers)',
    publishLabel: 'Publish Brief',
    piiBlockedNotice: 'Blocked: remove raw phone, Aadhaar, PAN, email, or GPS coordinates before publishing.',
  },
  te: {
    heading: 'గేట్ మరియు యూనిఫాం సూచనలు',
    subtitle: 'సర్వీస్ గేట్ వివరాలు, రిపోర్టింగ్ సమయం మరియు యూనిఫాం నియమాలు (సాధారణ జోన్ మాత్రమే — GPS కోఆర్డినేట్లు లేవు).',
    emptyTitle: 'రిపోర్టింగ్ సూచనలు ఇంకా ప్రచురించబడలేదు',
    emptyDesc: 'యాక్టివ్ షిఫ్ట్‌ల కోసం సర్వీస్ గేట్ మరియు యూనిఫాం వివరాలు ఇక్కడ కనిపిస్తాయి.',
    cityFilterLabel: 'నగరం ద్వారా ఫిల్టర్ చేయండి',
    allCitiesLabel: 'అన్ని నగరాలు',
    reportingTimeLabel: 'రిపోర్టింగ్ సమయం',
    gateLabel: 'సర్వీస్ గేట్',
    transitLabel: 'సమీప రవాణా కేంద్రం',
    uniformLabel: 'యూనిఫాం & గ్రూమింగ్',
    ackLabel: 'సిబ్బంది నిర్ధారణ',
    gateInputLabel: 'సర్వీస్ గేట్ పేరు (GPS లేకుండా)',
    notesInputLabel: 'గేట్ & యూనిఫాం గమనిక (ఫోన్/ID లేకుండా)',
    publishLabel: 'సూచన ప్రచురించు',
    piiBlockedNotice: 'నిరోధించబడింది: ప్రచురించడానికి ముందు ఫోన్, ఆధార్, PAN, ఇమెయిల్ లేదా GPS తొలగించండి.',
  },
  hi: {
    heading: 'रिपोर्टिंग और ड्रेस लॉजिस्टिक्स',
    subtitle: 'सर्विस गेट विवरण, रिपोर्टिंग समय और वर्दी निर्देश (केवल क्षेत्र नाम — कोई GPS निर्देशांक नहीं)।',
    emptyTitle: 'कोई रिपोर्टिंग लॉजिस्टिक्स प्रकाशित नहीं है',
    emptyDesc: 'सक्रिय शिफ्ट के लिए सर्विस गेट और वर्दी निर्देश यहां दिखाई देंगे।',
    cityFilterLabel: 'शहर के अनुसार फ़िल्टर करें',
    allCitiesLabel: 'सभी शहर',
    reportingTimeLabel: 'रिपोर्टिंग समय',
    gateLabel: 'सर्विस गेट',
    transitLabel: 'निकटतम ट्रांज़िट हब',
    uniformLabel: 'वर्दी व अनुशासन',
    ackLabel: 'स्टाफ स्वीकृति',
    gateInputLabel: 'सर्विस गेट नाम (बिना GPS निर्देशांक)',
    notesInputLabel: 'गेट व वर्दी नोट (बिना फोन/आईडी नंबर)',
    publishLabel: 'निर्देश प्रकाशित करें',
    piiBlockedNotice: 'अवरोधित: प्रकाशित करने से पहले फोन, आधार, पैन, ईमेल या GPS निर्देशांक हटाएं।',
  },
};

export function AgencyDispatchTransportPanel({
  briefs = [],
  onPublishBrief,
  ...stateProps
}: AgencyDispatchTransportPanelProps) {
  const lang = resolveEffectiveLang(stateProps.lang);
  const copy = TRANSPORT_COPY[lang] ?? TRANSPORT_COPY.en;
  const shared = getSharedDispatchCopy(lang);
  const headingId = useId();
  const citySelectId = useId();

  const [selectedCity, setSelectedCity] = useState<string>('ALL');
  const [draftEdits, setDraftEdits] = useState<Record<string, { gate: string; notes: string }>>({});
  const [piiWarningId, setPiiWarningId] = useState<string | null>(null);

  const statusKind = resolveDispatchStatusKind(stateProps, briefs.length > 0);

  const availableCities = useMemo(() => {
    return Array.from(new Set(briefs.map((b) => sanitizeDispatchText(b.cityCode).toUpperCase()))).sort();
  }, [briefs]);

  const visibleBriefs = useMemo(() => {
    if (selectedCity === 'ALL') return briefs;
    return briefs.filter((b) => sanitizeDispatchText(b.cityCode).toUpperCase() === selectedCity);
  }, [briefs, selectedCity]);

  const handlePublish = (brief: DispatchTransportBrief) => {
    if (!onPublishBrief) return;
    const draft = draftEdits[brief.briefId];
    const gateRaw = draft ? draft.gate : brief.serviceGateLabel;
    const notesRaw = draft ? draft.notes : brief.groomingNotes;
    if (containsRawPiiOrGps(gateRaw) || containsRawPiiOrGps(notesRaw)) {
      setPiiWarningId(brief.briefId);
      return;
    }
    setPiiWarningId(null);
    onPublishBrief(brief.briefId, {
      serviceGateLabel: sanitizeDispatchText(gateRaw),
      groomingNotes: sanitizeDispatchText(notesRaw),
    });
  };

  return (
    <section
      aria-labelledby={headingId}
      data-destination="agency.dispatch.transport"
      className="bg-[var(--ao-canvas)] text-[var(--ao-ink)] space-y-5"
    >
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--ao-border)] pb-4">
        <div className="space-y-1">
          <h2 id={headingId} className="text-xl font-semibold tracking-tight text-[var(--ao-ink)]">
            {copy.heading}
          </h2>
          <p className="text-xs text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
        </div>
        <div className="flex items-center gap-3">
          {stateProps.onRetry && (
            <Button
              variant="secondary"
              onClick={stateProps.onRetry}
              leftIcon={<RefreshCw className="h-4 w-4" />}
              className="min-h-11"
            >
              {shared.refreshLabel}
            </Button>
          )}
        </div>
      </header>

      {statusKind !== 'ready' ? (
        <DispatchStatusSection
          status={statusKind}
          lang={lang}
          errorMessage={stateProps.errorMessage}
          emptyTitle={copy.emptyTitle}
          emptyDescription={copy.emptyDesc}
          onRetry={stateProps.onRetry}
          onSignIn={stateProps.onSignIn}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <label htmlFor={citySelectId} className="text-xs font-medium text-[var(--ao-ink-soft)]">
              {copy.cityFilterLabel}
            </label>
            <select
              id={citySelectId}
              value={selectedCity}
              onChange={(e) => setSelectedCity(e.target.value)}
              className="ao-focus min-h-11 px-3 py-2 text-xs bg-[var(--ao-surface)] text-[var(--ao-ink)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)]"
            >
              <option value="ALL">{copy.allCitiesLabel}</option>
              {availableCities.map((city) => (
                <option key={city} value={city}>
                  {city}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-4">
            {visibleBriefs.map((brief) => {
              const draft = draftEdits[brief.briefId];
              const gateValue = draft ? draft.gate : sanitizeDispatchText(brief.serviceGateLabel);
              const notesValue = draft ? draft.notes : sanitizeDispatchText(brief.groomingNotes);
              const gateInputId = `gate-${brief.briefId}`;
              const notesInputId = `notes-${brief.briefId}`;

              return (
                <SurfaceCard key={brief.briefId} tone="default" elevation={1} padding="md">
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--ao-border)] pb-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <DoorOpen className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                            {sanitizeDispatchText(brief.propertyLabel)} · {sanitizeDispatchText(brief.hallName)}
                          </h3>
                          <span className="text-xs font-mono text-[var(--ao-muted)]">
                            {sanitizeDispatchText(brief.cityCode).toUpperCase()}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--ao-ink-soft)] ao-tabular">
                          {copy.reportingTimeLabel}: <strong>{sanitizeDispatchText(brief.reportingTimeLabel)}</strong> ·{' '}
                          {copy.ackLabel}: {brief.ackCount}/{brief.totalDispatchedCount}
                        </p>
                      </div>
                      {brief.publishedAtLabel && (
                        <span className="text-xs text-[var(--ao-muted)] ao-tabular">
                          {sanitizeDispatchText(brief.publishedAtLabel)}
                        </span>
                      )}
                    </div>

                    <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div>
                        <dt className="text-[var(--ao-muted)]">{copy.gateLabel}</dt>
                        <dd className="font-medium text-[var(--ao-ink)] mt-0.5">
                          {sanitizeDispatchText(brief.serviceGateLabel)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--ao-muted)]">{copy.transitLabel}</dt>
                        <dd className="font-medium text-[var(--ao-ink)] mt-0.5">
                          {sanitizeDispatchText(brief.transitHubCoarse)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--ao-muted)]">{copy.uniformLabel}</dt>
                        <dd className="font-medium text-[var(--ao-ink)] mt-0.5">
                          {sanitizeDispatchText(brief.uniformCode)}
                        </dd>
                      </div>
                    </dl>

                    {onPublishBrief ? (
                      <div className="space-y-3 pt-2 border-t border-[var(--ao-border)]">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div>
                            <label
                              htmlFor={gateInputId}
                              className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1"
                            >
                              {copy.gateInputLabel}
                            </label>
                            <input
                              id={gateInputId}
                              type="text"
                              value={gateValue}
                              onChange={(e) =>
                                setDraftEdits((prev) => ({
                                  ...prev,
                                  [brief.briefId]: { gate: e.target.value, notes: notesValue },
                                }))
                              }
                              className="ao-focus w-full min-h-11 px-3 py-2 text-xs bg-[var(--ao-surface)] text-[var(--ao-ink)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)]"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={notesInputId}
                              className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1"
                            >
                              {copy.notesInputLabel}
                            </label>
                            <input
                              id={notesInputId}
                              type="text"
                              value={notesValue}
                              onChange={(e) =>
                                setDraftEdits((prev) => ({
                                  ...prev,
                                  [brief.briefId]: { gate: gateValue, notes: e.target.value },
                                }))
                              }
                              className="ao-focus w-full min-h-11 px-3 py-2 text-xs bg-[var(--ao-surface)] text-[var(--ao-ink)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)]"
                            />
                          </div>
                        </div>

                        {piiWarningId === brief.briefId && (
                          <p role="alert" className="text-xs font-medium text-[var(--ao-danger-fg)]">
                            {copy.piiBlockedNotice}
                          </p>
                        )}

                        <div className="flex justify-end">
                          <Button
                            variant="primary"
                            onClick={() => handlePublish(brief)}
                            leftIcon={<Send className="h-4 w-4" />}
                            className="min-h-11"
                          >
                            {copy.publishLabel}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--ao-ink-soft)]">
                        {sanitizeDispatchText(brief.groomingNotes)}
                      </p>
                    )}
                  </div>
                </SurfaceCard>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
