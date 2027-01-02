# Native Locale TE/HI/TA/KN Copy Review Guide

NATIVE_LOCALE_TE_HI_TA_KN_COPY_REVIEW_GUIDE.md
Target Release Scope: AtithiOps V4 (75a6d31 target build, 5-locale pack en / te / hi / ta / kn)
Workspace Verification Caveat: Inspected against origin/main (5e29188). On origin/main, src/i18n/ contains en.ts, te.ts, hi.ts, index.tsx, and panIndiaFormat.ts only; ta and kn dictionaries, :lang(ta) / :lang(kn) CSS tokens, and Tamil/Kannada Intl mappings are UNVERIFIED_IN_ORIGIN_MAIN and must be audited directly on the 75a6d31 branch build.
Review Status: PENDING_NATIVE_QA_SIGN_OFF (zero locales are currently signed off by native hospitality speakers).

1. Purpose & Audience

This guide is for bilingual native reviewers (Telugu, Hindi, Tamil, Kannada) and UI/QA engineers auditing every user-facing string, notification template, and responsive layout before the Vizag Hospitality Pilot and multi-state rollout.

Reviewers are checking four non-negotiable standards:

Plain-spoken hospitality register understood by banquet stewards, housekeeping crew, agency supervisors, and hotel duty managers (not stiff bureaucratic or over-Sanskritized machine translation).

Absolute ₹0 Worker Fee & Direct DBT Honesty (zero ambiguity, zero wallet implication, zero hidden deduction phrasing).

Zero Indic glyph clipping across 1.55 / 1.6 line heights, vowel signs (matras / otthulu), and subjoined conjuncts.

Zero broken wrapping or ellipsis truncation on 375px mobile viewports (WORKER bottom dock, primary buttons, and status badges).

2. How to Run the Locale Review
2.1 Switching & Fallback Behavior (src/i18n/index.tsx)

Switching the header language selector updates document.documentElement.lang (<html lang="te">, etc.) and persists atithiops.lang in localStorage.

Silent English Fallback Hazard: translate(lang, key) falls back silently to en[key] whenever a locale entry is missing or empty (trim().length === 0). Reviewers must reject any mixed English/Indic card caused by missing keys rather than assuming an English phrase was intentional.

Formatting Contract (src/i18n/panIndiaFormat.ts):

Currency uses Indian digit grouping (₹15,000.50) via exact BigInt paise arithmetic (ZERO_WORKER_FEE_LABEL = '₹0').

Timestamps always render in Asia/Kolkata (IST). Verify ta-IN and kn-IN exist in LOCALE_TO_BCP47 on 75a6d31 (only en-IN, te-IN, hi-IN exist on origin/main).

2.2 Test Environments Required
Pass	Viewport / Device	Branch / Build	Mandatory Checks
Pass A — Desktop	1280×800 Chromium	Built dist/ on 75a6d31	Sidebar rail truncation (AppShellRail), dense tables, DPDP consent copy, invoice/TDS headers
Pass B — Mobile Baseline	375×812 Chromium & 360×800 Android	Built dist/ on 75a6d31	MobileBottomDock wrap/clipping, min-h-11 (>=44px) touch targets, 0 horizontal overflow
Pass C — Real Phone Readability	Physical Android (system font scaling 1.0x and 1.15x)	Built dist/ / PWA on 75a6d31	Real font fallback (Noto Sans Telugu / Devanagari / Tamil / Kannada), outdoor glare legibility, banquet steward comprehension check
3. Hospitality Staffing Terminology Standard (en → te / hi / ta / kn)

Banquet and hotel operations rely on crisp, industry-recognized terms. Reviewers should reject overly literary translations and flag inconsistent mixes (e.g., calling a fee రుసుము in one banner and ఫీజు in the next).

3.1 Core Domain Glossary & Reviewer Guidance
Canonical English Concept	Verified origin/main Strings (te / hi)	Guidance for te / hi / ta / kn Reviewers	Reject / Red-Flag Translations
Field Worker / Banquet Staff	te: ఫీల్డ్ వర్కర్ (auth.role.WORKER)
hi: फील्ड वर्कर	Keep "Worker" / transliterated equivalent or respectful spoken occupational nouns (సిబ్బంది / कर्मचारी / பணியாளர் / ಸಿಬ್ಬಂದಿ). Consistent across auth, banners, and muster.	Condescending terms (కూలీ / मज़दूर / கூலி / ಕೂಲಿ).
Staffing Agency	te: స్టాఫింగ్ ఏజెన్సీ
hi: स्टाफिंग एजेंसी	Transliterate Agency (ఏజెన్సీ / एजेंसी / ஏஜென்சி / ಏಜೆನ್ಸಿ); workers know this exact term.	Over-formal government/legal terms (నియామక సంస్థ).
Hotel / Venue Buyer	te: హోటల్ / వేదిక బయ్యర్
hi: होटल / वेन्यू बायर	For worker-facing screens, prefer "Hotel / Venue" (హోటల్ / వేదిక / होटल / वेन्यू) over "Buyer", which workers confuse with customers. Keep "Buyer" only on B2B/Admin screens.	Confusing "Buyer" (కొనుగోలుదారు / खरीदार) shown to banquet stewards.
Upcoming Shift & Roster	te: నా రాబోయే షిఫ్ట్, రోస్టర్
hi: मेरी आगामी शिफ्ट, रोस्टर	Keep Shift (షిఫ్ట్ / शिफ्ट / ஷிப்ட் / ಶಿಫ್ಟ್) and Roster clear; pair with reporting time & gate name.	Obscure pure-literary replacements for "Shift" (పాళి only if paired cleanly; avoid archaic terms).
Supervisor Muster Mode	te: సూపర్‌వైజర్ మస్టర్ మోడ్
hi: सुपरवाइज़र मस्टर मोड	Verify "Committed vs Arrived vs Shortfall" (కేటాయించినవి / వచ్చినవి / లోటు; प्रतिबद्ध / पहुँचे / कमी) makes sense to hotel gate captains at a glance.	Truncated table headers hiding the distinction between Arrived and Shortfall.
Duty Desk / Gate Captain	te: డ్యూటీ డెస్క్
hi: ड्यूटी डेस्क	Keep concise (Duty Desk / Gate Desk transliterated cleanly); must clearly mean the hotel shift supervisor desk.	Ambiguous "Office" or "Admin".
Check-In / Check-Out QR	te: QR స్కాన్ చేసి చెక్-ఇన్
hi: QR स्कैन करके चेक-इन करें	Keep QR in Latin uppercase. Ensure Check-In vs Check-Out is unmistakably distinct on 1-tap action cards.	Translating "QR" into Indic script or verbose "Quick Response Code".
Running Late (+15 / +30 min)	te: ఆలస్యం అవుతోంది (+15 నిమి)
hi: देर हो रही है (+15 मिनट)	Must sound non-punitive and immediate: "Running late — inform Duty Desk".	Harsh phrasing implying automatic penalty or firing.
SOS Swap (Can't Make It)	te: రాలేను — SOS స్వాప్ కోరండి
hi: नहीं आ पाऊँगा — SOS स्वैप भेजें	Clearly distinguish shift replacement request (SOS Swap) from life-safety emergency (112).	Any wording that implies tapping "SOS Swap" dials police/ambulance or replaces calling 112.
Emergency 112 Notice	te: తక్షణ భద్రతా అత్యవసరం అయితే నేరుగా 112 కు కాల్ చేయండి.
hi: किसी वास्तविक आपात स्थिति में तुरंत 112 पर कॉल करें।	112 must remain plain Arabic digits and appear in plain spoken language at the top/header of safety drawers.	Burying 112 at the end of a long paragraph or converting digits to script numerals.
Masked Last-4 KYC	te: చివరి 4 అక్షరాలు మాత్రమే
hi: केवल अंतिम 4 अक्षर	Must stress LAST 4 ONLY (చివరి 4 / अंतिम 4) and NEVER full 12-digit Aadhaar or 10-char PAN. Note: Aadhaar = digits (అంకెలు/अंक), PAN = alphanumeric (అక్షరాలు/अक्षर).	Prompting for "ID Number" without explicitly saying "Last 4 only".
Standby Pool / Shift Swap	UNVERIFIED_IN_ORIGIN_MAIN (check 75a6d31)	Confirm "Standby" means paid/queued backup readiness and "Shift Swap" means transferring an assigned shift via agency/gate approval—not unauthorized substitution.	Implying workers can privately hand their badge/QR to a friend without roster verification.
3.2 Kept-in-Latin Loanwords & Internal Leak Check

Keep in ASCII Uppercase: QR, OTP, DBT, SOS, 112, UPI, IMPS, NEFT, PAN, KYC, GST, TDS, DPDP, ETA.

Internal Tech Jargon Leak Check (Flag Immediately as P1):

origin/main contains myShift.savedToPostgresRef ('PostgreSQLలో సేవ్ అయింది...' / 'PostgreSQL में सेव हो गया...') and myShift.previewOnlyDemo ('...PG16లో సేవ్ కాదు').

Rule: Worker-facing screens on 75a6d31 must NOT expose PostgreSQL, PG16, Redis, idb, or JWT in user-facing copy. Flag any remaining DB/infra names in WORKER, BUYER, or AGENCY copy for replacement with "Server" / "System".

4. Non-Negotiable ₹0 Worker Fee & Direct DBT Honesty Rules

AtithiOps operates under a hard architectural and legal invariant: workers pay ₹0 platform fee forever, have zero worker wallet/stored balance inside the app, and receive wages directly via bank/UPI DBT (workerFeePaise = 0n).

4.1 Verified Baseline Copy (origin/main)
Key / Template	Telugu (te)	Hindi (hi)
myShift.zeroFeeNote	₹0 వర్కర్ రుసుము · ఎప్పుడూ ఉచితం	₹0 वर्कर शुल्क · हमेशा निःशुल्क
myShift.zeroFeeDbtGuarantee	వర్కర్ ఫీజు ఎప్పటికీ ₹0 · వాలెట్ లేదు · నేరుగా బ్యాంక్ DBT	वर्कर फीस हमेशा ₹0 · कोई वॉलेट नहीं · सीधे बैंक DBT
myShift.waitingBankPayout	బ్యాంక్ పేమెంట్ కోసం వేచి ఉంది	बैंक पेमेंट का इंतज़ार है
v4NotificationContract.ts (SMS/WhatsApp)	... వర్కర్ ఫీజు: రూ. 0.	... वर्कर शुल्क: ₹0.
4.2 Mandatory Reviewer Checks (All 4 Indic Locales)

Symbol & Zero Digit Presence: Every fee-trust shield (ZeroFeeTrustShield), shift card footer, and notification footer must contain ₹0 (or verified local rupee marker such as రూ. 0 — pick one consistent form per locale; te.ts uses ₹0 while v4NotificationContract.ts uses రూ. 0, which should be standardized to ₹0 for high visual scannability).

"Always ₹0" vs "Free Trial / Discount" Trap: Reject translations using "free for now", "introductory offer", "waived fee", or "0% commission today" (ఉచిత ఆఫర్ / फ़िलहाल मुफ़्त). Phrasing must mean permanently ₹0 worker fee.

Zero Worker Wallet Contamination Check:

Note that state.prepaid-exhausted-mid-flow.cta uses వాలెట్ టాప్-అప్ (te) and वॉलेट रिचार्ज करें (hi) for Agency/Buyer B2B SaaS prepaid accounts.

Hard Rule: On WORKER-facing screens, the word "Wallet" (వాలెట్ / वॉलेट / வாலெட் / ವಾಲೆಟ್) is FORBIDDEN except inside an explicit negative guarantee ("No Wallet / వాలెట్ లేదు / कोई वॉलेट नहीं"). Never write "Credited to AtithiOps wallet" or "Withdraw from wallet".

Guaranteed Base Pay vs Conditional Booster Honesty:

Verify myShift.guaranteedBasePay, myShift.optionalBooster, myShift.conditional, and myShift.ifAwarded remain visually and linguistically distinct. Never translate "Optional Booster" as guaranteed wages.

Direct Bank DBT Clarity: Verify whether DBT alone is understood by Vizag banquet stewards; pairing DBT with direct to your bank account (నేరుగా మీ బ్యాంక్ ఖాతాకు (DBT) / सीधे आपके बैंक खाते में (DBT)) is preferred where space permits.

5. Indic Script Shaping & 1.55 / 1.6 Line-Height Clipping Audit
5.1 CSS Token Baseline (ui-kit/tokens/web.css)

Verified Tokens (origin/main):

--ao-font-ui: Inter, "Noto Sans Telugu", "Noto Sans Devanagari", system-ui, -apple-system, "Segoe UI", sans-serif

:lang(en) { line-height: var(--ao-lh-en); } → 1.45

:lang(te) { line-height: var(--ao-lh-te); } → 1.6

:lang(hi) { line-height: var(--ao-lh-hi); } → 1.55

.ao-touch-target: min-width: 44px; min-height: 44px; (comment in CSS: Indic-safe touch target: ALWAYS min-height, NEVER fixed height).

Required Check on 75a6d31 (ta & kn):

Confirm --ao-font-ui includes "Noto Sans Tamil" and "Noto Sans Kannada" (with real font files loaded offline in the SW precache or valid system fallback on Android—not broken tofu boxes □).

Confirm :lang(ta) and :lang(kn) exist in tokens.json / web.css with line-height >= 1.6 (Tamil tall loops & Kannada stacked subscripts clip below 1.55).

5.2 High-Risk Glyph Clipping Zones to Inspect Visually
Script	High-Risk Ligatures / Diacritics	Where Clipping Occurs in UI
Telugu (te)	Top vowel curves (ి, ీ, ె, ే, ై, ొ, ో) + bottom stacked otthulu (్త, ్న, ్మ, ్ర, ్వ)	11px dock labels, StatusPill badges, tight table rows, overflow-hidden wrappers
Hindi (hi)	Top shirorekha + upper matras (ि, ी, े, ै, ो, ौ, ं) + lower ukār / halant (ु, ू, ृ, ्)	Compact <input> labels, uppercase Tailwind leading-none/leading-tight overrides, pills
Tamil (ta)	Tall vertical ascenders & wide vowel signs (ெ, ே, ை, ூ, ள, ழ, ற)	Narrow StatusPill, mobile button rows (375px), sidebar rail labels
Kannada (kn)	Tall top talakattu/vowels + deep subjoined ottakshara (್ಕ, ್ತ, ್ರ, ್ಯ, ್ವ)	Multi-line card headers, bottom dock icons+text, fixed-height chips (h-6, h-7, h-8)
5.3 Mandatory Clipping Checks

No fixed h-* on text containers: Flag any button, pill, tab, or banner using Tailwind h-6 / h-8 / h-10 / h-11 instead of min-h-* + vertical padding (py-*).

No leading-none or leading-tight overriding :lang(...): Inspect DevTools computed line-height on te (>= 1.6), hi (>= 1.55), ta (>= 1.6), and kn (>= 1.6) across buttons, pills, and headings.

Verify AppShellRail.tsx (1280px): AppShellRail currently applies truncate (overflow: hidden; white-space: nowrap; text-overflow: ellipsis) on nav labels and active-route chips. Verify no Indic script has its top shirorekha or bottom otthulu shaved by overflow: hidden, and no two adjacent sidebar destinations truncate into indistinguishable prefixes.

6. 375px Mobile Dock Wrap & Responsive Layout Verification
6.1 Concrete Risk in src/ui/MobileBottomDock.tsx

On origin/main, MobileBottomDock.tsx renders:

<ul className="flex items-stretch justify-between gap-1">

<button className="ao-focus relative w-full min-h-11 min-w-11 px-1.5 py-1.5 flex flex-col items-center justify-center gap-0.5 ... text-[11px] font-medium">

<span className="truncate w-full text-center">{item.label}</span>

At 375px viewport width (4 worker tabs = ~76px inner label width per tab; 5 tabs = ~57px inner label width):

With truncate, Indic words like ఎమర్జెన్సీ, అత్యవసరం, उपस्थिति, నివేదికలు, or Tamil/Kannada equivalents truncate with … mid-word, rendering the dock unreadable.

If 75a6d31 removes truncate to allow 2-line wrapping (whitespace-normal line-clamp-2), vertical height increases and top/bottom glyph edges or badge overlaps can break if spacing is tight.

6.2 375px Mobile Verification Checklist (en / te / hi / ta / kn)

Strict WORKER Dock Cap & Reachability: Verify MobileBottomDock shows at most 4–5 items (no cramped 6-item bar) and all 32/32 WORKER destinations remain reachable cleanly on <1024px.

Label Readability at 375px & 360px:

No mid-word … ellipsis on core worker tabs (My Shift, Check-In / QR, Payouts / DBT, Help / SOS). Prefer 1–2 short words per tab per locale (<= 12–14 glyphs) that fit on 1 line or wrap cleanly across 2 balanced lines.

If wrapped onto 2 lines, confirm max 2 lines, symmetric vertical centering across adjacent tabs, and zero overlap with the icon or numeric badgeCount (99+) pill.

Touch Target & Safe-Area Check: Confirm computed height of every MobileBottomDock <button> is >= 44px (min-h-11) in all 5 languages, and pb-[max(0.25rem,env(safe-area-inset-bottom))] keeps labels clear of Android gesture bars.

Zero Horizontal Overflow (scrollWidth <= clientWidth): Check every worker, buyer gate, and agency field card at 375px after switching through all 5 languages—watch specifically for long single-token compound words in Tamil/Kannada/Telugu buttons (scanCheckInQrBtn, sosSwapBtn) or wide tabular numbers (₹1,25,000.00).

Button Pair Stacking on 375px: Verify side-by-side buttons (Save + Cancel, Running Late + Emergency SOS) either fit without wrapping into awkward single characters or stack cleanly (flex-wrap / full-width mobile buttons) with >= 8px gap (gap-2).

7. Reviewer Defect Reporting & Sign-Off Protocol
7.1 Severity Classification
Severity	Definition	Launch Gate Impact
P0 — Blocker	Misleading ₹0 fee or DBT/wallet copy; wrong 112/SOS meaning; missing/untranslated safety/KYC warning; ta/kn tofu (□□) or unreadable clipped text; broken 375px dock obscuring tap target.	HARD NO-GO for affected locale & pilot role
P1 — High	Unnatural/over-Sanskritized phrasing misunderstood by banquet crew; English fallback key leaking onto localized UI; truncate hiding meaning in sidebar or dock; PostgreSQL/PG16 tech leak; inconsistent term (రుసుము vs ఫీజు).	MUST FIX BEFORE PILOT CUTOVER
P2 — Polish	Slightly awkward phrasing that stays accurate; minor 2-line dock asymmetry with intact readability and >=44px hit box.	Track for post-launch Wave refinement
7.2 Defect Ticket Template (Copy per Finding)
code
Markdown
download
content_copy
expand_less
- Defect ID: LOC-<LOCALE>-<NNN>
- Severity: P0 | P1 | P2
- Locale: en | te | hi | ta | kn
- Build / Commit: 75a6d31 (dist/)
- Viewport & Device: 375x812 / 1280x800 / Physical Android (<Model>)
- Role & Route / Key: WORKER | BUYER | AGENCY | ADMIN — <i18n key or screen ID>
- Current Rendered String: "<exact text>"
- Issue Type: [ ] Terminology  [ ] ₹0/DBT Honesty  [ ] Glyph Clipping  [ ] 375px Wrap/Ellipsis  [ ] English Fallback
- Proposed Native Replacement: "<concise natural phrasing>"
- Screenshot Filename: <locale>_<viewport>_<screen>.png
7.3 Native QA Sign-Off Matrix (Gate Record)
Locale	Reviewer Name & City/Region	Dictionaries Verified (en/te/hi/ta/kn)	₹0 Fee & Direct DBT Verified	1.55/1.6 Glyph Clipping Pass	375px Mobile Dock Wrap Pass	Status
en (Baseline)	TBD_OWNER	UNVERIFIED_ON_75A6D31	PENDING	PENDING	PENDING	PENDING_NATIVE_QA_SIGN_OFF
te (Vizag Pilot Primary)	TBD_NATIVE_TE_REVIEWER	PENDING	PENDING	PENDING	PENDING	PENDING_NATIVE_QA_SIGN_OFF
hi (Pan-India Crew)	TBD_NATIVE_HI_REVIEWER	PENDING	PENDING	PENDING	PENDING	PENDING_NATIVE_QA_SIGN_OFF
ta (75a6d31 Expansion)	TBD_NATIVE_TA_REVIEWER	UNVERIFIED_IN_ORIGIN_MAIN	PENDING	PENDING	PENDING	PENDING_NATIVE_QA_SIGN_OFF
kn (75a6d31 Expansion)	TBD_NATIVE_KN_REVIEWER	UNVERIFIED_IN_ORIGIN_MAIN	PENDING	PENDING	PENDING	PENDING_NATIVE_QA_SIGN_OFF

Vizag Day-1 Pilot Release Rule: te and en (plus hi for migrant banquet crew) must reach SIGNED_OFF with zero open P0/P1 defects before exposing the language switcher in pilot crew onboarding. ta and kn must stay gated/disabled in UI switcher if still at PENDING_NATIVE_QA_SIGN_OFF at cutover.
