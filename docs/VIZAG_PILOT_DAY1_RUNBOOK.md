# AtithiOps V4 — Vizag Day-1 Pilot Launch Runbook (docs/VIZAG_PILOT_DAY1_RUNBOOK.md)

**Status:** READY_FOR_PILOT_OPS_FILL_IN (Status: NOT_EXECUTED)
**Timezone:** Asia/Kolkata (IST, UTC+05:30)
**Scope:** 3 Hotels (BUYER), 2 Staffing Agencies (AGENCY), Banquet Workers (WORKER) — Visakhapatnam Pilot
**Verification Baseline:** Endpoints, state machines, and invariants verified against repository origin/main (5e29188). Live production URLs, venue UUIDs, and human on-call contacts remain TBD_FROM_PROD_ENV / TBD_PILOT_OPS. External payout activation requires CA_ESCROW_RECONCILIATION_SIGN_OFF (PENDING if still in Razorpay TEST mode).

---

## 1. Day-1 Pilot Roster & Non-Negotiable Invariants

### 1.1 Command Roster (Zero Raw PII in Tickets/Logs)

| Role | Responsibility | Seat / Count | Handle / Contact |
| --- | --- | --- | --- |
| **Pilot Commander (ADMIN)** | Go/No-Go call, SOS coordination, FINANCE_APPROVED | 1 Primary + 1 Checker (Maker != Checker) | TBD_PILOT_OPS |
| **On-Call Eng / SRE (ADMIN)** | /readyz, PG16 (app_runtime), payout outbox & webhook triage | 1 Engineer | TBD_PILOT_OPS |
| **Hotel Gate Captains (BUYER)** | Gate QR (CHECK_IN / CHECK_OUT), shift report sign-off | 3 Hotels (H1, H2, H3) | TBD_PILOT_OPS |
| **Agency Dispatchers (AGENCY)** | Roster fill, standby backfill, shift report submission | 2 Agencies (A1, A2) | TBD_PILOT_OPS |
| **Finance / Recon Lead (ADMIN)** | T+1 UTR reconciliation, DEAD_LETTER resolution, Rule 46 export | 1 Finance Operator | TBD_PILOT_OPS |

### 1.2 Hard Day-1 Invariants

1. **₹0 Worker Fee Forever:** workerFeePaise = 0 (CHECK (worker_fee_paise = 0) in PG16, ZeroFeeTrustShield badge visible on worker/ops screens). Zero deductions from worker wages under any condition.
2. **Direct Bank DBT Only:** Channels strictly UPI | IMPS | NEFT | BANK_TRANSFER (DBT / DIRECT_BANK). Zero worker wallets.
3. **4-Hour Payout SLA:** PAYOUT_SLA_BREACH_MS = 4h from approved shift payout creation; any breach latches slaBreachedAtMs permanently.
4. **Immediate SOS & 112 Protocol:** Worker SOS (POST /api/v1/safety/sos) uses coarse zone only (zero exact GPS). Responder ack (POST /api/v1/safety/sos/:id/ack) **never waits for MFA** (ADMIN / BUYER / AGENCY). Persistent tel:112 fallback stays one tap away for life-safety emergencies.
5. **Fail-Closed Gatekeeping:** Missing/placeholder credentials on RAZORPAYX_DBT, SMS_WHATSAPP_OTP, EKYC, GST_TALLY, or EPFO_ESIC_TRRN return 503 PROVIDER_UNAVAILABLE. Unsafe DB roles (rolsuper / rolbypassrls) return 503 DB_ROLE_UNSAFE.
6. **Zero Raw PII:** Use masked worker aliases (^[A-Z]{2,4}-[0-9A-F]{4,6}$, e.g., WKR-1042) and masked refs; never enter phone numbers, Aadhaar, PAN, emails, or exact GPS coordinates into notes or tickets.

---

## 2. Phase 1 — T-24h Readiness Check (D-1, 10:00–18:00 IST)

| Time (IST) | Owner | Minute-by-Minute Action | Verification / Endpoint / Pass Criteria |
| --- | --- | --- | --- |
| **10:00–10:15** | On-Call Eng | Verify runtime health, DB connectivity, and schema version (>= 033). | GET /livez, GET /readyz, GET /startupz return 200; app_runtime passes !rolsuper && !rolbypassrls. |
| **10:15–10:30** | On-Call Eng | Verify QR_SIGNING_SECRET, PRODUCT_SESSION_SECRET, SESSION_SECRET, ADMIN_MFA_ENC_KEY (32 bytes), and webhook secrets (__Host-ao_session cookie + CSRF active). | Zero SECRET_MISSING on /startupz; 5 external rails checked (if RAZORPAYX_DBT is still TEST/unapproved, **abort live DBT** or switch to approved sandbox scope). |
| **10:30–11:00** | Pilot Commander + Checker | Confirm both ADMIN accounts completed TOTP MFA enrollment (/api/v1/auth/mfa/enroll/confirm) and saved 10 recovery codes offline. | GET /api/v1/auth/mfa/status = enrolled for both; confirms Maker != Checker works for ADMIN terminal approvals. |
| **11:00–12:00** | Finance Lead | Verify Razorpay/RazorpayX escrow balance covers 1.25x estimated Day-1 banquet payroll + GST + agency commission; verify CA_ESCROW_RECONCILIATION_SIGN_OFF status. | **Stop-line:** If CA_ESCROW_RECONCILIATION_SIGN_OFF != SIGNED, live money movement is blocked. |
| **12:00–14:00** | Pilot Commander | Confirm all **3 hotels (BUYER)**, **2 agencies (AGENCY)**, and venue_geofence_configs (zone_code, radius_meters) are mapped in PG16. | GET /api/v1/venues/coverage returns mapped venues (venueMapped: true) with zero UNKNOWN blind spots for pilot bookings. |
| **14:00–16:00** | Agencies (A1, A2) | Verify every Day-1 primary + standby worker KYC (AADHAAR/PAN last-4 masked, computeEffectiveKycStatus != EXPIRED), bank/UPI DBT beneficiary verified, and standby pool aliases (WKR-*) seeded. | GET /api/v1/pilot-ops/command-centre/summary (ADMIN): workerKyc.expired == 0 for assigned roster; standbyPool.ready >= 20% of booked headcount. |
| **16:00–17:00** | Gate Captains + Dispatchers | Confirm WORKER mobile UX (375px viewport, en / te / hi selector, >=44px buttons) and run 1 dry-run CHECK_IN -> CHECK_OUT QR scan on test booking. | Dry-run POST /api/v1/assignments/:id/gate-token (5m TTL) + POST /api/v1/assignments/:id/clock (200 clocked: true); POSH ack verified. |
| **17:00–18:00** | Pilot Commander | Freeze Day-1 roster (ALLOCATED bookings) and issue D-1 Go/No-Go sign-off. | Roster locked; emergency escalation sheet (112, hospital/police near each hotel, TBD_PILOT_OPS) printed for each gate desk. |

---

## 3. Phase 2 — Morning Gate Setup (T-180m to T+0m, e.g., 07:00–10:00 IST)

(Shift start illustrated as 10:00 IST; adjust offsets T-... if banquet call time differs.)

| Window (IST) | Offset | Owner | Action | System / Gate Check |
| --- | --- | --- | --- | --- |
| **07:00–07:20** | **T-180m** | Pilot Commander | Morning war-room standup; pull live summary & readiness probes. | GET /readyz = 200; GET /api/v1/pilot-ops/command-centre/summary shows all 3 hotel bookings ready. |
| **07:20–08:00** | **T-160m** | Agencies (A1, A2) | Send T-2h arrival confirmation blast to confirmed + standby workers. | POST /api/wave-s/agency/roster-blasts (zero raw phones in logs); track CONFIRMED/DECLINED via .../respond. |
| **08:00–08:30** | **T-120m** | Agencies (A1, A2) | Execute any early worker swaps for DECLINED / RUNNING_LATE alerts using standby pool. | POST /api/v1/day-one/swaps (409 WORKER_SHIFT_CONFLICT safely rolls back overlapping shifts). |
| **08:30–09:00** | **T-90m** | Hotel Gate Captains | Set up physical service-entry gate desk at Hotels H1, H2, H3; verify BUYER session active (30m idle refresh) and tablet/phone on Wi-Fi + 4G backup. | Confirm BUYER account matches booking.propertyId (PROPERTY_FORBIDDEN check avoids cross-hotel QR errors). |
| **09:00–09:30** | **T-60m** | Hotel Gate Captains + Workers | Open early gate check-in. Issue purpose-bound CHECK_IN QR (5m default TTL, 15m max) per arriving worker (WORKER or AGENCY scans/clocks in). | POST /api/v1/assignments/:id/gate-token (purpose: "CHECK_IN") -> POST /api/v1/assignments/:id/clock (action: "CHECK_IN"). |
| **09:30–09:50** | **T-30m** | Agencies + Pilot Commander | Triage attendance gaps (arrived < committed): trigger RUNNING_LATE / CANNOT_MAKE_IT alerts and dispatch standby backfill (WKR-*). | GET /api/v1/bookings/:id/attendance-summary + POST /api/v1/pilot-ops/shift-alerts. |
| **09:50–10:00** | **T-10m** | Gate Captains | Final pre-brief: confirm workers see ₹0 Worker Fee banner, Emergency SOS button (min-h-16 full-width), and 112 option; confirm POSH safety brief complete. | poshAcknowledged == true; transition bookings into IN_PROGRESS as shift begins (10:00 IST). |

---

## 4. Phase 3 — Peak Banquet Shift Ops (T+0m to Shift End, e.g., 10:00–22:00 IST)

### 4.1 Minute-by-Minute / Cadence Checks

| Window (IST) | Cadence / Trigger | Owner | Action | Expected System Behavior |
| --- | --- | --- | --- | --- |
| **10:00–10:30** | **T+0m to +30m** | Gate Captains + Agencies | Clear stragglers (CHECK_IN), mark unrecoverable no-shows, and lock final backfill replacements. | Late arrivals use fresh QR (<= 15m TTL); expired/used JTIs reject cleanly without double clock-in. |
| **10:30–21:30** | **Every 30 mins** | Pilot Commander (ADMIN) | Monitor venue attendance coverage & unacknowledged alerts across H1, H2, H3. | GET /api/v1/venues/coverage (k>=5 band-only privacy) & GET /api/v1/safety/summary (unackedSos == 0). |
| **12:00–16:00** | **Mid-shift / Meal Swap** | Agencies + Gate Captains | Verify mid-shift breaks & replacement handoffs; never delete attended seats (use non-destructive replaces_id / swap). | Attended seats remain immutable in assignments / attendance_events. |
| **21:30–22:00** | **T-30m to Close** | Gate Captains | Stage CHECK_OUT QR counter at service exit; announce checkout window in en / te / hi to all floor leads. | Verify no worker departs without scanning CHECK_OUT QR (purpose: "CHECK_OUT"). |

### 4.2 Real-Time Exception Playbooks

- **SOS Triggered (POST /api/v1/safety/sos):**
  
  - **0–30 sec:** Worker screen shows honest "SOS recorded — responder acknowledgement pending" and persistent **tel:112** emergency call button (plus sos-retry-same-key-btn if network failed after 12s timeout).
  - **<= 2 min (P0 SLA):** Nearest responder (BUYER hotel duty manager, AGENCY captain, or ADMIN commander) clicks Acknowledge -> POST /api/v1/safety/sos/:id/ack (**zero MFA wait**).
  - **Immediate On-Site Action:** Call 112 directly for medical/fire/assault/crime; dispatch hotel security to coarseZone. Log follow-up via POST /api/v1/safety/incidents with masked ref (MASKED_INCIDENT_REF_REGEX), zero raw phone/Aadhaar/exact GPS.
- **Incident / Safety Escalation (ADMIN Close):**
  
  - Admin 1 submits proposal (POST /api/v1/safety/incidents/:id/propose with expectedRowVersion).
  - Admin 2 (different user — SELF_APPROVAL_FORBIDDEN blocks same admin) runs 5-min MFA step-up (POST /api/v1/auth/mfa/step-up) and commits CLOSED (POST /api/v1/safety/incidents/:id/decide).
- **Session Idle Expiry Warning:**
  
  - ADMIN sessions expire after **15 min** idle (BUYER/AGENCY/WORKER: **30 min**; hard cap **8h**). Re-authenticate cleanly; never share credentials across gate staff.

---

## 5. Phase 4 — End-of-Shift Closeout (Shift End to +90m, e.g., 22:00–23:30 IST)

| Window (IST) | Owner | Minute-by-Minute Action | Endpoint / Invariant |
| --- | --- | --- | --- |
| **22:00–22:25** | Gate Captains + Workers | Scan CHECK_OUT QR for every checked-in worker. | POST /api/v1/assignments/:id/gate-token (purpose: "CHECK_OUT") -> POST /api/v1/assignments/:id/clock (action: "CHECK_OUT"). Rejects CHECK_OUT without prior CHECK_IN (409 INVALID_CLOCK_SEQUENCE). |
| **22:25–22:35** | Gate Captains + Agencies | Reconcile any worker who checked in but missed checkout (409 UNRESOLVED_ATTENDANCE blocks booking CLOSED). | Inspect GET /api/v1/bookings/:id/attendance-summary; resolve checkout scan before closing booking. |
| **22:35–22:50** | Agencies (A1, A2) | Submit end-of-shift operational report per booking (no raw PII in notes). | POST /api/v1/bookings/:id/reports -> server computes verifiedHeadcount and immutable evidenceFingerprint. |
| **22:50–23:05** | Hotel Duty Managers (BUYER) | Review and approve (or request revision on) agency shift report. | PATCH /api/v1/reports/:id (status: "APPROVED", non-self-approval enforced; immutable once approved). |
| **23:05–23:20** | Agencies/Buyers -> ADMIN | Submit shift close (SUBMITTED) and obtain ADMIN finance approval (FINANCE_APPROVED). | POST /api/v1/pilot-ops/shift-closes (BUYER/AGENCY submit; ADMIN only may set FINANCE_APPROVED). |
| **23:20–23:30** | Finance Lead + On-Call Eng | Enqueue worker DBT payout outbox jobs (workerFeePaise = 0, DBT / DIRECT_BANK) and record **Shift-End T0 timestamp** (PAYOUT_SLA_BREACH_MS = 4h starts). | Confirm status = PENDING -> DISPATCHING -> SUCCEEDED on immediate UPI/IMPS rails; log any RETRY_WAIT jobs for night watch. |

---

## 6. Phase 5 — T+1 DBT Reconciliation (D+1, 08:00–13:00 IST)

| Window (IST) | Owner | Minute-by-Minute Action | Verification / Artifact |
| --- | --- | --- | --- |
| **08:00–08:30** | Finance Lead | Verify 0 payouts remain stuck > 4h without alert (isPayoutSlaBreached); inspect any RETRY_WAIT (30s–1h backoff) or DEAD_LETTER items. | Check slaBreachedAtMs; for [SUBMISSION_UNKNOWN_QUARANTINED], **do NOT re-send** until RazorpayX status lookup confirms failed/reversed. |
| **08:30–09:30** | Finance Lead | Export PG16 payout ledger (idempotencyKey, amountPaise, workerFeePaise = 0) and RazorpayX/bank settlement statement (utr, amountPaise). | Run reconcileSettlementBatch(ledgerEntries, bankSettlements): require balanced === true (missingInBank = 0, missingInLedger = 0, duplicateUtrs = 0, amountMismatches = 0). |
| **09:30–10:15** | Finance Lead | Confirm normalized UTR uniqueness (uq_payout_outbox_norm_utr) and spot-check worker payout tracker views across all 3 bookings. | GET /api/wave-s/worker/payout-tracker shows workerFeePaise: 0, masked last-4 bank/UPI ref, and valid UTR for every settled shift. |
| **10:15–11:00** | Finance Lead | Reconcile failed/bounced DBT jobs (e.g., invalid IFSC/VPA); open masked support ticket with Agency to update KYC/bank last-4, then issue fresh idempotency key only after terminal failure confirmation. | Zero double payout; zero worker fee deducted; buyer credit delays never dock worker wages. |
| **11:00–12:00** | Finance Lead (ADMIN) | Generate Rule 46 GST invoices & Tally-compatible Day-1 CSV export (escapeFormulae: true, integer BigInt paise). | GET /api/v1/day-one/accounting-export/invoices + /api/v1/commercial/* invoice serials (<= 16 chars). |
| **12:00–13:00** | Pilot Commander + Ops | Run Day-1 Debrief: score SOS ack latency, QR scan drop-offs, standby fill rate, 4h DBT SLA compliance, and any te/hi UI friction. | Archive D+1 reconciliation sign-off & defect list for Day-2 pilot adjustment. |

---

## 7. Stop-the-Line / Escalation Triggers

| Condition | Severity | Immediate Action |
| --- | --- | --- |
| Active Worker SOS unacknowledged > 2m or physical danger | **P0** | Responder acks (POST /api/v1/safety/sos/:id/ack), call **112** + hotel security immediately. |
| Cross-tenant data leak, DB_ROLE_UNSAFE (503), or raw Aadhaar/PAN/phone exposed | **P0** | Halt shift dispatch, revoke active sessions (/api/v1/auth/sessions/revoke-others), escalate to On-Call Eng + DPDP Incident Playbook. |
| Any payout shows workerFeePaise != 0 or duplicate UTR (23505) | **P0** | Pause payoutWorker immediately; reconcile ledger before resuming. |
| READY = false on /readyz or QR verification down > 10m at gate peak | **P1** | Hold new check-ins via paper timestamp log + Agency dual-sign attestation; restore PG16 / QR_SIGNING_SECRET, then backfill scans cleanly. |
| DEAD_LETTER / AMBIGUOUS_OUTCOME payout > 0 or PAYOUT_SLA_BREACH_MS (4h) breached | **P1** | Quarantine payout; confirm bank rail status via UTR before any manual retry. |

---

## 8. Formal Pilot Sign-Off

| Checkpoint | Owner | Timestamp (IST) | Verdict | Notes |
| --- | --- | --- | --- | --- |
| **T-24h Go / No-Go** | TBD_PILOT_OPS | ____-__-__ __:__ IST | PENDING_EXECUTION |  |
| **Morning Gate Open (H1/H2/H3)** | TBD_PILOT_OPS | ____-__-__ __:__ IST | PENDING_EXECUTION |  |
| **End-of-Shift Finance Close** | TBD_PILOT_OPS | ____-__-__ __:__ IST | PENDING_EXECUTION |  |
| **T+1 DBT Zero-Drift Recon** | TBD_PILOT_OPS | ____-__-__ __:__ IST | PENDING_EXECUTION | balanced === true, ₹0 worker fee verified |
