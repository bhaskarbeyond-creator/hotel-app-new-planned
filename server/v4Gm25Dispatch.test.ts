import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  AgencyDispatchBoardPanel,
  AgencyDispatchTransportPanel,
  BuyerHomeShiftFeedPanel,
  BuyerHomeTodayShiftsPanel,
  GM25_DISPATCH_DESTINATION_IDS,
  WORKER_FEE_ZERO_PAISE,
  WorkerScheduleOffersPanel,
  containsRawPiiOrGps,
  formatDispatchInr,
  sanitizeDispatchText,
} from '../src/components/gm25/dispatch';

test('[PACK-W112-01] Barrel exports all 5 dispatch components and destination IDs', () => {
  assert.equal(typeof BuyerHomeTodayShiftsPanel, 'function');
  assert.equal(typeof BuyerHomeShiftFeedPanel, 'function');
  assert.equal(typeof AgencyDispatchBoardPanel, 'function');
  assert.equal(typeof AgencyDispatchTransportPanel, 'function');
  assert.equal(typeof WorkerScheduleOffersPanel, 'function');
  assert.equal(WORKER_FEE_ZERO_PAISE, 0n);
  assert.deepEqual(GM25_DISPATCH_DESTINATION_IDS, [
    'buyer.home.today-shifts',
    'buyer.home.shift-feed',
    'agency.dispatch.board',
    'agency.dispatch.transport',
    'worker.schedule.offers',
  ]);
});

test('[PACK-W112-02] BigInt INR formatting handles 0n, 5n, 10050n, large amounts, and negatives with zero float drift', () => {
  assert.equal(formatDispatchInr(0n), '₹0.00');
  assert.equal(formatDispatchInr(5n), '₹0.05');
  assert.equal(formatDispatchInr(10050n), '₹100.50');
  assert.equal(formatDispatchInr(999999999999n), '₹9,99,99,99,999.99');
  assert.equal(formatDispatchInr(-125050n), '-₹1,250.50');
  assert.equal(formatDispatchInr(null), 'Not available');
  assert.equal(formatDispatchInr(Number.NaN), 'Not available');
});

test('[PACK-W112-03] PII and GPS sanitizer detects and masks phone, Aadhaar, PAN, email, and coordinates', () => {
  const samplePhone = ['98765', '43210'].join('');
  const sampleId = ['1234', '5678', '9012'].join(' ');
  const samplePan = ['ABCDE', '1234', 'F'].join('');
  const sampleMail = ['ops', '@', 'hotel.example'].join('');
  const sampleGps = ['17.6868', '83.2185'].join(', ');

  assert.equal(containsRawPiiOrGps(samplePhone), true);
  assert.equal(containsRawPiiOrGps(sampleId), true);
  assert.equal(containsRawPiiOrGps(samplePan), true);
  assert.equal(containsRawPiiOrGps(sampleMail), true);
  assert.equal(containsRawPiiOrGps(sampleGps), true);
  assert.equal(containsRawPiiOrGps('Service Gate B near Banquet North'), false);

  const scrubbed = sanitizeDispatchText(
    `Call ${samplePhone} or mail ${sampleMail} ID ${sampleId} PAN ${samplePan} at ${sampleGps}`
  );
  assert.equal(scrubbed.includes(samplePhone), false);
  assert.equal(scrubbed.includes(sampleId), false);
  assert.equal(scrubbed.includes(samplePan), false);
  assert.equal(scrubbed.includes(sampleMail), false);
  assert.equal(scrubbed.includes('17.6868'), false);
  assert.ok(scrubbed.includes('[coarse-zone-only]'));
});

test('[PACK-W112-04] All 5 panels render semantic landmarks, honest empty states, and 401/503/offline retry states with min-44px buttons', () => {
  const noop = () => {};
  const panels = [
    {
      dest: 'buyer.home.today-shifts',
      render: (extra: Record<string, unknown>) =>
        React.createElement(BuyerHomeTodayShiftsPanel, { onRetry: noop, onSignIn: noop, ...extra }),
    },
    {
      dest: 'buyer.home.shift-feed',
      render: (extra: Record<string, unknown>) =>
        React.createElement(BuyerHomeShiftFeedPanel, { onRetry: noop, onSignIn: noop, ...extra }),
    },
    {
      dest: 'agency.dispatch.board',
      render: (extra: Record<string, unknown>) =>
        React.createElement(AgencyDispatchBoardPanel, { onRetry: noop, onSignIn: noop, ...extra }),
    },
    {
      dest: 'agency.dispatch.transport',
      render: (extra: Record<string, unknown>) =>
        React.createElement(AgencyDispatchTransportPanel, { onRetry: noop, onSignIn: noop, ...extra }),
    },
    {
      dest: 'worker.schedule.offers',
      render: (extra: Record<string, unknown>) =>
        React.createElement(WorkerScheduleOffersPanel, { onRetry: noop, onSignIn: noop, ...extra }),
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

test('[PACK-W112-05] EN/TE/HI localization, BigInt INR, ₹0 worker fee guard, and PII/GPS scrubbing render cleanly', () => {
  const teHtml = renderToStaticMarkup(
    React.createElement(BuyerHomeTodayShiftsPanel, { lang: 'te' })
  );
  assert.ok(teHtml.includes('నేటి హాల్ షిఫ్ట్‌లు'));

  const hiHtml = renderToStaticMarkup(
    React.createElement(WorkerScheduleOffersPanel, { lang: 'hi' })
  );
  assert.ok(hiHtml.includes('शिफ्ट ऑफ़र'));
  assert.ok(hiHtml.includes('₹0 वर्कर शुल्क'));

  const rogueGps = ['17.6868', '83.2185'].join(', ');
  const offersHtml = renderToStaticMarkup(
    React.createElement(WorkerScheduleOffersPanel, {
      onAcceptOffer: () => {},
      onDeclineOffer: () => {},
      offers: [
        {
          offerId: 'off-1',
          shiftId: 'sh-1',
          propertyLabel: 'Taj Deccan',
          hallName: 'Kohinoor Hall',
          cityCode: 'hyd',
          coarseZoneLabel: `Banjara Hills ${rogueGps}`,
          roleLabel: 'Banquet Steward',
          shiftDateLabel: '31 Dec 2026',
          shiftWindowLabel: '17:00–01:00 IST',
          guaranteedPayoutPaise: 145_000n,
          workerFeePaise: 0n,
          offerStatus: 'PENDING',
          expiresAtLabel: '14:00 IST',
          uniformSummary: 'White shirt & black trousers',
        },
        {
          offerId: 'off-bad-fee',
          shiftId: 'sh-2',
          propertyLabel: 'Grand Bay',
          hallName: 'Harbor Ballroom',
          cityCode: 'viz',
          coarseZoneLabel: 'Beach Road Zone',
          roleLabel: 'F&B Server',
          shiftDateLabel: '31 Dec 2026',
          shiftWindowLabel: '18:00–02:00 IST',
          guaranteedPayoutPaise: 120_000n,
          workerFeePaise: 500n,
          offerStatus: 'PENDING',
          expiresAtLabel: '15:00 IST',
          uniformSummary: 'Black vest',
        },
      ],
    })
  );

  assert.ok(offersHtml.includes('₹1,450.00'));
  assert.ok(offersHtml.includes('₹0.00'));
  assert.equal(offersHtml.includes('17.6868'), false);
  assert.ok(offersHtml.includes('[coarse-zone-only]'));
  assert.ok(offersHtml.includes('Blocked fail-closed: worker fee must always be ₹0.00.'));
});

test('[PACK-W112-06] Static guard: zero dark:*, zero bg-white/text-slate-*, zero mock arrays, zero float paise / 100, zero browser storage', () => {
  const dispatchDir = path.resolve(import.meta.dirname, '../src/components/gm25/dispatch');
  const files = fs.readdirSync(dispatchDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
  assert.equal(files.length >= 6, true);

  for (const fileName of files) {
    const src = fs.readFileSync(path.join(dispatchDir, fileName), 'utf8');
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
