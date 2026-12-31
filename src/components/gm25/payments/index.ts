export {
  BuyerInvoicesPaymentStatusPanel,
  type BuyerInvoicesPaymentStatusPanelProps,
} from './BuyerInvoicesPaymentStatusPanel';
export {
  AgencySettlementsSummaryPanel,
  type AgencySettlementsSummaryPanelProps,
} from './AgencySettlementsSummaryPanel';
export {
  WorkerEarningsStatementsPanel,
  type WorkerEarningsStatementsPanelProps,
} from './WorkerEarningsStatementsPanel';
export {
  WorkerEarningsZeroFeePanel,
  type WorkerEarningsZeroFeePanelProps,
} from './WorkerEarningsZeroFeePanel';
export {
  WorkerEarningsStatusPanel,
  type WorkerEarningsStatusPanelProps,
} from './WorkerEarningsStatusPanel';
export {
  PAYMENTS_LIVE_BADGE,
  PAYMENTS_OFFLINE_BADGE,
  WORKER_FEE_PAISE_BIGINT,
  WORKER_WALLET_SUPPORTED,
  computeWorkerNetDbtPaise,
  detectRawPaymentPii,
  formatBigIntInrPaise,
  formatPaymentsResourceError,
  resolveBuyerInvoiceSettlementStatus,
  resolveProviderSettlementStatus,
  sanitizePaymentDisplayRef,
  sumBigIntPaise,
  toSafeBigIntPaise,
  type BuyerInvoiceSettlementStatus,
  type ProviderSettlementDisplayStatus,
} from './paymentsShared';

export const GM25_PAYMENTS_DESTINATIONS = {
  'buyer.invoices.payment-status': 'BuyerInvoicesPaymentStatusPanel',
  'agency.settlements.summary': 'AgencySettlementsSummaryPanel',
  'worker.earnings.statements': 'WorkerEarningsStatementsPanel',
  'worker.earnings.zero-fee': 'WorkerEarningsZeroFeePanel',
  'worker.earnings.status': 'WorkerEarningsStatusPanel',
} as const;
