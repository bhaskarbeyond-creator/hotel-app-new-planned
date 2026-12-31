/**
 * AtithiOps V14.53 — Reusable Headless Data Table Shell (`@tanstack/react-table@8.21.3`)
 *
 * Supports server-side keyset sorting, optional status filtering, next-cursor pagination,
 * accessible ARIA labels, 44px touch targets, and honest Loading / Error / Empty states.
 */
import React from 'react';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, RefreshCw } from 'lucide-react';

export interface DataTableFilterOption {
  value: string;
  label: string;
}

export interface DataTableShellProps<TData extends object> {
  ariaLabel: string;
  data: TData[];
  columns: ColumnDef<TData, unknown>[];
  loading?: boolean;
  error?: string | null;
  emptyMessage?: string;
  sortKey?: string;
  sortDir?: 'asc' | 'desc';
  onSortChange?: (nextSortKey: string, nextDir: 'asc' | 'desc') => void;
  filterValue?: string;
  filterLabel?: string;
  filterOptions?: DataTableFilterOption[];
  onFilterChange?: (nextValue: string) => void;
  nextCursor?: string | null;
  onNextPage?: () => void;
  onRefresh?: () => void;
  testId?: string;
}

export function DataTableShell<TData extends object>({
  ariaLabel,
  data,
  columns,
  loading = false,
  error = null,
  emptyMessage = 'No records available.',
  sortKey,
  sortDir = 'desc',
  onSortChange,
  filterValue = '',
  filterLabel = 'Filter status',
  filterOptions,
  onFilterChange,
  nextCursor = null,
  onNextPage,
  onRefresh,
  testId,
}: DataTableShellProps<TData>) {
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    manualPagination: true,
    manualFiltering: true,
  });

  const handleSortClick = (columnId: string, enableSort: boolean) => {
    if (!enableSort || !onSortChange) return;
    if (sortKey === columnId) {
      onSortChange(columnId, sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      onSortChange(columnId, 'desc');
    }
  };

  return (
    <div data-testid={testId} className="space-y-3">
      {(filterOptions?.length || onRefresh) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {filterOptions && filterOptions.length > 0 && onFilterChange && (
              <label className="inline-flex items-center gap-2 text-xs text-[var(--ao-ink-soft)]">
                <span className="font-medium">{filterLabel}</span>
                <select
                  aria-label={filterLabel}
                  value={filterValue}
                  onChange={(e) => onFilterChange(e.target.value)}
                  className="ao-focus min-h-11 px-3 bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink)]"
                >
                  <option value="">All</option>
                  {filterOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label={`Refresh ${ariaLabel}`}
              className="ao-focus min-h-11 px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-medium bg-[var(--ao-surface)] border border-[var(--ao-border-control)] text-[var(--ao-ink)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-hover-tint)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-3.5 py-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
        >
          {error}
        </div>
      )}

      <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] overflow-hidden bg-[var(--ao-surface)]">
        <div role="region" aria-label={ariaLabel} tabIndex={0} className="ao-focus overflow-x-auto">
          <table aria-label={ariaLabel} className="w-full text-left border-collapse text-xs">
            <caption className="sr-only">{ariaLabel}</caption>
            <thead>
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id} className="border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
                  {headerGroup.headers.map((header) => {
                    const canSort = Boolean(onSortChange) && header.column.getCanSort();
                    const isSorted = sortKey === header.column.id;
                    return (
                      <th
                        key={header.id}
                        scope="col"
                        aria-sort={
                          isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                        }
                        className="py-2.5 px-3 font-medium text-[var(--ao-muted)] uppercase tracking-wider"
                      >
                        {header.isPlaceholder ? null : canSort ? (
                          <button
                            type="button"
                            onClick={() => handleSortClick(header.column.id, canSort)}
                            className="ao-focus min-h-11 inline-flex items-center gap-1 hover:text-[var(--ao-petrol-dark)] rounded px-1 -mx-1"
                          >
                            <span>
                              {flexRender(header.column.columnDef.header, header.getContext())}
                            </span>
                            {isSorted ? (
                              sortDir === 'asc' ? (
                                <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                              )
                            ) : (
                              <ArrowUpDown className="h-3.5 w-3.5 opacity-50" aria-hidden="true" />
                            )}
                          </button>
                        ) : (
                          flexRender(header.column.columnDef.header, header.getContext())
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-[var(--ao-border)]">
              {loading ? (
                <tr>
                  <td
                    colSpan={Math.max(columns.length, 1)}
                    role="status"
                    className="py-8 px-4 text-center text-xs text-[var(--ao-muted)]"
                  >
                    Loading records…
                  </td>
                </tr>
              ) : table.getRowModel().rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={Math.max(columns.length, 1)}
                    className="py-8 px-4 text-center text-xs text-[var(--ao-muted)]"
                  >
                    {emptyMessage}
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="hover:bg-[var(--ao-hover-tint)]">
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="py-3 px-3 text-[var(--ao-ink)] align-middle">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {onNextPage && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={!nextCursor || loading}
            onClick={onNextPage}
            aria-label={`Next page of ${ariaLabel}`}
            className="ao-focus min-h-11 px-3.5 py-2 inline-flex items-center gap-1.5 text-xs font-medium bg-[var(--ao-surface)] border border-[var(--ao-border-control)] text-[var(--ao-ink)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-hover-tint)] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>Next Page</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

export default DataTableShell;
