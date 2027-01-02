# AtithiOps V4 Native Locale QA Matrix (te / hi / ta / kn)

**Document Title:** docs/NATIVE_LOCALE_TE_HI_TA_KN_QA_MATRIX.md
**Target Release Scope:** WIRED = 200/288 (ADMIN 52, BUYER 58, AGENCY 60, WORKER 30), VERIFIED = 0/288
**Overall Native QA Status:** **PENDING_NATIVE_QA_SIGN_OFF** across **ALL 4 locales (te, hi, ta, kn)** — **ZERO locales are native-verified.**

> **BRUTAL HONESTY & SNAPSHOT BASELINE DISCLOSURE:**
> 
> 1. **Tamil (ta) & Kannada (kn) Runtime Implementation Gap (Pre-QA Blocker):** On this inspected codebase snapshot (origin/main 55/288 WIRED), runtime i18n only ships en | te | hi:
>    
>    - src/i18n/index.tsx:9-21 defines SupportedLang = 'en' | 'te' | 'hi' with I18N_DICTIONARIES = { en, te, hi } (no ta.ts or kn.ts).
>    - src/ui/LanguageSelectorPill.tsx:1,9-13 renders only EN, తె, हि buttons (44x44px).
>    - src/i18n/panIndiaFormat.ts:12,18-25 maps PanIndiaTimeLocale only across 'en-IN' | 'te-IN' | 'hi-IN' (passes ta-IN / kn-IN -> throws UNSUPPORTED_IST_LOCALE unless extended).
>    - src/navigation/pendingPublicCopy.ts:11 defines SupportedPublicLang = 'en' | 'te' | 'hi'.
>    - ui-kit/tokens/web.css:47-51,142-144 loads Inter, "Noto Sans Telugu", "Noto Sans Devanagari" and defines :lang(en) { 1.45 }, :lang(te) { 1.6 }, :lang(hi) { 1.55 } — **missing "Noto Sans Tamil", "Noto Sans Kannada", :lang(ta), and :lang(kn)**.
>    - Therefore **ta and kn CANNOT pass native QA until target dictionaries, selector options, IST formatter locales, and CSS font/line-height rules (>= 1.6) land in the 200/288 build.**
> 2. **Known Unlocalized Surface Debt Already Visible in Snapshot:**
>    
>    - src/components/AdminControlsPanel.tsx, AdminMfaPanel.tsx, GovernanceOpsPanel.tsx, DisputesOpsPanel.tsx, and WorkerTrustPanel.tsx do **not** import useI18n() / translate().
>    - src/views/ProductShellView.tsx:2504-4850 hardcodes English shell aria-label strings (e.g., Notifications, Active sessions, Search commands, Close more menu, Session expiring soon).
>    - src/navigation/manifest.ts destination labels/descriptions and navigation rail titles are stored in English strings (ADMIN 52, BUYER 58, AGENCY 60, WORKER 30 target routes outside 55/288 are marked VERIFY_IN_200_BUILD).

---

## 1. Per-Role High-Risk Screen Checklist (WIRED = 200/288)

Reviewers must test **each role** in a real browser at **375x812 (mobile portrait)** and **1280x800 (desktop)** under Light Mode only (#F7F5F0 canvas / #FFFDFC surface) with **te, hi, ta, kn** active.

### 1.1 WORKER Surface (30 Target Wired Destinations — **Mobile 375px & >= 44x44px Priority**)

| Check ID | Flow / Component (Verified Path) | High-Risk Elements to Verify (375px + te/hi/ta/kn) | Pass Criteria (te / hi / ta / kn) | Status |
| --- | --- | --- | --- | --- |
| **WRK-01** | **My Shift & 1-Tap Late / SOS Swap** (src/components/WorkerMyShiftPanel.tsx, keys myShift.* in src/i18n/{en,te,hi}.ts:333-373) | Full-width Running Late (min-h-11 py-3.5 at L312), Emergency SOS, +15 min / +30 min / SOS Swap drawer buttons (L371,383,392,414), 112 note, offline sync pill (myShift.offlineSaved), noActiveShift | All action buttons >= 44px height on 375px, zero vertical matra/diacritic clipping inside rounded-md buttons, whitespace-normal wraps cleanly without horizontal overflow (scrollWidth <= 375). | PENDING_NATIVE_QA_SIGN_OFF |
| **WRK-02** | **Permanent ₹0 Worker Fee & DBT Guarantee** (WorkerMyShiftPanel.tsx; myShift.zeroFeeNote, myShift.zeroFeeDbtGuarantee, src/i18n/panIndiaFormat.ts:14-16,85-93) | Fee badge (₹0 worker fee · Free forever) and bank DBT guarantee (No worker wallet · Direct bank DBT) | Unambiguous native phrasing meaning **zero fee ever, no wallet deduction, direct bank DBT** — never mistranslated as "commission pending", "wallet balance ₹0", or "free trial". | PENDING_NATIVE_QA_SIGN_OFF |
| **WRK-03** | **Worker KYC & Masked Payout Profile** (src/components/WorkerKycPanel.tsx:410-541) | Aadhaar / PAN / IFSC / Bank / UPI form labels, validation errors, min-h-11 inputs (L484,508,541), aria-label="Verification checklist" (L442, currently English!) | Validation errors (invalid IFSC, WALLET rejected, masked account hints) localize cleanly; **bug check:** flag L442 English aria-label in native review. | PENDING_NATIVE_QA_SIGN_OFF |
| **WRK-04** | **Offline QR Token & Attendance Check-In** (src/components/OfflineQrTokenCard.tsx:139,227; src/components/QrCameraScannerPanel.tsx:167,212,297) | Camera permission prompt, manual paper contingency code input (min-h-11), OfflineQrTokenCard.tsx:139 aria-label (${lifecycleStatus} ${purpose} QR token...) | Offline queue recovery banner (ProductShellView.tsx:2966) and token status (MINTED/REDEEMED/EXPIRED) read naturally in Indic scripts; paper backup instructions remain legible at 375px. | PENDING_NATIVE_QA_SIGN_OFF |
| **WRK-05** | **Safety / SOS / Grievances / DPDP Consent & Rights** (src/components/SafetySosIncidentsPanel.tsx, src/components/DpdpConsentPanel.tsx, src/components/WorkerTrustPanel.tsx) | Multi-tab switching, DPDP consent checkboxes, erasure copy, emergency 112 disclosure, trust badges/conduct (WorkerTrustPanel.tsx lacks useI18n()) | DpdpConsentPanel and SafetySosIncidentsPanel copy maps cover te/hi and ta/kn (flag any English WorkerTrustPanel / fallback copy as Major/Blocker); role="alert" / role="status" announcements clear in screen reader. | PENDING_NATIVE_QA_SIGN_OFF |
| **WRK-06** | **Mobile Bottom Dock & Language Pill** (ProductShellView.tsx, src/ui/LanguageSelectorPill.tsx:27-60, validateMobileDockItems in manifest.ts) | Bottom dock primary tabs on 375px, EN / తె / हि / த / க switcher buttons (min-h-11 min-w-11 at L49) | Longer Telugu/Tamil/Kannada dock labels do not wrap into 3+ clipped lines or overlap adjacent 44x44px dock targets; language pill switches document.documentElement.lang (te/hi/ta/kn). | PENDING_NATIVE_QA_SIGN_OFF |

---

### 1.2 AGENCY Surface (60 Target Wired Destinations — **Dispatch, Roster CSV & Statutory Compliance**)

| Check ID | Flow / Component (Verified Path) | High-Risk Elements to Verify (te/hi/ta/kn) | Pass Criteria | Status |
| --- | --- | --- | --- | --- |
| **AGY-01** | **Bulk Roster CSV Import & Validation** (src/components/AgencyCsvImportPanel.tsx:44-261) | Upload button (L261), column mapping hints, row-level validation errors, Indic UTF-8 worker names & ₹0 fee attestation | Native labels accurately distinguish **validation failure** vs **duplicate entry** vs **accepted row**; multi-script UTF-8 worker names do not break preview tables on mobile 375px. | PENDING_NATIVE_QA_SIGN_OFF |
| **AGY-02** | **Statutory Compliance Vault & Onboarding** (src/components/OnboardingOpsPanel.tsx:65,311,354, src/components/MarketplaceOpsPanel.tsx:442, src/components/ReadinessViewsPanel.tsx) | PSARA / FSSAI / WC / GL / EPFO / ESIC expiry banners (IST cutoff dates), upload controls (min-h-11), horizontal sub-tabs | Statutory acronyms (EPFO, ESIC, GST, PSARA) kept recognizable alongside native status labels (Expired / Expiring in 7d / Verified / Blocked); zero truncated aria-label tabs. | PENDING_NATIVE_QA_SIGN_OFF |
| **AGY-03** | **Standby Pool, Callouts & Dispatch Confirm** (src/components/StandbyReplacementsPanel.tsx:703-854, src/components/ScheduleCalendarPanel.tsx, src/components/TeamLeadOpsPanel.tsx) | Dispatch timers, replacement ETA badges, idempotency conflict messages (409), standby confirmation CTAs (>= 44x44px) | Timestamps always indicate IST (Asia/Kolkata) cleanly; native dispatch copy avoids ambiguous imperative verbs between **Assign**, **Hold**, and **Cancel Replacement**. | PENDING_NATIVE_QA_SIGN_OFF |
| **AGY-04** | **Unified Approvals Queue (AGENCY-scoped)** (src/components/UnifiedApprovalsPanel.tsx:412-561, ProductShellView.tsx) | Approve / Reject / Escalate buttons, dual-control (Maker != Checker) error messages | Distinction between **Approve Shift Completion** vs **Commercial Sign-Off** is crystal clear in te/hi/ta/kn; 409/403 self-approval errors are intelligible. | PENDING_NATIVE_QA_SIGN_OFF |
| **AGY-05** | **Settlements, Invoices & TDS Views (200/288 Expanded)** (src/components/FinanceReportsPanel.tsx, src/components/CommercialOpsPanel.tsx + VERIFY_IN_200_BUILD) | BigInt paise INR (₹15,000.50) Indian grouping (##,##,###.##), GST / SAC / TDS labels, CSV export notices | Numerals remain tabular (ao-tabular ASCII 0–9 with ₹ prefix); zero broken line wraps across table headers at 375px and 1280px. | PENDING_NATIVE_QA_SIGN_OFF |

---

### 1.3 BUYER Surface (58 Target Wired Destinations — **Hotel Bookings, Muster & Approvals**)

| Check ID | Flow / Component (Verified Path) | High-Risk Elements to Verify (te/hi/ta/kn) | Pass Criteria | Status |
| --- | --- | --- | --- | --- |
| **BUY-01** | **Hotel Command & Live Venue Muster** (src/components/BuyerMusterPanel.tsx:134-604, src/components/VenueGeofenceCard.tsx) | Role breakdown table (Committed / Arrived / Shortfall), replacement ETA (Unknown ETA L316,419,518), alert banner (muster.alertHeading), IST snapshot timestamp | Alert tone conveys urgent staffing shortfall without technical jargon; table switches cleanly to stacked mobile cards on 375px without truncating hotel role names or headcounts. | PENDING_NATIVE_QA_SIGN_OFF |
| **BUY-02** | **Shift Quotes, Booking Templates & Lead Briefs** (src/components/MarketplaceOpsPanel.tsx, src/components/CommercialOpsPanel.tsx, src/components/PortalReadViewsPanel.tsx) | Booking creation fields, rate quote breakdown (buyer fee vs ₹0 worker fee), geofence radius instructions | Commercial breakdown clearly differentiates **Hotel Fee**, **Agency Margin**, and **Worker Take-Home (₹0 fee)** in native prose; form error hints identify the exact invalid field. | PENDING_NATIVE_QA_SIGN_OFF |
| **BUY-03** | **Supervisor Gate Sign-Off & OT Corrections** (src/components/SupervisorSignOffPad.tsx:146,395-450, src/components/CoreOpsPanel.tsx) | Digital signature canvas aria-label (L424), attestation checkbox (min-h-11 L450), OT adjustment reason, gate check-out confirmations | Legal attestation text before signature capture is grammatically sound and binding in te/hi/ta/kn (must be reviewed by native speakers for legal clarity, not literal machine translation). | PENDING_NATIVE_QA_SIGN_OFF |
| **BUY-04** | **Hospitality Spend Analytics & Scorecards (200/288 Expanded)** (VERIFY_IN_200_BUILD analytics/exports/scorecards) | Filter pills/tabs (min-h-11), INR spend charts/cards, CSV download disclosures | Chart axis labels, legend text, and "masked financial summary" notices do not overlap or clip in te/hi/ta/kn. | PENDING_NATIVE_QA_SIGN_OFF |

---

### 1.4 ADMIN Surface (52 Target Wired Destinations — **Governance, MFA Step-Up, Tenants & Disputes**)

| Check ID | Flow / Component (Verified Path) | High-Risk Elements to Verify (te/hi/ta/kn) | Pass Criteria | Status |
| --- | --- | --- | --- | --- |
| **ADM-01** | **Operator Command Centre & User Directory** (src/components/OwnerCommandCentrePanel.tsx, src/components/UserDirectoryPanel.tsx, src/components/ActiveSessionsPanel.tsx) | Role filter pills (ADMIN, BUYER, AGENCY, WORKER), suspend/unsuspend confirm flow, session revocation toast, min-h-11 action controls (ProductShellView.tsx:3213) | Unambiguous distinction between **Suspend User**, **Revoke Active Sessions**, and **Change Role**; zero leaked internal role tokens (SYSTEM / OPERATOR). | PENDING_NATIVE_QA_SIGN_OFF |
| **ADM-02** | **Admin MFA Enrollment & Action-Bound Step-Up** (src/components/AdminMfaPanel.tsx:739-836) | 6-digit TOTP input, recovery code warnings, step-up action dropdown, audit reason field (**Note:** panel currently lacks useI18n() and hardcodes English aria-labels!) | Flag unlocalized English UI/labels; once localized, recovery code single-use warning and STEP_UP_INTENT_MISMATCH errors must be unmistakable in te/hi/ta/kn. | PENDING_NATIVE_QA_SIGN_OFF |
| **ADM-03** | **Tenant Lifecycle & Governance Controls** (src/components/AdminControlsPanel.tsx, src/components/GovernanceOpsPanel.tsx) | Tenant FSM transitions (PROVISIONED -> ACTIVE <-> SUSPENDED -> ARCHIVED), policy matrix toggles (**Note:** both panels currently lack useI18n()!) | Verify terminal irreversibility warning for ARCHIVED state in native wording once i18n is wired; confirm 409 / 403 error copy matches server rejection semantics. | PENDING_NATIVE_QA_SIGN_OFF |
| **ADM-04** | **Disputes, 55/45 Recovery Split & DPDP Erasure Desk** (src/components/DisputesOpsPanel.tsx, src/components/SafetySosIncidentsPanel.tsx:4176-4231, src/components/DpdpConsentPanel.tsx) | Dispute arbitration reasons (DisputesOpsPanel.tsx lacks useI18n()), DPDP legal hold / statutory retention block notices, audit reason length (<= 240 chars) | Native text accurately preserves ₹0 worker penalty / statutory recovery split meaning; DPDP **Legal Hold Block** vs **Erasure Completed** notices are legally clear. | PENDING_NATIVE_QA_SIGN_OFF |
| **ADM-05** | **Admin Reports, Tally CSV & Board Packs (200/288 Expanded)** (ProductShellView.tsx:3367-3420, src/components/FinanceReportsPanel.tsx + VERIFY_IN_200_BUILD) | Sub-tab switchers (6-Category Reports, Tally CSV Export, DPDP Export), scheduled export status, CSV formula-safety notes | Sub-tab buttons remain legible and >= 44px tall on mobile/tablet; export disclosures never mistranslate "masked" or "verified in ledger". | PENDING_NATIVE_QA_SIGN_OFF |

---

## 2. Linguistic & Layout Defect Rubric (te, hi, ta, kn)

Reviewers must grade every inspected screen against these **6 mandatory dimensions**:

| # | Dimension | Exact Inspection Method (Browser + Code Grounding) | Pass Threshold | Common Failure Modes to Catch |
| --- | --- | --- | --- | --- |
| **L-01** | **Indic Script Shaping & Glyph Integrity** | Inspect headings (Fraunces / UI font), buttons, table cells, and badges at 100% and 200% zoom. Check ui-kit/tokens/web.css:47 (--ao-font-ui) & fallback fonts on Linux/Android/macOS. | Zero tofu boxes (□), zero detached vowel signs (matras / ottulu / gunintalu / uyirmey / otthakshara), zero broken conjunct ligatures (especially Telugu ్త/్ర, Tamil க்ஷ/ஸ்ரீ, Kannada ರ್/ತ್ತ, Hindi क्ष/त्र/र्). | Missing "Noto Sans Tamil" / "Noto Sans Kannada" in web.css:47; bold font weights breaking complex conjuncts; letter-spacing (tracking-wide) splitting Indic ligatures! |
| **L-02** | **Line-Height & Clipping / Truncation at 375px** | Set DevTools / physical phone viewport to 375x812. Inspect :lang(te) (1.6), :lang(hi) (1.55), and missing :lang(ta)/:lang(kn) (web.css:142-144). Check containers using truncate, overflow-hidden, line-clamp-*, or fixed h-*. | **Zero** top-ascender or bottom-descender clipping (e.g., Telugu kommu / vattu, Hindi matra, Tamil kombu, Kannada otthakshara). All buttons use min-h-11 (44px), never fixed h-*, with zero horizontal scroll (scrollWidth <= 375). | leading-tight / leading-none overriding :lang() line-height; whitespace-nowrap overflowing 375px cards; h-10 / h-8 buttons clipping bottom vowel strokes. |
| **L-03** | **Fallback-to-English & Mixed-Script Leaks** | Switch LanguageSelectorPill to te / hi / ta / kn, navigate all wired modules, open modals, submit empty/invalid forms, trigger offline & 403/409/503 states. Check translate() (src/i18n/index.tsx:45-52). | **0%** untranslated UI chrome, form labels, status pills, validation errors, or placeholder hints in en when another locale is active (accepted domain loanwords like OTP, QR, DBT, GST, IFSC, PIN, CSV must match style guide, not whole English sentences). | Panels lacking useI18n() (AdminControlsPanel, AdminMfaPanel, GovernanceOpsPanel, DisputesOpsPanel, WorkerTrustPanel); PendingDestinationBlueprint / manifest.ts English titles; English error strings from backend message rendered raw instead of mapped via error code. |
| **L-04** | **₹0 Worker-Fee & Hospitality Domain Accuracy** | Read every worker earnings, payout, offer, onboarding, and DPDP notice string aloud in native idiom (myShift.zeroFeeNote, myShift.zeroFeeDbtGuarantee, dpdp.*). | Native phrasing is respectful (polite register: మీరు/గారు in te, आप in hi, நீங்கள்/அவர்கள் in ta, ನೀವು/ಅವರು in kn), culturally natural for hotel/banquet staff, and **unambiguously states permanent ₹0 worker fee + direct bank DBT (no wallet/no deduction)**. | Calque/literal Google-Translate grammar; rude singular pronouns (నువ్వు / तुम / நீ / ನೀನು) to workers; wording implying ₹0 is only a "first-shift promo" or mentions "worker wallet balance". |
| **L-05** | **Date/Time (IST) & Currency (INR) Formatting** | Verify timestamps via formatIstTimestamp() (panIndiaFormat.ts:98-124) & amounts via formatPaiseToInr() (L69-80) across en-IN, te-IN, hi-IN, ta-IN, kn-IN. | Exact Indian numbering (₹1,25,000.50, 2 decimal paise), Asia/Kolkata (IST), consistent **12-hour (AM/PM or localized equivalent)** or explicit IST suffix, and **ASCII digits (0–9)** in tabular/KYC/OTP inputs (ao-tabular). | Western comma grouping (₹125,000); missing IST zone indicator near midnight boundary checks (23:59–00:05 IST); browser rendering regional Indic digits (౧/१) inside ID/paise readouts where exact ASCII is required. |
| **L-06** | **Screen-Reader aria-label Clarity & WCAG 2.5.3** | Audit DOM accessibility tree (aria-label, aria-labelledby, role="alert", role="status", <nav aria-label>) with locale active + VoiceOver / TalkBack / NVDA smoke pass. | Every interactive icon button, drawer close control, modal, and form input announces in the **active locale (te/hi/ta/kn)**, and visible button text is preserved inside aria-label (WCAG 2.5.3 Label in Name). | Hardcoded English aria-labels (ProductShellView.tsx:2504-4850, AdminMfaPanel.tsx:739-836, WorkerKycPanel.tsx:442, OfflineQrTokenCard.tsx:139); aria-label replacing visible native text with English wordings (breaks voice control!). |

---

## 3. Severity Definitions & Formal Sign-Off Table

### 3.1 Defect Severity Rubric

| Severity | Definition & Concrete Examples | Release Gate Impact |
| --- | --- | --- |
| **Blocker (P0)** | Prevents task completion, risks legal/financial misunderstanding, or breaks accessibility/layout integrity on 375px:  • Unreadable tofu (□) or broken Unicode preventing comprehension. • Mistranslation of **₹0 worker fee**, **SOS / 112 emergency instructions**, **DPDP erasure/consent**, or **Accept/Approve/Reject** polarity. • Completely missing runtime locale (ta/kn unavailable in SupportedLang, LanguageSelectorPill, panIndiaFormat.ts, or web.css) on targeted locales. • Button/text clipping that hides the CTA label or shrinks touch targets < 44x44px on WORKER 375px mobile. • English screen-reader aria-label on WORKER SOS, Check-in QR, or KYC critical actions. | **FAILS SIGN-OFF.** Must be fixed & re-verified by native reviewer before promotion out of UNVERIFIED. |
| **Major (P1)** | Degrades clarity, consistency, or partial flows without blocking core shift/payout actions:  • Whole sections/panels leaking English strings (e.g., ADMIN internal governance/MFA labels) in an active Indic locale. • Mild matra/vowel ascender touch against card borders (line-height < 1.6 or tight padding) that remains legible. • Non-standard register/dialect phrasing or awkward literal translation in AGENCY / BUYER secondary tooltips. • Minor date/time formatting inconsistency (IST missing on secondary timestamps) or broken wrapping in desktop 1280px table columns. | **BLOCKS CLEAN LOCALE SIGN-OFF** unless logged with committed fix ETA and explicitly waived for internal ADMIN-only surfaces (TBD_WAIVER). |
| **Minor (P2)** | Cosmetic or stylistic polish issue with zero functional or comprehension impact:  • Preference between two valid native synonyms. • Minor punctuation/spacing around loanwords (GST, QR, CSV) or ellipsis alignment. • Slight asymmetry in secondary filter pill width on desktop. | **Non-blocking**; tracked for post-launch dictionary polish batch. |

---

### 3.2 Native Reviewer Sign-Off Ledger

> **Policy Invariant:** A locale status **MUST remain PENDING_NATIVE_QA_SIGN_OFF** until a vetted native speaker has executed Sections **1** & **2** on the live 200/288 build with 0 open **Blocker** defects and recorded timestamped evidence. **Do NOT mark any locale as verified based on machine translation or developer self-check.**

| Locale Code | Language / Script | Runtime Support on Inspected Snapshot (origin/main) | Native Reviewer Name & Org | Target Date | Blocker / Major / Minor Count | Audit Evidence / Recording Link | Formal Sign-Off Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **te** | Telugu (తెలుగు) | src/i18n/te.ts (374 lines), LanguageSelectorPill, panIndiaFormat (te-IN), web.css :lang(te) 1.6 | TBD_NATIVE_REVIEWER_TE | TBD | TBD / TBD / TBD | TBD | **PENDING_NATIVE_QA_SIGN_OFF** |
| **hi** | Hindi (हिन्दी / Devanagari) | src/i18n/hi.ts (374 lines), LanguageSelectorPill, panIndiaFormat (hi-IN), web.css :lang(hi) 1.55 | TBD_NATIVE_REVIEWER_HI | TBD | TBD / TBD / TBD | TBD | **PENDING_NATIVE_QA_SIGN_OFF** |
| **ta** | Tamil (தமிழ்) | **GAP ON SNAPSHOT:** No src/i18n/ta.ts, absent from SupportedLang, LanguageSelectorPill, panIndiaFormat, pendingPublicCopy, web.css (Noto Sans Tamil / :lang(ta) missing) | TBD_NATIVE_REVIEWER_TA | TBD | TBD / TBD / TBD | TBD | **PENDING_NATIVE_QA_SIGN_OFF** |
| **kn** | Kannada (ಕನ್ನಡ) | **GAP ON SNAPSHOT:** No src/i18n/kn.ts, absent from SupportedLang, LanguageSelectorPill, panIndiaFormat, pendingPublicCopy, web.css (Noto Sans Kannada / :lang(kn) missing) | TBD_NATIVE_REVIEWER_KN | TBD | TBD / TBD / TBD | TBD | **PENDING_NATIVE_QA_SIGN_OFF** |

**Reviewer Sign-Off Attestation Block (Complete per locale upon QA completion):**
- All Blocker (P0) defects resolved = 0 across WORKER (30), AGENCY (60), BUYER (58), and ADMIN (52) wired destinations.
- Target build confirmed (ta/kn runtime dictionaries, Noto font stack, and :lang(ta)/:lang(kn) line-heights >= 1.6 live before ta/kn sign-off).
- ₹0 worker fee, DBT direct bank payout, 112 emergency SOS, and DPDP consent wording verified as natural, unambiguous native prose.
- 375px mobile touch targets (>= 44x44px) and screen-reader native aria-label spot-check passed without English label leaks on critical flows.
