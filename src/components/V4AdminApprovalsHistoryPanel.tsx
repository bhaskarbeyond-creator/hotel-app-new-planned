/**
 * AtithiOps — Wave B11: admin.approvals.history (read-only ledger panel).
 *
 * Reads GET /api/v1/approvals/history (ADMIN only, tenant-scoped, keyset-paginated, limit clamped to 100).
 * Renders only ids (truncated), kind, decision, reason and timestamps. No PII fields are received or rendered.
 * Cookie session via `credentials: 'include'`; read-only, so no CSRF header is required.
 */
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { buildCookieRequestHeaders } from '../domain/productApiClient';
import { Button, StatusPill } from '../ui';

export interface V4AdminApprovalsHistoryPanelProps {
  authToken?: string | null;
  authUser?: { role: string } | null;
}

export interface ApprovalHistoryItem {
  id: string;
  kind: string;
  targetId: string;
  targetVersion: number;
  makerUserId: string;
  checkerUserId: string;
  decision: 'APPROVED' | 'REJECTED';
  reason: string;
  stepUpRecorded: boolean;
  createdAt: string;
}

const KIND_OPTIONS = [
  '', 'BOOKING_CORRECTION', 'TENANT_FEATURE_FLAG', 'AGENCY_COMPLIANCE_DOC', 'DISPUTE_RESOLUTION', 'WORKER_SWAP', 'SHIFT_QUOTE',
] as const;
const FIELD_CLASS =
  'ao-focus w-full min-h-11 px-3 py-2 text-xs bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]';
const ROW_CLASS =
  'flex flex-wrap items-center justify-between gap-3 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]';
const short = (id: string) => (id.length > 8 ? `${id.slice(0, 8)}…` : id);

export default function V4AdminApprovalsHistoryPanel({ authToken: _authToken, authUser }: V4AdminApprovalsHistoryPanelProps) {
  const [kind, setKind] = useState<string>('');
  const [items, setItems] = useState<ApprovalHistoryItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (cursor: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ limit: '25' });
      if (kind) qs.set('kind', kind);
      if (cursor) qs.set('cursor', cursor);
      const res = await fetch(`/api/v1/approvals/history?${qs.toString()}`, {
        method: 'GET',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'GET' }),
      });
      const body = (await res.json().catch(() => null)) as { items?: ApprovalHistoryItem[]; nextCursor?: string | null; error?: { message?: string } } | null;
      if (!res.ok) {
        setError(body?.error?.message ?? `Approval history unavailable (${res.status})`);
        return;
      }
      const page = body?.items ?? [];
      setItems((prev) => (cursor ? [...prev, ...page] : page));
      setNextCursor(body?.nextCursor ?? null);
    } catch {
      setError('Approval history could not be loaded. Check your connection and retry.');
    } finally {
      setLoading(false);
    }
  }, [kind]);

  useEffect(() => {
    void load(null);
  }, [load]);

  if (authUser && authUser.role !== 'ADMIN') {
    return <p role="alert" className="text-xs text-[var(--ao-danger-fg)]">Only ADMIN may read the approval ledger.</p>;
  }

  return (
    <section className="min-w-0 max-w-full space-y-4" aria-label="Approval history">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">Approval History</h2>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-[var(--ao-ink-soft)]" htmlFor="approval-history-kind">Kind</label>
          <select id="approval-history-kind" className={FIELD_CLASS} value={kind} onChange={(e) => setKind(e.target.value)}>
            {KIND_OPTIONS.map((k) => (
              <option key={k || 'ALL'} value={k}>{k || 'All kinds'}</option>
            ))}
          </select>
          <Button variant="secondary" onClick={() => void load(null)} disabled={loading}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh
          </Button>
        </div>
      </div>
      <p className="text-xs text-[var(--ao-muted)]">Append-only ledger of finalized decisions. Ids are shown truncated; no personal details are displayed.</p>
      {error && <div role="alert" className="flex items-start gap-2 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]">{error}</div>}
      {!error && !loading && items.length === 0 && (
        <div className="p-6 text-center rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-1">
          <p className="text-sm font-medium text-[var(--ao-ink)]">No decisions recorded yet</p>
        </div>
      )}
      <ul className="space-y-3">
        {items.map((it) => (
          <li key={it.id} className={ROW_CLASS}>
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold text-[var(--ao-ink)] truncate">{it.kind}</p>
              <p className="text-xs text-[var(--ao-ink-soft)]">{it.reason}</p>
              <p className="font-mono text-xs text-[var(--ao-muted)]">maker {short(it.makerUserId)} · checker {short(it.checkerUserId)} · target {short(it.targetId)} v{it.targetVersion}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <StatusPill tone={it.decision === 'APPROVED' ? 'success' : 'danger'} label={it.decision} />
              <StatusPill tone={it.stepUpRecorded ? 'petrol' : 'neutral'} label={it.stepUpRecorded ? 'Step-up recorded' : 'No step-up'} />
              <span className="text-xs text-[var(--ao-muted)] ao-tabular">{it.createdAt}</span>
            </div>
          </li>
        ))}
      </ul>
      {nextCursor && (
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => void load(nextCursor)} disabled={loading}>Load more</Button>
        </div>
      )}
    </section>
  );
}
