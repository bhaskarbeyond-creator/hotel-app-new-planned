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
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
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

const BADGE_CLASSES: Record<string, string> = {
  CN: 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]',
  DN: 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]',
  GRANT: 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]',
  CONSUME: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  EXPIRE: 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FECACA]',
  SPONSORED_URGENT_SHIFT: 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]',
  PREFERRED_AGENCY: 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]',
  B2B_PARTNER_CARD: 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]',
};

function CommercialBadge({ value }: { value: string }) {
  return (
    <span
      className={`inline-flex px-2 py-0.5 text-[11px] font-mono rounded border ${
        BADGE_CLASSES[value] ?? 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]'
      }`}
    >
      {value}
    </span>
  );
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
  const isWorker = role === 'WORKER';
  const canReadCommercial = hasAuth && !isWorker;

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
  const resourceKey = `${authUser?.tenantId ?? 'anon'}:${activeTab}:${sortKey}:${sortDir}:${cursor ?? ''}:${validAdminLookup ? trimmedLookup : ''}`;

  const invoicesRes = usePilotOpsResource<KeysetPage<GstInvoiceRecord>>({
    authToken: canReadCommercial && activeTab === 'invoices' ? authToken : null,
    enabled: canReadCommercial && activeTab === 'invoices',
    resourceKey,
    loader: (tok) => fetchGstInvoices(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: gstInvoicePageSchema,
    previewData: null,
  });

  const notesRes = usePilotOpsResource<KeysetPage<GstAdjustmentNoteRecord>>({
    authToken: canReadCommercial && activeTab === 'notes' ? authToken : null,
    enabled: canReadCommercial && activeTab === 'notes',
    resourceKey,
    loader: (tok) => fetchGstAdjustmentNotes(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: gstAdjustmentNotePageSchema,
    previewData: null,
  });

  const creditsRes = usePilotOpsResource<KeysetPage<ServiceCreditEntryRecord>>({
    authToken: canReadCommercial && activeTab === 'credits' ? authToken : null,
    enabled: canReadCommercial && activeTab === 'credits',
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

  const balanceEnabled = canReadCommercial && activeTab === 'credits' && (!isAdmin || validAdminLookup);
  const balanceRes = usePilotOpsResource<ServiceCreditBalance>({
    authToken: balanceEnabled ? authToken : null,
    enabled: balanceEnabled,
    resourceKey: `bal:${authUser?.tenantId ?? 'anon'}:${validAdminLookup ? trimmedLookup : 'self'}`,
    loader: (tok) => fetchServiceCreditBalance(tok, isAdmin ? trimmedLookup : undefined),
    schema: serviceCreditBalanceSchema,
    previewData: null,
  });

  const adSlotsRes = usePilotOpsResource<KeysetPage<ApprovedAdSlotRecord>>({
    authToken: hasAuth && activeTab === 'ads' ? authToken : null,
    enabled: hasAuth && activeTab === 'ads',
    resourceKey,
    loader: (tok) => fetchApprovedAdSlots(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: approvedAdSlotPageSchema,
    previewData: null,
  });

  const referralsRes = usePilotOpsResource<KeysetPage<ReferralAttributionRecord>>({
    authToken: hasAuth && activeTab === 'referrals' ? authToken : null,
    enabled: hasAuth && activeTab === 'referrals',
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
      { id: 'invoiceNumber', header: 'Rule 46 Serial', accessorKey: 'invoiceNumber', enableSorting: false },
      { id: 'fyCode', header: 'FY', accessorKey: 'fyCode', enableSorting: false },
      { id: 'sacCode', header: 'SAC', accessorKey: 'sacCode', enableSorting: false },
      { id: 'issueDate', header: 'Issue Date', accessorKey: 'issueDate' },
      {
        id: 'taxablePaise',
        header: 'Taxable',
        accessorKey: 'taxablePaise',
        enableSorting: false,
        cell: ({ getValue }) => <span className="tabular-nums">{formatPaiseInr(Number(getValue()))}</span>,
      },
      {
        id: 'gstPaise',
        header: 'GST',
        accessorKey: 'gstPaise',
        enableSorting: false,
        cell: ({ getValue }) => <span className="tabular-nums">{formatPaiseInr(Number(getValue()))}</span>,
      },
      {
        id: 'totalPaise',
        header: 'Total',
        accessorKey: 'totalPaise',
        cell: ({ getValue }) => (
          <span className="font-medium tabular-nums">{formatPaiseInr(Number(getValue()))}</span>
        ),
      },
    ],
    []
  );

  const noteCols = useMemo<ColumnDef<GstAdjustmentNoteRecord, unknown>[]>(
    () => [
      { id: 'noteNumber', header: 'Note Serial', accessorKey: 'noteNumber', enableSorting: false },
      {
        id: 'noteKind',
        header: 'Kind',
        accessorKey: 'noteKind',
        enableSorting: false,
        cell: ({ getValue }) => <CommercialBadge value={String(getValue())} />,
      },
      { id: 'fyCode', header: 'FY', accessorKey: 'fyCode', enableSorting: false },
      { id: 'issueDate', header: 'Issue Date', accessorKey: 'issueDate' },
      {
        id: 'amountPaise',
        header: 'Amount',
        accessorKey: 'amountPaise',
        cell: ({ getValue }) => <span className="tabular-nums">{formatPaiseInr(Number(getValue()))}</span>,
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
        cell: ({ getValue }) => <span className="tabular-nums">{formatPaiseInr(Number(getValue()))}</span>,
      },
      { id: 'referenceNote', header: 'Reference', accessorKey: 'referenceNote', enableSorting: false },
      {
        id: 'createdAt',
        header: 'Logged (UTC)',
        accessorKey: 'createdAt',
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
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
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
      },
      {
        id: 'endsAt',
        header: 'Ends (UTC)',
        accessorKey: 'endsAt',
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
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
        cell: ({ getValue }) => <span className="font-mono text-[11px]">{String(getValue()).slice(0, 8)}</span>,
      },
      {
        id: 'referredUserId',
        header: 'Referred',
        accessorKey: 'referredUserId',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono text-[11px]">{String(getValue()).slice(0, 8)}</span>,
      },
      {
        id: 'createdAt',
        header: 'Attributed (UTC)',
        accessorKey: 'createdAt',
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
      },
    ],
    []
  );

  const tabs: Array<{ id: CommercialTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'invoices', label: 'GST Invoices', icon: FileSpreadsheet },
    { id: 'notes', label: 'Credit/Debit Notes', icon: FileMinus2 },
    { id: 'credits', label: 'Service Credits (Non-Cash)', icon: Coins },
    { id: 'ads', label: 'Approved Ad Slots', icon: Megaphone },
    { id: 'referrals', label: 'Referral Attribution', icon: UserPlus },
  ];

  const liveBadge = hasAuth ? COMMERCIAL_LIVE_BADGE : COMMERCIAL_OFFLINE_BADGE;

  return (
    <section className="space-y-4" data-testid="commercial-ops-panel">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[#0F172A]">Commercial, GST Ledger &amp; Credits</h2>
          <p className="text-xs text-[#475569]">
            Immutable Rule 46 GST serials (&le;16 chars), append-only CN/DN adjustments, closed-system non-cash credits, approved B2B ad slots, and first-intro referrals.
          </p>
        </div>
        <span
          data-testid="commercial-source-badge"
          className={`inline-flex items-center px-2.5 py-1 text-[11px] font-mono rounded border ${
            hasAuth
              ? 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]'
              : 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]'
          }`}
        >
          {liveBadge}
        </span>
      </div>

      <div role="tablist" aria-label="Commercial operations sections" className="flex flex-wrap gap-2">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => switchTab(id)}
            className={`min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded border text-xs font-medium transition-colors ${
              activeTab === id
                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {actionMsg && (
        <div role="status" className="p-3 rounded border border-[#BBF7D0] bg-[#F0FDF4] text-xs text-[#14532D]">
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div role="alert" className="p-3 rounded border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#7F1D1D]">
          {actionErr}
        </div>
      )}

      {activeTab === 'invoices' && (
        <div className="space-y-4">
          <p className="text-xs text-[#475569]">
            SAC classifications (e.g. 998513/998514/998519/998596/998315) remain pending external CA sign-off. Issued invoices are immutable.
          </p>
          {hasAuth && isAdmin && (
            <form onSubmit={handleIssueInvoice} className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Org User UUID</span>
                  <input
                    type="text"
                    required
                    value={invOrgId}
                    onChange={(e) => setInvOrgId(e.target.value)}
                    placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                  />
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Taxable (paise)</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={invTaxable}
                    onChange={(e) => setInvTaxable(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs tabular-nums"
                  />
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>GST (paise)</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={invGst}
                    onChange={(e) => setInvGst(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs tabular-nums"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs text-[#334155] space-y-1">
                  <span>SAC Code (6 digits)</span>
                  <input
                    type="text"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    value={invSac}
                    onChange={(e) => setInvSac(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                  />
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Issue Date (YYYY-MM-DD)</span>
                  <input
                    type="text"
                    pattern="\d{4}-\d{2}-\d{2}"
                    required
                    value={invDate}
                    onChange={(e) => setInvDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-4 rounded bg-[#0F172A] text-white text-xs font-medium disabled:opacity-50"
              >
                Issue Rule 46 GST Invoice
              </button>
            </form>
          )}
          <DataTableShell
            ariaLabel="GST invoices"
            testId="commercial-invoices-table"
            data={invoicesRes.data?.items ?? []}
            columns={invoiceCols}
            loading={invoicesRes.status === 'loading'}
            error={invoicesRes.error}
            emptyMessage={
              !hasAuth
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

      {activeTab === 'notes' && (
        <div className="space-y-4">
          <p className="text-xs text-[#475569]">
            Credit notes (CN) and debit notes (DN) are append-only adjustments linked to an existing invoice — original invoices are never mutated.
          </p>
          {hasAuth && isAdmin && (
            <form onSubmit={handleIssueNote} className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Invoice UUID</span>
                  <input
                    type="text"
                    required
                    value={noteInvoiceId}
                    onChange={(e) => setNoteInvoiceId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                  />
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Note Kind</span>
                  <select
                    value={noteKind}
                    onChange={(e) => setNoteKind(e.target.value as 'CN' | 'DN')}
                    className="w-full min-h-[44px] px-2 rounded border border-[#CBD5E1] bg-white text-xs"
                  >
                    <option value="CN">CN (Credit Note)</option>
                    <option value="DN">DN (Debit Note)</option>
                  </select>
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Amount (paise)</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={noteAmount}
                    onChange={(e) => setNoteAmount(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs tabular-nums"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Reason (no raw PII)</span>
                  <input
                    type="text"
                    maxLength={200}
                    required
                    value={noteReason}
                    onChange={(e) => setNoteReason(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs"
                  />
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Issue Date (YYYY-MM-DD)</span>
                  <input
                    type="text"
                    pattern="\d{4}-\d{2}-\d{2}"
                    required
                    value={noteDate}
                    onChange={(e) => setNoteDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-4 rounded bg-[#0F172A] text-white text-xs font-medium disabled:opacity-50"
              >
                Issue Adjustment Note
              </button>
            </form>
          )}
          <DataTableShell
            ariaLabel="GST adjustment notes"
            testId="commercial-notes-table"
            data={notesRes.data?.items ?? []}
            columns={noteCols}
            loading={notesRes.status === 'loading'}
            error={notesRes.error}
            emptyMessage={
              !hasAuth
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

      {activeTab === 'credits' && (
        <div className="space-y-4">
          <div
            data-testid="non-cash-credits-notice"
            className="p-3 rounded border border-[#BFDBFE] bg-[#EFF6FF] text-xs text-[#1E3A8A]"
          >
            <strong>Closed-system non-cash service credits only.</strong> Non-transferable, non-withdrawable, and redeemable solely for platform service fees — not a cash wallet or PPI.
          </div>

          {canReadCommercial && (
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-[11px] text-[#475569]">Current Live Service Credit Balance</div>
                <div className="text-lg font-semibold text-[#0F172A] tabular-nums">
                  {balanceEnabled
                    ? balanceRes.status === 'loading'
                      ? 'Loading…'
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
                  className="sm:w-80 min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                />
              )}
            </div>
          )}

          {canReadCommercial && (
            <form onSubmit={handlePostCredit} className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {isAdmin && (
                  <label className="text-xs text-[#334155] space-y-1">
                    <span>Org User UUID</span>
                    <input
                      type="text"
                      required
                      value={creditOrgId}
                      onChange={(e) => setCreditOrgId(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                    />
                  </label>
                )}
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Entry Kind</span>
                  <select
                    value={isAdmin ? creditKind : 'CONSUME'}
                    disabled={!isAdmin}
                    onChange={(e) => setCreditKind(e.target.value as 'GRANT' | 'CONSUME' | 'EXPIRE')}
                    className="w-full min-h-[44px] px-2 rounded border border-[#CBD5E1] bg-white text-xs disabled:opacity-60"
                  >
                    {isAdmin && <option value="GRANT">GRANT (+)</option>}
                    <option value="CONSUME">CONSUME (-)</option>
                    {isAdmin && <option value="EXPIRE">EXPIRE (-)</option>}
                  </select>
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Amount (positive paise)</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={creditDelta}
                    onChange={(e) => setCreditDelta(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs tabular-nums"
                  />
                </label>
              </div>
              <label className="block text-xs text-[#334155] space-y-1">
                <span>Reference Note (no raw PII)</span>
                <input
                  type="text"
                  maxLength={200}
                  required
                  value={creditNote}
                  onChange={(e) => setCreditNote(e.target.value)}
                  placeholder="e.g. Shift booking fee redemption"
                  className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs"
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-4 rounded bg-[#0F172A] text-white text-xs font-medium disabled:opacity-50"
              >
                Post Credit Entry
              </button>
            </form>
          )}

          <DataTableShell
            ariaLabel="Service credit ledger"
            testId="commercial-credits-table"
            data={creditsRes.data?.items ?? []}
            columns={creditCols}
            loading={creditsRes.status === 'loading'}
            error={creditsRes.error}
            emptyMessage={
              !hasAuth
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

      {activeTab === 'ads' && (
        <div className="space-y-4">
          <div
            data-testid="approved-ad-slots-notice"
            className="p-3 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#334155]"
          >
            <strong>Approved B2B slots only:</strong> <code>SPONSORED_URGENT_SHIFT</code>, <code>PREFERRED_AGENCY</code>, and <code>B2B_PARTNER_CARD</code>. Third-party banners, pop-ups, and worker-DB unlocks are strictly disallowed.
          </div>
          {hasAuth && isAdmin && (
            <form onSubmit={handleCreateAdSlot} className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Approved Slot Type</span>
                  <select
                    value={slotType}
                    onChange={(e) => setSlotType(e.target.value as ApprovedAdSlotType)}
                    className="w-full min-h-[44px] px-2 rounded border border-[#CBD5E1] bg-white text-xs"
                  >
                    {APPROVED_AD_SLOT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Sponsor User UUID</span>
                  <input
                    type="text"
                    required
                    value={slotSponsorId}
                    onChange={(e) => setSlotSponsorId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                  />
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Title (no raw PII)</span>
                  <input
                    type="text"
                    maxLength={120}
                    required
                    value={slotTitle}
                    onChange={(e) => setSlotTitle(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Starts At (ISO UTC)</span>
                  <input
                    type="text"
                    required
                    value={slotStartsAt}
                    onChange={(e) => setSlotStartsAt(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                  />
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Ends At (ISO UTC)</span>
                  <input
                    type="text"
                    required
                    value={slotEndsAt}
                    onChange={(e) => setSlotEndsAt(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-4 rounded bg-[#0F172A] text-white text-xs font-medium disabled:opacity-50"
              >
                Publish Approved Ad Slot
              </button>
            </form>
          )}
          <DataTableShell
            ariaLabel="Approved ad slots"
            testId="commercial-ad-slots-table"
            data={adSlotsRes.data?.items ?? []}
            columns={adSlotCols}
            loading={adSlotsRes.status === 'loading'}
            error={adSlotsRes.error}
            emptyMessage={!hasAuth ? 'Sign in to view active approved B2B ad slots.' : 'No approved ad slots published yet.'}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={adSlotsRes.data?.nextCursor ?? null}
            onNextPage={() => adSlotsRes.data?.nextCursor && setCursor(adSlotsRes.data.nextCursor)}
            onRefresh={adSlotsRes.reload}
          />
        </div>
      )}

      {activeTab === 'referrals' && (
        <div className="space-y-4">
          <p className="text-xs text-[#475569]">
            Append-only first-intro B2B attribution. Self-referrals and worker-funded referral commissions are blocked by schema and API rules.
          </p>
          {canReadCommercial && (
            <form onSubmit={handleCreateReferral} className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {isAdmin && (
                  <label className="text-xs text-[#334155] space-y-1">
                    <span>Referrer UUID</span>
                    <input
                      type="text"
                      required
                      value={refReferrerId}
                      onChange={(e) => setRefReferrerId(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                    />
                  </label>
                )}
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Referred Business UUID</span>
                  <input
                    type="text"
                    required
                    value={refReferredId}
                    onChange={(e) => setRefReferredId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                  />
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Attribution Code (A-Z0-9-)</span>
                  <input
                    type="text"
                    pattern="[A-Za-z0-9-]{4,32}"
                    maxLength={32}
                    required
                    value={refCode}
                    onChange={(e) => setRefCode(e.target.value)}
                    placeholder="HYD-REF-01"
                    className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs font-mono"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-4 rounded bg-[#0F172A] text-white text-xs font-medium disabled:opacity-50"
              >
                Log First-Intro Attribution
              </button>
            </form>
          )}
          <DataTableShell
            ariaLabel="Referral attributions"
            testId="commercial-referrals-table"
            data={referralsRes.data?.items ?? []}
            columns={referralCols}
            loading={referralsRes.status === 'loading'}
            error={referralsRes.error}
            emptyMessage={!hasAuth ? 'Sign in to view referral attributions.' : 'No referral attributions recorded yet.'}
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
