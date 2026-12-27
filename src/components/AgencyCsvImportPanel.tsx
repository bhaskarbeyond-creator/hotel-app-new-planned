/**
 * AtithiOps V14.40 — 10-Minute WhatsApp/Excel CSV Onboarding UI
 *
 * Lazy-loaded inside EnterpriseHubView so entry JS stays lean.
 * Performs 100% local preview, column auto-mapping, Indian phone normalization,
 * duplicate detection, and formula-safe normalized CSV export (`escapeFormulae: true`).
 * Honest contract: Preview & normalize locally — bulk server import endpoint pending pilot activation.
 * Zero fake DB writes.
 */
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
    <section
      aria-label={t('csv.title')}
      data-testid="csv-onboarding-panel"
      className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#0F172A] flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
            <span>{t('csv.title')}</span>
          </h2>
          <p className="text-xs text-[#475569]">{t('csv.subtitle')}</p>
        </div>
        <span className="inline-flex items-center px-2.5 py-1 text-xs font-mono bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded shrink-0 w-fit">
          ≤2 MB · ≤{MAX_CSV_ROWS} rows
        </span>
      </div>

      <div
        role="note"
        className="flex items-start gap-2.5 px-4 py-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg text-xs text-[#1E3A8A]"
      >
        <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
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
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="min-h-11 px-4 py-2 inline-flex items-center gap-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
        >
          <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('csv.uploadBtn')}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            readGenRef.current += 1;
            setIsReadingFile(false);
            setFileError(null);
            setUploadedFileName('sample-whatsapp-roster.csv');
            setRawCsv(SAMPLE_CSV);
          }}
          className="min-h-11 px-4 py-2 text-xs font-medium bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#E2E8F0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
        >
          {t('csv.sampleBtn')}
        </button>
        <button
          type="button"
          disabled={isReadingFile || !result || result.validRows.length === 0}
          onClick={handleDownloadNormalized}
          className="min-h-11 px-4 py-2 inline-flex items-center gap-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
        >
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('csv.downloadBtn')}</span>
        </button>
        {(rawCsv || uploadedFileName || isReadingFile) && (
          <button
            type="button"
            onClick={() => {
              readGenRef.current += 1;
              setIsReadingFile(false);
              setRawCsv('');
              setFileError(null);
              setUploadedFileName(null);
            }}
            className="min-h-11 px-3 py-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] rounded-md hover:bg-[#FEE2E2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C]"
          >
            <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('csv.clearBtn')}</span>
          </button>
        )}
      </div>

      {isReadingFile && (
        <p role="status" className="text-xs font-mono text-[#1D4ED8]">
          {t('csv.loadingFile')}
        </p>
      )}

      {!isReadingFile && uploadedFileName && (
        <p className="text-xs font-mono text-[#475569]">{t('csv.loadedPrefix')} {uploadedFileName}</p>
      )}

      <div className="space-y-1.5">
        <label htmlFor="agency-csv-paste" className="block text-xs font-medium text-[#334155]">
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
          className="w-full p-3 text-xs font-mono border border-[#CBD5E1] rounded-md bg-[#F8FAFC] text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
        />
      </div>

      {(fileError || result?.error) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 px-4 py-3 bg-[#FEF2F2] border border-[#FECACA] rounded-lg text-xs text-[#7F1D1D]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{fileError ?? (result?.error ? localizeCsvError(result.error) : '')}</span>
        </div>
      )}

      {!result && !fileError && (
        <p className="text-xs text-[#64748B] bg-[#F8FAFC] border border-dashed border-[#CBD5E1] rounded-lg p-4 text-center">
          {t('csv.emptyPrompt')}
        </p>
      )}

      {result && !result.error && (
        <div className="space-y-5">
          {/* Summary KPI cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
              <div className="text-[11px] font-medium text-[#475569]">{t('csv.totalLabel')}</div>
              <div className="text-xl font-bold font-mono text-[#0F172A]" data-testid="csv-total-count">
                {result.totalDataRows}
              </div>
            </div>
            <div className="p-3.5 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4]">
              <div className="text-[11px] font-medium text-[#14532D]">{t('csv.validLabel')}</div>
              <div className="text-xl font-bold font-mono text-[#15803D]" data-testid="csv-valid-count">
                {result.validRows.length}
              </div>
            </div>
            <div className="p-3.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2]">
              <div className="text-[11px] font-medium text-[#7F1D1D]">{t('csv.invalidLabel')}</div>
              <div className="text-xl font-bold font-mono text-[#B91C1C]" data-testid="csv-invalid-count">
                {result.invalidRows.length}
              </div>
            </div>
            <div className="p-3.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB]">
              <div className="text-[11px] font-medium text-[#78350F]">{t('csv.dupLabel')}</div>
              <div className="text-xl font-bold font-mono text-[#B45309]" data-testid="csv-duplicate-count">
                {result.duplicateCount}
              </div>
            </div>
          </div>

          {/* Auto-mapped headers */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-[#0F172A] uppercase tracking-wider">
              {t('csv.mappingHeading')}
            </h3>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              {CANONICAL_FIELDS.map((field) => {
                const mappedHeader = result.headerMap[field];
                return (
                  <div
                    key={field}
                    className={`p-2.5 rounded border text-xs ${
                      mappedHeader
                        ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
                        : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                    }`}
                  >
                    <div className="font-mono text-[10px] uppercase">{fieldLabel(field)}</div>
                    <div className="font-medium truncate">{mappedHeader ?? t('csv.unmapped')}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Per-row validation errors */}
          {result.invalidRows.length === 0 ? (
            <div className="flex items-center gap-2 px-4 py-3 bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg text-xs text-[#14532D]">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('csv.noErrors')}</span>
            </div>
          ) : (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#7F1D1D] uppercase tracking-wider">
                {t('csv.errorRowsHeading')} ({result.invalidRows.length})
              </h3>
              <div className="overflow-x-auto border border-[#FECACA] rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FEF2F2] border-b border-[#FECACA] text-[#7F1D1D] text-[11px] uppercase">
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.rowCol')}</th>
                      <th className="py-2 px-3">{t('csv.reasonCol')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#FEE2E2]">
                    {result.invalidRows.slice(0, 50).map((bad) => (
                      <tr key={`err-${bad.rowNumber}`}>
                        <td className="py-2 px-3 font-mono text-[#7F1D1D] whitespace-nowrap">
                          #{bad.rowNumber}
                        </td>
                        <td className="py-2 px-3 text-[#0F172A]">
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
              <h3 className="text-xs font-semibold text-[#0F172A] uppercase tracking-wider">
                {t('csv.validRowsHeading')}
              </h3>
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569] text-[11px] uppercase">
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.rowCol')}</th>
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.nameCol')}</th>
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.phoneCol')}</th>
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.roleCol')}</th>
                      <th className="py-2 px-3 whitespace-nowrap">{t('csv.cityCol')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {result.validRows.slice(0, 25).map((row) => (
                      <tr key={`ok-${row.rowNumber}`} className="hover:bg-[#F8FAFC]">
                        <td className="py-2 px-3 font-mono text-[#64748B] whitespace-nowrap">
                          #{row.rowNumber}
                        </td>
                        <td className="py-2 px-3 font-medium text-[#0F172A] whitespace-nowrap">
                          {row.name}
                        </td>
                        <td className="py-2 px-3 font-mono text-[#0F172A] whitespace-nowrap">
                          {row.phone}
                        </td>
                        <td className="py-2 px-3 font-mono text-[#334155] whitespace-nowrap">
                          {row.role}
                        </td>
                        <td className="py-2 px-3 text-[#475569] whitespace-nowrap">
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
    </section>
  );
}
