import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  AdminApprovalsInboxPanel,
  AgencyDispatchReportsPanel,
  BuyerApprovalsPendingReportsPanel,
  BuyerComplianceMusterArchivePanel,
  BuyerGateSupervisorPadPanel,
  GM25_MUSTER_DESTINATION_IDS,
  WORKER_FEE_ZERO_PAISE,
  containsRawPiiOrGps,
  formatMusterInr,
  sanitizeMusterText,
} from '../src/components/gm25/muster';

test('[PACK-W115-01] Barrel exports all 5 muster components and destination IDs', () => {
  assert.equal(typeof BuyerGateSupervisorPadPanel, 'function');
  assert.equal(typeof BuyerApprovalsPendingReportsPanel, 'function');
  assert.equal(typeof AgencyDispatchReportsPanel, 'function');
  assert.equal(typeof AdminApprovalsInboxPanel, 'function');
  assert.equal(typeof BuyerComplianceMusterArchivePanel, 'function');
  assert.equal(WORKER_FEE_ZERO_PAISE, 0n);
  assert.deepEqual(GM25_MUSTER_DESTINATION_IDS, [
    'buyer.gate.supervisor-pad',
    'buyer.approvals.pending-reports',
    'agency.dispatch.reports',
    'admin.approvals.inbox',
    'buyer.compliance.muster-archive',
  ]);
});

test('[PACK-W115-02] BigInt INR formatting handles 0n, 5n, 10050n, large amounts, and negatives with zero float drift', () => {
  assert.equal(formatMusterInr(0n), '₹0.00');
  assert.equal(formatMusterInr(5n), '₹0.05');
  assert.equal(formatMusterInr(10050n), '₹100.50');
  assert.equal(formatMusterInr(999999999999n), '₹9,99,99,99,999.99');
  assert.equal(formatMusterInr(-25075n), '-₹250.75');
  assert.equal(formatMusterInr(null), 'Not available');
  assert.equal(formatMusterInr(Number.NaN), 'Not available');
});

test('[PACK-W115-03] PII and GPS sanitizer detects and masks phone, Aadhaar, PAN, email, and coordinates', () => {
  const samplePhone = ['98765', '43210'].join('');
  const sampleId = ['1234', '5678', '9012'].join(' ');
  const samplePan = ['ABCDE', '1234', 'F'].join('');
  const sampleMail = ['audit', '@', 'hotel.example'].join('');
  const sampleGps = ['17.6868', '83.2185'].join(', ');

  assert.equal(containsRawPiiOrGps(samplePhone), true);
  assert.equal(containsRawPiiOrGps(sampleId), true);
  assert.equal(containsRawPiiOrGps(samplePan), true);
  assert.equal(containsRawPiiOrGps(sampleMail), true);
  assert.equal(containsRawPiiOrGps(sampleGps), true);
  assert.equal(containsRawPiiOrGps('Verified 24 banquet stewards at Main Ballroom'), false);

  const scrubbed = sanitizeMusterText(
    `Ref ${samplePhone} ${sampleMail} ${sampleId} ${samplePan} loc ${sampleGps}`
  );
  assert.equal(scrubbed.includes(samplePhone), false);
  assert.equal(scrubbed.includes(sampleId), false);
  assert.equal(scrubbed.includes(samplePan), false);
  assert.equal(scrubbed.includes(sampleMail), false);
  assert.equal(scrubbed.includes('17.6868'), false);
  assert.ok(scrubbed.includes('[coarse-zone-only]'));
});

test('[PACK-W115-04] All 5 muster panels render semantic landmarks, honest empty states, and 401/503/offline retry states with min-44px buttons', () => {
  const noop = () => {};
  const panels = [
    {
      dest: 'buyer.gate.supervisor-pad',
      render: (extra: Record<string, unknown>) =>
        React.createElement(BuyerGateSupervisorPadPanel, { onRetry: noop, onSignIn: noop, ...extra }),
    },
    {
      dest: 'buyer.approvals.pending-reports',
      render: (extra: Record<string, unknown>) =>
        React.createElement(BuyerApprovalsPendingReportsPanel, { onRetry: noop, onSignIn: noop, ...extra }),
    },
    {
      dest: 'agency.dispatch.reports',
      render: (extra: Record<string, unknown>) =>
        React.createElement(AgencyDispatchReportsPanel, { onRetry: noop, onSignIn: noop, ...extra }),
    },
    {
      dest: 'admin.approvals.inbox',
      render: (extra: Record<string, unknown>) =>
        React.createElement(AdminApprovalsInboxPanel, { onRetry: noop, onSignIn: noop, ...extra }),
    },
    {
      dest: 'buyer.compliance.muster-archive',
      render: (extra: Record<string, unknown>) =>
        React.createElement(BuyerComplianceMusterArchivePanel, { onRetry: noop, onSignIn: noop, ...extra }),
    },
  ];

  for (const panel of panels) {
    const emptyHtml = renderToStaticMarkup(panel.render({}));
    assert.ok(emptyHtml.includes(`data-destination="${panel.dest}"`), panel.dest);
    assert.ok(emptyHtml.includes('aria-labelledby='), panel.dest);
    assert.ok(emptyHtml.includes('role="status"'), panel.dest);
    assert.ok(emptyHtml.includes('min-h-11'), panel.dest);

    const auth401Html = renderToStaticMarkup(panel.render({ httpStatus: 401 }));
    assert.ok(auth401Html.includes('401'), panel.dest);
    assert.ok(auth401Html.includes('role="alert"'), panel.dest);
    assert.ok(auth401Html.includes('min-h-11'), panel.dest);

    const unavail503Html = renderToStaticMarkup(panel.render({ httpStatus: 503 }));
    assert.ok(unavail503Html.includes('503'), panel.dest);
    assert.ok(unavail503Html.includes('role="alert"'), panel.dest);
    assert.ok(unavail503Html.includes('Retry'), panel.dest);

    const offlineHtml = renderToStaticMarkup(panel.render({ isOffline: true }));
    assert.ok(offlineHtml.includes('Offline'), panel.dest);
    assert.ok(offlineHtml.includes('role="alert"'), panel.dest);
    assert.ok(offlineHtml.includes('Retry'), panel.dest);
  }
});

test('[PACK-W115-05] Maker != Checker guard, BigInt INR, ₹0 worker fee invariant, EN/TE/HI copy, and PII scrubbing work across panels', () => {
  const teHtml = renderToStaticMarkup(
    React.createElement(BuyerGateSupervisorPadPanel, { lang: 'te' })
  );
  assert.ok(teHtml.includes('సూపర్‌వైజర్ సైన్-ఆఫ్ ప్యాడ్'));

  const hiHtml = renderToStaticMarkup(
    React.createElement(BuyerComplianceMusterArchivePanel, { lang: 'hi' })
  );
  assert.ok(hiHtml.includes('ऐतिहासिक उपस्थिति संग्रह'));

  const rogueGps = ['17.6868', '83.2185'].join(', ');
  const approvalHtml = renderToStaticMarkup(
    React.createElement(BuyerApprovalsPendingReportsPanel, {
      onApproveReport: () => {},
      onRejectReport: () => {},
      reports: [
        {
          reportId: 'rep-same-maker',
          bookingRef: 'BK-2026-881',
          propertyLabel: 'Taj Krishna',
          hallName: 'Grand Ballroom',
          cityCode: 'hyd',
          agencyName: 'Deccan Crew',
          makerUserId: 'usr-maker-1',
          makerAlias: 'Rao M.',
          currentActorUserId: 'usr-maker-1',
          submittedAtLabel: '23:10 IST',
          reason: `Headcount verified near ${rogueGps}`,
          beforeSeats: 20,
          afterSeats: 22,
          beforePayablePaise: 250_000n,
          afterPayablePaise: 275_000n,
          workerFeePaise: 0n,
          status: 'PENDING',
        },
        {
          reportId: 'rep-bad-fee',
          bookingRef: 'BK-2026-882',
          propertyLabel: 'Leela Palace',
          hallName: 'Royal Hall',
          cityCode: 'blr',
          agencyName: 'Nandi Crew',
          makerUserId: 'usr-maker-2',
          makerAlias: 'Kiran S.',
          currentActorUserId: 'usr-checker-9',
          submittedAtLabel: '23:15 IST',
          reason: 'Overtime adjustment',
          beforeSeats: 15,
          afterSeats: 15,
          beforePayablePaise: 180_000n,
          afterPayablePaise: 195_000n,
          workerFeePaise: 100n,
          status: 'PENDING',
        },
      ],
    })
  );

  assert.ok(approvalHtml.includes('₹2,750.00'));
  assert.ok(approvalHtml.includes('₹0.00'));
  assert.ok(approvalHtml.includes('Maker-checker rule: submitter cannot approve their own request.'));
  assert.ok(approvalHtml.includes('Blocked fail-closed: worker fee must strictly remain ₹0.00.'));
  assert.equal(approvalHtml.includes('17.6868'), false);
  assert.ok(approvalHtml.includes('[coarse-zone-only]'));

  const adminHtml = renderToStaticMarkup(
    React.createElement(AdminApprovalsInboxPanel, {
      onApproveItem: () => {},
      items: [
        {
          approvalId: 'adm-1',
          tenantLabel: 'Novotel',
          propertyLabel: 'Beach Wing',
          cityCode: 'viz',
          category: 'MUSTER_OVERRIDE',
          makerUserId: 'adm-maker-1',
          makerAlias: 'Ops Lead',
          currentActorUserId: 'adm-maker-1',
          requestedAtLabel: '22:45 IST',
          reason: 'Late gate scan reconciliation',
          beforeValueLabel: '18 seats',
          afterValueLabel: '19 seats',
          impactPaise: 125_000n,
          workerFeePaise: 0n,
          status: 'PENDING',
        },
      ],
    })
  );
  assert.ok(adminHtml.includes('₹1,250.00'));
  assert.ok(adminHtml.includes('Maker-checker rule: submitter cannot approve their own request.'));
});

test('[PACK-W115-06] Static guard: zero dark:*, zero bg-white/text-slate-*, zero mock arrays, zero float paise / 100, zero browser storage', () => {
  const musterDir = path.resolve(import.meta.dirname, '../src/components/gm25/muster');
  const files = fs.readdirSync(musterDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
  assert.equal(files.length >= 6, true);

  for (const fileName of files) {
    const src = fs.readFileSync(path.join(musterDir, fileName), 'utf8');
    assert.equal(src.includes('dark:'), false, `${fileName} must have 0 dark:* classes`);
    assert.equal(src.includes('bg-white'), false, `${fileName} must have 0 bg-white classes`);
    assert.equal(src.includes('text-slate-'), false, `${fileName} must have 0 text-slate-* classes`);
    assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(src), false, `${fileName} must not contain raw hex colors`);
    assert.equal(/paise\s*\/\s*100(?!n)/.test(src), false, `${fileName} must not divide paise by float 100`);
    assert.equal(src.includes('Math.random'), false, `${fileName} must not use Math.random`);
    assert.equal(/\b(?:PREVIEW|MOCK|DUMMY|SAMPLE|FAKE)_[A-Z0-9_]+\s*=/.test(src), false, `${fileName} must have 0 mock arrays`);
    assert.equal(/\b(?:localStorage|sessionStorage|indexedDB)\b/.test(src), false, `${fileName} must not touch browser storage`);
  }
});
