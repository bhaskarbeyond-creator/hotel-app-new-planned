-- AtithiOps V12.2 — Safe Rollback (001_initial_schema.down.sql)
-- WARNING: Only execute in non-production or pre-launch environments.
BEGIN;
DROP TABLE IF EXISTS background_jobs, audit_logs, shutdown_reserve_snapshots, disputes,
  refunds, recovery_claims, journal_lines, journal_entries, ledger_accounts,
  booking_advances, commercial_agreements, shift_assignments, shifts, events,
  workers, user_sessions, users, properties, organizations CASCADE;
DROP FUNCTION IF EXISTS enforce_balanced_journal();
COMMIT;
