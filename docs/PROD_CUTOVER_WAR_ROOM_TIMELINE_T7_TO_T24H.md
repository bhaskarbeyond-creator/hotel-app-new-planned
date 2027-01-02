# Vizag Pilot Production Cutover War-Room Timeline (T-7d → T+24h)

## Cutover Baseline & Authorization
- **Target Build:** AtithiOps V4 (`origin/audit/v4-isolated-slices` / `75a6d31` promoted cleanly to `origin/main`)
- **Starting Gate Status:** `VERIFIED = 0 / 288` (`NO-GO`) — war room **DOES NOT** enter `T-60m` unless 100% of `T-7d → T-4h` external & PG16 gates are signed `PASS`.
- **Pilot Cohort Scope:** 3 Hotels (`BUYER`) · 2 Agencies (`AGENCY`) · Visakhapatnam (Vizag) (`IST / Asia/Kolkata`).
- **Zero-Secret Rule:** Reference KMS secret names only — never paste keys, tokens, DB passwords, or raw PII into war-room chat or runbook logs.

## 1. War-Room Roles & Handoff Ownership
| War-Room Seat | Primary Responsibility | Authority / Gate Ownership |
| --- | --- | --- |
| **Release Commander (RC)** | Holds master `T-60m → T+24h` clock, enforces `NO-GO → GO` flip & `SEV-1` freeze | Only role authorized to call `T+0` go-live or halt cutover |
| **DB / SRE Lead** | PG16 PITR snapshot/restore verification, `app_runtime` RLS checks, KMS wiring, telemetry watch (`T-01..T-08`) | Owns `MIGRATION_DATABASE_URL` purge & `MAINTENANCE_MODE` toggle |
| **Backend / Payments Engineer** | Razorpay/RazorpayX `rzp_live_*` cutover gate, HMAC/replay checks (`P1-01`/`P1-02`), `DEAD_LETTER` triage | Owns ₹1 canary payout & `git revert -m 1` code rollback |
| **FinOps / CA Signatory** | Verifies `CA_ESCROW_RECONCILIATION_SIGN_OFF`, ₹1 canary UTR match, `worker_fee_paise = 0`, T+1 reconciliation | Signs off financial cutover & `T+24h` close |
| **Vizag Pilot Ops Lead** | Hotel gate readiness, `SupervisorSignOffPad` fallback, `tel:112` safety escalation, agency/worker comms | Signs off hotel/agency shift readiness |

## 2. Pre-Cutover Timeline (`T-7d → T-4h`)
| Window | Milestone | Concrete Verification Actions | Owner | Exit Gate |
| --- | --- | --- | --- | --- |
| `T-7d` to `T-3d` | External Regulatory & Legal Sign-Offs | Collect signed `CA_ESCROW_RECONCILIATION_SIGN_OFF`, DPDP counsel/DPO sign-off (`dpdp_consents`, DSAR, 72h breach playbook), and external VAPT report (0 Critical / 0 High open). | FinOps/CA + DPO + Security | 3 signed PDFs archived |
| `T-5d` to `T-2d` | Vendor Vault & DLT/KYB Provisioning | Provision KMS secrets (names only): `RAZORPAY_*` (`rzp_live_*`), `RAZORPAYX_*`, `RAZORPAY_WEBHOOK_TENANT_MAP`, `TRAI_DLT_*` + `SMS_*`, `KYB_*` / DigiLocker, `EMAIL_*` (`admin.access.invitations`), `GST_IRP_*`. Whitelist Cloud NAT IP on RazorpayX. | SRE + FinOps + Vendor | `SECRETS=0` in Git; `0 VITE_*` |
| `T-3d` to `T-48h` | Native Language & Budget Android Field QA | Complete native `te / hi / ta / kn` review + real budget Android (`<1024px`, `360×800`, 3G) pass on QR scan, `tel:112`, offline queue recovery, and 2-tap loops. | Field QA + Native Reviewers | Zero P0/P1 UI/mobile blockers |
| `T-48h` to `T-12h` | Code Freeze & 4/4 GREEN CI Verification | Freeze `origin/main` at verified merge of `75a6d31`; confirm 4/4 GREEN CI (`verify`, `Live-API`, `GATE-A`, `GATE-B`, `Playwright E2E`), `P1-01`/`P1-02` + `034d_gm25_canonical_utr.sql` PG16 pass, `initialCssGzBytes <= 9,724 B`. | Release Commander + Backend | 4/4 GREEN on `origin/main` |
| `T-12h` to `T-4h` | Timed Prod PG16 PITR Restore Drill | Execute timed WAL/base PITR restore to isolated PG16 instance; verify RPO/RTO, confirm `app_runtime` (`NOINHERIT NOBYPASSRLS`) & `ENABLE + FORCE RLS` + `0 ON DELETE CASCADE` hold cleanly post-restore. | DB / SRE Lead | Signed PITR drill log (`PASS`) |

## 3. Minute-by-Minute Live Cutover Window (`T-60m → T+0` IST)
| Time | Action Step | Exact Check / Command / Guard | Owner |
| --- | --- | --- | --- |
| `T-60m` | Open War-Room Bridge | Verify RC, DB/SRE, Payments Eng, FinOps/CA, and Vizag Ops Lead are live on bridge. Confirm zero pending PRs on `origin/main`. | Release Commander |
| `T-50m` | Freeze Writes & Capture Pre-Cutover PG16 Snapshot | Set `MAINTENANCE_MODE=true`; record rollback git tag `pre-cutover-main-...` and capture fresh PG16 base snapshot + current WAL LSN (`SELECT pg_current_wal_lsn();`). Abort if snapshot fails. | DB / SRE Lead |
| `T-40m` | Apply Migrations & Lock `app_runtime` Privilege | Run additive PG16 migrations (`001–034d` + promoted slices) with `psql -v ON_ERROR_STOP=1` using ephemeral `MIGRATION_DATABASE_URL`, immediately revoke/purge migration credential from runtime, verify `pg_roles` (`rolsuper=false`, `rolbypassrls=false`). | DB / SRE Lead |
| `T-30m` | Deploy `75a6d31` Container & KMS Secret Mount | Deploy production image with KMS-injected `DATABASE_URL` (`app_runtime`), auth/crypto secrets, `PRODUCT_DEMO_PASSWORD_MAP` unset, `ENFORCE_ADMIN_MFA_STEP_UP=true`, `REQUIRE_DURABLE_WEBHOOK_STORE=true`. Confirm `/api/health` returns `200` (no `DB_ROLE_UNSAFE`). | DB / SRE Lead |
| `T-25m` | Razorpay Live Cutover Gate — Negative Security Checks | Confirm `PAYMENT_PROVIDER=razorpay`: invalid `x-razorpay-signature` → `401`; unmapped account → `403 UNMAPPED_WEBHOOK_ACCOUNT`; tamper replay → `409 PAYLOAD_FINGERPRINT_MISMATCH`; case-variant UTR (`P1-02`) → `409 DUPLICATE_UTR`. | Backend / Payments |
| `T-20m` | ₹1 Live Internal Staff Canary DBT Payout | Execute controlled ₹1 (`100` paise) internal staff DBT payout via `ADMIN` `Maker ≠ Checker` + consumed `X-MFA-Step-Up` (`<= 300s`). Monitor `payout_outbox` dispatch. | Backend + FinOps/CA |
| `T-10m` | Confirm Canary Webhook, Uppercase UTR & Ledger Parity | Verify live `payout.processed` webhook returns `200` once; unique uppercase UTR matches across `payout_outbox`, `webhook_events`, `worker_payout_trackers`, and `finance_worker_pay_terms` (`net_dbt_paise = '100'`, `worker_fee_paise = '0'`, `DIRECT_BANK_DBT`); confirm ₹1 received in test bank account. | FinOps/CA + Payments |
| `T-05m` | End-to-End Non-PII Live Smoke Suite | Verify cookie login (`__Host-ao_session` + `X-CSRF-Token`), `admin.access.invitations` test invite email delivery (no `503`), DLT SMS OTP arrival, `CLOCK_QR` scan, `tel:112` SOS route acknowledgement, and Telemetry Panels `T-01..T-08` clean (`0 SEV-1` alerts). | RC + Vizag Ops + QA |
| `T+0` | Formal `NO-GO → GO` Flip & Cohort Unlock | Flip `MAINTENANCE_MODE=false`; enable the 3 Vizag pilot hotels and 2 agencies; log exact UTC/IST cutover timestamp and flip pilot status from `0/288 VERIFIED` to Pilot Live Watch. | Release Commander |

## 4. `SEV-1` Stop-the-Line Rollback Triggers (Immediate Halt)
- Any `worker_fee_paise != 0`, worker wallet deduction, or `BigInt` paise variance (`!= 0`).
- Any `P1-01` phantom `200` replay after `500`, `P1-02` duplicate/lowercase UTR commit, or unresolved `DEAD_LETTER` cluster.
- Any `DB_ROLE_UNSAFE`, cross-tenant RLS leakage, committed `Maker = Checker` bypass, or raw Aadhaar/PAN/bank/token PII in logs or telemetry.
- Unacknowledged `112` SOS safety incident or sustained `5xx` outage blocking active banquet check-in.

**Exact Non-Destructive Rollback Steps (Zero `--force`, Zero `DROP`):**
1. **Freeze Money First:** `PAYMENT_PROVIDER=sandbox` + `MAINTENANCE_MODE=true` on payout/mutation routes; keep `tel:112` & manual `SupervisorSignOffPad` SOP open.
2. **Code Rollback:** `git revert -m 1 --no-edit <MERGE_SHA>` cleanly on `main` (never `git push --force`) and redeploy tag `pre-cutover-main-...`.
3. **Database Protection:** Never execute `DROP` or `db/rollback.sql` in production; only restore to pre-cutover PG16 PITR LSN/snapshot under joint RC + DB/SRE + FinOps sign-off.

## 5. Post-Launch Watch & Owner Handoffs (`T+0 → T+24h`)
- **`T+15m / T+30m / T+60m`:** Inspect Telemetry `T-01..T-08` (0 phantom replays, 0 UTR collisions, 0 unexpected `42501`, `worker_fee_paise = 0`, healthy p95 & offline QR queue `< 80`). *Owner: SRE + Payments + Vizag Ops.*
- **`T+4h`:** Audit `payout_outbox` `PAYOUT_SLA_BREACH_MS` (4h) & `DEAD_LETTER = 0`; verify `FAILED_EXPIRED` & `409 QR_ALREADY_USED` normal. *Handoff RC → Day-Shift SRE & Ops.*
- **`T+12h`:** Verify shift closeout writes to `finance_worker_pay_terms` (`worker_fee_paise = '0'`, masked `^X{2,8}[0-9A-Za-z]{2,6}$`), zero PII in Pino logs/alerts. *Handoff SRE → FinOps + Ops Lead.*
- **`T+24h`:** T+1 Reconciliation & War-Room Stand-Down — confirm 100% T+1 RazorpayX UTR & `BigInt` paise parity, 0 unresolved `SEV-1`/`SEV-2` tickets, update pilot `VERIFIED` count strictly for proven flows. Stand down to `docs/SLA_AND_ESCALATION_MATRIX_VIZAG.md` cadence.
