> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Portable hosting and low-cost tooling

**No arbitrary shared host can guarantee equal speed.** For B and C use the same acceptance tests for shared functions on each provider. Preserve correctness and security at every tier. A cheap account without a safe public root, isolation, recoverable database or timely jobs is suitable only for a static brochure. Do not sell instant bookings on it.

## Qualify before buying

Obtain in writing CPU throttles, process, memory, database connection and storage limits, outbound restrictions, backup location and restore cost, scheduler frequency, data region and support response. Reject undisclosed limits unless a trial demonstrates the envelope with monitoring and a practical exit. Require HTTPS renewal, isolated account, web root pointing only to public/, protected configuration, private files, supported PHP 8.4 web and CLI with PDO MySQL, cURL, Fileinfo, mbstring, OpenSSL, Sodium, XML/DOM, Intl, tokenizer, Ctype, filter, Hash, PCRE, sessions and OPcache. Verify [framework requirements](https://laravel.com/docs/13.x/deployment), [PHP lifecycle](https://www.php.net/supported-versions.php) and composer check-platform-reqs. Require MySQL 8.4 InnoDB with foreign keys, transactions, row locking, strict mode and sufficient connections. Test a starting allocation of 256 MB PHP limit, six concurrent PHP slots, ten DB connections and storage headroom above twice working set. These are trial assumptions. Require ability to run migrations and one-minute CLI cron, secure offsite backups and export without vendor assistance.

|Tier|Use|Limit|
|---|---|---|
|Restricted shared account|Public pages, private manual pilot elsewhere|No live shift commitments|
|Qualified shared account|Scheduled P0 under measured load|One database, bounded jobs, no always-on workers|
|Small managed or self-managed VPS|Higher volume, dedicated workers and shorter queue latency|Same code and schema. Budget patching, monitoring and recovery labour.|

## Build and deploy runbook

1. Create private repository, protected review branch, two staging tenants with synthetic data, staging domain and separate DB secrets. Lock packages. CI runs PHPUnit against real MySQL, static analysis, dependency audit and Playwright. Build clean deploy artifact with composer install --no-dev --prefer-dist --optimize-autoloader. Include vendor if shell tools are absent. No .env or production data in artifacts. Validate compiled assets and licenses.
2. Upload numbered release via SFTP outside public root. Set only public/ as document root. Write environment privately with APP_DEBUG=false, APP_ENV=production, HTTPS URL, generated stable APP_KEY held separately, restrictive file ownership, database outbox, sessions and cache. Runtime DB user cannot migrate. Separate temporary migration user. Bootstrap session, cache and outbox tables via reviewed migrations. Keep storage private, only storage and bootstrap/cache writable as needed. Disable directory indexes. No web installer.
3. Snapshot, rehearse restore and deploy additive migrations with php artisan migrate --force under maintenance. Run php artisan optimize after setting environment. Switch release pointer or use maintenance and a controlled directory swap. Confirm health, both role logins, tenant denial, synthetic booking and cancellation for C or witnessed roster recording and correction for B, job heartbeat and rollback before reopening. If host cannot run CLI via shell or secure panel, disqualify it.
4. Use [scheduler](https://laravel.com/docs/13.x/scheduling) entry below with actual absolute paths. Register one non-overlapping tick command with database cache lock and bounded leases. Use the outbox directly without Laravel queue jobs or a daemon. Atomically persist each offer and its inbox record in the same transaction. Per tick process up to 100 due internal actions first in a 10-second budget then oldest optional external items, up to 9 attempts in 30 seconds, parallelism one. Each outbound call times out after 3 seconds. Lease 90 seconds. Backoff 1, 5, 15 minutes then dead letter with alert. Use unique delivery key and provider deduplication where available. Ambiguous external send gets manual review. In-app state is authoritative.
5. Roll back code to preceding release if smoke fails. Never down-migrate live writes. Use expand, backfill, verify then remove in a later release. For corruption stop intake, preserve evidence, restore to isolated DB, reconcile post-snapshot bookings and payments against independent logs and payer records, obtain two-person approval, switch once, prevent old writers and reconcile again.

```cron
* * * * * cd /home/ACCOUNT/current && /absolute/path/php artisan schedule:run >> /home/ACCOUNT/private/scheduler.log 2>&1
```

## Performance contract and migration triggers

- Server-render first page. Budget 180 KB compressed initial HTML, CSS and JS combined excluding optional fonts. Prefer system fonts. Index hot queries and examine plans at 100k historical assignments. Limit board to one event, paginated history and 12 SQL statements per board. ETags, backoff and random jitter. Refresh active board every 15 seconds only when visible, offers every 30 seconds. No live map. Serve immutable hashed assets from host. Authenticated data private, no-store. Never accept bookings offline.
- Trial from an authorized external runner against isolated staging with host permission. Seed two tenants, 30 events, 300 open seats for initial board queries, 100k historical rows and 60 worker sessions. Run five visible boards and 60 workers polling at those intervals plus 10 writes/min for 30 minutes, then 2× load for 10 minutes with fresh offers and sufficient extra seats. Repeat three busy windows. Use separate valid, unique fixtures for every timed write, including stress. Never exhaust the offer pool. Separate C race test with 20 simultaneous confirmations on one remaining seat. C includes 30 distinct simultaneous notifications. B uses 30 witnessed register updates. Record p50/95/99 per route, non-business errors, throttles, SQL latency, queue age, connections, memory, correctness and bytes. Explicitly count expected 409s separately.
- Pass every run at intended load with board p95 ≤800 ms, writes p95 ≤1.5 s, 5xx/timeouts <0.5%, zero lost or duplicate assignments or money entries, oldest internal due <120 s, optional external age <10 minutes or visibly escalated and ≥30% spare measured connections and process capacity. In stress run allow deliberate 429/503 with retry guidance but require no corruption, ≥95% admitted and backlog drained in five minutes. If failing, cap load below last passing retest or move. Do not extrapolate to all hosts.
- Alert duty phone via independent check if two minute ticks missed, oldest internal due ≥120 s, error budget breached over five minutes or backup older than target. Display stale banner, stop new offers, switch to phone register, preserve checkout evidence. Fix within the duty window or transfer responsibility to buyer. Upgrade after repeated throttling, two breached windows in a week, insufficient headroom, missed restore drill or need for sub-minute alerts. For migration freeze both writes and scheduler, take final export including private files, verify counts, hashes and open balances on destination, switch traffic while old origin remains read-only, enable one scheduler. Roll back traffic only after reconciling any new writes.

## Replaceable tools and unavoidable bills

|Need|Default without a paid plugin|Fallback or trade-off|
|---|---|---|
|Server and data|Laravel MIT, PHP, MySQL Community GPL using standard SQL|Export SQL, schema and media. Test MariaDB separately before claiming compatibility.|
|Mobile|Browser and web manifest with static-only service worker|Printable roster and phone support. Native stores and push delivery not required.|
|Location|Configured zones and travel bands|Manual landmark confirmation. No external maps or tracking required.|
|Identity|In-person evidence review and recorded verification outcome|Approved provider where required. Never label manual checks as formal background clearance.|
|Authentication|Password, authenticator app TOTP and recovery codes|Assisted onboarding, no mandatory paid SMS.|
|Alerts|In-app inbox, existing SMTP for noncritical notices|Staff call tree for time-sensitive work. Carrier or transactional mail costs may remain.|
|Payment|Direct payer to worker, platform invoices separately, manual dual reconciliation|Optional licensed payment provider later. Avoid pooled funds.|
|Reports|CSV with spreadsheet formula escaping, print HTML|No commercial PDF or spreadsheet SDK.|
|Testing and maintenance|PHPUnit, PHPStan, Playwright, k6 on developer machine, Git and private local runner|Keep runner, backups and monitoring outside the shared account.|
|Matching|Eligibility filters and deterministic ordering|Manual dispatch with audit trail. No model API needed.|

Maintain dependency name, exact version, origin, license, obligations, replacement and export test per release. Review updates monthly, urgent fixes immediately. Keep lockfiles and lawful source copies. Open-source components remove recurring module dependence, not maintenance. No vendor free plan is assumed permanent. Budget domain, hosting, backups, staff, communications, vetting, training, transport, insurance, payment charges if used and professional advice.

**Slow-channel test** · Force 30 optional alerts to take three seconds each with two timeouts. Verify all in-app offers already durable and readable before any send. The first external attempts require at least four ticks. Confirm no internal breach, expired invitations suppressed, no duplicate sends after ambiguous status and operator escalation for external lag at ten minutes. A transport failure alone disables that channel and triggers the call tree. An internal breach pauses new offers. Never require an email to confirm an existing seat.

## Objective hosting verdict

Use the stage-specific hosting-trials file for route-level measurements. Count each attempt exactly once as success, expected business conflict, deliberate throttle or technical failure. A timeout counts as failure. Admitted fraction = success / attempts. Use conflict-free fixtures. Any conflict invalidates timed load. Keep race data outside these files. Technical error rate = failures / attempts. Never count a 5xx as a deliberate throttle without a recorded controlled rejection. For normal load disallow any deliberate throttling. For stress require ≥95% successful, <0.5% technical failures, ≤300 seconds drain, zero corruption. Measure process and database connection headroom separately. Include scheduled backups during load tests. Test interrupted replication and time recovery from actual snapshot age, never just upload completion. Unknown results block approval. Use verification/check.py for numeric checks. Manual race, outage and recovery tests still require signed evidence.

For B replace marketplace calls with equivalent scoped private register reads and writes at the same conservative trial volume. Do not run simulated offers in production. A manual pilot needs secure record storage and restoration, not a PHP host.

## Reproducible traffic contract

One CSV per stage, build, host plan and trial ID. One row per route, mode and window, exactly 18 rows. Use separate fresh sessions in each busy window. Exercise three routes concurrently at a steady pace. Use equivalent new fixtures for each write across all windows. Capture the duration of the measurement interval excluding preparation and drain.

|Route|B activity|C activity|Normal, 1,800 seconds|Stress, 600 seconds|Normal p95|
|---|---|---|---:|---:|---:|
|board|Site headcount|Live event board|600|400|800 ms|
|poll|Authorized roster detail reads using simulated staff sessions|Worker inbox|3,600|2,400|800 ms|
|write|Witnessed register edits on distinct records|Validated write on distinct fresh fixtures|300|200|1,500 ms|

Use separate drills for races and channel failures. B tests 20 simultaneous staff edits to one version, one write succeeds, 19 stale edits denied. B replaces offer inbox alerts with integrity checks for recorded observations and independent stale-data alarms. Record zero for absent external queues with an explanation in evidence. Require the full trial for this standard. For smaller hardware negotiate and separately review a different contract. Never scale counts down to pass this one.

**Restore quarantine** · Keep restored host isolated from users, external sending and cron. Set a fresh write generation. Invalidate sessions, password reset links, pending invites, trusted-device tokens and attendance proofs. Reapply revocations, suspensions, MFA resets, holds, deletion records and access changes from independent protected logs. Force secure recovery for credentials potentially rolled back. Reconcile all post-snapshot commitments and paid receipts. Compare outbound event IDs with confirmed delivery logs. Suppress sent messages and hold ambiguous ones for human review. Test a pre-revocation session, old credential and already-delivered message before reopening. No access or duplicate delivery is acceptable. Missing independent history keeps affected account or service locked. Require two-person release, one scheduler and one writer.
