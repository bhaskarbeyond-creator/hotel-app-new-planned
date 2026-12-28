/**
 * AtithiOps V14.30 — Enterprise Archetype 1: DataTablePage
 * Search, filter pills, cursor Load More, CSV export (formula-safe), and universal states.
 */
import React, { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { EmptyState, ErrorBanner, LoadingSkeleton, ZeroResultsCard } from '../AppStates';
import { useI18n } from '../../i18n';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  csvValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
}

export interface DataTableFilterOption {
  value: string;
  label: string;
}

export interface DataTablePageProps<T extends { id: string }> {
  title: string;
  subtitle?: string;
  rows: readonly T[];
  columns: ReadonlyArray<DataTableColumn<T>>;
  searchPlaceholder?: string;
  getSearchText?: (row: T) => string;
  filterOptions?: ReadonlyArray<DataTableFilterOption>;
  getFilterValue?: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  csvFilename?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  headerAction?: React.ReactNode;
}

function escapeCsvCell(raw: string | number): string {
  const s = String(raw ?? '');
  // Guard against spreadsheet formula injection
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function DataTablePage<T extends { id: string }>({
  title,
  subtitle,
  rows,
  columns,
  searchPlaceholder,
  getSearchText,
  filterOptions,
  getFilterValue,
  loading = false,
  error = null,
  onRetry,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  csvFilename = 'atithiops-export.csv',
  emptyTitle,
  emptyDescription,
  emptyActionLabel,
  onEmptyAction,
  headerAction,
}: DataTablePageProps<T>) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<string>('ALL');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (activeFilter !== 'ALL' && getFilterValue && getFilterValue(row) !== activeFilter) {
        return false;
      }
      if (q && getSearchText && !getSearchText(row).toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [rows, query, activeFilter, getFilterValue, getSearchText]);

  const handleExportCsv = () => {
    const headers = columns.map((c) => escapeCsvCell(c.header)).join(',');
    const body = filtered
      .map((row) => columns.map((c) => escapeCsvCell(c.csvValue ? c.csvValue(row) : '')).join(','))
      .join('\n');
    const blob = new Blob([`${headers}\n${body}\n`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = csvFilename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const resetFilters = () => {
    setQuery('');
    setActiveFilter('ALL');
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-[#0F172A]">{title}</h2>
          {subtitle && <p className="text-xs text-[#64748B] mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="min-h-11 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#F1F5F9] disabled:opacity-50"
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('action.exportCsv')}</span>
          </button>
          {headerAction}
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={onRetry} />}

      <div className="bg-white border border-[#E2E8F0] rounded-lg p-3 sm:p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {getSearchText && (
            <div className="relative flex-1 max-w-md">
              <label htmlFor="datatable-search" className="sr-only">
                {t('action.search')}
              </label>
              <Search className="h-4 w-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                id="datatable-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder ?? t('archetype.searchPlaceholder')}
                className="w-full min-h-11 pl-9 pr-3 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>
          )}

          {filterOptions && filterOptions.length > 0 && getFilterValue && (
            <div role="group" aria-label="Filters" className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={activeFilter === 'ALL'}
                onClick={() => setActiveFilter('ALL')}
                className={`min-h-11 px-3 text-xs font-medium rounded-md border transition-colors ${
                  activeFilter === 'ALL'
                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                }`}
              >
                {t('action.filterAll')}
              </button>
              {filterOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={activeFilter === opt.value}
                  onClick={() => setActiveFilter(opt.value)}
                  className={`min-h-11 px-3 text-xs font-medium rounded-md border transition-colors ${
                    activeFilter === opt.value
                      ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                      : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {loading ? (
          <LoadingSkeleton rows={4} label={t('state.loading.title')} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={emptyTitle ?? t('state.empty.title')}
            description={emptyDescription ?? 'Create your first entry to populate this view.'}
            actionLabel={emptyActionLabel}
            onAction={onEmptyAction}
          />
        ) : filtered.length === 0 ? (
          <ZeroResultsCard query={query || activeFilter} onReset={resetFilters} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-xs font-medium text-[#475569] uppercase tracking-wider">
                    {columns.map((col) => (
                      <th
                        key={col.key}
                        className={`py-2.5 px-3 whitespace-nowrap ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                      >
                        {col.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {filtered.map((row) => (
                    <tr key={row.id} className="hover:bg-[#F8FAFC]">
                      {columns.map((col) => (
                        <td
                          key={col.key}
                          className={`py-3 px-3 ${col.align === 'right' ? 'text-right tabular-nums' : 'text-left'}`}
                        >
                          {col.render(row)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-[#F1F5F9] text-xs text-[#64748B]">
              <span>
                {t('archetype.showingCount')} <strong className="text-[#0F172A] tabular-nums">{filtered.length}</strong>{' '}
                {t('archetype.ofCount')} <strong className="text-[#0F172A] tabular-nums">{rows.length}</strong>
              </span>
              {hasMore && onLoadMore && (
                <button
                  type="button"
                  onClick={onLoadMore}
                  disabled={loadingMore}
                  className="min-h-11 px-4 py-2 text-xs font-medium text-[#0F172A] bg-[#F1F5F9] border border-[#CBD5E1] rounded-md hover:bg-[#E2E8F0] disabled:opacity-60"
                >
                  {loadingMore ? t('state.loading.title') : t('action.loadMore')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
