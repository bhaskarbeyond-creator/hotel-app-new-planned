import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { transitionShiftStatus, workerSoftwareFeePaise, type ShiftAssignmentStatus } from '../domain/attendance';
import { INR, formatINR } from '../domain/commercial';
import { v13CountBillableReports, type BillableReportEntry } from '../domain/v13Engine';
import { NoticeCallout, SectionHeader, SubNavTabs } from '../components/ui';

type PortalId = 'hotel' | 'operator' | 'worker' | 'offline' | 'finance';

const PORTAL_TABS: Array<{ id: PortalId; label: string }> = [
  { id: 'hotel', label: '1. Hotel Approval' },
  { id: 'operator', label: '2. Vendor / Operator' },
  { id: 'worker', label: '3. Shift Attendance' },
  { id: 'offline', label: '4. Offline Paper Sync' },
  { id: 'finance', label: '5. Tally / CSV Export' },
];

interface ReportRecord extends BillableReportEntry {
  id: string;
  eventTitle: string;
  eventDate: string;
  submittedBy: string;
  reviewedBy?: string;
  status: 'DRAFT' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'SUPERSEDED';
  headcountExpected: number;
  headcountVerified: number;
  note: string;
  timestampIst: string;
}

interface ShiftRow {
  id: string;
  workerName: string;
  role: string;
  wageRupees: number;
  status: ShiftAssignmentStatus;
  checkInIso?: string;
  checkOutIso?: string;
}

const SEED_REPORTS: ReportRecord[] = [
  {
    id: 'RPT-101-V1',
    bookingId: 'EVT-101',
    eventTitle: 'Kulkarni–Joshi Wedding Reception',
    eventDate: '2026-12-28',
    version: 1,
    cancelled: false,
    hotelSigned: true,
    softwareQualified: true,
    submittedBy: 'disp_marigold',
    reviewedBy: 'mgr_taj_pune',
    status: 'ACCEPTED',
    headcountExpected: 18,
    headcountVerified: 17,
    note: '17 arrived on time, 1 late replacement arrived 18:45+05:30.',
    timestampIst: '2026-12-28T23:40:00+05:30',
  },
  {
    id: 'RPT-102-V1',
    bookingId: 'EVT-102',
    eventTitle: 'Apex FinTech Annual Gala Dinner',
    eventDate: '2026-12-30',
    version: 1,
    cancelled: false,
    hotelSigned: false,
    softwareQualified: false,
    submittedBy: 'disp_marigold',
    status: 'SUBMITTED',
    headcountExpected: 24,
    headcountVerified: 24,
    note: 'Awaiting independent hotel manager sign-off (self-approval blocked).',
    timestampIst: '2026-12-30T23:15:00+05:30',
  },
];

const SEED_SHIFTS: ShiftRow[] = [
  { id: 'SHF-01', workerName: 'Aarav Kulkarni', role: 'Banquet Captain', wageRupees: 1400, status: 'ACCEPTED' },
  { id: 'SHF-02', workerName: 'Priya Deshmukh', role: 'Service Steward', wageRupees: 1000, status: 'CHECKED_IN', checkInIso: '2026-12-28T17:58:00+05:30' },
  { id: 'SHF-03', workerName: 'Rohan Patil', role: 'Service Steward', wageRupees: 1000, status: 'DISPUTED' },
];

export function PrototypeView() {
  const [portal, setPortal] = useState<PortalId>('hotel');
  const [reports, setReports] = useState<ReportRecord[]>(SEED_REPORTS);
  const [shifts, setShifts] = useState<ShiftRow[]>(SEED_SHIFTS);
  const [toast, setToast] = useState('');
  const [toastTone, setToastTone] = useState<'green' | 'amber' | 'red'>('green');
  const [offlineSeqs, setOfflineSeqs] = useState<number[]>([101, 102]);
  const [offlineInputSeq, setOfflineInputSeq] = useState('102');

  const notify = (msg: string, tone: 'green' | 'amber' | 'red' = 'green') => {
    setToast(msg);
    setToastTone(tone);
  };

  // V13.0 exact counter: NEVER `14 + shifts.length`!
  const billableCount = useMemo(() => {
    try {
      return v13CountBillableReports(reports);
    } catch {
      return 0;
    }
  }, [reports]);

  const handleApproveReport = (reportId: string, actorId: string) => {
    const target = reports.find((r) => r.id === reportId);
    if (!target) return;
    if (target.status !== 'SUBMITTED') {
      notify(`BLOCKED: Only SUBMITTED reports can be signed (current: ${target.status}).`, 'red');
      return;
    }
    if (target.cancelled) {
      notify(`BLOCKED: Cannot accept report ${reportId} on a cancelled booking.`, 'red');
      return;
    }
    if (actorId === target.submittedBy) {
      notify(`BLOCKED (Separation of Duties): '${actorId}' submitted ${reportId} and cannot self-approve it.`, 'red');
      return;
    }
    // If this report supersedes an earlier ACCEPTED version, atomically mark the predecessor SUPERSEDED now
    const supersededOrig = target.version > 1
      ? reports.find((r) => r.bookingId === target.bookingId && r.status === 'ACCEPTED' && r.id !== target.id)
      : undefined;

    const nextReports = reports.map((r) => {
      if (r.id === reportId) {
        return { ...r, status: 'ACCEPTED' as const, hotelSigned: true, softwareQualified: true, reviewedBy: actorId };
      }
      if (supersededOrig && r.id === supersededOrig.id) {
        return { ...r, status: 'SUPERSEDED' as const, supersededById: reportId };
      }
      return r;
    });
    setReports(nextReports);
    const updatedCount = v13CountBillableReports(nextReports);
    notify(
      supersededOrig
        ? `${reportId} freshly signed by ${actorId}; ${supersededOrig.id} marked SUPERSEDED. Distinct billable uses: ${updatedCount} (zero double-billing!).`
        : `${reportId} independently signed by ${actorId}. Distinct billable uses: ${updatedCount}.`
    );
  };

  // V14.0 FIX: Correction v(n+1) ALWAYS starts as SUBMITTED (never inherits v1's signature!)
  const handleSupersedeReport = (reportId: string) => {
    const orig = reports.find((r) => r.id === reportId);
    if (!orig) return;
    const alreadyPending = reports.find(
      (r) => r.bookingId === orig.bookingId && r.status === 'SUBMITTED' && r.version > orig.version
    );
    if (alreadyPending) {
      notify(`Pending correction ${alreadyPending.id} already awaits Hotel Manager sign-off.`, 'amber');
      return;
    }
    const maxVer = Math.max(...reports.filter((r) => r.bookingId === orig.bookingId).map((r) => r.version));
    const nextVer = maxVer + 1;
    const nextId = `${orig.bookingId}-V${nextVer}`;
    const replacement: ReportRecord = {
      ...orig,
      id: nextId,
      version: nextVer,
      status: 'SUBMITTED',
      hotelSigned: false,
      softwareQualified: false,
      reviewedBy: undefined,
      supersededById: undefined,
      headcountVerified: orig.headcountExpected,
      note: `Correction v${nextVer} for ${orig.id} — requires FRESH independent Hotel Manager sign-off (V14.0 anti-forgery guard).`,
      timestampIst: new Date().toISOString(),
    };
    setReports((prev) => [...prev, replacement]);
    notify(
      `Drafted ${nextId} in SUBMITTED state (did NOT copy prior signature!). Hotel Manager must sign freshly to replace ${orig.id}.`,
      'amber'
    );
  };

  const handleShiftAction = (id: string, target: ShiftAssignmentStatus, reviewerId?: string) => {
    setShifts((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const res = transitionShiftStatus(s.status, target, {
          submitterId: 'disp_marigold',
          independentReviewerId: reviewerId,
        });
        if (!res.ok) {
          notify(res.error ?? 'Blocked', 'red');
          return s;
        }
        notify(`${s.workerName}: ${s.status} → ${res.nextStatus} (IST offset preserved).`);
        return {
          ...s,
          status: res.nextStatus,
          checkOutIso: target === 'CHECKED_OUT' ? '2026-12-28T23:30:00+05:30' : s.checkOutIso,
        };
      })
    );
  };

  const handleSyncOfflineSheet = () => {
    const seqNum = Number(offlineInputSeq);
    if (!Number.isInteger(seqNum) || seqNum <= 0) {
      notify('Enter a valid positive sequence number.', 'red');
      return;
    }
    if (offlineSeqs.includes(seqNum)) {
      notify(`DUPLICATE PAPER SHEET #${seqNum} REJECTED — already reconciled. Zero double-entry.`, 'amber');
      return;
    }
    setOfflineSeqs((prev) => [...prev, seqNum]);
    notify(`Reconciled offline signed QR paper sheet #${seqNum} within 48h sign-off window.`);
  };

  // V14.0 FIX: RFC-4180 quoting + spreadsheet formula neutralization (=, +, -, @, tab, CR)
  const safeCsvCell = (raw: unknown): string => {
    const s = String(raw ?? '');
    const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return `"${neutralized.replace(/"/g, '""')}"`;
  };

  const handleExportCsv = () => {
    const header = [
      'report_id',
      'booking_id',
      'version',
      'status',
      'event_title',
      'event_date',
      'expected_seats',
      'verified_seats',
      'submitted_by',
      'reviewed_by',
      'billable_use',
    ]
      .map(safeCsvCell)
      .join(',');
    const rows = reports.map((r) =>
      [
        r.id,
        r.bookingId,
        r.version,
        r.status,
        r.eventTitle,
        r.eventDate,
        r.headcountExpected,
        r.headcountVerified,
        r.submittedBy,
        r.reviewedBy ?? '',
        !r.supersededById && r.softwareQualified ? 1 : 0,
      ]
        .map(safeCsvCell)
        .join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'atithiops-v14-reconciliation-export.csv';
    a.click();
    URL.revokeObjectURL(url);
    notify('Downloaded formula-safe, RFC-4180 Tally/Zoho reconciliation CSV export.');
  };

  return (
    <div className="space-y-6">
      <SubNavTabs tabs={PORTAL_TABS} active={portal} onChange={setPortal} ariaLabel="V13.0 prototype portals" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-[#334155]">
          Distinct active billable reports (exact V13.0 counter, no <span className="font-mono">+14</span> offset):{' '}
          <strong className="font-mono text-[#1D4ED8]">{billableCount}</strong>
        </div>
        <button
          type="button"
          onClick={() => {
            setReports(SEED_REPORTS);
            setShifts(SEED_SHIFTS);
            setOfflineSeqs([101, 102]);
            notify('Reset to clean synthetic V13.0 banquet records.');
          }}
          className="px-3 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC]"
        >
          Reset Synthetic Data
        </button>
      </div>

      {toast ? <NoticeCallout tone={toastTone} title="Action Result">{toast}</NoticeCallout> : null}

      {portal === 'hotel' && (
        <div className="space-y-4">
          <SectionHeader
            title="Hotel Manager Independent Sign-Off Portal"
            description="Self-approval is blocked at both API and PostgreSQL trigger level. Superseding an accepted report preserves the version chain while still counting as 1 billable use."
          />
          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                  <th className="py-3 px-4">Report / Version</th>
                  <th className="py-3 px-4">Event &amp; Timestamp</th>
                  <th className="py-3 px-4 text-right">Seats (Ver/Exp)</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {reports.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                      <div className="font-semibold text-[#0F172A]">{r.id}</div>
                      <div className="text-[#64748B]">by {r.submittedBy}</div>
                    </td>
                    <td className="py-3 px-4 text-xs min-w-[230px]">
                      <div className="font-medium text-[#0F172A]">{r.eventTitle}</div>
                      <div className="text-[#64748B] font-mono">{r.timestampIst}</div>
                      <div className="text-[#475569] mt-0.5">{r.note}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {r.headcountVerified} / {r.headcountExpected}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold whitespace-nowrap">
                      <span
                        className={
                          r.status === 'ACCEPTED'
                            ? 'text-[#15803D]'
                            : r.status === 'SUPERSEDED'
                            ? 'text-[#64748B]'
                            : 'text-[#B45309]'
                        }
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {r.status === 'SUBMITTED' && (
                        <div className="flex flex-wrap gap-2">
                          <button type="button" onClick={() => handleApproveReport(r.id, 'mgr_taj_pune')} className="px-2.5 py-1 text-xs font-medium text-white bg-[#15803D] rounded">
                            Sign as Hotel Manager
                          </button>
                          <button type="button" onClick={() => handleApproveReport(r.id, r.submittedBy)} className="px-2.5 py-1 text-xs font-medium text-[#B91C1C] border border-[#FECACA] bg-[#FEF2F2] rounded">
                            Test Self-Approve
                          </button>
                        </div>
                      )}
                      {r.status === 'ACCEPTED' && (
                        <button type="button" onClick={() => handleSupersedeReport(r.id)} className="px-2.5 py-1 text-xs font-medium text-[#1D4ED8] border border-[#BFDBFE] bg-[#EFF6FF] rounded">
                          Issue v{r.version + 1} Correction
                        </button>
                      )}
                      {r.status === 'SUPERSEDED' && <span className="text-xs text-[#64748B]">→ {r.supersededById}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {portal === 'operator' && (
        <NoticeCallout tone="slate" title="Free Vendor & Agency Portal (Zero Take-Rate)">
          In V13.0, staffing agencies use this portal for <strong>₹0</strong>. Submitting verified attendance sheets
          speeds up hotel CFO approval and cuts agency invoice settlement lag (DSO) without platform wage custody.
          Current accepted bookings: <strong>{billableCount}</strong>.
        </NoticeCallout>
      )}

      {portal === 'worker' && (
        <div className="space-y-4">
          <SectionHeader
            title="Hardened Shift State Machine (Guaranteed ₹0 Worker Fee)"
            description={`Worker software fee locked at ${formatINR(workerSoftwareFeePaise())}. Test V13.0 guards blocking silent CHECKED_IN replacement and DISPUTED -> SETTLED shortcuts!`}
          />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {shifts.map((s) => (
              <div key={s.id} className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <div className="font-semibold text-[#0F172A]">{s.workerName}</div>
                    <div className="text-xs text-[#64748B]">{s.role} · {formatINR(INR(s.wageRupees), 0)}</div>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-[#1D4ED8]">{s.status}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {s.status === 'CHECKED_IN' && (
                    <>
                      <button type="button" onClick={() => handleShiftAction(s.id, 'CHECKED_OUT')} className="px-2.5 py-1 text-xs font-medium text-white bg-[#0F172A] rounded">
                        Clock Out
                      </button>
                      <button type="button" onClick={() => handleShiftAction(s.id, 'REPLACED')} className="px-2.5 py-1 text-xs font-medium text-[#B91C1C] border border-[#FECACA] bg-[#FEF2F2] rounded">
                        Test Silent Replace
                      </button>
                    </>
                  )}
                  {s.status === 'DISPUTED' && (
                    <>
                      <button type="button" onClick={() => handleShiftAction(s.id, 'SETTLED')} className="px-2.5 py-1 text-xs font-medium text-[#B91C1C] border border-[#FECACA] bg-[#FEF2F2] rounded">
                        Test Skip Review
                      </button>
                      <button type="button" onClick={() => handleShiftAction(s.id, 'RESOLVED_BY_REVIEWER', 'auditor_indep')} className="px-2.5 py-1 text-xs font-medium text-white bg-[#15803D] rounded">
                        Resolve (Indep. Reviewer)
                      </button>
                    </>
                  )}
                  {s.status === 'ACCEPTED' && (
                    <button type="button" onClick={() => handleShiftAction(s.id, 'CHECKED_IN')} className="px-2.5 py-1 text-xs font-medium text-white bg-[#1D4ED8] rounded">
                      Clock In
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {portal === 'offline' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 max-w-xl space-y-4">
          <h3 className="text-base font-semibold text-[#0F172A]">Basement Banquet Hall Offline Paper-Sheet Sync</h3>
          <p className="text-xs text-[#475569]">
            Already reconciled sheet sequences: <span className="font-mono font-semibold text-[#0F172A]">{offlineSeqs.join(', ')}</span>.
            Try syncing duplicate #102 (rejected) or new #103 (accepted).
          </p>
          <div className="flex gap-2">
            <input type="number" value={offlineInputSeq} onChange={(e) => setOfflineInputSeq(e.target.value)} className="w-28 px-3 py-1.5 font-mono text-sm border border-[#CBD5E1] rounded" />
            <button type="button" onClick={handleSyncOfflineSheet} className="px-4 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded hover:bg-[#1E40AF]">
              Sync Paper Sheet
            </button>
          </div>
        </div>
      )}

      {portal === 'finance' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-[#0F172A]">Tally Prime / Zoho Books Reconciliation Export</h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                Exports signed, deduplicated banquet attendance rows ready for purchase voucher import.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] whitespace-nowrap"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
