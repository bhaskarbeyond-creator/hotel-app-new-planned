/**
 * AtithiOps — Wave B11: admin.approvals.inbox bound to the REAL unified approval queue.
 *
 * Item shape is the one returned by GET /api/v1/approvals/queue (server/unifiedApprovalsApi.ts): six kinds
 * (BOOKING_CORRECTION, TENANT_FEATURE_FLAG, AGENCY_COMPLIANCE_DOC, DISPUTE_RESOLUTION, WORKER_SWAP, SHIFT_QUOTE).
 * The muster categories of the gm25 placeholder (MUSTER_OVERRIDE, PAYOUT_RELEASE, CREDIT_LIMIT, WAIVER) have no
 * backing in unifiedApprovalsApi and are intentionally not rendered.
 *
 * Decide: POST /api/v1/approvals/:kind/:targetId/decide with body { decision, expectedRowVersion, reason }.
 * High-risk kinds (requiresMfaStepUp) first obtain an intent-bound step-up grant through
 * POST /api/v1/auth/mfa/step-up with the EXACT same body object, then send it as `X-MFA-Step-Up`.
 * The server re-checks Maker != Checker, row version and the grant; the client never decides those itself.
 */
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { buildCookieRequestHeaders } from '../domain/productApiClient';
import { Button, StatusPill } from '../ui';

export interface UnifiedApprovalItem {
  id: string;
  targetId: string;
  tenantId: string;
  kind: string;
  status: string;
  makerUserId: string;
  rowVersion: number;
  summary: string;
  reason: string;
  bookingId: string | null;
  propertyId: string | null;
  requiresMfaStepUp: boolean;
  canDecide: boolean;
  createdAt: string;
  expiresAt: string | null;
}

type ErrBody = { error?: { code?: string; message?: string } };
const FIELD_CLASS =
  'ao-focus w-full min-h-11 px-3 py-2 text-xs bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]';
const ROW_CLASS =
  'flex flex-col gap-3 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]';
const short = (id: string) => (id.length > 8 ? `${id.slice(0, 8)}…` : id);

export interface V4AdminUnifiedApprovalsInboxPanelProps {
  authToken?: string | null;
  authUser?: { role: string } | null;
}

export default function V4AdminUnifiedApprovalsInboxPanel({ authToken: _authToken, authUser }: V4AdminUnifiedApprovalsInboxPanelProps) {
  const [items, setItems] = useState<UnifiedApprovalItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reasonById, setReasonById] = useState<Record<string, string>>({});
  const [totpById, setTotpById] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/approvals/queue?limit=25', {
        method: 'GET',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'GET' }),
      });
      const body = (await res.json().catch(() => null)) as ({ items?: UnifiedApprovalItem[] } & ErrBody) | null;
      if (!res.ok) {
        setError(body?.error?.message ?? `Approval queue unavailable (${res.status})`);
        return;
      }
      setItems(body?.items ?? []);
    } catch {
      setError('Approval queue could not be loaded. Check your connection and retry.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (item: UnifiedApprovalItem, decision: 'APPROVED' | 'REJECTED') => {
    const reason = (reasonById[item.id] ?? '').trim();
    if (reason.length < 5 || reason.length > 240) {
      setError('Enter a reason of 5 to 240 characters before deciding.');
      return;
    }
    const path = `/api/v1/approvals/${encodeURIComponent(item.kind)}/${encodeURIComponent(item.targetId)}/decide`;
    // One body object, serialized once, used for both the step-up intent and the decide call.
    const body = { decision, expectedRowVersion: item.rowVersion, reason };
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      const headers: Record<string, string> = buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true });
      if (item.requiresMfaStepUp) {
        const code = (totpById[item.id] ?? '').trim();
        if (!/^\d{6}$/.test(code)) {
          setError('Enter the 6-digit authenticator code to obtain a step-up grant for this high-risk decision.');
          return;
        }
        const su = await fetch('/api/v1/auth/mfa/step-up', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({ action: 'UNIFIED_APPROVAL_DECIDE', method: 'POST', path, targetId: item.targetId, body, code }),
        });
        const suBody = (await su.json().catch(() => null)) as ({ stepUpToken?: string } & ErrBody) | null;
        if (!su.ok || !suBody?.stepUpToken) {
          setError(suBody?.error?.message ?? `Step-up was not granted (${su.status}).`);
          return;
        }
        headers['X-MFA-Step-Up'] = suBody.stepUpToken;
      }
      const res = await fetch(path, { method: 'POST', credentials: 'include', headers, body: JSON.stringify(body) });
      const resBody = (await res.json().catch(() => null)) as ErrBody | null;
      if (!res.ok) {
        setError(resBody?.error?.message ?? `Decision was not recorded (${res.status}${resBody?.error?.code ? ` ${resBody.error.code}` : ''}).`);
        return;
      }
      setNotice(`${decision === 'APPROVED' ? 'Approved' : 'Rejected'} ${item.kind.replace(/_/g, ' ').toLowerCase()}.`);
      setReasonById((prev) => ({ ...prev, [item.id]: '' }));
      setTotpById((prev) => ({ ...prev, [item.id]: '' }));
      await load();
    } catch {
      setError('The decision could not be sent. Check your connection and retry.');
    } finally {
      setBusyId(null);
    }
  };

  if (authUser && authUser.role !== 'ADMIN') {
    return <p role="alert" className="text-xs text-[var(--ao-danger-fg)]">Only ADMIN may decide unified approvals.</p>;
  }

  return (
    <section className="min-w-0 max-w-full space-y-4" aria-label="Approvals inbox">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">Approvals</h2>
        <Button variant="secondary" onClick={() => void load()} disabled={loading}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh
        </Button>
      </div>
      <p className="text-xs text-[var(--ao-muted)]">Maker and checker must be different people. High-risk decisions need a fresh authenticator code for a single-use step-up grant.</p>
      {notice && <div role="status" className="flex items-center gap-2 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-xs text-[var(--ao-success-fg)]">{notice}</div>}
      {error && <div role="alert" className="flex items-start gap-2 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]">{error}</div>}
      {!error && !loading && items.length === 0 && (
        <div className="p-6 text-center rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-1">
          <p className="text-sm font-medium text-[var(--ao-ink)]">Nothing is waiting for a decision</p>
        </div>
      )}
      <ul className="space-y-3">
        {items.map((it) => (
          <li key={it.id} className={ROW_CLASS}>
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold text-[var(--ao-ink)] break-words">{it.summary}</p>
              <p className="text-xs text-[var(--ao-ink-soft)]">{it.reason}</p>
              <p className="font-mono text-xs text-[var(--ao-muted)]">{it.kind} · maker {short(it.makerUserId)} · v{it.rowVersion}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone={it.requiresMfaStepUp ? 'warn' : 'neutral'} label={it.requiresMfaStepUp ? 'Step-up required' : 'No step-up'} />
              {!it.canDecide && <StatusPill tone="neutral" label="Not decidable by you" />}
            </div>
            {it.canDecide && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[var(--ao-border)]">
                <label className="space-y-1">
                  <span className="text-xs text-[var(--ao-muted)]">Reason (5–240 characters)</span>
                  <input
                    className={FIELD_CLASS}
                    value={reasonById[it.id] ?? ''}
                    maxLength={240}
                    onChange={(e) => setReasonById((prev) => ({ ...prev, [it.id]: e.target.value }))}
                  />
                </label>
                {it.requiresMfaStepUp && (
                  <label className="space-y-1">
                    <span className="text-xs text-[var(--ao-muted)]">Authenticator code</span>
                    <input
                      className={FIELD_CLASS}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={totpById[it.id] ?? ''}
                      onChange={(e) => setTotpById((prev) => ({ ...prev, [it.id]: e.target.value }))}
                    />
                  </label>
                )}
                <div className="flex flex-wrap items-end gap-2">
                  <Button variant="primary" disabled={busyId === it.id} onClick={() => void decide(it, 'APPROVED')}>Approve</Button>
                  <Button variant="danger" disabled={busyId === it.id} onClick={() => void decide(it, 'REJECTED')}>Reject</Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
