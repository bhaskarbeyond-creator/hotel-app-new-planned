-- AtithiOps V12.2 — Synthetic Indian Hospitality Seed Data
-- Strictly fictional records. Zero real PII.
BEGIN;

INSERT INTO ledger_accounts (code, name, classification, normal_balance) VALUES
  ('CASH_BANK_CLEARING', 'Bank / Authorized PA Clearing', 'ASSET', 'DEBIT'),
  ('CUSTOMER_ADVANCES', 'Customer Booking Advances', 'LIABILITY', 'CREDIT'),
  ('EARNED_PLATFORM_REVENUE', 'Earned Platform Revenue', 'REVENUE', 'CREDIT'),
  ('WORKER_OBLIGATIONS', 'Worker Wage Obligations', 'LIABILITY', 'CREDIT'),
  ('AGENCY_OBLIGATIONS', 'Agency / Operator Obligations', 'LIABILITY', 'CREDIT'),
  ('REFUND_LIABILITIES', 'Refund Liabilities', 'LIABILITY', 'CREDIT'),
  ('DISPUTED_AMOUNTS', 'Disputed / Frozen Amounts', 'LIABILITY', 'CREDIT'),
  ('TAXES_PAYABLE', 'Taxes Payable (GST / TCS / TDS)', 'LIABILITY', 'CREDIT'),
  ('OPERATING_FUNDS', 'Platform Operating Funds', 'ASSET', 'DEBIT'),
  ('SHUTDOWN_RESERVE', 'Dynamic Shutdown Reserve', 'RESERVE', 'CREDIT')
ON CONFLICT (code) DO NOTHING;

INSERT INTO organizations (id, org_type, legal_name, gstin, status) VALUES
  ('11111111-1111-1111-1111-111111111111', 'PLATFORM', 'AtithiOps Technologies Pvt Ltd (Sandbox)', '27AAECA0000A1Z5', 'ACTIVE'),
  ('22222222-2222-2222-2222-222222222222', 'HOTEL', 'Taj Heritage Banquet Hall Pune (Synthetic)', '27AAACT0000H1Z2', 'ACTIVE'),
  ('33333333-3333-3333-3333-333333333333', 'AGENCY', 'Royal Marigold Hospitality Staffing (Synthetic)', '27AAACR0000S1Z9', 'ACTIVE'),
  ('44444444-4444-4444-4444-444444444444', 'OPERATOR', 'Deccan Banquet Operations (Synthetic)', '27AAACD0000P1Z1', 'ACTIVE')
ON CONFLICT (id) DO NOTHING;

COMMIT;
