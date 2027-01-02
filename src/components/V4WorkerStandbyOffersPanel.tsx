/**
 * AtithiOps — Wave B11: worker.schedule.offers adapter over the EXISTING H.2 standby-callouts endpoints.
 *
 * Reads GET /api/v1/standby-callouts/offers/mine (own worker only; server filters w.user_id = caller).
 * Responds with POST /api/v1/standby-callouts/offers/:id/respond { decision: ACCEPT | DECLINE }.
 * The payout/fee fields of the gm25 placeholder are not returned by that API and are not rendered; the only fee
 * shown is the server-fixed workerFeePaise, which is always 0 (₹0). CSRF header is attached by the cookie helper.
 */
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { buildCookieRequestHeaders } from '../domain/productApiClient';
import { Button, StatusPill } from '../ui';

export interface StandbyOfferItem {
  id: string;
  batchId: string;
  bookingId: string;
  bookingTitle: string;
  roleCode: string;
  startsAt: string;
  endsAt: string;
  zoneCode: string | null;
  priorityRank: number;
  channelCode: string;
  derivedStatus: string;
  canRespond: boolean;
  expiresAt: string;
  createdAt: string;
  workerFeePaise: number;
}

const ROW_CLASS =
  'flex flex-col gap-3 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]';

export interface V4WorkerStandbyOffersPanelProps {
  authToken?: string | null;
  authUser?: { role: string } | null;
}

export default function V4WorkerStandbyOffersPanel({ authToken: _authToken, authUser }: V4WorkerStandbyOffersPanelProps) {
  const [items, setItems] = useState<StandbyOfferItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/standby-callouts/offers/mine?limit=25', {
        method: 'GET',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'GET' }),
      });
      const body = (await res.json().catch(() => null)) as { items?: StandbyOfferItem[]; error?: { message?: string } } | null;
      if (!res.ok) {
        setError(body?.error?.message ?? `Offers unavailable (${res.status})`);
        return;
      }
      setItems(body?.items ?? []);
    } catch {
      setError('Offers could not be loaded. Check your connection and retry.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const respond = async (offer: StandbyOfferItem, decision: 'ACCEPT' | 'DECLINE') => {
    setBusyId(offer.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/standby-callouts/offers/${encodeURIComponent(offer.id)}/respond`, {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
        body: JSON.stringify({ decision }),
      });
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        setError(body?.error?.message ?? `Response was not recorded (${res.status}).`);
        return;
      }
      setNotice(decision === 'ACCEPT' ? 'Offer accepted.' : 'Offer declined.');
      await load();
    } catch {
      setError('Your response could not be sent. Check your connection and retry.');
    } finally {
      setBusyId(null);
    }
  };

  if (authUser && authUser.role !== 'WORKER') {
    return <p role="alert" className="text-xs text-[var(--ao-danger-fg)]">Only signed-in workers see standby offers.</p>;
  }

  return (
    <section className="min-w-0 max-w-full space-y-4" aria-label="Shift offers">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">Shift Offers</h2>
        <Button variant="secondary" onClick={() => void load()} disabled={loading}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh
        </Button>
      </div>
      <p className="text-xs text-[var(--ao-muted)]">Worker fee: ₹0 on every offer. Declining carries no reliability penalty.</p>
      {notice && <div role="status" className="flex items-center gap-2 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-xs text-[var(--ao-success-fg)]">{notice}</div>}
      {error && <div role="alert" className="flex items-start gap-2 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]">{error}</div>}
      {!error && !loading && items.length === 0 && (
        <div className="p-6 text-center rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-1">
          <p className="text-sm font-medium text-[var(--ao-ink)]">No shift offers right now</p>
        </div>
      )}
      <ul className="space-y-3">
        {items.map((o) => (
          <li key={o.id} className={ROW_CLASS}>
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold text-[var(--ao-ink)] break-words">{o.bookingTitle}</p>
              <p className="text-xs text-[var(--ao-ink-soft)]">{o.roleCode}{o.zoneCode ? ` · zone ${o.zoneCode}` : ''} · priority {o.priorityRank}</p>
              <p className="font-mono text-xs text-[var(--ao-muted)]">{o.startsAt} → {o.endsAt}</p>
              <p className="text-xs text-[var(--ao-muted)]">expires {o.expiresAt} · worker fee ₹{o.workerFeePaise}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone={o.canRespond ? 'petrol' : 'neutral'} label={o.canRespond ? 'Awaiting your response' : o.derivedStatus} />
              {o.canRespond && (
                <>
                  <Button variant="primary" disabled={busyId === o.id} onClick={() => void respond(o, 'ACCEPT')}>Accept</Button>
                  <Button variant="secondary" disabled={busyId === o.id} onClick={() => void respond(o, 'DECLINE')}>Decline</Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
