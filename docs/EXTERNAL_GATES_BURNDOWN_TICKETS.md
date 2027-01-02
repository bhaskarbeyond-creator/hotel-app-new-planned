# AtithiOps V4 — External VERIFIED-Gate Burndown Tickets
**P0.1 | 02 Jan 2027 (IST) | Baseline: `b378bb0` | SEND TODAY**

**Execution:** Bhaskar (Founder) owns the burndown. Assign the named functional owners below; submit all eight workstreams in parallel, with #1 first. Fill angle-bracket fields; delete inapplicable options. SLA = requested acknowledgement / target deliverable, in business days (BD) from submission of a complete application, **not vendor promises**. Escalate via the official portal/account manager if acknowledgement is missed; obtain a dated ETA, then chase every 2 BD. Record ticket ID, owner, submitted date, next chase, ETA and restricted evidence link. Get quotes before paid commitments.

**Common attachments (as applicable):** entity incorporation/registration, business PAN, GST registration (if held), address proof, authorized signatory letter, business website, use-case and expected volumes. Upload sensitive corporate documents only through the verified provider portal. Never email live credentials, OTPs, private keys, unmasked Aadhaar/PAN, worker documents or bank details; use a least-privilege secret manager, separate sandbox/live credentials and redacted evidence.

## 1. P0 CRITICAL PATH — TRAI DLT PE, Header, OTP Template + SMS delivery

**Owner:** Bhaskar / Operations Lead; Platform Engineer implements. **SLA:** 1 BD ack; 5–10 BD target PE/header/template decisions; escalate pending applications on day 3. Start immediately.

**To:** ONE operator's DLT onboarding/support portal (reuse existing PE if already registered):
- Jio TrueConnect: <https://trueconnect.jio.com/#/home/entity-registration>
- Airtel: <https://www.airtel.in/business/commercial-communication/registration>
- Vi: <https://www.vilpower.in/>
- TRAI sender guidance: <https://www.trai.gov.in/advice-to-senders>

**Subject:** P0 — AtithiOps Principal Entity and OTP SMS DLT registration / approval

> Dear DLT Onboarding Team,
>
> Please onboard <legal_entity>, operating AtithiOps, an Indian hospitality/event-staffing platform, for user-requested authentication OTPs and separately classified operational shift notifications. We request PE registration (existing PE ID: <PE_ID_or_none>), approval of proposed six-character brand header ATITHI (or compliant available alternative), and content template IDs for en/te/hi/ta/kn. Please confirm the correct message category, variable/tag limits, consent requirements, approved sender header, applicable charges, and registered telemarketer (RTM) chain binding procedure. No promotional traffic is requested.
>
> Proposed English OTP: “Your AtithiOps verification code is {#var#}. It expires in 5 minutes. Do not share this code.” Please confirm exact approved syntax and brand requirement before we submit each localized template. Shift notifications will use separate approved templates.
>
> Please provide application/reference ID, pending document list and approval ETA. Contact: <name>, <business_email>, <phone>.

**Attach:** common entity pack; brand ownership/authorization proof; proposed header; exact localized OTP and shift-callout text/variable matrix for all five supported locales (review translations and deployed wording before submission); consent/opt-out flow; estimated <SMS_per_day>; RTM details if known.

**Send separately to <registered_SMS_aggregator>** — **Subject:** DLT-compliant SMS API activation and delivery receipts

> Please enable sandbox and production API access for AtithiOps PE <PE_ID>, header <approved_header> and template IDs <approved_template_IDs> once approved. Confirm RTM delivery chain/binding, DLT field mapping, Unicode support across Jio/Airtel/Vi, OTP route/category, rate limits, approved callback signature/retry verification, delivery-receipt codes, SLA and pricing. Provide live access through your secure console, not email. Our callback is <validated_HTTPS_DLR_URL>; outbound IP <static_egress_IP_if_required>. Please provide test instructions and an activation ETA.

**Attach:** approved DLT records when issued; send initial onboarding request now; redacted sample payloads and callback specification.

**Close only with:** PE/header/template IDs + approved chain + genuine handset delivery receipts and successful OTP sign-in/expiry/replay/lockout tests, including Indic locales and applicable operator routes. `SMS_OTP_API_KEY` is only one part of the gate; `OTP_HMAC_SECRET` is generated internally. Never expose OTPs in logs.

### 1B — Meta WhatsApp (required sibling of WHATSAPP_SMS_OTP)
**Owner:** Operations + Platform Engineer. **SLA:** 1 BD ack / 5–10 BD approval target. **To:** Meta Business Manager support / approved BSP; [official platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview).

**Subject:** AtithiOps WABA production onboarding and utility templates

> Please verify <legal_entity> and activate WABA <WABA_ID_or_new> / phone <business_number> for opted-in operational messaging. Approve locale-specific shift offer, standby callout and payout notice templates (en/te/hi/ta/kn, as supported; confirm category). Provide WABA/phone number IDs, supported Graph API version, secure system-user token setup and signed webhook subscription for https://<api_host>/api/integrations/whatsapp/webhook. Confirm business verification, display-name approval, opt-in and template review status/ETA.

**Attach:** common pack; sample localized templates, opt-in evidence, business number ownership, callback test plan. **Close:** approved templates, production delivery and signed callbacks; consent/quiet-hour controls pass.

## 2. RazorpayX — Live Payouts + Cloud NAT IP + Webhooks

**Owner:** Finance Lead + Platform Engineer; Bhaskar approves live cutover. **SLA:** 1 BD ack / 5–10 BD live entitlement target, subject to underwriting. **To:** RazorpayX account manager/dashboard support; [Payout API](https://razorpay.com/docs/api/x/payouts).

**Subject:** RazorpayX live Payouts API / IP allowlist / webhook enablement — AtithiOps

> Dear RazorpayX Team,
>
> Please complete KYC and enable live bank-account payouts for <legal_entity>, merchant/account <ID>. AtithiOps supports direct bank DBT for hospitality workers, zero platform fee deducted from workers, no worker wallet. Please confirm permissible funding/settlement model, supported account type, payout limits/charges, beneficiary verification (FAV/penny-drop), and activation requirements.
>
> Request live API key entitlement (`rzp_live_*`), payout account reference, and allowlisting of our fixed Cloud NAT egress IPs <public_IPs> (please confirm required format). Primary payout webhook: https://<api_host>/api/webhooks/razorpay; subscribe to payout.processed, payout.failed and payout.reversed plus supported lifecycle events. Confirm signature verification, event IDs/retries, lookup/idempotency, reversals and UTR reconciliation. Our development team will confirm the single authoritative payout/settlement callback before activation.
>
> Please provide the sandbox/live cutover checklist and secure dashboard credential setup. If buyer collections are separately required, please also confirm Razorpay Payments/Route eligibility, independent keys and webhook https://<api_host>/api/integrations/razorpay/payments/webhook. Do not activate pooled funds/Route without written CA/legal approval. Request ETA and named integration contact.

**Attach:** common KYC pack; bank proof via secure portal; static NAT IP proof; fund-flow diagram, projected payout count/value, sample redacted reconciliation, webhook TLS/specification, planned canary controls.

**Close:** live entitlement and secret-manager refs for `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_WEBHOOK_SECRET`; verified account/tenant mapping, durable signed webhook deduplication, genuine UTR, no duplicate transfer or paise drift. CA #7 + durable payable/pay-terms and live adapter tests precede authorized minimum-value internal bank canary (₹1 only if permitted). No real worker payouts until reconciliation/sign-off. Sandbox adapter must never be treated as live.

## 3. DigiLocker / authorized eKYC partner — sandbox and production

**Owner:** Compliance Lead + Platform Engineer. **SLA:** 2 BD ack / 10 BD target eligibility/sandbox decision; request production ETA after UAT and audit (may take weeks). **To:** [DigiLocker/API Setu Requester onboarding](https://api.apisetu.gov.in/), or <authorized_eKYC_partner>; [partner FAQ](https://www.digilocker.gov.in/web/partners/partner-faq).

**Subject:** Requester onboarding — consent-based worker document verification, sandbox → production

> Dear Partner Onboarding Team,
>
> AtithiOps (<legal_entity>) requests eligibility review for consent-based worker identity/document verification for Indian hospitality staffing. Please confirm approved requester purpose, document types, permitted data fields, eligibility/MoU/DPA, and whether your authorized service covers agency PAN status verification if required. We seek only minimum necessary verification results and masked references; no raw Aadhaar/PAN storage, scraping or collection of Aadhaar OTPs by AtithiOps.
>
> Please provide sandbox OAuth/API access, approved scopes, redirect URI https://<app_host>/<validated_callback_path>, API base URLs, token lifecycle, signing/webhook protocol (if offered), rate limits, test identities, revocation/deletion rules, UAT/security audit requirements, pricing and production onboarding ETA. Secret delivery via a secure portal only.

**Attach:** common pack; consent screens (five locales), data flow/retention map, scoped use cases, privacy notice, callback and security architecture.
**Close:** approved purpose + contract + genuine consent-based sandbox/production verification and negative/revocation tests; secure mapping to `EKYC_PROVIDER_API_KEY`, `EKYC_PROVIDER_API_SECRET`, `EKYC_AGENCY_CODE`, `EKYC_WEBHOOK_SECRET` where compatible. OAuth/vendor-specific adapters must be validated, not filled with dummy keys. DPDP approval #8 before real worker data.

## 4. GST IRP / GSP — NIC e-Invoice sandbox → production + Tally

**Owner:** CA/Finance Lead + Platform Engineer. **SLA:** 2 BD ack / 5–10 BD sandbox target; production ETA after UAT and GSTIN eligibility. **To:** NIC [sandbox](https://einv-apisandbox.nic.in/), [GSTN IRP API guide](https://tutorial.gst.gov.in/downloads/news/e-invoice_api_integration_guide_irps.pdf) or <authorized_GSP>.

**Subject:** GSTIN e-Invoice integration — IRN sandbox access and production onboarding

> Dear IRP/GSP Team,
>
> Please confirm e-Invoicing applicability and API eligibility for <legal_entity>, GSTIN <GSTIN>, as taxpayer or authorized integrator. Provide sandbox credentials, API specifications, onboarding/UAT checklist, required IP allowlist <static_egress_IPs>, authorization and production approval process. Required flows: generate/fetch/cancel IRN where permitted, signed invoice/QR validation, credit/debit notes, duplicate handling, error codes and reconciliation. Confirm supported authentication, event signing/callbacks if available, operational limits, fees and ETA. We will use test invoices only until CA approval and production authorization.

**Attach:** GST certificate via portal; authorization/turnover proof if required; sample synthetic invoice/CN/DN JSON, SAC and tax decision pending #7, API test plan.
**Close:** real sandbox acceptance, authorized production GSTIN and genuine IRN/QR reconciliation where applicable; `GSTN_GSP_CLIENT_ID`, `GSTN_GSP_CLIENT_SECRET`, `GSTN_TAXPAYER_GSTIN`, `GSTN_WEBHOOK_SECRET` if supported. If not legally applicable, obtain written CA determination and gate disposition; never invent an IRN.

**Sibling ticket to <Tally_connector_vendor>** — **Subject:** Tally ledger integration — sandbox / production connector

> Please provide approved secure connector access for <Tally_company>, test company/license, voucher/ledger mapping, duplicate-safe import/export, credential rotation and error/reconciliation documentation. Confirm `TALLY_CONNECTOR_TOKEN` equivalent, supported network topology, pricing and live access ETA.

**Attach:** redacted ledger/voucher samples and mapping. **Close:** sandbox then authorized sync with journal totals matching exactly; no unauthenticated public Tally interface.

## 5. EPFO / ESIC — Shram Suvidha registrations and approved access

**Owner:** Labour Compliance Lead / CA; agency HR for agency-owned employer accounts. **SLA:** 2 BD ack / 10 BD target registration/access decision. **To:** [Shram Suvidha](https://shramsuvidha.gov.in/signupUser), [EPFO employer portal](https://unifiedportal-emp.epfindia.gov.in/epfo/), [ESIC employer registration](https://portal.esic.gov.in/ESICInsurance1/ESICInsurancePortal/ESICSignup.aspx). Submit separately as needed.

**Subject:** Employer registration / authorized statutory filing integration — EPFO and ESIC

> Dear Registration / Employer Support Team,
>
> Please advise the applicable registration and filing requirements for <legal_entity>, <establishment_address>, operating hospitality staffing in Andhra Pradesh with <workforce_count>. We need confirmation of principal employer/contractor responsibilities and correct establishment ID, ESIC employer code and authorised signatory access for the responsible entities. Please confirm whether an approved API / authorized service-provider sandbox and production onboarding route exists for EPF ECR/TRRN and ESIC contribution/challan filing; if so, provide eligibility, documented auth, acknowledgement verification, test process and fees. Otherwise confirm the official employer-portal filing workflow and receipts. We will not share employer passwords or automate logins against your terms. Please provide a reference and ETA.

**Attach:** entity/establishment pack, LIN/registration evidence if held, headcount and engagement model, authorized employer/agency mandates, DSC/e-sign readiness as required.
**Close:** CA/counsel-validated coverage + authentic employer codes, authorized channel, filed/verified receipts when due. Repository gate expects `EPFO_ESTABLISHMENT_ID`, `EPFO_API_CLIENT_ID`, `EPFO_API_CLIENT_SECRET`, `ESIC_EMPLOYER_CODE`, `EPFO_WEBHOOK_SECRET`; if no sanctioned API exists, keep API gate blocked pending approved manual workflow and explicit gate remapping. Never fabricate TRRN/challans.

## 6. Transactional email — SMTP / SES / Resend

**Owner:** Platform Engineer / DNS Administrator. **SLA:** 1 BD ack / 3–5 BD activation target. **To:** choose ONE provider: [SES production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) or [Resend support/dashboard](https://resend.com/docs/dashboard/emails/send-test-emails).

**Subject:** Production transactional email activation and domain authentication — AtithiOps

> Dear Email Deliverability Team,
>
> Request production sending for <legal_entity>, domain <sending_subdomain>, From <from_address>, region <region>, approximately <daily_volume> emails/day and <peak_rate>. Messages are user-requested OTPs and transactional staffing/invoice notices; no purchased lists or bulk marketing. Recipients are collected in our application and validated; hard bounces/complaints will be promptly suppressed with no blind resend.
>
> Please supply required SPF/DKIM/custom MAIL FROM records, DMARC alignment guidance, production sending quota, SMTP/API credential setup, TLS requirements and signed bounce/complaint/delivery event configuration (SES SNS/Event Destination or Resend webhook). Callback: https://<api_host>/<validated_email_event_path>. Confirm production review ETA and testing instructions.

**Attach:** domain ownership, sample non-PII email templates, consent/sending policy, estimated volumes, bounce/complaint SOP, DNS and callback plan.
**Close:** DNS verification, single SPF policy per relevant hostname, DKIM and DMARC alignment on received test messages, signed event processing/dedup and suppression, genuine inbox OTP/invoice delivery. Set DMARC enforcement based on verified alignment; do not blindly overwrite existing DNS. SMTP credentials are not proof of a working email adapter.

## 7. CA — Escrow, GST/SAC, TDS 194C and reconciliation sign-off

**Owner:** Bhaskar + external signing CA; legal counsel for regulatory fund-flow scope. **SLA:** 1 BD ack / 5 BD written draft / 10 BD signed decision after complete evidence. **To:** <CA_name_and_email>; [Income Tax Department TDS guidance](https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/tds-compliance).

**Subject:** Signed pre-pilot CA opinion required — GST/SAC, contractor TDS, direct DBT and escrow

> Dear <CA_name>,
>
> Please issue a signed, dated, scope-specific GO/NO-GO opinion for AtithiOps' Vizag pilot, with explicit exceptions and legal/statutory references:
>
> 1. Buyer/agency/platform/worker contractual and invoicing model; GST registration and place of supply; SAC/rates, CGST/SGST/IGST, e-Invoicing applicability, cancellation/CN/DN, ECO TCS/GSTR-8 where applicable.
> 2. Contractor TDS (legacy §194C and applicable successor provision under Income-tax Act, 2025), any alternative ECO/professional/payroll withholding, deductor/payee, thresholds, PAN exceptions, timing, rates, FY aggregation, returns/challans/certificates. Confirm exact current statutory mapping rather than approving legacy labels.
> 3. Lawful bank/payment-provider funding, escrow/custody and settlement model; no unauthorized pooled balances, zero worker wallet, ₹0 worker platform fee, direct bank DBT. Distinguish lawful statutory deductions from prohibited worker fees. Identify any necessary separate RBI/payment-law counsel opinion.
> 4. Approve sample invoices, integer-paise rounding, ledger conservation, UTR reconciliation, refunds, reversals, maker≠checker and audit trail; confirm EPFO/ESIC responsibilities and any registration/filing dependencies with labour counsel.
>
> Return signed decisions for CA_SAC_TDS_SIGN_OFF and CA_ESCROW_RECONCILIATION_SIGN_OFF (or written HOLD with precise remedies), including credentials/membership details and UDIN where applicable. No live payout/collections activation until required sign-offs and technical gates pass.

**Attach:** contracts, fund-flow and reconciliation diagram; sample invoices/CN/DN, FY turnover/threshold evidence, statutory registers, BigInt paise worked examples incl. odd-paise rounding, journal/UTR sample; updated commit-specific evidence and `docs/CA_DPDP_VAPT_AUDIT_DOSSIER.md`.
**Close:** signed opinion + remediation implemented/tested + owner acceptance, not a verbal approval.

## 8A. DPDP counsel / DPO — written privacy launch decision

**Owner:** Bhaskar + Indian privacy counsel; designate accountable privacy/grievance lead. **SLA:** 1 BD ack / 5 BD gap memo / 10 BD signed decision. **To:** <privacy_counsel_email>; [MeitY commencement notification](https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf).

**Subject:** AtithiOps DPDP / DPO pre-pilot legal sign-off — worker data and vendor processing

> Dear <counsel_name>,
>
> Please review AtithiOps under the DPDP Act/Rules and their applicable phased commencement, Aadhaar/document-verification restrictions and relevant labour/payment obligations. Confirm Data Fiduciary/processor roles, lawful purposes, five-language notice/consent/withdrawal, minimal KYC and no raw Aadhaar/PAN retention, vendor DPAs/transfers, access/correction/erasure/grievance SLAs, statutory retention/legal holds, breach reporting, minor exclusion and applicable DPO/SDF obligations. Name the required accountability/grievance contact; determine whether a statutory DPO appointment is required rather than assuming it.
>
> Validate actual downstream access/export/erasure execution, masked evidence and security safeguards; give a signed GO/NO-GO for DPDP_LEGAL_SIGN_OFF / LEGAL_DPDP_PRIVACY_SIGN_OFF, effective dates and mandatory remediations before any real pilot data.

**Attach:** data inventory/flow, notices (en/te/hi/ta/kn), consent screens, processor list/DPAs, retention matrix, rights/incident runbooks, redacted staging execution and VAPT scope, updated `docs/CA_DPDP_VAPT_AUDIT_DOSSIER.md`.
**Close:** signed opinion, appointed privacy/grievance responsibility, published notices, verified rights execution and all mandatory remediations.

### 8B. Independent staging VAPT — Rules of Engagement

**Owner:** Engineering/Security Lead + independent auditor; Bhaskar signs ROE. **SLA:** 2 BD ack / 5 BD scope + quote / 10–15 BD initial report after ready staging; retest 3–5 BD after fixes. **To:** <independent_auditor_email>; [CERT-In empanelled auditors](https://cert-in.org.in/s2cMainServlet?pageid=CERTEMPANEL).

**Subject:** Request quote + written ROE — AtithiOps V4 staging web/API/PWA VAPT and retest

> Dear Security Audit Team,
>
> Quote an independent grey-box VAPT and retest for staging only: https://<staging_app_host> and https://<staging_api_host>, exact IPs <target_IPs>, build <staging_SHA>, window <start_IST>–<end_IST>, tester source IPs <auditor_IPs>. Scope: PUBLIC unauthenticated paths and four roles ADMIN/BUYER/AGENCY/WORKER across synthetic tenants; auth/session/OTP/MFA, CSRF/CORS, tenant IDOR/RBAC, PG16 restricted runtime/RLS, maker≠checker, replay/idempotency/webhook forgery, money/DBT/zero-worker-fee invariants, PII leakage, PWA offline/cache/logout, QR and dependency/headers/TLS security.
>
> No production domains, third-party/provider infrastructure, real credentials/PII, live payouts, DoS/load tests, social engineering or destructive tests. Use synthetic accounts, payment sandbox and agreed rate limits. Stop immediately on data exposure or service degradation; notify <security_contact/phone>. No testing until signed written ROE, exact assets and test window are mutually approved.
>
> Deliver scope/coverage matrix, reproducible redacted evidence, severity/CVSS, fixes, final retest certificate and signed EXTERNAL_PEN_TEST_SIGN_OFF with zero open Critical/High findings; document residual risk/medium remediation dates. Confirm auditor qualifications/CERT-In empanelment if required, confidentiality, secure report exchange and data deletion timeline. Provide quote and calendar.

**Attach:** `docs/VAPT_PENTEST_SCOPE_AND_CHECKLIST.md`, endpoint and role matrix, current architecture/data diagram, staging build manifest, synthetic account plan (credentials separately), emergency contacts and ROE; do not attach real secrets.
**Close:** signed ROE + independent report + remediation/retest + owner acceptance. CI and axe tests alone are not VAPT.

---

## Founder closure rule — no paper VERIFIED

- Source checked at [b378bb0](https://github.com/bhaskarbeyond-creator/hotel-app-new-planned/commit/b378bb0): `server/v4VendorCredentialGate.ts` groups **RAZORPAYX_PAYOUT, WHATSAPP_SMS_OTP, EKYC_VERIFICATION, GST_TALLY_SYNC, EPFO_ESIC_FILING**. Hence WhatsApp and Tally sibling tickets are included; Standard Payments/Route is conditional on the approved collection model.
- **Internal P0 in parallel:** `server/waveRApi.ts` returns `503 OTP_DELIVERY_NOT_CONFIGURED` even after its adapter readiness check; `server/payoutWorker.ts` sandbox dispatcher explicitly disables live dispatch. Credentials alone cannot close either. Engineering must wire and prove real adapters, validate exact provider callbacks (GM25 settlement route is separate), and retain fail-closed behavior. Email/vendor-specific integration compatibility also requires proof.
- Every row needs the actual approval/reference, secure credential provisioning (if applicable), staging positive/negative/replay/reconciliation evidence, legally approved production verification where applicable, and named owner sign-off against the deployed SHA. Until then keep `UNVERIFIED` / external or engineering blocker. No fabricated refs, waivers or live experiments with workers.
- This file covers the eight requested external workstreams; separate infrastructure/PITR, physical Android field QA and CI release gates remain independently mandatory where applicable. Do not infer launch readiness from these tickets.
