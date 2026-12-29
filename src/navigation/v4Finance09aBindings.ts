/**
 * AtithiOps V15.08 — Wave V4-09A-ISOLATED: 14-Destination Finance/GST/Tally & Worker Pay Bindings
 *
 * Pure TypeScript navigation metadata module (zero React or DOM imports).
 * Covers all 14 isolated V4-09A destinations across 4 role-scoped lazy panels:
 *   - ADMIN  (3): AdminFinanceControlsPanel
 *       admin.finance.credit-notes, admin.finance.tds-register, admin.finance.month-close
 *   - BUYER  (3): BuyerInvoiceControlsPanel
 *       buyer.invoices.fy-schedule, buyer.invoices.gst-downloads, buyer.invoices.credit-notes
 *   - AGENCY (4): AgencySettlementControlsPanel
 *       agency.settlements.invoices, agency.settlements.holds, agency.settlements.tds, agency.settlements.exports
 *   - WORKER (4): WorkerPayStatementsPanel
 *       worker.earnings.statements, worker.earnings.overtime, worker.earnings.zero-fee, worker.earnings.history
 *
 * Honest capability / delivery / verification flags:
 *   - `capabilityStatus: 'API_READY'` (backed by `server/financeControlsApi.ts`)
 *   - `deliveryStatus: 'INTEGRATION_PENDING'` until explicitly wired into `manifest.ts` + `ProductShellView.tsx`
 *   - `verificationStatus: 'UNVERIFIED'` until live PG16 + browser verification passes
 */

import type { NavDestination, RoleSurface } from './types';

export type V4Finance09aPanelId =
  | 'AdminFinanceControlsPanel'
  | 'BuyerInvoiceControlsPanel'
  | 'AgencySettlementControlsPanel'
  | 'WorkerPayStatementsPanel';

export interface V4Finance09aDestinationEntry extends NavDestination {
  readonly panelComponent: V4Finance09aPanelId;
  readonly panelTab: string;
  readonly apiEndpoint: string;
}

function binding(
  surface: RoleSurface,
  moduleId: string,
  order: number,
  id: string,
  label: string,
  shortLabel: string,
  description: string,
  panelComponent: V4Finance09aPanelId,
  panelTab: string,
  apiEndpoint: string
): V4Finance09aDestinationEntry {
  return {
    id,
    surface,
    moduleId,
    label,
    shortLabel,
    description,
    legacyTabId: `v4-09a-${id.replace(/\./g, '-')}`,
    capabilityStatus: 'API_READY',
    deliveryStatus: 'INTEGRATION_PENDING',
    verificationStatus: 'UNVERIFIED',
    mobilePrimary: false,
    showInCommandPalette: false,
    order,
    panelComponent,
    panelTab,
    apiEndpoint,
  };
}

export const V4_FINANCE_09A_DESTINATIONS: readonly V4Finance09aDestinationEntry[] = [
  // ADMIN (3)
  binding(
    'ADMIN',
    'admin-finance',
    4,
    'admin.finance.credit-notes',
    'Credit & Debit Notes',
    'CN / DN',
    'GST-compliant invoice adjustment register with Maker != Checker + MFA.',
    'AdminFinanceControlsPanel',
    'credit-notes',
    '/api/v1/finance-controls/credit-notes'
  ),
  binding(
    'ADMIN',
    'admin-finance',
    5,
    'admin.finance.tds-register',
    'TDS Summary Register',
    'TDS',
    'Period withholding summaries with dual-control approval for statutory filing.',
    'AdminFinanceControlsPanel',
    'tds-register',
    '/api/v1/finance-controls/tds'
  ),
  binding(
    'ADMIN',
    'admin-finance',
    6,
    'admin.finance.month-close',
    'Monthly Close Pack',
    'Month Close',
    'DRAFT -> RECONCILED -> PROPOSED -> CLOSED -> REOPENED period pack and Tally/PDF exports.',
    'AdminFinanceControlsPanel',
    'month-close',
    '/api/v1/finance-controls/periods'
  ),

  // BUYER (3)
  binding(
    'BUYER',
    'buyer-invoices',
    2,
    'buyer.invoices.fy-schedule',
    'Monthly Billing Summary',
    'FY Summary',
    'FY month-by-month hospitality staffing spend in exact BIGINT paise.',
    'BuyerInvoiceControlsPanel',
    'fy-schedule',
    '/api/v1/finance-controls/invoices'
  ),
  binding(
    'BUYER',
    'buyer-invoices',
    3,
    'buyer.invoices.gst-downloads',
    'GST Tax Downloads',
    'GST Downloads',
    'Export watermarked draft GST tax invoice PDFs.',
    'BuyerInvoiceControlsPanel',
    'gst-downloads',
    '/api/v1/finance-controls/exports/generate'
  ),
  binding(
    'BUYER',
    'buyer-invoices',
    5,
    'buyer.invoices.credit-notes',
    'Adjustment Notes',
    'CN / DN Notes',
    'Review applied credit and debit adjustment notes against own-property invoices.',
    'BuyerInvoiceControlsPanel',
    'credit-notes',
    '/api/v1/finance-controls/credit-notes'
  ),

  // AGENCY (4)
  binding(
    'AGENCY',
    'agency-settlements',
    2,
    'agency.settlements.invoices',
    'Agency Invoices',
    'Invoices',
    'Monthly agency billing statements and GST breakdowns.',
    'AgencySettlementControlsPanel',
    'invoices',
    '/api/v1/finance-controls/invoices'
  ),
  binding(
    'AGENCY',
    'agency-settlements',
    3,
    'agency.settlements.holds',
    'Held Adjustments',
    'Holds',
    'Inspect reconciliation variances and adjustment holds awaiting clearance.',
    'AgencySettlementControlsPanel',
    'holds',
    '/api/v1/finance-controls/holds'
  ),
  binding(
    'AGENCY',
    'agency-settlements',
    4,
    'agency.settlements.tds',
    'TDS Statements',
    'TDS',
    'Quarter-wise withholding statements for agency settlements.',
    'AgencySettlementControlsPanel',
    'tds',
    '/api/v1/finance-controls/tds'
  ),
  binding(
    'AGENCY',
    'agency-settlements',
    5,
    'agency.settlements.exports',
    'Ledger Exports',
    'Exports',
    'Download formula-safe Tally CSV, XML, and watermarked draft PDF exports.',
    'AgencySettlementControlsPanel',
    'exports',
    '/api/v1/finance-controls/exports/generate'
  ),

  // WORKER (4)
  binding(
    'WORKER',
    'worker-earnings',
    2,
    'worker.earnings.statements',
    'Shift Statements',
    'Statements',
    'Itemized direct bank DBT pay summary for completed shifts (₹0 fee · no wallet).',
    'WorkerPayStatementsPanel',
    'statements',
    '/api/v1/finance-controls/worker-statements'
  ),
  binding(
    'WORKER',
    'worker-earnings',
    3,
    'worker.earnings.overtime',
    'Approved Overtime',
    'Overtime',
    'Track approved extra minutes and overtime payouts per shift.',
    'WorkerPayStatementsPanel',
    'overtime',
    '/api/v1/finance-controls/worker-statements'
  ),
  binding(
    'WORKER',
    'worker-earnings',
    4,
    'worker.earnings.zero-fee',
    '₹0 Fee Guarantee',
    '₹0 Fee',
    'Transparent payout waterfall confirming zero worker deductions forever.',
    'WorkerPayStatementsPanel',
    'zero-fee',
    '/api/v1/finance-controls/worker-statements'
  ),
  binding(
    'WORKER',
    'worker-earnings',
    6,
    'worker.earnings.history',
    'Monthly Summary',
    'Monthly',
    'Month-by-month completed shift earnings and direct bank DBT totals.',
    'WorkerPayStatementsPanel',
    'history',
    '/api/v1/finance-controls/worker-statements'
  ),
] as const;

export const V4_FINANCE_09A_DESTINATION_IDS: readonly string[] = V4_FINANCE_09A_DESTINATIONS.map(
  (entry) => entry.id
);

export function listV4Finance09aByPanel(
  panelComponent: V4Finance09aPanelId
): readonly V4Finance09aDestinationEntry[] {
  return V4_FINANCE_09A_DESTINATIONS.filter((entry) => entry.panelComponent === panelComponent);
}

export function listV4Finance09aBySurface(
  surface: RoleSurface
): readonly V4Finance09aDestinationEntry[] {
  return V4_FINANCE_09A_DESTINATIONS.filter((entry) => entry.surface === surface);
}
