-- Disposable trial only. Refuse external dependants.
BEGIN;
DROP VIEW trial1221.pairs;
DROP TABLE trial1221.applications, trial1221.advances, trial1221.attendance,
 trial1221.assignments,trial1221.roster,trial1221.cancellations,trial1221.bookings,
 trial1221.commands,trial1221.sites;
DROP FUNCTION trial1221.deny_change();
DROP FUNCTION trial1221.check_booking_open();
DROP SCHEMA trial1221;
COMMIT;
