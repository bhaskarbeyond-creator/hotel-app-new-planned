import React, { useEffect, useState } from 'react';
import {
  transitionShiftStatus,
  workerSoftwareFeePaise,
  type ShiftAssignmentStatus,
} from '../domain/attendance';
import { INR, calculateTier1Fee, calculateTier2Split, formatINR } from '../domain/commercial';
import { NoticeCallout, SectionHeader, SubNavTabs } from '../components/ui';

type PortalId = 'hotel' | 'operator' | 'worker' | 'admin' | 'finance';

const PORTAL_TABS: Array<{ id: PortalId; label: string }> = [
  { id: 'hotel', label: '1. Hotel Portal' },
  { id: 'operator', label: '2. Operator & Agency' },
  { id: 'worker', label: '3. Worker Mobile' },
  { id: 'admin', label: '4. Platform Admin' },
  { id: 'finance', label: '5. Finance & Ops' },
];

interface ProtoEvent {
  id: string;
  hotel: string;
  title: string;
  date: string;
  headcount: number;
  advanceRupees: number;
  status: 'CONFIRMED' | 'ADVANCE_PENDING' | 'COMPLETED';
  operatorAssigned: boolean;
}

interface ProtoWorkerShift {
  id: string;
  eventId: string;
  workerName: string;
  role: string;
  wageRupees: number;
  status: ShiftAssignmentStatus;
  checkInTime?: string;
  checkOutTime?: string;
}

interface ProtoRecoveryClaim {
  id: string;
  invoiceRef: string;
  amountRupees: number;
  evidenceNote: string;
  status: 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED';
}

const STORAGE_KEY = 'atithiops_v122_prototype_state_v1';

const SEED_EVENTS: ProtoEvent[] = [
  {
    id: 'EVT-101',
    hotel: 'Taj Heritage Banquet Hall, Pune',
    title: 'Kulkarni–Joshi Wedding Reception',
    date: '2026-12-28',
    headcount: 18,
    advanceRupees: 45000,
    status: 'CONFIRMED',
    operatorAssigned: true,
  },
  {
    id: 'EVT-102',
    hotel: 'Grand Deccan Convention Centre, Mumbai',
    title: 'Apex FinTech Annual Gala Dinner',
    date: '2026-12-30',
    headcount: 24,
    advanceRupees: 60000,
    status: 'ADVANCE_PENDING',
    operatorAssigned: false,
  },
];

const SEED_SHIFTS: ProtoWorkerShift[] = [
  { id: 'SHF-01', eventId: 'EVT-101', workerName: 'Aarav Kulkarni', role: 'Banquet Captain', wageRupees: 1400, status: 'ACCEPTED' },
  { id: 'SHF-02', eventId: 'EVT-101', workerName: 'Priya Deshmukh', role: 'Service Steward', wageRupees: 1000, status: 'CHECKED_IN', checkInTime: '17:58 IST' },
  { id: 'SHF-03', eventId: 'EVT-101', workerName: 'Rohan Patil', role: 'Service Steward', wageRupees: 1000, status: 'INVITED' },
];

const SEED_CLAIMS: ProtoRecoveryClaim[] = [
  { id: 'REC-01', invoiceRef: 'INV-2026-089', amountRupees: 14000, evidenceNote: 'Duplicate agency overtime line item verified against gate biometric log.', status: 'PENDING_REVIEW' },
  { id: 'REC-02', invoiceRef: 'INV-2026-092', amountRupees: 8500, evidenceNote: 'Unverified verbal claim — missing signed banquet manager sheet.', status: 'PENDING_REVIEW' },
];

export function PrototypeView() {
  const [portal, setPortal] = useState<PortalId>('hotel');
  const [events, setEvents] = useState<ProtoEvent[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw).events ?? SEED_EVENTS;
    } catch { /* ignore */ }
    return SEED_EVENTS;
  });
  const [shifts, setShifts] = useState<ProtoWorkerShift[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw).shifts ?? SEED_SHIFTS;
    } catch { /* ignore */ }
    return SEED_SHIFTS;
  });
  const [claims, setClaims] = useState<ProtoRecoveryClaim[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw).claims ?? SEED_CLAIMS;
    } catch { /* ignore */ }
    return SEED_CLAIMS;
  });
  const [orgSuspended, setOrgSuspended] = useState(false);

  // Hotel Event Form state
  const [newTitle, setNewTitle] = useState('');
  const [newDate, setNewDate] = useState('2027-01-05');
  const [newHeadcount, setNewHeadcount] = useState('12');
  const [formError, setFormError] = useState('');
  const [statusToast, setStatusToast] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ events, shifts, claims }));
    } catch {
      // Ignore storage quota errors
    }
  }, [events, shifts, claims]);

  const notify = (msg: string) => {
    setStatusToast(msg);
    setTimeout(() => setStatusToast(''), 3500);
  };

  const handleCreateEvent = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    const count = Number(newHeadcount);
    if (!trimmed) {
      setFormError('Event title is required.');
      return;
    }
    if (!Number.isInteger(count) || count <= 0 || count > 500) {
      setFormError('Headcount must be a whole number between 1 and 500.');
      return;
    }
    setFormError('');
    const nextId = `EVT-${101 + events.length}`;
    const created: ProtoEvent = {
      id: nextId,
      hotel: 'Taj Heritage Banquet Hall, Pune',
      title: trimmed,
      date: newDate,
      headcount: count,
      advanceRupees: count * 2500,
      status: 'ADVANCE_PENDING',
      operatorAssigned: false,
    };
    setEvents((prev) => [created, ...prev]);
    setNewTitle('');
    notify(`Created ${nextId} (${trimmed}). Visible now in Operator & Agency Portal.`);
  };

  const handleAssignOperator = (eventId: string) => {
    setEvents((prev) =>
      prev.map((ev) => (ev.id === eventId ? { ...ev, operatorAssigned: true, status: 'CONFIRMED' } : ev))
    );
    notify(`Operator assigned to ${eventId} (Royal Marigold Hospitality Staffing).`);
  };

  const handleShiftTransition = (shiftId: string, target: ShiftAssignmentStatus) => {
    setShifts((prev) =>
      prev.map((s) => {
        if (s.id !== shiftId) return s;
        const res = transitionShiftStatus(s.status, target);
        if (!res.ok) {
          notify(res.error ?? 'Transition blocked.');
          return s;
        }
        const nowStr = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) + ' IST';
        notify(`${s.workerName} transitioned ${s.status} → ${res.nextStatus}.`);
        return {
          ...s,
          status: res.nextStatus,
          checkInTime: target === 'CHECKED_IN' ? nowStr : s.checkInTime,
          checkOutTime: target === 'CHECKED_OUT' ? nowStr : s.checkOutTime,
        };
      })
    );
  };

  const handleClaimDecision = (claimId: string, decision: 'VERIFIED' | 'REJECTED') => {
    setClaims((prev) => prev.map((c) => (c.id === claimId ? { ...c, status: decision } : c)));
    notify(
      decision === 'VERIFIED'
        ? `${claimId} verified — split 55% platform / 45% operator queued.`
        : `${claimId} rejected — ₹0.00 fee enforced.`
    );
  };

  const handleResetDemo = () => {
    setEvents(SEED_EVENTS);
    setShifts(SEED_SHIFTS);
    setClaims(SEED_CLAIMS);
    setOrgSuspended(false);
    notify('Prototype reset to fictional Indian hospitality seed records.');
  };

  const acceptedReportsTotal = shifts.filter((s) => s.status === 'VERIFIED' || s.status === 'SETTLED').length + 14;
  const liveTier1 = calculateTier1Fee(acceptedReportsTotal);

  return (
    <div>
      <SubNavTabs tabs={PORTAL_TABS} active={portal} onChange={setPortal} ariaLabel="Interactive prototype portals" />

      <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <NoticeCallout tone="slate" title="Simulated Prototype Data">
          Fictional Indian hospitality entities (Taj Heritage Pune, Royal Marigold Staffing) persisted in your
          browser&apos;s <span className="font-mono text-xs">localStorage</span>. Zero real PII or live payment calls.
        </NoticeCallout>
        <button
          type="button"
          onClick={handleResetDemo}
          className="px-3 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
        >
          Reset Sample Data
        </button>
      </div>

      {statusToast ? (
        <div role="status" className="mb-4 px-4 py-2.5 text-sm bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E3A8A] rounded-md">
          {statusToast}
        </div>
      ) : null}

      {portal === 'hotel' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form onSubmit={handleCreateEvent} className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
            <h3 className="text-base font-semibold text-[#0F172A]">Create Banquet Event</h3>
            <div>
              <label htmlFor="evt-title" className="block text-xs font-medium text-[#475569] mb-1">Event Title</label>
              <input
                id="evt-title"
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g., Deshmukh Sangeet Ceremony"
                className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="evt-date" className="block text-xs font-medium text-[#475569] mb-1">Event Date</label>
                <input
                  id="evt-date"
                  type="date"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
                />
              </div>
              <div>
                <label htmlFor="evt-count" className="block text-xs font-medium text-[#475569] mb-1">Headcount</label>
                <input
                  id="evt-count"
                  type="number"
                  value={newHeadcount}
                  onChange={(e) => setNewHeadcount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#CBD5E1] rounded-md"
                />
              </div>
            </div>
            {formError ? <div role="alert" className="text-xs font-medium text-[#B91C1C]">{formError}</div> : null}
            <button
              type="submit"
              className="w-full px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] transition-colors"
            >
              Publish Event Request
            </button>
          </form>

          <div className="lg:col-span-7 overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC]">
              <h3 className="text-sm font-semibold text-[#0F172A]">Active Banquet Events ({events.length})</h3>
            </div>
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-xs text-[#64748B]">
                  <th className="py-2.5 px-4">Event</th>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4 text-right">Staff</th>
                  <th className="py-2.5 px-4 text-right">Advance</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#0F172A]">{ev.title}</div>
                      <div className="text-xs text-[#64748B] font-mono">{ev.id} · {ev.hotel}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">{ev.date}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{ev.headcount}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatINR(INR(ev.advanceRupees), 0)}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold whitespace-nowrap">
                      <span className={ev.status === 'CONFIRMED' ? 'text-[#15803D]' : 'text-[#B45309]'}>
                        {ev.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {portal === 'operator' && (
        <div className="space-y-6">
          <SectionHeader
            title="Operator & Agency Dispatch Portal — Royal Marigold Staffing"
            description="Claim unassigned banquet events (protected by optimistic row_version lock in production) and track accepted attendance verification."
          />
          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                  <th className="py-3 px-4">Event</th>
                  <th className="py-3 px-4">Headcount</th>
                  <th className="py-3 px-4">Assignment</th>
                  <th className="py-3 px-4">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#0F172A]">{ev.title}</div>
                      <div className="text-xs text-[#64748B]">{ev.id} · {ev.date}</div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums">{ev.headcount} staff</td>
                    <td className="py-3 px-4 font-mono text-xs">
                      {ev.operatorAssigned ? (
                        <span className="text-[#15803D] font-semibold">ASSIGNED</span>
                      ) : (
                        <span className="text-[#B45309] font-semibold">OPEN SLOT</span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {ev.operatorAssigned ? (
                        <span className="text-xs text-[#64748B]">Dispatch locked</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAssignOperator(ev.id)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded hover:bg-[#1E40AF]"
                        >
                          Accept Event Dispatch
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="p-4 bg-white border border-[#E2E8F0] rounded-lg text-sm flex flex-wrap justify-between gap-3">
            <span>Month-to-date accepted software reports: <strong className="font-mono">{acceptedReportsTotal}</strong></span>
            <span>Projected Tier 1 Platform Fee: <strong className="font-mono">{formatINR(liveTier1.feePaise)}</strong></span>
            <span className="text-[#15803D] font-medium">Eligibility Gate: PASS (standalone positive)</span>
          </div>
        </div>
      )}

      {portal === 'worker' && (
        <div className="max-w-xl mx-auto space-y-4">
          <div className="text-center pb-2">
            <h3 className="text-lg font-semibold text-[#0F172A]">Worker Mobile App Preview</h3>
            <p className="text-xs text-[#64748B]">
              Guaranteed worker software charge: <strong className="font-mono text-[#15803D]">{formatINR(workerSoftwareFeePaise())}</strong> (locked in DB CHECK constraint)
            </p>
          </div>
          {shifts.map((sh) => (
            <div key={sh.id} className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#0F172A]">{sh.workerName}</div>
                  <div className="text-xs text-[#64748B]">{sh.role} · {sh.eventId}</div>
                </div>
                <div className="text-right">
                  <div className="font-mono font-semibold text-[#0F172A] tabular-nums">{formatINR(INR(sh.wageRupees), 0)}</div>
                  <div className="font-mono text-[11px] text-[#1D4ED8] font-semibold">{sh.status}</div>
                </div>
              </div>
              {sh.checkInTime || sh.checkOutTime ? (
                <div className="text-xs font-mono text-[#475569]">
                  In: {sh.checkInTime ?? '—'} · Out: {sh.checkOutTime ?? '—'}
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2 pt-1">
                {sh.status === 'INVITED' && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleShiftTransition(sh.id, 'ACCEPTED')}
                      className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md"
                    >
                      Accept Shift
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShiftTransition(sh.id, 'DECLINED')}
                      className="px-4 py-2 text-xs font-medium text-[#475569] border border-[#CBD5E1] rounded-md"
                    >
                      Decline
                    </button>
                  </>
                )}
                {sh.status === 'ACCEPTED' && (
                  <button
                    type="button"
                    onClick={() => handleShiftTransition(sh.id, 'CHECKED_IN')}
                    className="px-4 py-2 text-xs font-medium text-white bg-[#15803D] rounded-md"
                  >
                    Clock In Now
                  </button>
                )}
                {sh.status === 'CHECKED_IN' && (
                  <button
                    type="button"
                    onClick={() => handleShiftTransition(sh.id, 'CHECKED_OUT')}
                    className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md"
                  >
                    Clock Out
                  </button>
                )}
                {sh.status === 'CHECKED_OUT' && (
                  <button
                    type="button"
                    onClick={() => handleShiftTransition(sh.id, 'VERIFIED')}
                    className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md"
                  >
                    Manager Verify Shift
                  </button>
                )}
                {sh.status === 'VERIFIED' && (
                  <span className="text-xs font-medium text-[#15803D]">Verified — queued for protected payout.</span>
                )}
                {sh.status === 'DECLINED' && (
                  <span className="text-xs font-medium text-[#64748B]">Declined — standby replacement triggered.</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {portal === 'admin' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4">
          <h3 className="text-base font-semibold text-[#0F172A]">Platform Administration — Tenant Governance</h3>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-3 border-y border-[#E2E8F0]">
            <div>
              <div className="font-medium text-[#0F172A]">Deccan Banquet Operations (Synthetic Operator)</div>
              <div className="text-xs text-[#64748B] font-mono">GSTIN: 27AAACD0000P1Z1 · KYC: Verified · Status: {orgSuspended ? 'SUSPENDED' : 'ACTIVE'}</div>
            </div>
            <button
              type="button"
              onClick={() => {
                setOrgSuspended((s) => !s);
                notify(!orgSuspended ? 'Operator suspended — active sessions revoked.' : 'Operator reinstated.');
              }}
              className={`px-4 py-2 text-xs font-medium rounded-md whitespace-nowrap ${
                orgSuspended
                  ? 'bg-[#15803D] text-white'
                  : 'bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]'
              }`}
            >
              {orgSuspended ? 'Reinstate Organization' : 'Suspend & Revoke Sessions'}
            </button>
          </div>
          <p className="text-xs text-[#64748B]">
            Every suspension writes an immutable <span className="font-mono">audit_logs</span> entry with actor ID, IP address, and before/after JSON snapshot.
          </p>
        </div>
      )}

      {portal === 'finance' && (
        <div className="space-y-4">
          <SectionHeader
            title="Finance & Operations — Recovery Verification Gate"
            description="No Tier 2 recovery revenue is recognized until Finance Ops verifies independent evidence. Rejected claims enforce strictly ₹0.00 fee."
          />
          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                  <th className="py-3 px-4">Claim</th>
                  <th className="py-3 px-4">Evidence Summary</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Platform Fee</th>
                  <th className="py-3 px-4">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {claims.map((c) => {
                  const split = calculateTier2Split({
                    grossRecoveredPaise: INR(c.amountRupees),
                    directRecoveryExpensePaise: 0,
                    crossInvoiceExpensePaise: 0,
                    priorRecognizedPaise: 0,
                    disqualifier: c.status === 'REJECTED' ? 'UNVERIFIED_RECOVERY' : 'NONE',
                    independentlyVerified: c.status === 'VERIFIED',
                  });
                  return (
                    <tr key={c.id}>
                      <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                        <div className="font-semibold text-[#0F172A]">{c.id}</div>
                        <div className="text-[#64748B]">{c.invoiceRef}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#334155] min-w-[240px]">{c.evidenceNote}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatINR(INR(c.amountRupees), 0)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                        {formatINR(split.platformSharePaise, 0)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {c.status === 'PENDING_REVIEW' ? (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => handleClaimDecision(c.id, 'VERIFIED')}
                              className="px-2.5 py-1 text-xs font-medium text-white bg-[#15803D] rounded"
                            >
                              Verify (55/45)
                            </button>
                            <button
                              type="button"
                              onClick={() => handleClaimDecision(c.id, 'REJECTED')}
                              className="px-2.5 py-1 text-xs font-medium text-[#B91C1C] border border-[#FECACA] bg-[#FEF2F2] rounded"
                            >
                              Reject (₹0)
                            </button>
                          </div>
                        ) : (
                          <span className={`font-mono text-xs font-semibold ${c.status === 'VERIFIED' ? 'text-[#15803D]' : 'text-[#64748B]'}`}>
                            {c.status}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
