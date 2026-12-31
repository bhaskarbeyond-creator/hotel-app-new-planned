/**
 * AtithiOps V14.55 — Wave E Commercial, GST Ledger, Non-Cash Credits,
 * Approved Ad Slots & Referrals Panel (Lazy-Loaded, Live-First PG16)
 *
 * Tabs: GST Invoices, Credit/Debit Notes, Service Credits (Non-Cash),
 * Approved Ad Slots, Referral Attribution.
 * Zero fake revenue/credit numbers when offline — strictly `previewData: null`.
 */
import React, { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Coins, FileMinus2, FileSpreadsheet, Megaphone, UserPlus } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import {
  Button,
  GstSplitDonut,
  SettlementWaterfall,
  StatusPill,
  SurfaceCard,
  type StatusPillTone,
} from '../ui';
import { usePilotOpsResource, type PilotOpsResourceState } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  APPROVED_AD_SLOT_TYPES,
  COMMERCIAL_LIVE_BADGE,
  COMMERCIAL_OFFLINE_BADGE,
  approvedAdSlotPageSchema,
  createApprovedAdSlot,
  createReferral,
  fetchApprovedAdSlots,
  fetchGstAdjustmentNotes,
  fetchGstInvoices,
  fetchReferrals,
  fetchServiceCreditBalance,
  fetchServiceCredits,
  gstAdjustmentNotePageSchema,
  gstInvoicePageSchema,
  issueGstAdjustmentNote,
  issueGstInvoice,
  postServiceCreditEntry,
  referralPageSchema,
  serviceCreditBalanceSchema,
  serviceCreditPageSchema,
  type ApprovedAdSlotRecord,
  type ApprovedAdSlotType,
  type GstAdjustmentNoteRecord,
  type GstInvoiceRecord,
  type ReferralAttributionRecord,
  type ServiceCreditBalance,
  type ServiceCreditEntryRecord,
} from '../domain/waveEClient';
import type { KeysetPage } from '../domain/waveCClient';

type CommercialTab = 'invoices' | 'notes' | 'credits' | 'ads' | 'referrals';

export interface CommercialOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatPaiseInr(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = abs / 100;
  return `${sign}₹${rupees.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const BADGE_TONES: Record<string, StatusPillTone> = {
  CN: 'warn',
  DN: 'petrol',
  GRANT: 'success',
  CONSUME: 'neutral',
  EXPIRE: 'danger',
  SPONSORED_URGENT_SHIFT: 'petrol',
  PREFERRED_AGENCY: 'success',
  B2B_PARTNER_CARD: 'neutral',
  ACTIVE: 'success',
  PAUSED: 'warn',
};

function CommercialBadge({ value }: { value: string }) {
  return <StatusPill tone={BADGE_TONES[value] ?? 'neutral'} label={value} mono />;
}

const FIELD_CLASS =
  'ao-focus w-full min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-xs text-[var(--ao-ink)]';

export function formatCommercialReadError<T>(
  res: Pick<PilotOpsResourceState<T>, 'status' | 'error' | 'errorCode'>
): string | null {
  if (res.status !== 'error' && !(res.status === 'preview' && Boolean(res.error))) {
    return null;
  }
  const code = res.errorCode?.trim();
  if (code === 'HTTP_401' || code === 'UNAUTHORIZED') {
    return 'HTTP_401: Session expired or unauthorized — sign in again and retry.';
  }
  if (code === 'HTTP_503' || code === 'SERVICE_UNAVAILABLE') {
    return 'HTTP_503: Live service temporarily unavailable — retry in a moment.';
  }
  if (code === 'NETWORK_ERROR' || code === 'HTTP_0') {
    return 'NETWORK_ERROR: Unable to reach server — check connection and retry.';
  }
  const rawMsg = res.error?.trim() || 'Unable to load commercial records — retry.';
  const safeMsg =
    /\b(select|insert|update|delete|from|where)\b|bearer\s+[a-z0-9._-]+|eyj[a-z0-9._-]+|postgres:\/\//i.test(
      rawMsg
    )
      ? 'Unable to load live commercial records — retry in a moment.'
      : rawMsg;
  return code ? `${code}: ${safeMsg}` : safeMsg;
}

export function CommercialOpsPanel({ authToken, authUser }: CommercialOpsPanelProps) {
  const [activeTab, setActiveTab] = useState<CommercialTab>('invoices');
  const [sortKey, setSortKey] = useState<string>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [cursor, setCursor] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Admin invoice form state
  const [invOrgId, setInvOrgId] = useState('');
  const [invTaxable, setInvTaxable] = useState('100000');
  const [invGst, setInvGst] = useState('18000');
  const [invSac, setInvSac] = useState('998513');
  const [invDate, setInvDate] = useState('2026-12-27');

  // Admin adjustment note form state
  const [noteInvoiceId, setNoteInvoiceId] = useState('');
  const [noteKind, setNoteKind] = useState<'CN' | 'DN'>('CN');
  const [noteAmount, setNoteAmount] = useState('5000');
  const [noteReason, setNoteReason] = useState('');
  const [noteDate, setNoteDate] = useState('2026-12-27');

  // Service credits form state
  const [balanceOrgLookup, setBalanceOrgLookup] = useState('');
  const [creditOrgId, setCreditOrgId] = useState('');
  const [creditKind, setCreditKind] = useState<'GRANT' | 'CONSUME' | 'EXPIRE'>('CONSUME');
  const [creditDelta, setCreditDelta] = useState('10000');
  const [creditNote, setCreditNote] = useState('');

  // Ad slot form state
  const [slotType, setSlotType] = useState<ApprovedAdSlotType>('SPONSORED_URGENT_SHIFT');
  const [slotSponsorId, setSlotSponsorId] = useState('');
  const [slotTitle, setSlotTitle] = useState('');
  const [slotStartsAt, setSlotStartsAt] = useState('2026-12-27T08:00:00Z');
  const [slotEndsAt, setSlotEndsAt] = useState('2027-01-10T08:00:00Z');

  // Referral form state
  const [refReferrerId, setRefReferrerId] = useState('');
  const [refReferredId, setRefReferredId] = useState('');
  const [refCode, setRefCode] = useState('');

  const hasAuth = Boolean(authToken);
  const role = authUser?.role ?? null;
  const isAdmin = role === 'ADMIN';
  const isBuyer = role === 'BUYER';
  const isAgency = role === 'AGENCY';
  const isWorker = role === 'WORKER';
  const canReadCommercial = hasAuth && !isWorker;
  const showMarketplaceTabs = !isBuyer && !isAgency && !isWorker;
  const canAccessMarketplace = hasAuth && showMarketplaceTabs;
  const effectiveTab: CommercialTab =
    !showMarketplaceTabs && (activeTab === 'ads' || activeTab === 'referrals')
      ? 'invoices'
      : activeTab;

  const switchTab = (next: CommercialTab) => {
    setActiveTab(next);
    setSortKey('createdAt');
    setSortDir('desc');
    setCursor(null);
    setActionMsg(null);
    setActionErr(null);
  };

  const trimmedLookup = balanceOrgLookup.trim();
  const validAdminLookup = isAdmin && UUID_RE.test(trimmedLookup);
  const resourceKey = `${authUser?.tenantId ?? 'anon'}:${effectiveTab}:${sortKey}:${sortDir}:${cursor ?? ''}:${validAdminLookup ? trimmedLookup : ''}`;

  const invoicesRes = usePilotOpsResource<KeysetPage<GstInvoiceRecord>>({
    authToken: canReadCommercial && effectiveTab === 'invoices' ? authToken : null,
    enabled: canReadCommercial && effectiveTab === 'invoices',
    resourceKey,
    loader: (tok) => fetchGstInvoices(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: gstInvoicePageSchema,
    previewData: null,
  });

  const notesRes = usePilotOpsResource<KeysetPage<GstAdjustmentNoteRecord>>({
    authToken: canReadCommercial && effectiveTab === 'notes' ? authToken : null,
    enabled: canReadCommercial && effectiveTab === 'notes',
    resourceKey,
    loader: (tok) => fetchGstAdjustmentNotes(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: gstAdjustmentNotePageSchema,
    previewData: null,
  });

  const creditsRes = usePilotOpsResource<KeysetPage<ServiceCreditEntryRecord>>({
    authToken: canReadCommercial && effectiveTab === 'credits' ? authToken : null,
    enabled: canReadCommercial && effectiveTab === 'credits',
    resourceKey,
    loader: (tok) =>
      fetchServiceCredits(tok, {
        sort: sortKey,
        dir: sortDir,
        limit: 25,
        cursor,
        ...(validAdminLookup ? { orgUserId: trimmedLookup } : {}),
      }),
    schema: serviceCreditPageSchema,
    previewData: null,
  });

  const balanceEnabled = canReadCommercial && effectiveTab === 'credits' && (!isAdmin || validAdminLookup);
  const balanceRes = usePilotOpsResource<ServiceCreditBalance>({
    authToken: balanceEnabled ? authToken : null,
    enabled: balanceEnabled,
    resourceKey: `bal:${authUser?.tenantId ?? 'anon'}:${validAdminLookup ? trimmedLookup : 'self'}`,
    loader: (tok) => fetchServiceCreditBalance(tok, isAdmin ? trimmedLookup : undefined),
    schema: serviceCreditBalanceSchema,
    previewData: null,
  });

  const adSlotsRes = usePilotOpsResource<KeysetPage<ApprovedAdSlotRecord>>({
    authToken: canAccessMarketplace && effectiveTab === 'ads' ? authToken : null,
    enabled: canAccessMarketplace && effectiveTab === 'ads',
    resourceKey,
    loader: (tok) => fetchApprovedAdSlots(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: approvedAdSlotPageSchema,
    previewData: null,
  });

  const referralsRes = usePilotOpsResource<KeysetPage<ReferralAttributionRecord>>({
    authToken: canAccessMarketplace && effectiveTab === 'referrals' ? authToken : null,
    enabled: canAccessMarketplace && effectiveTab === 'referrals',
    resourceKey,
    loader: (tok) => fetchReferrals(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: referralPageSchema,
    previewData: null,
  });

  const handleSort = (nextKey: string, nextDir: 'asc' | 'desc') => {
    setSortKey(nextKey);
    setSortDir(nextDir);
    setCursor(null);
  };

  const handleIssueInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isAdmin) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await issueGstInvoice(authToken, {
      orgUserId: invOrgId.trim(),
      taxablePaise: Number(invTaxable),
      gstPaise: Number(invGst),
      sacCode: invSac.trim(),
      issueDate: invDate.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setActionMsg(`Issued immutable invoice ${res.data.invoiceNumber} (${formatPaiseInr(res.data.totalPaise)}).`);
    invoicesRes.reload();
  };

  const handleIssueNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isAdmin) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await issueGstAdjustmentNote(authToken, {
      invoiceId: noteInvoiceId.trim(),
      noteKind,
      amountPaise: Number(noteAmount),
      reason: noteReason.trim(),
      issueDate: noteDate.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setNoteReason('');
    setActionMsg(`Issued ${res.data.noteKind} ${res.data.noteNumber} (${formatPaiseInr(res.data.amountPaise)}).`);
    notesRes.reload();
  };

  const handlePostCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || isWorker) return;
    const rawAbs = Math.abs(Math.trunc(Number(creditDelta)));
    if (!Number.isSafeInteger(rawAbs) || rawAbs <= 0) {
      setActionErr('Enter a positive integer amount in paise.');
      return;
    }
    const kind = isAdmin ? creditKind : 'CONSUME';
    const deltaPaise = kind === 'GRANT' ? rawAbs : -rawAbs;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await postServiceCreditEntry(authToken, {
      ...(isAdmin ? { orgUserId: creditOrgId.trim() } : {}),
      entryKind: kind,
      deltaPaise,
      referenceNote: creditNote.trim(),
      idempotencyKey: `cred-${crypto.randomUUID()}`,
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setCreditNote('');
    setActionMsg(
      `${res.data.entryKind} recorded (${formatPaiseInr(res.data.deltaPaise)})${
        res.data.balanceAfterPaise !== undefined ? ` · balance ${formatPaiseInr(res.data.balanceAfterPaise)}` : ''
      }.`
    );
    creditsRes.reload();
    if (balanceEnabled) balanceRes.reload();
  };

  const handleCreateAdSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isAdmin) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await createApprovedAdSlot(authToken, {
      slotType,
      sponsorUserId: slotSponsorId.trim(),
      title: slotTitle.trim(),
      active: true,
      startsAt: slotStartsAt.trim(),
      endsAt: slotEndsAt.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setSlotTitle('');
    setActionMsg(`Published approved ad slot "${res.data.title}" (${res.data.slotType}).`);
    adSlotsRes.reload();
  };

  const handleCreateReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || isWorker) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await createReferral(authToken, {
      referrerUserId: isAdmin ? refReferrerId.trim() : authUser?.sub ?? '',
      referredUserId: refReferredId.trim(),
      attributionCode: refCode.trim().toUpperCase(),
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setRefReferredId('');
    setRefCode('');
    setActionMsg(`First-intro referral attribution logged (${res.data.attributionCode}).`);
    referralsRes.reload();
  };

  const invoiceCols = useMemo<ColumnDef<GstInvoiceRecord, unknown>[]>(
    () => [
      {
        id: 'invoiceNumber',
        header: 'Rule 46 Serial',
        accessorKey: 'invoiceNumber',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono tabular-nums">{String(getValue())}</span>,
      },
      {
        id: 'fyCode',
        header: 'FY',
        accessorKey: 'fyCode',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono tabular-nums">{String(getValue())}</span>,
      },
      {
        id: 'sacCode',
        header: 'SAC',
        accessorKey: 'sacCode',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono tabular-nums">{String(getValue())}</span>,
      },
      {
        id: 'issueDate',
        header: 'Issue Date',
        accessorKey: 'issueDate',
        cell: ({ getValue }) => <span className="font-mono tabular-nums">{String(getValue())}</span>,
      },
      {
        id: 'taxablePaise',
        header: 'Taxable',
        accessorKey: 'taxablePaise',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono tabular-nums">{formatPaiseInr(Number(getValue()))}</span>,
      },
      {
        id: 'gstPaise',
        header: 'GST',
        accessorKey: 'gstPaise',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono tabular-nums">{formatPaiseInr(Number(getValue()))}</span>,
      },
      {
        id: 'totalPaise',
        header: 'Total',
        accessorKey: 'totalPaise',
        cell: ({ getValue }) => (
          <span className="font-mono font-semibold tabular-nums">{formatPaiseInr(Number(getValue()))}</span>
        ),
      },
    ],
    []
  );

  const noteCols = useMemo<ColumnDef<GstAdjustmentNoteRecord, unknown>[]>(
    () => [
      {
        id: 'noteNumber',
        header: 'Note Serial',
        accessorKey: 'noteNumber',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono tabular-nums">{String(getValue())}</span>,
      },
      {
        id: 'noteKind',
        header: 'Kind',
        accessorKey: 'noteKind',
        enableSorting: false,
        cell: ({ getValue }) => <CommercialBadge value={String(getValue())} />,
      },
      {
        id: 'fyCode',
        header: 'FY',
        accessorKey: 'fyCode',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono tabular-nums">{String(getValue())}</span>,
      },
      {
        id: 'issueDate',
        header: 'Issue Date',
        accessorKey: 'issueDate',
        cell: ({ getValue }) => <span className="font-mono tabular-nums">{String(getValue())}</span>,
      },
      {
        id: 'amountPaise',
        header: 'Amount',
        accessorKey: 'amountPaise',
        cell: ({ getValue }) => <span className="font-mono tabular-nums">{formatPaiseInr(Number(getValue()))}</span>,
      },
      { id: 'reason', header: 'Reason', accessorKey: 'reason', enableSorting: false },
    ],
    []
  );

  const creditCols = useMemo<ColumnDef<ServiceCreditEntryRecord, unknown>[]>(
    () => [
      {
        id: 'entryKind',
        header: 'Type',
        accessorKey: 'entryKind',
        enableSorting: false,
        cell: ({ getValue }) => <CommercialBadge value={String(getValue())} />,
      },
      {
        id: 'deltaPaise',
        header: 'Delta',
        accessorKey: 'deltaPaise',
        cell: ({ getValue }) => <span className="font-mono tabular-nums">{formatPaiseInr(Number(getValue()))}</span>,
      },
      { id: 'referenceNote', header: 'Reference', accessorKey: 'referenceNote', enableSorting: false },
      {
        id: 'createdAt',
        header: 'Logged (UTC)',
        accessorKey: 'createdAt',
        cell: ({ getValue }) => (
          <span className="font-mono tabular-nums text-[var(--ao-muted)]">
            {String(getValue()).slice(0, 16).replace('T', ' ')}
          </span>
        ),
      },
    ],
    []
  );

  const adSlotCols = useMemo<ColumnDef<ApprovedAdSlotRecord, unknown>[]>(
    () => [
      {
        id: 'slotType',
        header: 'Approved Type',
        accessorKey: 'slotType',
        enableSorting: false,
        cell: ({ getValue }) => <CommercialBadge value={String(getValue())} />,
      },
      { id: 'title', header: 'Title', accessorKey: 'title', enableSorting: false },
      {
        id: 'active',
        header: 'State',
        accessorKey: 'active',
        enableSorting: false,
        cell: ({ getValue }) => <CommercialBadge value={getValue() ? 'ACTIVE' : 'PAUSED'} />,
      },
      {
        id: 'startsAt',
        header: 'Starts (UTC)',
        accessorKey: 'startsAt',
        cell: ({ getValue }) => (
          <span className="font-mono tabular-nums text-[var(--ao-muted)]">
            {String(getValue()).slice(0, 16).replace('T', ' ')}
          </span>
        ),
      },
      {
        id: 'endsAt',
        header: 'Ends (UTC)',
        accessorKey: 'endsAt',
        cell: ({ getValue }) => (
          <span className="font-mono tabular-nums text-[var(--ao-muted)]">
            {String(getValue()).slice(0, 16).replace('T', ' ')}
          </span>
        ),
      },
    ],
    []
  );

  const referralCols = useMemo<ColumnDef<ReferralAttributionRecord, unknown>[]>(
    () => [
      { id: 'attributionCode', header: 'Code', accessorKey: 'attributionCode', enableSorting: false },
      {
        id: 'referrerUserId',
        header: 'Referrer',
        accessorKey: 'referrerUserId',
        enableSorting: false,
        cell: ({ getValue }) => (
          <span className="font-mono tabular-nums text-[11px]">{String(getValue()).slice(0, 8)}</span>
        ),
      },
      {
        id: 'referredUserId',
        header: 'Referred',
        accessorKey: 'referredUserId',
        enableSorting: false,
        cell: ({ getValue }) => (
          <span className="font-mono tabular-nums text-[11px]">{String(getValue()).slice(0, 8)}</span>
        ),
      },
      {
        id: 'createdAt',
        header: 'Attributed (UTC)',
        accessorKey: 'createdAt',
        cell: ({ getValue }) => (
          <span className="font-mono tabular-nums text-[var(--ao-muted)]">
            {String(getValue()).slice(0, 16).replace('T', ' ')}
          </span>
        ),
      },
    ],
    []
  );

  const tabs: Array<{ id: CommercialTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'invoices', label: 'GST Invoices', icon: FileSpreadsheet },
    { id: 'notes', label: 'Credit/Debit Notes', icon: FileMinus2 },
    { id: 'credits', label: 'Service Credits (Non-Cash)', icon: Coins },
    ...(showMarketplaceTabs
      ? [
          { id: 'ads' as const, label: 'Approved Ad Slots', icon: Megaphone },
          { id: 'referrals' as const, label: 'Referral Attribution', icon: UserPlus },
        ]
      : []),
  ];

  const activeReadError =
    effectiveTab === 'invoices'
      ? formatCommercialReadError(invoicesRes)
      : effectiveTab === 'notes'
        ? formatCommercialReadError(notesRes)
        : effectiveTab === 'credits'
          ? formatCommercialReadError(creditsRes) ?? (balanceEnabled ? formatCommercialReadError(balanceRes) : null)
          : effectiveTab === 'ads'
            ? formatCommercialReadError(adSlotsRes)
            : formatCommercialReadError(referralsRes);

  const activeReadLoading =
    effectiveTab === 'invoices'
      ? invoicesRes.status === 'loading'
      : effectiveTab === 'notes'
        ? notesRes.status === 'loading'
        : effectiveTab === 'credits'
          ? creditsRes.status === 'loading' || (balanceEnabled && balanceRes.status === 'loading')
          : effectiveTab === 'ads'
            ? adSlotsRes.status === 'loading'
            : referralsRes.status === 'loading';

  const handleRetryActiveRead = () => {
    if (effectiveTab === 'invoices') invoicesRes.reload();
    else if (effectiveTab === 'notes') notesRes.reload();
    else if (effectiveTab === 'credits') {
      creditsRes.reload();
      if (balanceEnabled) balanceRes.reload();
    } else if (effectiveTab === 'ads') adSlotsRes.reload();
    else referralsRes.reload();
  };

  const liveBadge = hasAuth && !activeReadError ? COMMERCIAL_LIVE_BADGE : COMMERCIAL_OFFLINE_BADGE;

  return (
    <section className="space-y-4" data-testid="commercial-ops-panel">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
        <div className="space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
            Finance &amp; GST · Rule 46 Ledger &amp; Credits
          </span>
          <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)]">
            Commercial &amp; GST Ledger
          </h2>
          <p className="text-xs text-[var(--ao-muted)]">
            {!showMarketplaceTabs
              ? 'Immutable Rule 46 GST serials (≤16 chars), append-only CN/DN adjustments, and closed-system non-cash service credits.'
              : 'Immutable Rule 46 GST serials (≤16 chars), append-only CN/DN adjustments, closed-system non-cash credits, approved B2B ad slots, and first-intro referrals.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <StatusPill tone="success" label="Worker fee: ₹0" mono />
          <span data-testid="commercial-source-badge" className="inline-flex w-fit">
            <StatusPill tone={hasAuth && !activeReadError ? 'success' : 'warn'} label={liveBadge} showDot mono />
          </span>
        </div>
      </div>

      <div role="tablist" aria-label="Commercial operations sections" className="flex flex-wrap gap-2">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={effectiveTab === id}
            onClick={() => switchTab(id)}
            className={`ao-focus min-h-11 inline-flex items-center gap-1.5 px-3 rounded-[var(--ao-radius-md)] border text-xs font-medium transition-colors ${
              effectiveTab === id
                ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {!hasAuth && (
        <div
          role="status"
          className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] text-xs text-[var(--ao-warn-fg)]"
        >
          Sign in with a verified business or admin account to load live PG16 GST invoices, notes, and service credits. Zero sample rows are substituted offline.
        </div>
      )}
      {activeReadError && (
        <div
          role="alert"
          data-testid="commercial-ops-error-banner"
          className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]"
        >
          <span className="min-w-0 break-words">{activeReadError}</span>
          <Button
            type="button"
            variant="secondary"
            data-testid="commercial-ops-retry-btn"
            onClick={handleRetryActiveRead}
            disabled={activeReadLoading}
            className="min-h-11 text-xs shrink-0"
          >
            Retry
          </Button>
        </div>
      )}
      {actionMsg && (
        <div
          role="status"
          className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-xs text-[var(--ao-success-fg)]"
        >
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div
          role="alert"
          className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]"
        >
          {actionErr}
        </div>
      )}

      {effectiveTab === 'invoices' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-muted)]">
            <span>
              SAC classifications (e.g. 998513/998514/998519/998596/998315) remain pending external CA sign-off. Issued invoices are immutable.
            </span>
            <span className="font-mono text-[11px] font-semibold text-[var(--ao-petrol)]">
              Formula-safe Tally CSV export in Day-One Ops
            </span>
          </div>
          {hasAuth && isAdmin && (
            <SurfaceCard padding="sm" elevation={1}>
              <form onSubmit={handleIssueInvoice} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Org User UUID</span>
                    <input
                      type="text"
                      required
                      value={invOrgId}
                      onChange={(e) => setInvOrgId(e.target.value)}
                      placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Taxable (paise)</span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      required
                      value={invTaxable}
                      onChange={(e) => setInvTaxable(e.target.value)}
                      className={`${FIELD_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>GST (paise)</span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      required
                      value={invGst}
                      onChange={(e) => setInvGst(e.target.value)}
                      className={`${FIELD_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>SAC Code (6 digits)</span>
                    <input
                      type="text"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                      value={invSac}
                      onChange={(e) => setInvSac(e.target.value)}
                      className={`${FIELD_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Issue Date (YYYY-MM-DD)</span>
                    <input
                      type="text"
                      pattern="\d{4}-\d{2}-\d{2}"
                      required
                      value={invDate}
                      onChange={(e) => setInvDate(e.target.value)}
                      className={`${FIELD_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                </div>
                <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                  Issue Rule 46 GST Invoice
                </Button>
                {Number.isSafeInteger(Number(invTaxable)) &&
                  Number(invTaxable) >= 0 &&
                  Number.isSafeInteger(Number(invGst)) &&
                  Number(invGst) >= 0 && (
                    <GstSplitDonut
                      label="Draft invoice GST preview (CA sign-off pending)"
                      taxableAmountPaise={Number(invTaxable)}
                      gstRateBps={
                        Number(invTaxable) > 0
                          ? Math.round((Number(invGst) / Number(invTaxable)) * 10000)
                          : 1800
                      }
                      size={112}
                      strokeWidth={12}
                    />
                  )}
              </form>
            </SurfaceCard>
          )}
          {invoicesRes.status === 'live' && invoicesRes.data && invoicesRes.data.items.length > 0 && (() => {
            const taxablePaise = invoicesRes.data.items.reduce((s, r) => s + r.taxablePaise, 0);
            const gstPaise = invoicesRes.data.items.reduce((s, r) => s + r.gstPaise, 0);
            const grossPaise = taxablePaise + gstPaise;
            const gstRateBps = taxablePaise > 0 ? Math.round((gstPaise / taxablePaise) * 10000) : 1800;
            return (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-tonal-soft)]">
                    <p className="text-[11px] font-mono text-[var(--ao-muted)] uppercase">Page Taxable</p>
                    <p className="text-lg font-semibold text-[var(--ao-ink)] mt-0.5 font-mono tabular-nums">{formatPaiseInr(taxablePaise)}</p>
                  </div>
                  <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-tonal-soft)]">
                    <p className="text-[11px] font-mono text-[var(--ao-muted)] uppercase">Page GST</p>
                    <p className="text-lg font-semibold text-[var(--ao-ink)] mt-0.5 font-mono tabular-nums">{formatPaiseInr(gstPaise)}</p>
                  </div>
                  <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-tonal-soft)]">
                    <p className="text-[11px] font-mono text-[var(--ao-muted)] uppercase">Page Total</p>
                    <p className="text-lg font-semibold text-[var(--ao-ink)] mt-0.5 font-mono tabular-nums">{formatPaiseInr(grossPaise)}</p>
                  </div>
                  <div className="border border-[var(--ao-success-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-success-bg)]">
                    <p className="text-[11px] font-mono text-[var(--ao-success-fg)] uppercase">Worker Fee Lock</p>
                    <p className="text-lg font-semibold text-[var(--ao-success-fg)] mt-0.5 font-mono tabular-nums">₹0.00</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <SettlementWaterfall
                    mode="invoice"
                    title="Loaded page Invoice Value Bridge (₹0 worker fee separate)"
                    basePayoutPaise={taxablePaise}
                    gstPaise={gstPaise}
                    workerFeePaise={0}
                  />
                  <GstSplitDonut
                    label="Loaded page GST split (illustrative 9% / 9% split)"
                    illustrative
                    taxableAmountPaise={taxablePaise}
                    gstRateBps={gstRateBps}
                  />
                </div>
              </div>
            );
          })()}
          <DataTableShell
            ariaLabel="GST invoices"
            testId="commercial-invoices-table"
            data={invoicesRes.data?.items ?? []}
            columns={invoiceCols}
            loading={invoicesRes.status === 'loading'}
            error={formatCommercialReadError(invoicesRes)}
            emptyMessage={
              invoicesRes.status === 'error'
                ? 'Unable to load GST invoices — use Retry above.'
                : !hasAuth
                  ? 'Sign in with a business or admin account to view live PG16 GST invoices.'
                  : isWorker
                    ? 'GST invoices are restricted to business and admin accounts.'
                    : 'No GST invoices issued yet.'
            }
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={invoicesRes.data?.nextCursor ?? null}
            onNextPage={() => invoicesRes.data?.nextCursor && setCursor(invoicesRes.data.nextCursor)}
            onRefresh={invoicesRes.reload}
          />
        </div>
      )}

      {effectiveTab === 'notes' && (
        <div className="space-y-4">
          <p className="text-xs text-[var(--ao-muted)]">
            Credit notes (CN) and debit notes (DN) are append-only adjustments linked to an existing invoice — original invoices are never mutated.
          </p>
          {hasAuth && isAdmin && (
            <SurfaceCard padding="sm" elevation={1}>
              <form onSubmit={handleIssueNote} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Invoice UUID</span>
                    <input
                      type="text"
                      required
                      value={noteInvoiceId}
                      onChange={(e) => setNoteInvoiceId(e.target.value)}
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Note Kind</span>
                    <select
                      value={noteKind}
                      onChange={(e) => setNoteKind(e.target.value as 'CN' | 'DN')}
                      className={FIELD_CLASS}
                    >
                      <option value="CN">CN (Credit Note)</option>
                      <option value="DN">DN (Debit Note)</option>
                    </select>
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Amount (paise)</span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={noteAmount}
                      onChange={(e) => setNoteAmount(e.target.value)}
                      className={`${FIELD_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Reason (no raw PII)</span>
                    <input
                      type="text"
                      maxLength={200}
                      required
                      value={noteReason}
                      onChange={(e) => setNoteReason(e.target.value)}
                      className={FIELD_CLASS}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Issue Date (YYYY-MM-DD)</span>
                    <input
                      type="text"
                      pattern="\d{4}-\d{2}-\d{2}"
                      required
                      value={noteDate}
                      onChange={(e) => setNoteDate(e.target.value)}
                      className={`${FIELD_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                </div>
                <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                  Issue Adjustment Note
                </Button>
              </form>
            </SurfaceCard>
          )}
          <DataTableShell
            ariaLabel="GST adjustment notes"
            testId="commercial-notes-table"
            data={notesRes.data?.items ?? []}
            columns={noteCols}
            loading={notesRes.status === 'loading'}
            error={formatCommercialReadError(notesRes)}
            emptyMessage={
              notesRes.status === 'error'
                ? 'Unable to load adjustment notes — use Retry above.'
                : !hasAuth
                  ? 'Sign in with a business or admin account to view credit and debit notes.'
                  : isWorker
                    ? 'Adjustment notes are restricted to business and admin accounts.'
                    : 'No adjustment notes issued yet.'
            }
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={notesRes.data?.nextCursor ?? null}
            onNextPage={() => notesRes.data?.nextCursor && setCursor(notesRes.data.nextCursor)}
            onRefresh={notesRes.reload}
          />
        </div>
      )}

      {effectiveTab === 'credits' && (
        <div className="space-y-4">
          <div
            data-testid="non-cash-credits-notice"
            className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] text-xs text-[var(--ao-petrol-dark)]"
          >
            <strong>Closed-system non-cash service credits only.</strong> Non-transferable, non-withdrawable, and redeemable solely for platform service fees — not a cash wallet or PPI.
          </div>

          {canReadCommercial && (
            <SurfaceCard padding="sm" elevation={1} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-[11px] text-[var(--ao-muted)]">Current Live Service Credit Balance</div>
                <div className="text-lg font-semibold font-mono text-[var(--ao-ink)] tabular-nums">
                  {balanceEnabled
                    ? balanceRes.status === 'loading'
                      ? 'Loading…'
                      : balanceRes.status === 'error'
                        ? 'Unavailable — retry above'
                        : balanceRes.data
                          ? formatPaiseInr(balanceRes.data.balancePaise)
                          : '—'
                    : 'Enter org UUID to inspect'}
                </div>
              </div>
              {isAdmin && (
                <input
                  type="text"
                  aria-label="Organization user UUID for balance lookup"
                  value={balanceOrgLookup}
                  onChange={(e) => setBalanceOrgLookup(e.target.value)}
                  placeholder="Org UUID to check balance"
                  className="ao-focus sm:w-80 min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-xs font-mono text-[var(--ao-ink)]"
                />
              )}
            </SurfaceCard>
          )}

          {canReadCommercial && (
            <SurfaceCard padding="sm" elevation={1}>
              <form onSubmit={handlePostCredit} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {isAdmin && (
                    <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                      <span>Org User UUID</span>
                      <input
                        type="text"
                        required
                        value={creditOrgId}
                        onChange={(e) => setCreditOrgId(e.target.value)}
                        className={`${FIELD_CLASS} font-mono`}
                      />
                    </label>
                  )}
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Entry Kind</span>
                    <select
                      value={isAdmin ? creditKind : 'CONSUME'}
                      disabled={!isAdmin}
                      onChange={(e) => setCreditKind(e.target.value as 'GRANT' | 'CONSUME' | 'EXPIRE')}
                      className={`${FIELD_CLASS} disabled:opacity-60`}
                    >
                      {isAdmin && <option value="GRANT">GRANT (+)</option>}
                      <option value="CONSUME">CONSUME (-)</option>
                      {isAdmin && <option value="EXPIRE">EXPIRE (-)</option>}
                    </select>
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Amount (positive paise)</span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={creditDelta}
                      onChange={(e) => setCreditDelta(e.target.value)}
                      className={`${FIELD_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                </div>
                <label className="block text-xs text-[var(--ao-ink-soft)] space-y-1">
                  <span>Reference Note (no raw PII)</span>
                  <input
                    type="text"
                    maxLength={200}
                    required
                    value={creditNote}
                    onChange={(e) => setCreditNote(e.target.value)}
                    placeholder="e.g. Shift booking fee redemption"
                    className={FIELD_CLASS}
                  />
                </label>
                <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                  Post Credit Entry
                </Button>
              </form>
            </SurfaceCard>
          )}

          <DataTableShell
            ariaLabel="Service credit ledger"
            testId="commercial-credits-table"
            data={creditsRes.data?.items ?? []}
            columns={creditCols}
            loading={creditsRes.status === 'loading'}
            error={formatCommercialReadError(creditsRes)}
            emptyMessage={
              creditsRes.status === 'error'
                ? 'Unable to load service credit entries — use Retry above.'
                : !hasAuth
                  ? 'Sign in with a business or admin account to view live service credit entries.'
                  : isWorker
                    ? 'Business service credits are not available to worker accounts.'
                    : 'No service credit entries recorded yet.'
            }
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={creditsRes.data?.nextCursor ?? null}
            onNextPage={() => creditsRes.data?.nextCursor && setCursor(creditsRes.data.nextCursor)}
            onRefresh={creditsRes.reload}
          />
        </div>
      )}

      {showMarketplaceTabs && effectiveTab === 'ads' && (
        <div className="space-y-4">
          <div
            data-testid="approved-ad-slots-notice"
            className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-xs text-[var(--ao-ink-soft)]"
          >
            <strong>Approved B2B slots only:</strong> <code>SPONSORED_URGENT_SHIFT</code>, <code>PREFERRED_AGENCY</code>, and <code>B2B_PARTNER_CARD</code>. Third-party banners, pop-ups, and worker-DB unlocks are strictly disallowed.
          </div>
          {hasAuth && isAdmin && (
            <SurfaceCard padding="sm" elevation={1}>
              <form onSubmit={handleCreateAdSlot} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Approved Slot Type</span>
                    <select
                      value={slotType}
                      onChange={(e) => setSlotType(e.target.value as ApprovedAdSlotType)}
                      className={FIELD_CLASS}
                    >
                      {APPROVED_AD_SLOT_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Sponsor User UUID</span>
                    <input
                      type="text"
                      required
                      value={slotSponsorId}
                      onChange={(e) => setSlotSponsorId(e.target.value)}
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Title (no raw PII)</span>
                    <input
                      type="text"
                      maxLength={120}
                      required
                      value={slotTitle}
                      onChange={(e) => setSlotTitle(e.target.value)}
                      className={FIELD_CLASS}
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Starts At (ISO UTC)</span>
                    <input
                      type="text"
                      required
                      value={slotStartsAt}
                      onChange={(e) => setSlotStartsAt(e.target.value)}
                      className={`${FIELD_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Ends At (ISO UTC)</span>
                    <input
                      type="text"
                      required
                      value={slotEndsAt}
                      onChange={(e) => setSlotEndsAt(e.target.value)}
                      className={`${FIELD_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                </div>
                <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                  Publish Approved Ad Slot
                </Button>
              </form>
            </SurfaceCard>
          )}
          <DataTableShell
            ariaLabel="Approved ad slots"
            testId="commercial-ad-slots-table"
            data={adSlotsRes.data?.items ?? []}
            columns={adSlotCols}
            loading={adSlotsRes.status === 'loading'}
            error={formatCommercialReadError(adSlotsRes)}
            emptyMessage={
              adSlotsRes.status === 'error'
                ? 'Unable to load approved ad slots — use Retry above.'
                : !hasAuth
                  ? 'Sign in to view active approved B2B ad slots.'
                  : 'No approved ad slots published yet.'
            }
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={adSlotsRes.data?.nextCursor ?? null}
            onNextPage={() => adSlotsRes.data?.nextCursor && setCursor(adSlotsRes.data.nextCursor)}
            onRefresh={adSlotsRes.reload}
          />
        </div>
      )}

      {showMarketplaceTabs && effectiveTab === 'referrals' && (
        <div className="space-y-4">
          <p className="text-xs text-[var(--ao-muted)]">
            Append-only first-intro B2B attribution. Self-referrals and worker-funded referral commissions are blocked by schema and API rules.
          </p>
          {canReadCommercial && (
            <SurfaceCard padding="sm" elevation={1}>
              <form onSubmit={handleCreateReferral} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {isAdmin && (
                    <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                      <span>Referrer UUID</span>
                      <input
                        type="text"
                        required
                        value={refReferrerId}
                        onChange={(e) => setRefReferrerId(e.target.value)}
                        className={`${FIELD_CLASS} font-mono`}
                      />
                    </label>
                  )}
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Referred Business UUID</span>
                    <input
                      type="text"
                      required
                      value={refReferredId}
                      onChange={(e) => setRefReferredId(e.target.value)}
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>Attribution Code (A-Z0-9-)</span>
                    <input
                      type="text"
                      pattern="[A-Za-z0-9-]{4,32}"
                      maxLength={32}
                      required
                      value={refCode}
                      onChange={(e) => setRefCode(e.target.value)}
                      placeholder="HYD-REF-01"
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                </div>
                <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                  Log First-Intro Attribution
                </Button>
              </form>
            </SurfaceCard>
          )}
          <DataTableShell
            ariaLabel="Referral attributions"
            testId="commercial-referrals-table"
            data={referralsRes.data?.items ?? []}
            columns={referralCols}
            loading={referralsRes.status === 'loading'}
            error={formatCommercialReadError(referralsRes)}
            emptyMessage={
              referralsRes.status === 'error'
                ? 'Unable to load referral attributions — use Retry above.'
                : !hasAuth
                  ? 'Sign in to view referral attributions.'
                  : 'No referral attributions recorded yet.'
            }
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={referralsRes.data?.nextCursor ?? null}
            onNextPage={() => referralsRes.data?.nextCursor && setCursor(referralsRes.data.nextCursor)}
            onRefresh={referralsRes.reload}
          />
        </div>
      )}
    </section>
  );
}

export default CommercialOpsPanel;
