import React, { useId, useMemo, useState } from 'react';
import { Archive, Download, Lock, RefreshCw, Search } from 'lucide-react';
import type { SupportedLang } from '../../../i18n';
import { Button, SurfaceCard, ZeroFeeTrustShield } from '../../../ui';
import {
  MusterStatusSection,
  formatMusterInr,
  getSharedMusterCopy,
  resolveMusterLang,
  resolveMusterStatusKind,
  sanitizeMusterText,
  type MusterPanelStateProps,
} from './musterShared';

export type ArchiveRetentionStatus = 'ACTIVE_RETENTION' | 'LEGAL_HOLD';

export interface MusterArchiveRecord {
  readonly archiveId: string;
  readonly eventDateLabel: string;
  readonly propertyLabel: string;
  readonly hallName: string;
  readonly cityCode: string;
  readonly agencyName: string;
  readonly verifiedSeatsCount: number;
  readonly settledPayablePaise: bigint;
  readonly workerFeePaise: 0n;
  readonly signedByAlias: string;
  readonly sha256ChecksumShort: string;
  readonly retentionStatus: ArchiveRetentionStatus;
}

export interface BuyerComplianceMusterArchivePanelProps extends MusterPanelStateProps {
  records?: readonly MusterArchiveRecord[];
  onExportRecord?: (archiveId: string) => void;
}

interface MusterArchiveCopy {
  heading: string;
  subtitle: string;
  emptyTitle: string;
  emptyDesc: string;
  searchLabel: string;
  searchPlaceholder: string;
  filterAll: string;
  filterLegalHold: string;
  verifiedSeatsLabel: string;
  settledLabel: string;
  checksumLabel: string;
  signedByLabel: string;
  exportLabel: string;
  retentionLabels: Record<ArchiveRetentionStatus, string>;
}

const MUSTER_ARCHIVE_COPY: Readonly<Record<SupportedLang, MusterArchiveCopy>> = {
  en: {
    heading: 'Historical Muster Archive',
    subtitle: 'Immutable signed event attendance logs and checksums retained for statutory audits.',
    emptyTitle: 'No archived muster logs found',
    emptyDesc: 'Signed historical event muster sheets and audit checksums will appear here once finalized.',
    searchLabel: 'Search archived muster records',
    searchPlaceholder: 'Search hall, city, agency, or checksum...',
    filterAll: 'All Archives',
    filterLegalHold: 'Legal Hold',
    verifiedSeatsLabel: 'Verified seats',
    settledLabel: 'Settled payable',
    checksumLabel: 'SHA-256',
    signedByLabel: 'Signed by',
    exportLabel: 'Export Summary',
    retentionLabels: {
      ACTIVE_RETENTION: 'Statutory Retention',
      LEGAL_HOLD: 'Legal Hold',
    },
  },
  te: {
    heading: 'హాజరు చారిత్రక రికార్డు',
    subtitle: 'చట్టబద్ధమైన ఆడిట్ల కోసం భద్రపరిచిన మార్పులేని సంతకం చేసిన హాజరు పట్టికలు.',
    emptyTitle: 'ఆర్కైవ్ చేసిన హాజరు రికార్డులు లేవు',
    emptyDesc: 'పూర్తయిన ఈవెంట్‌ల సంతకం చేసిన హాజరు పట్టికలు ఇక్కడ కనిపిస్తాయి.',
    searchLabel: 'ఆర్కైవ్ రికార్డులను శోధించండి',
    searchPlaceholder: 'హాల్, నగరం, ఏజెన్సీ లేదా చెక్‌సమ్...',
    filterAll: 'అన్ని రికార్డులు',
    filterLegalHold: 'లీగల్ హోల్డ్',
    verifiedSeatsLabel: 'ధృవీకరించిన సీట్లు',
    settledLabel: 'చెల్లించిన మొత్తం',
    checksumLabel: 'SHA-256',
    signedByLabel: 'సంతకం చేసినవారు',
    exportLabel: 'సారాంశం ఎగుమతి',
    retentionLabels: {
      ACTIVE_RETENTION: 'నిర్దేశిత నిల్వ',
      LEGAL_HOLD: 'లీగల్ హోల్డ్',
    },
  },
  hi: {
    heading: 'ऐतिहासिक उपस्थिति संग्रह',
    subtitle: 'वैधानिक ऑडिट के लिए सुरक्षित अपरिवर्तनीय हस्ताक्षरित उपस्थिति लॉग और चेकसम।',
    emptyTitle: 'कोई संग्रहीत उपस्थिति रिकॉर्ड नहीं मिला',
    emptyDesc: 'अंतिम हस्ताक्षरित ऐतिहासिक उपस्थिति पत्रक और ऑडिट चेकसम यहां दिखाई देंगे।',
    searchLabel: 'संग्रहीत उपस्थिति रिकॉर्ड खोजें',
    searchPlaceholder: 'हॉल, शहर, एजेंसी या चेकसम खोजें...',
    filterAll: 'सभी संग्रह',
    filterLegalHold: 'लीगल होल्ड',
    verifiedSeatsLabel: 'सत्यापित सीटें',
    settledLabel: 'निपटान राशि',
    checksumLabel: 'SHA-256',
    signedByLabel: 'हस्ताक्षरकर्ता',
    exportLabel: 'सारांश निर्यात करें',
    retentionLabels: {
      ACTIVE_RETENTION: 'वैधानिक प्रतिधारण',
      LEGAL_HOLD: 'लीगल होल्ड',
    },
  },
};

export function BuyerComplianceMusterArchivePanel({
  records = [],
  onExportRecord,
  ...stateProps
}: BuyerComplianceMusterArchivePanelProps) {
  const lang = resolveMusterLang(stateProps.lang);
  const copy = MUSTER_ARCHIVE_COPY[lang] ?? MUSTER_ARCHIVE_COPY.en;
  const shared = getSharedMusterCopy(lang);
  const headingId = useId();
  const searchId = useId();

  const [holdFilter, setHoldFilter] = useState<'ALL' | 'LEGAL_HOLD'>('ALL');
  const [query, setQuery] = useState('');

  const statusKind = resolveMusterStatusKind(stateProps, records.length > 0);

  const visibleRecords = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((rec) => {
      if (holdFilter === 'LEGAL_HOLD' && rec.retentionStatus !== 'LEGAL_HOLD') return false;
      if (!q) return true;
      return (
        rec.hallName.toLowerCase().includes(q) ||
        rec.propertyLabel.toLowerCase().includes(q) ||
        rec.cityCode.toLowerCase().includes(q) ||
        rec.agencyName.toLowerCase().includes(q) ||
        rec.sha256ChecksumShort.toLowerCase().includes(q)
      );
    });
  }, [holdFilter, query, records]);

  return (
    <section
      aria-labelledby={headingId}
      data-destination="buyer.compliance.muster-archive"
      className="bg-[var(--ao-canvas)] text-[var(--ao-ink)] space-y-5"
    >
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[var(--ao-border)] pb-4">
        <div className="space-y-1">
          <h2 id={headingId} className="text-xl font-semibold tracking-tight text-[var(--ao-ink)]">
            {copy.heading}
          </h2>
          <p className="text-xs text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ZeroFeeTrustShield compact label={shared.workerFeeGuarantee} />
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
        <MusterStatusSection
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
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div role="group" aria-label={copy.heading} className="flex flex-wrap items-center gap-2">
              {(['ALL', 'LEGAL_HOLD'] as const).map((tab) => {
                const active = holdFilter === tab;
                const label = tab === 'ALL' ? copy.filterAll : copy.filterLegalHold;
                return (
                  <button
                    key={tab}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setHoldFilter(tab)}
                    className={`ao-focus min-h-11 px-4 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border transition-colors ${
                      active
                        ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                        : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="relative min-w-64">
              <label htmlFor={searchId} className="sr-only">
                {copy.searchLabel}
              </label>
              <Search
                className="h-4 w-4 text-[var(--ao-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id={searchId}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={copy.searchPlaceholder}
                className="ao-focus w-full min-h-11 pl-9 pr-3 py-2 text-xs bg-[var(--ao-surface)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)]"
              />
            </div>
          </div>

          {visibleRecords.length === 0 ? (
            <MusterStatusSection
              status="empty"
              lang={lang}
              emptyTitle={copy.emptyTitle}
              emptyDescription={copy.emptyDesc}
              onRetry={() => {
                setHoldFilter('ALL');
                setQuery('');
              }}
            />
          ) : (
            <div className="space-y-3">
              {visibleRecords.map((rec) => {
                const isLegalHold = rec.retentionStatus === 'LEGAL_HOLD';
                return (
                  <SurfaceCard key={rec.archiveId} tone="default" elevation={1} padding="md">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          {isLegalHold ? (
                            <Lock className="h-4 w-4 text-[var(--ao-warn-fg)] shrink-0" aria-hidden="true" />
                          ) : (
                            <Archive className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                          )}
                          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                            {sanitizeMusterText(rec.propertyLabel)} · {sanitizeMusterText(rec.hallName)}
                          </h3>
                          <span className="text-xs font-mono text-[var(--ao-muted)]">
                            {sanitizeMusterText(rec.cityCode).toUpperCase()}
                          </span>
                          <span aria-hidden="true" className="text-[var(--ao-muted)]">·</span>
                          <span
                            className={`text-xs font-semibold ${
                              isLegalHold ? 'text-[var(--ao-warn-fg)]' : 'text-[var(--ao-success-fg)]'
                            }`}
                          >
                            {copy.retentionLabels[rec.retentionStatus]}
                          </span>
                        </div>

                        <p className="text-xs text-[var(--ao-ink-soft)] ao-tabular">
                          {sanitizeMusterText(rec.eventDateLabel)} · {sanitizeMusterText(rec.agencyName)} ·{' '}
                          {copy.signedByLabel}: {sanitizeMusterText(rec.signedByAlias)}
                        </p>

                        <p className="text-xs font-mono text-[var(--ao-muted)] ao-tabular">
                          {copy.checksumLabel}: {sanitizeMusterText(rec.sha256ChecksumShort)}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 shrink-0">
                        <div className="text-xs ao-tabular">
                          <span className="text-[var(--ao-muted)]">{copy.verifiedSeatsLabel}: </span>
                          <strong className="font-semibold text-[var(--ao-ink)]">{rec.verifiedSeatsCount}</strong>
                        </div>
                        <div className="text-xs ao-tabular">
                          <span className="text-[var(--ao-muted)]">{copy.settledLabel}: </span>
                          <strong className="font-semibold text-[var(--ao-ink)]">
                            {formatMusterInr(rec.settledPayablePaise)}
                          </strong>
                        </div>
                        {onExportRecord && (
                          <Button
                            variant="secondary"
                            onClick={() => onExportRecord(rec.archiveId)}
                            leftIcon={<Download className="h-4 w-4" />}
                            className="min-h-11"
                          >
                            {copy.exportLabel}
                          </Button>
                        )}
                      </div>
                    </div>
                  </SurfaceCard>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
