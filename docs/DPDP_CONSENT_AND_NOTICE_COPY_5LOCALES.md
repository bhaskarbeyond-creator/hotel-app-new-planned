> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. External sign-offs and `ta/kn` native QA remain `PENDING_PROVISION` / `PENDING_NATIVE_QA`.

# AtithiOps V4 — DPDP Act 2023 Consent Notice, Erasure Copy & Worker ₹0 Rights (5 Locales)

> **IMPORTANT BRANCH CAVEAT:** This read-only audit inspects **`origin/main` (`5e29188`)**, **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). All file paths, line numbers, i18n keys, and API contracts below reflect `origin/main` (`5e29188`) verbatim. Zero application source files were modified and zero runtime tests were claimed or executed.

---

## 1. Grounding & Locale Provisioning Status (`origin/main` `5e29188`)

| Locale | ISO Code | `origin/main` Status | Native QA Status | Voice & Register Standard |
|---|---|---|---|---|
| **English** | `en` | Shipped baseline (`src/i18n/en.ts:249-276, 336, 357`) + new Rule 14 additions | `BASELINE_EXISTING` (new keys `PENDING_COPY_REVIEW`) | Plain English, concise mobile CTAs, zero wallet terminology |
| **Telugu** | `te` | Shipped baseline (`src/i18n/te.ts:250-276, 337, 358`) + new Rule 14 additions | `BASELINE_EXISTING` (new keys `PENDING_NATIVE_QA`) | Formal respectful (`మీరు` / `మీ`), natural hospitality/DBT terms |
| **Hindi** | `hi` | Shipped baseline (`src/i18n/hi.ts:250-276, 337, 359`) + new Rule 14 additions | `BASELINE_EXISTING` (new keys `PENDING_NATIVE_QA`) | Formal respectful (`आप` / `आपका`), plain Hindi sans legal jargon |
| **Tamil** | `ta` | **Not yet present** in `src/i18n/`, `panIndiaFormat.ts:12`, or PG16 `user_locale_preferences` (`server/waveOApi.ts:1207`) | **`PENDING_NATIVE_QA`** | Formal respectful (`நீங்கள்` / `உங்கள்`), `375px`-safe CTA length |
| **Kannada** | `kn` | **Not yet present** in `src/i18n/`, `panIndiaFormat.ts:12`, or PG16 `user_locale_preferences` (`server/waveOApi.ts:1207`) | **`PENDING_NATIVE_QA`** | Formal respectful (`ನೀವು` / `ನಿಮ್ಮ`), `375px`-safe CTA length |

**Verified Backend Contracts Grounding This Copy:**
- **Consent Ledger (`L1`)**: `GET / POST /api/v1/pilot-ops/dpdp-consents` (`src/components/DpdpConsentPanel.tsx:41-45`, `src/domain/pilotOpsClient.ts:306-336`) recording `WHATSAPP_ALERTS`, `QR_ATTENDANCE`, `PAYOUT_PROCESSING`, `ALL_OPTIONAL_PURPOSES`, and `DATA_EXPORT` (`dpdp-r3-v1`).
- **Rule 14 Requests, Export & Erasure Dry-Run (`L2`)**: `GET / POST /api/v1/governance/dpdp-requests` (`server/waveFApi.ts:514-627`), `GET /api/wave-s/dpdp/requests/:id/export-bundle` (`server/waveSApi.ts:1061-1150`), `POST /api/wave-s/dpdp/requests/:id/erasure-dry-run` (`server/waveSApi.ts:1153-1218`; verdicts `LEGAL_HOLD_ACTIVE`, `STATUTORY_RETENTION_ACTIVE`, `ELIGIBLE_FOR_REVIEW`), and terminal decision `POST /api/v1/safety/dpdp/requests/:id/decide` (`server/safetySosApi.ts:2520-2640`; Maker != Checker + 5-min MFA step-up + `409 LEGAL_HOLD_ACTIVE` / `409 STATUTORY_RETENTION_ACTIVE`).
- **Permanent ₹0 Worker Fee & Direct Bank DBT**: `src/i18n/panIndiaFormat.ts:14-16, 85-93` (`ZERO_WORKER_FEE_PAISE = 0n`, `assertZeroWorkerFee`), `GET /api/wave-s/worker/payout-tracker` (`server/waveSApi.ts:432-537`), and `GET /api/v1/portals/worker/earnings-summary` (`server/waveKApi.ts:899-936`, `walletBalanceSupported: false`).

---

## 2. DPDP Act 2023 Consent Notice (`dpdp.*` — Section 5 / Rule 3 Itemized Notice)

> **Placeholder Disclosure:** `dpdp.grievanceValue` keeps the repository's existing placeholder `grievance-placeholder@atithiops.example` (`src/i18n/en.ts:258`) marked **`PENDING_PROVISION`** until the live DPO mailbox is provisioned.

| Key | Existing / New | Language | Copy Text | QA Status |
|---|---|---|---|---|
| `dpdp.title` | Existing | `en` | DPDP Rule 3 Privacy Notice & Consent | `BASELINE_EXISTING` |
| `dpdp.title` | Existing | `te` | DPDP రూల్ 3 గోప్యతా నోటీసు & సమ్మతి | `BASELINE_EXISTING` |
| `dpdp.title` | Existing | `hi` | DPDP नियम 3 गोपनीयता सूचना और सहमति | `BASELINE_EXISTING` |
| `dpdp.title` | Additive | `ta` | DPDP விதி 3 தனியுரிமை அறிவிப்பு & ஒப்புதல் | `PENDING_NATIVE_QA` |
| `dpdp.title` | Additive | `kn` | DPDP ನಿಯಮ 3 ಗೌಪ್ಯತಾ ಸೂಚನೆ ಮತ್ತು ಸಮ್ಮತಿ | `PENDING_NATIVE_QA` |
| `dpdp.subtitle` | Existing | `en` | Plain-language data notice and optional permissions before shift onboarding. | `BASELINE_EXISTING` |
| `dpdp.subtitle` | Existing | `te` | షిఫ్ట్ ఆన్‌బోర్డింగ్‌కు ముందు సరళమైన భాషలో డేటా నోటీసు మరియు ఐచ్ఛిక అనుమతులు. | `BASELINE_EXISTING` |
| `dpdp.subtitle` | Existing | `hi` | शिफ्ट ऑनबोर्डिंग से पहले सरल भाषा में डेटा सूचना और वैकल्पिक अनुमतियाँ। | `BASELINE_EXISTING` |
| `dpdp.subtitle` | Additive | `ta` | பணி சேர்க்கைக்கு முன் எளிய தமிழில் தரவு அறிவிப்பு மற்றும் விருப்ப அனுமதிகள். | `PENDING_NATIVE_QA` |
| `dpdp.subtitle` | Additive | `kn` | ಶಿಫ್ಟ್ ಸೇರ್ಪಡೆಗೆ ಮುನ್ನ ಸರಳ ಭಾಷೆಯಲ್ಲಿ ಡೇಟಾ ಸೂಚನೆ ಮತ್ತು ಐಚ್ಛಿಕ ಅನುಮತಿಗಳು. | `PENDING_NATIVE_QA` |
| `dpdp.purposeValue` | Existing | `en` | Shift coordination, single-use gate attendance, and Direct Bank DBT reconciliation (masked last-4 IDs only). | `PROPOSED_CLARIFICATION` |
| `dpdp.purposeValue` | Existing | `te` | షిఫ్ట్ సమన్వయం, సింగిల్-యూజ్ గేట్ హాజరు మరియు నేరుగా బ్యాంక్ DBT చెల్లింపు లెక్కింపు (చివరి 4 అక్షరాలు మాత్రమే). | `PENDING_NATIVE_QA` |
| `dpdp.purposeValue` | Existing | `hi` | शिफ्ट समन्वय, एकल-उपयोग गेट उपस्थिति और सीधे बैंक DBT मिलान (केवल अंतिम 4 अक्षर)। | `PENDING_NATIVE_QA` |
| `dpdp.purposeValue` | Additive | `ta` | பணி ஒருங்கிணைப்பு, ஒருமுறை QR நுழைவு வருகை மற்றும் நேரடி வங்கி DBT கணக்குச் சரிபார்ப்பு (கடைசி 4 எழுத்துகள் மட்டும்). | `PENDING_NATIVE_QA` |
| `dpdp.purposeValue` | Additive | `kn` | ಶಿಫ್ಟ್ ಸಮನ್ವಯ, ಏಕ-ಬಳಕೆ ಗೇಟ್ ಹಾಜರಾತಿ ಮತ್ತು ನೇರ ಬ್ಯಾಂಕ್ DBT ಲೆಕ್ಕಪರಿಶೋಧನೆ (ಕೊನೆಯ 4 ಅಕ್ಷರಗಳು ಮಾತ್ರ). | `PENDING_NATIVE_QA` |
| `dpdp.retentionValue` | Existing | `en` | Active shift engagement plus statutory tax/audit retention window; optional consents can be withdrawn anytime. | `PROPOSED_CLARIFICATION` |
| `dpdp.retentionValue` | Existing | `te` | క్రియాశీల షిఫ్ట్ కాలం మరియు చట్టబద్ధ పన్ను/ఆడిట్ నిల్వ కాలం; ఐచ్ఛిక అనుమతులను ఎప్పుడైనా ఉపసంహరించవచ్చు. | `PENDING_NATIVE_QA` |
| `dpdp.retentionValue` | Existing | `hi` | सक्रिय शिफ्ट अवधि और वैधानिक कर/ऑडिट संरक्षण अवधि; वैकल्पिक अनुमतियाँ कभी भी वापस ली जा सकती हैं। | `PENDING_NATIVE_QA` |
| `dpdp.retentionValue` | Additive | `ta` | பணி செயலில் உள்ள காலம் மற்றும் சட்டப்பூர்வ வரி/தணிக்கை காலம்; விருப்ப அனுமதிகளை எப்போது வேண்டுமானாலும் திரும்பப் பெறலாம். | `PENDING_NATIVE_QA` |
| `dpdp.retentionValue` | Additive | `kn` | ಸಕ್ರಿಯ ಶಿಫ್ಟ್ ಅವಧಿ ಮತ್ತು ಕಾನೂನುಬದ್ಧ ತೆರಿಗೆ/ಆಡಿಟ್ ಅವಧಿ; ಐಚ್ಛಿಕ ಅನುಮತಿಗಳನ್ನು ಯಾವಾಗ ಬೇಕಾದರೂ ಹಿಂಪಡೆಯಬಹುದು. | `PENDING_NATIVE_QA` |
| `dpdp.grievanceValue` | Existing | `en` | grievance-placeholder@atithiops.example (PENDING_PROVISION — live DPO address & Board contact before launch) | `BASELINE_EXISTING` |
| `dpdp.grievanceValue` | Existing | `te` | grievance-placeholder@atithiops.example (PENDING_PROVISION — లైవ్ DPO చిరునామా లాంచ్ ముందు చేర్చబడుతుంది) | `PENDING_NATIVE_QA` |
| `dpdp.grievanceValue` | Existing | `hi` | grievance-placeholder@atithiops.example (PENDING_PROVISION — लाइव DPO पता लॉन्च से पहले जुड़ेगा) | `PENDING_NATIVE_QA` |
| `dpdp.grievanceValue` | Additive | `ta` | grievance-placeholder@atithiops.example (PENDING_PROVISION — வெளியீட்டிற்கு முன் நேரடி DPO முகவரி) | `PENDING_NATIVE_QA` |
| `dpdp.grievanceValue` | Additive | `kn` | grievance-placeholder@atithiops.example (PENDING_PROVISION — ಬಿಡುಗಡೆಗೆ ಮುನ್ನ ನೇರ DPO ವಿಳಾಸ) | `PENDING_NATIVE_QA` |
| `dpdp.toggleWhatsappTitle` | Existing | `en` | Shift WhatsApp Alerts | `BASELINE_EXISTING` |
| `dpdp.toggleWhatsappTitle` | Existing | `te` | షిఫ్ట్ WhatsApp అలర్ట్‌లు | `BASELINE_EXISTING` |
| `dpdp.toggleWhatsappTitle` | Existing | `hi` | शिफ्ट WhatsApp अलर्ट | `BASELINE_EXISTING` |
| `dpdp.toggleWhatsappTitle` | Additive | `ta` | ஷிப்ட் WhatsApp அறிவிப்புகள் | `PENDING_NATIVE_QA` |
| `dpdp.toggleWhatsappTitle` | Additive | `kn` | ಶಿಫ್ಟ್ WhatsApp ಎಚ್ಚರಿಕೆಗಳು | `PENDING_NATIVE_QA` |
| `dpdp.toggleQrTitle` | Existing | `en` | QR Gate Attendance | `BASELINE_EXISTING` |
| `dpdp.toggleQrTitle` | Existing | `te` | QR గేట్ హాజరు | `BASELINE_EXISTING` |
| `dpdp.toggleQrTitle` | Existing | `hi` | QR गेट उपस्थिति | `BASELINE_EXISTING` |
| `dpdp.toggleQrTitle` | Additive | `ta` | QR நுழைவாயில் வருகைப் பதிவு | `PENDING_NATIVE_QA` |
| `dpdp.toggleQrTitle` | Additive | `kn` | QR ಗೇಟ್ ಹಾಜರಾತಿ | `PENDING_NATIVE_QA` |
| `dpdp.togglePayoutTitle` | Existing | `en` | Direct Bank DBT Payout Processing | `PROPOSED_CLARIFICATION` |
| `dpdp.togglePayoutTitle` | Existing | `te` | నేరుగా బ్యాంక్ DBT చెల్లింపు ప్రాసెసింగ్ | `PENDING_NATIVE_QA` |
| `dpdp.togglePayoutTitle` | Existing | `hi` | सीधा बैंक DBT भुगतान प्रोसेसिंग | `PENDING_NATIVE_QA` |
| `dpdp.togglePayoutTitle` | Additive | `ta` | நேரடி வங்கி DBT ஊதியச் செயலாக்கம் | `PENDING_NATIVE_QA` |
| `dpdp.togglePayoutTitle` | Additive | `kn` | ನೇರ ಬ್ಯಾಂಕ್ DBT ಪಾವತಿ ಪ್ರಕ್ರಿಯೆ | `PENDING_NATIVE_QA` |
| `dpdp.saveBtn` | Existing | `en` | Save Consent Choices | `PROPOSED_CLARIFICATION` |
| `dpdp.saveBtn` | Existing | `te` | సమ్మతి ఎంపికలు సేవ్ చేయండి | `PENDING_NATIVE_QA` |
| `dpdp.saveBtn` | Existing | `hi` | सहमति विकल्प सहेजें | `PENDING_NATIVE_QA` |
| `dpdp.saveBtn` | Additive | `ta` | ஒப்புதல் தேர்வுகளைச் சேமி | `PENDING_NATIVE_QA` |
| `dpdp.saveBtn` | Additive | `kn` | ಸಮ್ಮತಿ ಆಯ್ಕೆಗಳನ್ನು ಉಳಿಸಿ | `PENDING_NATIVE_QA` |
| `dpdp.withdrawBtn` | Existing | `en` | Withdraw Optional Consent | `PROPOSED_CLARIFICATION` |
| `dpdp.withdrawBtn` | Existing | `te` | ఐచ్ఛిక సమ్మతులు ఉపసంహరించు | `PENDING_NATIVE_QA` |
| `dpdp.withdrawBtn` | Existing | `hi` | वैकल्पिक सहमति वापस लें | `PENDING_NATIVE_QA` |
| `dpdp.withdrawBtn` | Additive | `ta` | விருப்ப ஒப்புதல்களைத் திரும்பப் பெறு | `PENDING_NATIVE_QA` |
| `dpdp.withdrawBtn` | Additive | `kn` | ಐಚ್ಛಿಕ ಸಮ್ಮತಿಗಳನ್ನು ಹಿಂಪಡೆಯಿರಿ | `PENDING_NATIVE_QA` |

---

## 3. DPDP Rule 14 Data-Access & Data-Erasure Request Copy (`dpdpReq.*`)

Grounded in `POST /api/v1/governance/dpdp-requests` (`server/waveFApi.ts:566`), `GET /api/wave-s/dpdp/requests/:id/export-bundle` (`server/waveSApi.ts:1061`), and `POST /api/wave-s/dpdp/requests/:id/erasure-dry-run` (`server/waveSApi.ts:1153`). Note: reason inputs reject raw Aadhaar, PAN, phone, and email (`400 NOTES_CONTAIN_PII`), and terminal erasure is checked via `Maker != Checker` + 5-minute MFA step-up.

| Key | Context | `en` | `te` | `hi` | `ta` (`PENDING_NATIVE_QA`) | `kn` (`PENDING_NATIVE_QA`) |
|---|---|---|---|---|---|---|
| `dpdpReq.title` | Screen H2 | Data Access & Erasure Requests | డేటా యాక్సెస్ & తొలగింపు అభ్యర్థనలు | डेटा एक्सेस और विलोपन अनुरोध | தரவு நகல் & நீக்கல் கோரிக்கைகள் | ಡೇಟಾ ಪ್ರತಿ ಮತ್ತು ಅಳಿಸುವಿಕೆ ವಿನಂತಿಗಳು |
| `dpdpReq.subtitle` | Screen subtitle | Request a scrubbed summary of your stored records or request personal data deletion under DPDP Rule 14. | DPDP రూల్ 14 కింద మీ రికార్డుల సారాంశం లేదా వ్యక్తిగత డేటా తొలగింపును అభ్యర్థించండి. | DPDP नियम 14 के अंतर्गत अपने डेटा का सारांश या व्यक्तिगत डेटा विलोपन का अनुरोध करें। | DPDP விதி 14-ன் கீழ் உங்கள் தரவுச் சுருக்கம் அல்லது தனிப்பட்ட தரவு நீக்கத்தைக் கோருங்கள். | DPDP ನಿಯಮ 14 ರ ಅಡಿಯಲ್ಲಿ ನಿಮ್ಮ ಡೇಟಾ ಸಾರಾಂಶ ಅಥವಾ ವೈಯಕ್ತಿಕ ಡೇಟಾ ಅಳಿಸುವಿಕೆಯನ್ನು ವಿನಂತಿಸಿ. |
| `dpdpReq.kindAccess` | `ACCESS` option | Request My Data Copy | నా డేటా కాపీని కోరండి | मेरे डेटा की कॉपी माँगें | எனது தரவு நகலைக் கோரு | ನನ್ನ ಡೇಟಾ ಪ್ರತಿಯನ್ನು ವಿನಂತಿಸಿ |
| `dpdpReq.kindErasure` | `ERASURE` option | Request Personal Data Erasure | వ్యక్తిగత డేటా తొలగింపు కోరండి | व्यक्तिगत डेटा विलोपन माँगें | தனிப்பட்ட தரவு நீக்கத்தைக் கோரு | ವೈಯಕ್ತಿಕ ಡೇಟಾ ಅಳಿಸುವಿಕೆ ವಿನಂತಿಸಿ |
| `dpdpReq.noPiiReasonHint` | `reasonNote` helper (prevents `400 NOTES_CONTAIN_PII`) | Briefly describe your request. Never enter Aadhaar, PAN, phone numbers, or email addresses here. | మీ అభ్యర్థనను సంక్షిప్తంగా రాయండి. ఇక్కడ ఆధార్, PAN, ఫోన్ నంబర్లు లేదా ఇమెయిల్ రాయవద్దు. | अपना अनुरोध संक्षेप में लिखें। यहाँ आधार, PAN, फ़ोन नंबर या ईमेल न लिखें। | உங்கள் கோரிக்கையைச் சுருக்கமாக எழுதுங்கள். ஆதார், PAN, தொலைபேசி எண் அல்லது மின்னஞ்சலை இங்கு பதிவிடாதீர்கள். | ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ಸಂಕ್ಷಿಪ್ತವಾಗಿ ಬರೆಯಿರಿ. ಇಲ್ಲಿ ಆಧಾರ್, PAN, ಫೋನ್ ಸಂಖ್ಯೆ ಅಥವಾ ಇಮೇಲ್ ಬರೆಯಬೇಡಿ. |
| `dpdpReq.verdictEligible` | `ELIGIBLE_FOR_REVIEW` dry-run | Eligible for manual compliance review · No active legal hold | చట్టపరమైన నిలుపుదల లేదు · మాన్యువల్ సమీక్షకు అర్హం | कोई कानूनी रोक नहीं · मैन्युअल समीक्षा के लिए पात्र | சட்டத் தடை இல்லை · நேரடி ஆய்வுக்குத் தகுதியானது | ಯಾವುದೇ ಕಾನೂನು ತಡೆ ಇಲ್ಲ · ಪರಿಶೀಲನೆಗೆ ಅರ್ಹವಾಗಿದೆ |
| `dpdpReq.verdictLegalHold` | `LEGAL_HOLD_ACTIVE` (`409`) | Erasure blocked — an active legal or dispute hold applies to your records. | తొలగింపు నిలిపివేయబడింది — క్రియాశీల న్యాయ లేదా వివాద హోల్డ్ అమలులో ఉంది. | विलोपन अवरुद्ध — आपके रिकॉर्ड पर सक्रिय कानूनी या विवाद रोक लागू है। | நீக்கம் தடுக்கப்பட்டது — உங்கள் பதிவுகளில் சட்ட அல்லது தகராறு நிறுத்தம் உள்ளது. | ಅಳಿಸುವಿಕೆ ತಡೆಹಿಡಿಯಲಾಗಿದೆ — ನಿಮ್ಮ ದಾಖಲೆಗಳ ಮೇಲೆ ಕಾನೂನು ಅಥವಾ ವಿವಾದ ತಡೆ ಇದೆ. |
| `dpdpReq.verdictStatutory` | `STATUTORY_RETENTION_ACTIVE` (`409`) | Erasure deferred until {date} under statutory tax and GST/audit retention rules. | పన్ను మరియు GST ఆడిట్ నిబంధనల ప్రకారం {date} వరకు డేటా తప్పనిసరిగా నిల్వ చేయబడుతుంది. | वैधानिक कर और GST ऑडिट नियमों के तहत आपका डेटा {date} तक सुरक्षित रखा जाएगा। | வரி மற்றும் GST தணிக்கை விதிகளின்படி {date} வரை தரவு கட்டாயம் பாதுகாக்கப்படும். | ತೆರಿಗೆ ಮತ್ತು GST ಆಡಿಟ್ ನಿಯಮಗಳ ಅಡಿಯಲ್ಲಿ {date} ರವರೆಗೆ ಡೇಟಾವನ್ನು ಕಡ್ಡಾಯವಾಗಿ ಉಳಿಸಿಕೊಳ್ಳಲಾಗುತ್ತದೆ. |
| `dpdpReq.manualAuditNote` | `automatedErasureEnabled: false` | Automated deletion is disabled — final approval requires dual-officer verification. | ఆటోమేటిక్ తొలగింపు ఆపివేయబడింది — తుది ఆమోదానికి ఇద్దరు అధికారుల ధృవీకరణ అవసరం. | स्वचालित विलोपन बंद है — अंतिम स्वीकृति के लिए दो-अधिकारी सत्यापन आवश्यक है। | தானியங்கி நீக்கம் முடக்கப்பட்டுள்ளது — இறுதி ஒப்புதலுக்கு இரு அலுவலர் சரிபார்ப்பு தேவை. | ಸ್ವಯಂಚಾಲಿತ ಅಳಿಸುವಿಕೆ ನಿಷ್ಕ್ರಿಯವಾಗಿದೆ — ಅಂತಿಮ ಅನುಮೋದನೆಗೆ ಇಬ್ಬರು ಅಧಿಕಾರಿಗಳ ಪರಿಶೀಲನೆ ಅಗತ್ಯವಿದೆ. |

---

## 4. Worker ₹0 Fee & Direct Bank DBT Rights Summary (`workerRights.*`)

Enforces the permanent `₹0` worker-fee invariant (`ZERO_WORKER_FEE_PAISE = 0n` in `src/i18n/panIndiaFormat.ts:14`), Direct Bank DBT payout clarity (`worker_payout_trackers` / `walletBalanceSupported: false`), zero shift-dispute deductions (`worker_fee_deduction_paise === 0`), and masked communication / emergency 112 escalation.

| Key | Right Summary | `en` | `te` | `hi` | `ta` (`PENDING_NATIVE_QA`) | `kn` (`PENDING_NATIVE_QA`) |
|---|---|---|---|---|---|---|
| `workerRights.title` | Section Heading | Your ₹0 Fee & Shift Rights | మీ ₹0 రుసుము & షిఫ్ట్ హక్కులు | आपके ₹0 शुल्क और शिफ्ट अधिकार | உங்கள் ₹0 கட்டண & பணி உரிமைகள் | ನಿಮ್ಮ ₹0 ಶುಲ್ಕ ಮತ್ತು ಶಿಫ್ಟ್ ಹಕ್ಕುಗಳು |
| `workerRights.zeroFee` | Permanent ₹0 Platform Fee (`assertZeroWorkerFee(0n)`) | **₹0 worker fee forever.** You never pay any registration, joining, or commission deduction from your shift pay. | **వర్కర్ ఫీజు ఎప్పటికీ ₹0.** రిజిస్ట్రేషన్, జాయినింగ్ లేదా షిఫ్ట్ వేతనం నుండి ఎలాంటి కమీషన్ కట్ చేయబడదు. | **श्रमिक शुल्क हमेशा ₹0।** पंजीकरण, जॉइनिंग या शिफ्ट वेतन से कभी कोई कमीशन नहीं काटा जाता। | **பணியாளர் கட்டணம் என்றும் ₹0.** பதிவு, சேர்க்கை அல்லது ஷிப்ட் ஊதியத்தில் இருந்து எந்தக் கழிப்பும் கிடையாது. | **ಕಾರ್ಮಿಕ ಶುಲ್ಕ ಶಾಶ್ವತವಾಗಿ ₹0.** ನೋಂದಣಿ, ಸೇರ್ಪಡೆ ಅಥವಾ ಶಿಫ್ಟ್ ವೇತನದಿಂದ ಯಾವುದೇ ಕಮಿಷನ್ ಕಡಿತವಿಲ್ಲ. |
| `workerRights.directDbt` | No Wallet · Direct Bank DBT (`walletBalanceSupported: false`) | **Direct Bank DBT — no wallet.** Verified shift wages settle directly to your masked bank account or UPI, never held in a platform balance. | **వాలెట్ లేదు — నేరుగా బ్యాంక్ DBT.** ధృవీకరించిన షిఫ్ట్ వేతనం ప్లాట్‌ఫారమ్ బ్యాలెన్స్‌లో ఆగకుండా నేరుగా మీ బ్యాంక్ ఖాతా లేదా UPI కి చేరుతుంది. | **कोई वॉलेट नहीं — सीधा बैंक DBT।** सत्यापित शिफ्ट वेतन प्लेटफॉर्म बैलेंस में रोके बिना सीधे आपके बैंक खाते या UPI में आता है। | **வாலெட் இல்லை — நேரடி வங்கி DBT.** சரிபார்க்கப்பட்ட ஊதியம் தளத்தில் தேங்காமல் நேரடியாக உங்கள் வங்கி அல்லது UPI-க்கு வரும். | **ವಾಲೆಟ್ ಇಲ್ಲ — ನೇರ ಬ್ಯಾಂಕ್ DBT.** ಪರಿಶೀಲಿತ ಶಿಫ್ಟ್ ವೇತನವು ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ಬ್ಯಾಲೆನ್ಸ್‌ನಲ್ಲಿ ನಿಲ್ಲದೆ ನೇರವಾಗಿ ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆ ಅಥವಾ UPI ಗೆ ಬರುತ್ತದೆ. |
| `workerRights.noDisputeCut` | Protected in 55/45 Disputes (`workerFeeDeductionPaise: 0`) | **Protected wages during disputes.** Billing disagreements between hotels and agencies never deduct money from verified worker attendance. | **వివాదాలలో మీ వేతనం సురక్షితం.** హోటల్ మరియు ఏజెన్సీ మధ్య బిల్లింగ్ వివాదాలు ధృవీకరించిన మీ హాజరు వేతనాన్ని తగ్గించవు. | **विवादों में आपका वेतन सुरक्षित।** होटल और एजेंसी के बिलिंग विवाद में आपके सत्यापित कार्य वेतन से कोई कटौती नहीं होती। | **தகராறுகளில் ஊதியப் பாதுகாப்பு.** ஹோட்டல்-முகமைக் கணக்குத் தகராறில் சரிபார்க்கப்பட்ட பணியாளர் ஊதியம் கழிக்கப்படாது. | **ವಿವಾದಗಳಲ್ಲಿ ವೇತನ ಸುರಕ್ಷಿತ.** ಹೋಟೆಲ್ ಮತ್ತು ಏಜೆನ್ಸಿ ನಡುವಿನ ವಿವಾದಗಳಲ್ಲಿ ಪರಿಶೀಲಿತ ಕಾರ್ಮಿಕರ ವೇತನ ಕಡಿತವಾಗುವುದಿಲ್ಲ. |
| `workerRights.privacyMask` | Masked IDs & Relay Chat | **Masked IDs only.** Share only the last 4 digits for KYC checks; shift chats automatically hide personal phone numbers. | **మాస్క్డ్ IDలు మాత్రమే.** KYC కోసం చివరి 4 అక్షరాలు మాత్రమే ఇవ్వండి; షిఫ్ట్ చాట్‌లు వ్యక్తిగత ఫోన్ నంబర్లను దాచుతాయి. | **केवल मास्क्ड ID।** KYC के लिए केवल अंतिम 4 अक्षर दें; शिफ्ट चैट व्यक्तिगत फ़ोन नंबर स्वतः छिपाती है। | **மறைக்கப்பட்ட அடையாள எண் மட்டும்.** KYC-க்கு கடைசி 4 எழுத்துகளை மட்டும் கொடுங்கள்; பணி உரையாடல் தனிப்பட்ட எண்ணை மறைக்கும். | **ಮರೆಮಾಡಿದ ID ಮಾತ್ರ.** KYC ಗಾಗಿ ಕೊನೆಯ 4 ಅಕ್ಷರಗಳನ್ನು ಮಾತ್ರ ನೀಡಿ; ಶಿಫ್ಟ್ ಚಾಟ್ ವೈಯಕ್ತಿಕ ಫೋನ್ ಸಂಖ್ಯೆಯನ್ನು ಮರೆಮಾಡುತ್ತದೆ. |
| `workerRights.safety112` | SOS & POSH Safety Escalation | **Right to report safely.** Use Shift Grievance or Emergency SOS for safety or pay delays; call **112** immediately in any physical emergency. | **సురక్షితంగా ఫిర్యాదు చేసే హక్కు.** భద్రత లేదా చెల్లింపు ఆలస్యం కోసం గ్రీవెన్స్ లేదా SOS వాడండి; అత్యవసరంలో **112** కు కాల్ చేయండి. | **सुरक्षित शिकायत का अधिकार।** सुरक्षा या भुगतान देरी पर शिकायत या SOS का उपयोग करें; आपात स्थिति में तुरंत **112** पर कॉल करें। | **பாதுகாப்பாகப் புகாரளிக்க உரிமை.** பாதுகாப்பு அல்லது ஊதியத் தாமதத்திற்குப் புகார்/SOS பயன்படுத்தவும்; அவசரத்தில் **112**-ஐ அழைக்கவும். | **ಸುರಕ್ಷಿತವಾಗಿ ದೂರು ನೀಡುವ ಹಕ್ಕು.** ಸುರಕ್ಷತೆ ಅಥವಾ ಪಾವತಿ ವಿಳಂಬಕ್ಕೆ ದೂರು ಅಥವಾ SOS ಬಳಸಿ; ತುರ್ತು ಪರಿಸ್ಥಿತಿಯಲ್ಲಿ **112** ಕ್ಕೆ ಕರೆ ಮಾಡಿ. |

---

## 5. Native Reviewer Sign-Off & `375px` Mobile Layout QA Gate

| Check Area | Target Locales | Risk Focus | Current Gate Status |
|---|---|---|---|
| **Polite Formal Voice** | `te`, `hi`, `ta`, `kn` | Avoid informal singular imperatives (`వాడు`/`तू`/`நீ`/`ನೀನು`); enforce respectful plural forms across all notices and error banners. | `te`/`hi`: `BASELINE_EXISTING` · `ta`/`kn`: **`PENDING_NATIVE_QA`** |
| **Zero Wallet & ₹0 Invariant** | `en`, `te`, `hi`, `ta`, `kn` | Verify zero mentions of "worker wallet" or commission fees in Tamil/Kannada; note existing `en.ts:101` B2B key (`Top up wallet`) applies to buyer credits only and should not appear on worker screens. | `ta`/`kn`: **`PENDING_NATIVE_QA`** |
| **Tamil & Kannada CTA Width (`375px`)** | `ta`, `kn` | Ensure buttons (`min-h-11`, `44px`) like `ஒப்புதல் தேர்வுகளைச் சேமி` and `ಸಮ್ಮತಿ ಆಯ್ಕೆಗಳನ್ನು ಉಳಿಸಿ` wrap cleanly without clipping or horizontal overflow at `375px`. | **`PENDING_NATIVE_QA`** |
| **Line-Height & Script Rendering** | `te`, `hi`, `ta`, `kn` | Require `leading-relaxed` (`1.625`) on notices and descriptions so Telugu *ottulu*, Devanagari *matras*, Tamil *uyirmei*, and Kannada *ottakshara* never clip vertically. | **`PENDING_NATIVE_QA`** |
| **Backend & Type Activation Prereq** | `ta`, `kn` | `origin/main` (`5e29188`) requires adding `'ta' | 'kn'` to `src/i18n/panIndiaFormat.ts:12`, creating `src/i18n/ta.ts` & `kn.ts`, and widening `user_locale_preferences` CHECK (`server/waveOApi.ts:1207`). | `BACKEND_SCHEMA_PENDING` |
