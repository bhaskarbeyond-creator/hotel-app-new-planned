> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Engineering contract

## Stage A · Version 9 offline rehearsal

The HTML guide contains two independent tools for the operator. The reconciliation tool uses coded, same-day records. The portfolio calculator uses hypothetical monthly inputs. Neither tool writes files, calls an external service or sends personal data to the other tool. Manual handling, independent review and the controls in chapter 06 remain essential.

|Input|Accepted format|Review behaviour|
|---|---|---|
|Planned roster|Seat code, planned worker code|Reject duplicate seats or workers within the list.|
|Witness record|Seat code, observed worker code, arrival HH:MM, Y or N|Reject missing or invalid times, repeated codes and arrivals after 18:00 marked ready.|
|Combined comparison|Same event and day, 18:00 start, 1–100 rows per list|Count only matching codes marked ready. Flag substitutions, late arrivals, unknown seats and unplanned observations.|

Use comma or tab separators without headers or quoted fields. Codes begin with a letter and contain at most 16 letters, digits, hyphens or underscores. Comparisons ignore case. The 18:00 time is fixed for this demonstration. Reset or clear the fictional records after the exercise. Preserve original operational evidence separately.

Use book9.csv for dated commercial evidence and replay-log.csv for the paid workload comparison. These are register templates. The browser demonstration does not import those schemas or issue payroll instructions.

## Stage C · Application architecture

Stage C reference. For B follow 07 and use only the modules needed for the private register. Use Laravel 13, supported PHP 8.4 patches, MySQL 8.4 InnoDB, utf8mb4 and UTC. Blade templates, small ES modules and CSS, progressively enhanced forms. Install dependencies in CI using Composer 2 with lockfile, vendor assets locally, no runtime Node. One origin with server sessions, no browser bearer tokens. Controllers validate requests, policies authorize individual resources, application services own transactions, repositories require organization context. Modules are Identity, Catalog, Availability, Orders, Dispatch, Attendance, Pay records, Cases, Notifications and Audit. No service-to-service network or background daemon required.

## Data contract for migrations

Use internal BIGINT keys, random unique external UUIDs, created_at, updated_at and integer version for mutable aggregates. Money BIGINT paise with explicit INR and nonnegative base amounts. Adjustments and reversals alone permit signed deltas. End after start. Foreign keys restrict deletion. Every owned table includes org_id, unique (org_id,id), composite foreign keys for owned parents and tenant-leading indexes. Site children also validate site ancestry. No session-provided IDs trusted. Soft archival with explicit retention jobs.

|Table group|Required fields and constraints|
|---|---|
|users, workers|Global principal, verified contact digest unique, encrypted contact, password hash, status. Worker unique user_id. Canonical worker locked across agencies. Duplicate identity cases suspend new assignments pending review.|
|organizations, sites, memberships|Organization kind hotel or agency, status, industry. Site zone and timezone. Membership user, role, site or explicit all-site scope, active and revocation time. Unique normalized scope per role.|
|skills, worker_skills, availability|Global role catalog and worker-owned verification type, issuer, reviewer, valid_from/to, evidence handle, revocation. Index worker/time. Consent purpose, version and withdrawn_at in consent_events.|
|grants, nominations|Explicit hotel, source agency, worker, event, permitted fields, consent reference, expiry and revocation. Validate both organizations via dedicated broker policy. Supplier reads own nomination projection only.|
|events, shifts, terms|Hotel site, contact, coordinator, payer, cut-off and terms version. Role, zone, start/end, buffer, capacity, minimum minutes, pay rate, fee, break and overtime policy, travel and cancellation schedule. Immutable signed terms snapshot. Index org/site/start.|
|slots, offers|Unique shift/ordinal. Slot state and nullable current assignment pointer scoped to that slot. Offer shift, worker, source, expiry, version, status. Unique shift/worker. Index worker/status/expiry and org/shift/status.|
|assignments, calendar|Assignment slot, worker, source, terms, status, timestamps and predecessor. Unique generated active_slot_id when active, NULL otherwise, per org. Global restricted calendar keyed by worker/start/end with unique assignment reference and active flag. Only conflict boolean exposed across tenants.|
|attendance, receipts|Append-only check events with actor, server time, observed time, reason, evidence, unique event key. Versioned receipt referencing exactly one assignment or standby reservation with minute totals, formula version, amount, confirmations and approval. Unique current pointer.|
|cases, decisions|Owner, priority, deadline, category, notes reference, linked record, state, reviewer, reason and appeal. Index org/state/deadline.|
|obligations, settlement_events|Unique claim subject/type/revision (exactly one assignment or standby reservation), payer, payee, due_at, signed delta, reason, related original. Append-only external reference digest unique on transfer header per payer and payment source, status and evidence. Separate worker claims from platform fee receivables.|
|idempotency, outbox, audit|Unique org-or-worker context, actor, route, key with request digest, status and response pointer. Unique event UUID, due, lease, attempts and template. Append-only redacted audit actor/action/resource/reason/time/correlation ID.|

## API v1

Prefix /api/v1. JSON, UUID strings, RFC3339 timestamps with offsets, integer paise. GET lists use opaque scoped cursor and limit 1–50. All writes require authenticated session, CSRF, Idempotency-Key and current aggregate If-Match version on existing records. Check current authorization before any replay. Same actor, scope, route, key and canonical body including version returns recorded result for 7 days, changed payload 409. Persist domain unique constraints beyond key expiry. Return minimal 404 outside scope, 403 forbidden action in scope, 409 stale/conflict, 422 field error, 429 with Retry-After, 503 retryable overload. Error body contains code, request_id and safe fields. Never reveal conflicting employer.

|Method and path|Actor and inputs|Success|
|---|---|---|
|POST /events|Booker sends site_id, local zone, contact, payer, terms_id and shifts array of role, starts_at, ends_at, count|201 draft with preview cost and version|
|POST /events/{id}/publish|Owner or authorized booker confirms quote hash and sources|200 open, creates slots and dispatch outbox once|
|GET /events/{id}/board|Site staff, optional since_version|200 counts, freshness, scoped slot rows or 304 ETag|
|POST /nominations|Agency grant_id, shift_id, worker_id|201 pending worker response|
|GET /me/offers|Worker session only|200 eligible projection and terms|
|POST /offers/{id}/accept or /decline|Worker sends terms_id and confirmation. Version is offer version.|201 assignment or 200 declined|
|POST /assignments/{id}/release|Worker or authorized coordinator, reason and evidence|200 release record plus obligation review and vacancy|
|POST /events/{id}/cancel|Owner, reason and cost acknowledgement|200 closed to offers, per-seat decisions|
|POST /assignments/{id}/attendance|Site supervisor, kind, observed_at, proof token or witness_case_id|201 checked event or 202 review|
|POST /assignments/{id}/receipt|Supervisor sends break minutes, approved extra minutes and evidence|201 proposed receipt|
|POST /receipts/{id}/respond|Worker confirms or disputes with reason|200 accepted or 202 case|
|POST /receipts/{id}/approve|Finance with independent evidence and approval|200 creates due records once|
|POST /cases or /cases/{id}/resolve|Participant opens own case or assigned independent reviewer records reason and adjustment|201 opened or 200 resolved|
|POST /transfers|Named payer or finance submits one payee, external reference, amount, paid_at and allocation rows with obligation IDs|202 pending reconciliation|
|POST /transfers/{id}/reconcile|Independent reviewer submits evidence_id, evidence_version, decision and verified allocation digest after payee confirmation or payment check|200 partial or settled|
|GET /me/receipts|Worker only, include both standby and work receipts|200 version history and outstanding balances|

Example acceptance with session and CSRF omitted from display. On network timeout retry the identical key, then read current assignments before any new request.

    POST /api/v1/offers/20000000-0000-4000-8000-000000000001/accept
    If-Match: "3"
    Idempotency-Key: 30000000-0000-4000-8000-000000000001
    Content-Type: application/json

    {"terms_id":"40000000-0000-4000-8000-000000000001","confirmed":true}

    HTTP 201
    {"assignment_id":"50000000-0000-4000-8000-000000000001","state":"confirmed","version":1}

## Invariants and transactions

- Event draft → open → closed or cancelled. No reopening cancelled events. Slot vacant → held by confirmed assignment → present → served. Release before arrival reopens a seat only if event open. A missed start remains in metrics even if later filled. Close unfilled slots as missed. Assignment confirmed → released/no_show or present → finished. No-show requires contact attempt and lead decision. Late original after replacement goes to a case, never automatically displace replacement.
- In one short transaction claim idempotency record, lock event then shift then canonical worker then slot then offer/assignment using indexed SELECT FOR UPDATE. For multiple records sort IDs within each class. Recheck membership, validity, terms, server expiry, capacity and active calendar using current locking reads after worker lock. Conflict when existing_start < proposed_end and existing_end > proposed_start after adding required buffers. Insert assignment, reserve calendar, update slot and offer, increment board version, save response, audit and outbox atomically. No remote calls in locks. Roll back on failure. Retry deadlock at most twice with jitter under same key. All paths changing coverage follow same lock order including emergency overrides. Global worker lock serializes conflicting cross-hotel requests. No manager bypass.
- Releasing a seat clears active pointer and reservation together, preserves old assignment, voids related active proof and queues replacement. A cancellation after check-in stops new offers and routes active staff to early checkout. Lost confirmations recover via GET /me/assignments. Recheck expiry on writes even if timer is down. Revoke credentials during a live shift by alerting duty lead for safe handover rather than silently deleting a shift.
- Receipt proposed → confirmed or disputed → approved → due → partial or settled. Open a case on missing response within 12 hours or sooner per due date. Permit independent approval of evidenced undisputed portion. Corrections append deltas under obligation lock, never rewrite a paid amount. Retain agreed minimums. Reject duplicate evidence, excess allocation and cross-payer reference reuse for the same payer. One transfer header may allocate across several obligations for the same payer, payee, organization and currency. Multiple distinct partial transfers allowed per obligation. Deduplicate by payer, payment source and normalized reference digest. No cross-worker lump sum. Reject unsupported settlement formats before supplier onboarding. Reconcile balance from verified events under lock. A reversal creates a new case and compensating entry.
- Example policy only, pending approval. Six hours from 18:00 to midnight with 30 valid unpaid minutes and a 240-minute floor pays 330 × 15000 / 60 = 82500 paise. Split ordinary and overtime minutes without overlap, apply approved minimum to ordinary as contract defines, sum exact integer numerators then round half-up once to paise. Do not silently deduct breaks or discard unapproved time. Disputed extra goes to review. Sample late buyer cancellation pays 120 minutes if approved terms require that amount. All legal floors override examples.

## Additional commands and recovery boundaries

|Method and path|Actor and checks|Outcome|
|---|---|---|
|GET /me/assignments|Worker self, cursor plus date range|200 personal schedule with current state|
|POST /assignments/{id}/proof|Assigned worker selects arrival or departure, correct state|201 one-use random code, 90 seconds, rotates old code, consume atomically at gate|
|POST /assignments/{id}/no-show|Duty lead after start, documented contact attempt and reason|200 released with missed flag and case linking old slot|
|POST /slots/{id}/replacement|Shift-scoped duty lead, vacant seat, eligible candidate and documented reason|201 short-lived offer only. Worker must accept before assignment.|
|POST /assignments/{id}/extension|Site supervisor proposes new end and additional pay|202 pending worker consent and availability check|
|POST /assignments/{id}/extension-response|Worker accepts or declines pending extension under worker lock|200 confirmed or declined, 409 conflict routes incident|

Server forms for signup, verification, worker availability, consents, terms approval, membership invitations, role revocation and training review call the same policy and transaction services with CSRF, version, single-use action ID, scope, audit and idempotency. Self-service cannot set approval, tenant, role or verification status. Owner grants hotel roles, platform reviewer approves org and skill checks, worker alone grants cross-organization consent. Duty roster grants minimal assigned event access before a case exists, expires at duty end. Record and independently approve additional incident access. On withdrawal block future sharing, review outstanding commitments with worker, retain only required evidence.

**Calendar rule** · Use half-open dates and apply one gap after the earlier assignment only, equal to the maximum of approved rest and required travel time unless policy requires their sum. For either ordering require earlier_end + gap ≤ later_start. Store raw bounds. Finished work continues blocking through actual checkout plus gap. Missing checkout stays blocked pending review. Do not authorize overtime conflicting with future work. If actual overrun occurs, record it in full, freeze further offers, alert both sites separately, arrange safe replacement for next assignment, preserve earned hours and original history.

**Payment vector** · ₹900 due, verify ₹600 ref A, replay A ignored, ₹300 ref B closes balance. Verified reversal of A appends −₹600 paid delta linked to A, reopening ₹600 and a case. Duplicate reversal cannot reopen twice. Corrected receipt and payer evidence remain accessible.

**Offline recovery** · One duty lead holds a numbered paper register per outage. Freeze digital assignments and appoint a single writer across venues. Offline mode is strictly attendance and safety evidence only. Never make a new commitment from a cached calendar even if the site believes all other writers stopped. Import outage UUID and sequence as unique keys in chronological order under ordinary locks, compare duplicates against existing assignment and payment references, quarantine conflicts for independent review, obtain lead and finance reconciliation, then resume and securely dispose under retention policy.

## Mandatory corrections for financial records and reservations

**Identity** · Add verified_people(id, verification_state, reviewer, reviewed_at) and unique principal-to-person mapping across workers and privileged accounts. Reconcile aliases with independent review and minimum lawful evidence. A contact alone cannot establish uniqueness. Do not merge people automatically. Suspend conflicting approvals pending review. Scope identity access to the central service. Store immutable person IDs for every step and check separation of duties under lock across identities, including appeals and assisted records. B limits itself to one client and checks a signed reviewer register with the client. Cross-client identity checks are unavailable in isolated B installations. No cross-client deployment of a shared crew in B without supplier-managed central clearance.

**Settlement** · Before onboarding test a sanitized payer file, including split transfers. Each transfer has immutable evidence version and payee, amount, currency, source, payer, normalized reference digest. Allocations have transfer_id, obligation_id, positive paise, unique pair. Accept only exact transfer totals within outstanding claims, no cross-client, currency or payee mixing. Lock current authorization, transfer, evidence and obligations in sorted order. Compare presented evidence ID, version and allocation digest. Nonmatching review returns 409 for reinspection. A verified posting has a unique evidence ID. Simultaneous approvals cannot consume the same balance twice. Never silently change an allocation. Flag unallocatable transfers for manual review. Reversal lines point to original allocation, cumulative reversal cannot exceed it. Preserve partial balance and dispute route. Keep platform receivables separate.

**Standby** · Add standby(id, org_id, event_id, worker_id, role, terms_id, payer, from_at, until_at, guarantee_paise, consent_at, state, released_at, activated_assignment_id). Calendar and claim tables reference exactly one subject with scoped foreign keys. POST /standby by booker proposes approved terms. POST /standby/{id}/respond by worker under normal calendar lock reserves time and creates guaranteed obligation on acceptance. POST /standby/{id}/release by lead records release and triggers receipt even if unused. POST /standby/{id}/activate requires valid consent for actual work and a released slot. Lock event, shift, worker, standby and seat in that order. Atomically split reservation and working calendar at activation, preserve guarantee, check future conflicts and prevent double activation. On failure roll back to reserved. Separate pay and receipt for work. Auto-expiry must never erase the guarantee. B records supplier evidence without triggering bookings.

**Outage** · Require an authoritative writable event flag and current generation for every acceptance, replacement, extension, activation and calendar mutation, checked again within the transaction. Suspending an event increments generation. Reject stale or uncertain requests. Disconnected venue records observations only. Another site may operate only against the authoritative database, never a local copy. If site outage could hide overtime block affected workers pending checkout reconciliation. For consequential system outages suspend intake globally until all numbered paper observations are accounted for.

## Standby settlement invariant

On reservation acceptance create one immutable guarantee claim keyed by reservation ID and guarantee type. All terminal paths including automatic expiry, release, cancellation and activation lock the current state, close or split the calendar interval, close unused time, issue a personal receipt against this same claim and record notice exactly once. A later receipt approval links to the existing obligation. It never posts another guarantee. Duplicate or competing transitions return current result or a conflict. Reject activation after expiry even if the scheduler is late. Activation alone can add a separate assignment claim. Each correction is a linked delta. Test ₹200 standby with ₹900 actual work, expecting ₹1,100 if activated or ₹200 if unused, irrespective of replay. B mirrors signed supplier decisions and flags conflicts without operating the reservation.
