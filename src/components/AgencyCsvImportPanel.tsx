/**
 * AtithiOps V14.40 — 10-Minute WhatsApp/Excel CSV Onboarding UI
 *
 * Lazy-loaded inside EnterpriseHubView so entry JS stays lean.
 * Performs 100% local preview, column auto-mapping, Indian phone normalization,
 * duplicate detection, and formula-safe normalized CSV export (`escapeFormulae: true`).
 * Honest contract: Preview & normalize locally — bulk server import endpoint pending pilot activation.
 * Zero fake DB writes.
 */
import { useFeatureText } from '../i18n/useFeatureText';
import React, { useMemo, useRef, useState } from 'react';
import Papa from 'papaparse';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  MAX_CSV_BYTES,
  MAX_CSV_ROWS,
  importAgencyRosterCsv,
  type CsvCanonicalField,
  type CsvRowReasonCode,
} from '../domain/agencyCsvImport';
import { useI18n } from '../i18n';
import { Button, StatusPill, SurfaceCard } from '../ui';

const SAMPLE_CSV = [
  'Worker Full Name,WhatsApp Mobile,Trade Role,City Hub',
  'Ravi Kumar,+91 98765 43210,Banquet Captain,Visakhapatnam',
  'Suresh Reddy,09123456789,Steward,Hyderabad',
  'Bad Phone Row,12345,Server,Vizag',
  'Duplicate Ravi,9876543210,Captain,Visakhapatnam',
].join('\n');

const PASTE_PLACEHOLDER =
  'name,phone,role,city\nRavi Kumar,9876543210,Banquet Captain,Visakhapatnam';

const CANONICAL_FIELDS: ReadonlyArray<CsvCanonicalField> = ['name', 'phone', 'role', 'city'];

export default function AgencyCsvImportPanel() {
  const ft = useFeatureText();
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const readGenRef = useRef(0);

  const [rawCsv, setRawCsv] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [isReadingFile, setIsReadingFile] = useState(false);

  const result = useMemo(() => {
    if (!rawCsv.trim()) return null;
    return importAgencyRosterCsv(rawCsv);
  }, [rawCsv]);

  const localizeCsvError = (rawError: string): string => {
    if (rawError.includes('CSV input is empty')) return t('csv.errEmpty');
    if (rawError.includes('maximum allowed size')) return t('csv.errSizeCap');
    if (rawError.includes('maximum allowed row count')) return t('csv.errRowCap');
    if (rawError.startsWith('Malformed CSV:')) return t('csv.errMalformedQuotes');
    if (rawError.startsWith('Missing required column')) return t('csv.errMissingColumns');
    return t('csv.errGeneric');
  };

  const localizeRowReason = (code: CsvRowReasonCode, duplicateOfRow?: number): string => {
    switch (code) {
      case 'MISSING_NAME':
        return t('csv.reasonMissingName');
      case 'INVALID_PHONE':
        return t('csv.reasonInvalidPhone');
      case 'DUPLICATE_PHONE':
        return duplicateOfRow !== undefined
          ? `${t('csv.reasonDuplicatePhone')} (#${duplicateOfRow}).`
          : `${t('csv.reasonDuplicatePhone')}.`;
      case 'MISSING_ROLE':
        return t('csv.reasonMissingRole');
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const myGen = ++readGenRef.current;

    const clearAcceptedRoster = (errorMessage: string) => {
      setIsReadingFile(false);
      setRawCsv('');
      setUploadedFileName(null);
      setFileError(errorMessage);
    };

    if (file.size > MAX_CSV_BYTES) {
      clearAcceptedRoster(t('csv.sizeError'));
      return;
    }
    const lowerName = file.name.toLowerCase();
    if (
      !lowerName.endsWith('.csv') &&
      file.type &&
      !file.type.includes('csv') &&
      !file.type.startsWith('text/')
    ) {
      clearAcceptedRoster(t('csv.fileTypeError'));
      return;
    }
    setIsReadingFile(true);
    setFileError(null);
    try {
      const text = await file.text();
      if (readGenRef.current !== myGen) return;
      setFileError(null);
      setUploadedFileName(file.name);
      setRawCsv(text);
    } catch {
      if (readGenRef.current !== myGen) return;
      clearAcceptedRoster(t('csv.fileTypeError'));
    } finally {
      if (readGenRef.current === myGen) {
        setIsReadingFile(false);
      }
    }
  };

  const handleDownloadTemplate = () => {
    const csvOutput = Papa.unparse(
      [
        {
          name: 'Ravi Kumar',
          phone: '9876543210',
          role: 'Banquet Captain',
          city: 'Visakhapatnam',
        },
        {
          name: 'Suresh Reddy',
          phone: '9123456789',
          role: 'Steward',
          city: 'Hyderabad',
        },
      ],
      {
        columns: ['name', 'phone', 'role', 'city'],
        escapeFormulae: true,
      }
    );
    const blob = new Blob([csvOutput], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'atithiops-roster-template.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadNormalized = () => {
    if (!result || result.validRows.length === 0) return;
    const rows = result.validRows.map((row) => ({
      name: row.name,
      phone: row.phone,
      role: row.role,
      city: row.city,
    }));
    const csvOutput = Papa.unparse(rows, {
      columns: ['name', 'phone', 'role', 'city'],
      escapeFormulae: true,
    });
    const blob = new Blob([csvOutput], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'atithiops-normalized-roster.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const fieldLabel = (field: CsvCanonicalField): string => {
    switch (field) {
      case 'name':
        return t('csv.nameCol');
      case 'phone':
        return t('csv.phoneCol');
      case 'role':
        return t('csv.roleCol');
      case 'city':
        return t('csv.cityCol');
    }
  };

  return (
    <SurfaceCard
      as="section"
      elevation={1}
      aria-label={t('csv.title')}
      data-testid="csv-onboarding-panel"
      className="space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[var(--ao-border)] pb-4">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
            {ft("agencyCsvImport.agencyRosterOnboarding", "Agency Roster Onboarding")}
          </p>
          <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)] flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
            <span>{t('csv.title')}</span>
          </h2>
          <p className="text-xs text-[var(--ao-ink-soft)]">{t('csv.subtitle')}</p>
        </div>
        <StatusPill
          tone="warn"
          label={`≤2 MB · ≤${MAX_CSV_ROWS} rows`}
          showDot={false}
          mono
          className="w-fit shrink-0"
        />
      </div>

      {/* 3-Step Visual Workflow Header */}
      <ol className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <li className="rounded-[var(--ao-radius-md)] border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] px-3.5 py-2.5 flex items-center gap-2 font-medium text-[var(--ao-petrol)]">
          <span className="font-mono font-semibold tabular-nums">1.</span>
          <span>{ft("agencyCsvImport.downloadTemplate", "Download Template")}</span>
        </li>
        <li
          className={`rounded-[var(--ao-radius-md)] border px-3.5 py-2.5 flex items-center gap-2 font-medium ${
            result && !result.error
              ? 'border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)]'
              : 'border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-[var(--ao-ink)]'
          }`}
        >
          <span className="font-mono font-semibold tabular-nums">2.</span>
          <span>{ft("agencyCsvImport.validateMaskedCsv", "Validate Masked CSV")}</span>
        </li>
        <li
          className={`rounded-[var(--ao-radius-md)] border px-3.5 py-2.5 flex items-center gap-2 font-medium ${
            result && !result.error && result.validRows.length > 0
              ? 'border-[var(--ao-brass-border)] bg-[var(--ao-brass-tint)] text-[var(--ao-brass)]'
              : 'border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-[var(--ao-muted)]'
          }`}
        >
          <span className="font-mono font-semibold tabular-nums">3.</span>
          <span>{ft("agencyCsvImport.submitRoster", "Submit Roster")}</span>
        </li>
      </ol>

      <div
        role="note"
        className="flex items-start gap-2.5 px-4 py-3 bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink)]"
      >
        <Info className="h-4 w-4 shrink-0 mt-0.5 text-[var(--ao-petrol)]" aria-hidden="true" />
        <span>{t('csv.honestNote')}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,text/csv,text/plain"
          aria-label={t('csv.uploadBtn')}
          onChange={handleFileChange}
          className="sr-only"
          data-testid="csv-file-input"
        />
        <Button
          variant="primary"
          leftIcon={<Upload className="h-4 w-4" />}
          onClick={() => fileInputRef.current?.click()}
          className="text-xs"
        >
          {t('csv.uploadBtn')}
        </Button>
        <Button
          variant="secondary"
          leftIcon={<Download className="h-4 w-4" />}
          onClick={handleDownloadTemplate}
          className="text-xs"
        >
          {ft("agencyCsvImport.downloadTemplate", "Download Template")}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            readGenRef.current += 1;
            setIsReadingFile(false);
            setFileError(null);
            setUploadedFileName('sample-whatsapp-roster.csv');
            setRawCsv(SAMPLE_CSV);
          }}
          className="text-xs"
        >
          {t('csv.sampleBtn')}
        </Button>
        <Button
          variant="accent"
          leftIcon={<Download className="h-4 w-4" />}
          disabled={isReadingFile || !result || result.validRows.length === 0}
          onClick={handleDownloadNormalized}
          className="text-xs"
        >
          {t('csv.downloadBtn')}
        </Button>
        {(rawCsv || uploadedFileName || isReadingFile) && (
          <Button
            variant="danger"
            leftIcon={<Trash2 className="h-4 w-4" />}
            onClick={() => {
              readGenRef.current += 1;
              setIsReadingFile(false);
              setRawCsv('');
              setFileError(null);
              setUploadedFileName(null);
            }}
            className="text-xs"
          >
            {t('csv.clearBtn')}
          </Button>
        )}
      </div>

      {isReadingFile && (
        <p role="status" className="text-xs font-mono text-[var(--ao-petrol)]">
          {t('csv.loadingFile')}
        </p>
      )}

      {!isReadingFile && uploadedFileName && (
        <p className="text-xs font-mono text-[var(--ao-ink-soft)]">
          {t('csv.loadedPrefix')} {uploadedFileName}
        </p>
      )}

      <div className="space-y-1.5">
        <label htmlFor="agency-csv-paste" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
          {t('csv.pasteLabel')}
        </label>
        <textarea
          id="agency-csv-paste"
          rows={6}
          value={rawCsv}
          onChange={(e) => {
            readGenRef.current += 1;
            setIsReadingFile(false);
            setUploadedFileName(null);
            setFileError(null);
            setRawCsv(e.target.value);
          }}
          placeholder={PASTE_PLACEHOLDER}
          className="ao-focus w-full p-3 text-xs font-mono border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] text-[var(--ao-ink)]"
        />
      </div>

      {(fileError || result?.error) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 px-4 py-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{fileError ?? (result?.error ? localizeCsvError(result.error) : '')}</span>
        </div>
      )}

      {!result && !fileError && (
        <p className="text-xs text-[var(--ao-muted)] bg-[var(--ao-tonal-soft)] border border-dashed border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] p-4 text-center">
          {t('csv.emptyPrompt')}
        </p>
      )}

      {result && !result.error && (
        <div className="space-y-5">
          {/* Summary KPI cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
              <div className="text-xs font-medium text-[var(--ao-ink-soft)]">{t('csv.totalLabel')}</div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--ao-ink)]" data-testid="csv-total-count">
                {result.totalDataRows}
              </div>
            </div>
            <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)]">
              <div className="text-xs font-medium text-[var(--ao-success-fg)]">{t('csv.validLabel')}</div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--ao-success-fg)]" data-testid="csv-valid-count">
                {result.validRows.length}
              </div>
            </div>
            <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)]">
              <div className="text-xs font-medium text-[var(--ao-danger-fg)]">{t('csv.invalidLabel')}</div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--ao-danger-fg)]" data-testid="csv-invalid-count">
                {result.invalidRows.length}
              </div>
            </div>
            <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)]">
              <div className="text-xs font-medium text-[var(--ao-warn-fg)]">{t('csv.dupLabel')}</div>
              <div className="text-xl font-bold font-mono tabular-nums text-[var(--ao-warn-fg)]" data-testid="csv-duplicate-count">
                {result.duplicateCount}
              </div>
            </div>
          </div>

          {/* Auto-mapped headers */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-[var(--ao-ink)] uppercase tracking-wider">
              {t('csv.mappingHeading')}
            </h3>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              {CANONICAL_FIELDS.map((field) => {
                const mappedHeader = result.headerMap[field];
                return (
                  <div
                    key={field}
                    className={`p-3 rounded-[var(--ao-radius-md)] border text-xs ${
                      mappedHeader
                        ? 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]'
                        : 'bg-[var(--ao-tonal-soft)] border-[var(--ao-border)] text-[var(--ao-ink-soft)]'
                    }`}
                  >
                    <div className="font-mono text-xs uppercase">{fieldLabel(field)}</div>
                    <div className="font-medium truncate">{mappedHeader ?? t('csv.unmapped')}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Per-row validation errors */}
          {result.invalidRows.length === 0 ? (
            <div className="flex items-center gap-2 px-4 py-3 bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-success-fg)]">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('csv.noErrors')}</span>
            </div>
          ) : (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[var(--ao-danger-fg)] uppercase tracking-wider">
                {t('csv.errorRowsHeading')} ({result.invalidRows.length})
              </h3>
              <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--ao-danger-bg)] border-b border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] text-xs uppercase">
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.rowCol')}</th>
                      <th className="py-2 px-3">{t('csv.reasonCol')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ao-border)]">
                    {result.invalidRows.slice(0, 50).map((bad) => (
                      <tr key={`err-${bad.rowNumber}`}>
                        <td className="py-2 px-3 font-mono tabular-nums text-[var(--ao-danger-fg)] whitespace-nowrap">
                          #{bad.rowNumber}
                        </td>
                        <td className="py-2 px-3 text-[var(--ao-ink)]">
                          {bad.reasonCodes.map((code) => localizeRowReason(code, bad.duplicateOfRow)).join(' ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Valid normalized rows preview */}
          {result.validRows.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[var(--ao-ink)] uppercase tracking-wider">
                {t('csv.validRowsHeading')}
              </h3>
              <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-md)]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--ao-tonal-soft)] border-b border-[var(--ao-border)] text-[var(--ao-ink-soft)] text-xs uppercase">
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.rowCol')}</th>
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.nameCol')}</th>
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.phoneCol')}</th>
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.roleCol')}</th>
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.cityCol')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ao-border)]">
                    {result.validRows.slice(0, 25).map((row) => (
                      <tr key={`ok-${row.rowNumber}`} className="hover:bg-[var(--ao-hover-tint)]">
                        <td className="py-2 px-3 font-mono tabular-nums text-[var(--ao-muted)] whitespace-nowrap">
                          #{row.rowNumber}
                        </td>
                        <td className="py-2 px-3 font-medium text-[var(--ao-ink)] whitespace-nowrap">
                          {row.name}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-[var(--ao-ink)] whitespace-nowrap">
                          {row.phone}
                        </td>
                        <td className="py-2 px-3 font-mono text-[var(--ao-ink-soft)] whitespace-nowrap">
                          {row.role}
                        </td>
                        <td className="py-2 px-3 text-[var(--ao-ink-soft)] whitespace-nowrap">
                          {row.city || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </SurfaceCard>
  );
}
