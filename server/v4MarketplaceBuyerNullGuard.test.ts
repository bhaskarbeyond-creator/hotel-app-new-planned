import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DataTableShell } from '../src/components/DataTableShell';
import {
  buildComplianceColumns,
  formatComplianceDocRecordedDate,
  getComplianceDocMaskedRef,
  isFullComplianceDocRecord,
  type ComplianceDocDisplayRecord,
} from '../src/components/MarketplaceOpsPanel';

const ROOT = path.resolve(import.meta.dirname, '..');
const PANEL_PATH = path.join(ROOT, 'src', 'components', 'MarketplaceOpsPanel.tsx');

test('[PACK-W124-MKT-01] isFullComplianceDocRecord distinguishes full AGENCY/ADMIN rows from BUYER privacy projections', () => {
  const buyerProjection: ComplianceDocDisplayRecord = {
    id: 'doc-buyer-001',
    docType: 'FSSAI',
    expiryDate: '2027-08-31',
    status: 'VERIFIED',
    effectiveStatus: 'VERIFIED',
  };

  const fullAgencyDoc: ComplianceDocDisplayRecord = {
    id: 'doc-agency-001',
    tenantId: '11111111-aaaa-4bbb-8ccc-a00000000001',
    agencyUserId: '77777777-aaaa-4bbb-8ccc-a000000000u2',
    docType: 'FSSAI',
    refMasked: 'FSS-1A2B3C',
    expiryDate: '2027-08-31',
    status: 'VERIFIED',
    effectiveStatus: 'VERIFIED',
    createdAt: '2026-12-30T10:15:00.000Z',
  };

  assert.equal(isFullComplianceDocRecord(buyerProjection), false);
  assert.equal(isFullComplianceDocRecord(null), false);
  assert.equal(isFullComplianceDocRecord(undefined), false);
  assert.equal(isFullComplianceDocRecord(fullAgencyDoc), true);

  assert.equal(getComplianceDocMaskedRef(buyerProjection), null);
  assert.equal(formatComplianceDocRecordedDate(buyerProjection), '—');

  assert.equal(getComplianceDocMaskedRef(fullAgencyDoc), 'FSS-1A2B3C');
  assert.equal(formatComplianceDocRecordedDate(fullAgencyDoc), '2026-12-30');
});

test('[PACK-W124-MKT-02] BUYER privacy projection and nullish compliance fields render safely without TypeError or fake PII', () => {
  const columns = buildComplianceColumns<ComplianceDocDisplayRecord>();

  const rows: ComplianceDocDisplayRecord[] = [
    {
      id: 'doc-buyer-1',
      docType: 'LABOUR_LICENSE',
      expiryDate: '2027-04-15',
      status: 'VERIFIED',
      effectiveStatus: 'VERIFIED',
    },
    {
      id: 'doc-buyer-2',
      tenantId: null,
      agencyUserId: null,
      docType: 'INSURANCE',
      refMasked: null,
      expiryDate: '2027-05-01',
      status: 'PENDING',
      effectiveStatus: 'PENDING',
      createdAt: null,
    },
    {
      id: 'doc-buyer-3',
      tenantId: '',
      agencyUserId: '',
      docType: 'GST_REG',
      refMasked: '   ',
      expiryDate: '2027-09-30',
      status: 'VERIFIED',
      effectiveStatus: 'EXPIRING_SOON',
      createdAt: '',
    },
  ];

  const html = renderToStaticMarkup(
    React.createElement(DataTableShell<ComplianceDocDisplayRecord>, {
      ariaLabel: 'Buyer Compliance Docs Privacy Projection',
      data: rows,
      columns,
    })
  );

  assert.ok(html.includes('LABOUR_LICENSE'));
  assert.ok(html.includes('INSURANCE'));
  assert.ok(html.includes('GST_REG'));
  assert.ok(html.includes('2027-04-15'));
  assert.ok(html.includes('>—<'));
  assert.equal(html.includes('••••'), false, 'Must not fabricate fake masked ref chips for omitted BUYER fields');
  assert.equal(html.includes('undefined'), false, 'Must not render raw undefined');
  assert.equal(/\b[A-Z]{5}\d{4}[A-Z]\b/.test(html), false, 'Must never render raw PAN');
  assert.equal(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(html), false, 'Must never render raw Aadhaar');
});

test('[PACK-W124-MKT-03] Full compliance records still render MaskedIdentifierChip and ISO date slice accurately', () => {
  const columns = buildComplianceColumns<ComplianceDocDisplayRecord>();
  const fullRows: ComplianceDocDisplayRecord[] = [
    {
      id: 'doc-full-1',
      tenantId: '11111111-aaaa-4bbb-8ccc-a00000000001',
      agencyUserId: '77777777-aaaa-4bbb-8ccc-a000000000u2',
      docType: 'FSSAI',
      refMasked: 'FSS-9A8B7C',
      expiryDate: '2028-01-31',
      status: 'VERIFIED',
      effectiveStatus: 'VERIFIED',
      createdAt: '2026-12-30T08:45:12.000Z',
    },
  ];

  const html = renderToStaticMarkup(
    React.createElement(DataTableShell<ComplianceDocDisplayRecord>, {
      ariaLabel: 'Full Compliance Docs',
      data: fullRows,
      columns,
    })
  );

  assert.ok(html.includes('FSS-9A8B7C'));
  assert.ok(html.includes('2026-12-30'));
  assert.ok(html.includes('Ref:'));
});

test('[PACK-W124-MKT-04] MarketplaceOpsPanel static check enforces isFullComplianceDocRecord guard and zero CSS bloat', () => {
  const src = fs.readFileSync(PANEL_PATH, 'utf8');
  assert.ok(src.includes('isFullComplianceDocRecord'), 'Must export/use isFullComplianceDocRecord');
  assert.equal(
    /maskedValue=\{row\.original\.refMasked\}/.test(src),
    false,
    'Must not pass unguarded row.original.refMasked to MaskedIdentifierChip'
  );
  const complianceSectionMatch = src.match(/export function buildComplianceColumns[\s\S]*?export function MarketplaceOpsPanel/);
  assert.ok(complianceSectionMatch, 'Expected buildComplianceColumns helper in MarketplaceOpsPanel');
  assert.equal(
    /row\.original\.createdAt\.slice\(/.test(complianceSectionMatch[0]),
    false,
    'Compliance columns must not call unguarded row.original.createdAt.slice('
  );
  assert.equal(/\bdark:/.test(src), false, 'Light Mode purity: zero dark:*');
  assert.equal(/\bbg-white\b/.test(src), false, 'Zero bg-white');
});
