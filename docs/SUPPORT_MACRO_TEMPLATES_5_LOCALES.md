# `docs/SUPPORT_MACRO_TEMPLATES_5_LOCALES.md` — Vizag Pilot Support Macros (5 Scenarios · `en` / `te` / `hi`)

> **LOCALIZATION & SAFETY STATUS**
> - **English (`en`)**: Verified operational baseline matching AtithiOps V4 rules.
> - **Telugu (`te`) & Hindi (`hi`)**: Starter lines marked **`PENDING_NATIVE_QA`** — require native speaker & TRAI DLT review before production SMS/WhatsApp template locking.
> - **Agent Zero-PII Rule**: **NEVER** ask for or paste raw 12-digit Aadhaar, PAN, OTPs, full bank account numbers, or passwords into support replies. Quote only `{{SHIFT_ID}}`, `{{CASE_REF}}`, or masked refs (`{{BANK_MASKED}}`, e.g., `XXXX1234`).

---

## Scenario 1: `₹0` Fee / Direct Bank DBT Confirmation

**When to Use:** Worker or agency asks whether any platform/withdrawal fee is deducted, asks how to withdraw from an "app wallet," or asks to confirm payout status.  
**Agent Guardrail:** Never promise a fixed bank clearing minute unless a settled UTR (`{{UTR_REF}}`) is visible in the ledger; always reiterate `₹0` worker fee and zero wallet.

- **`en` (English):**
  > Hi {{NAME}}, thank you for reaching out. On AtithiOps, your worker fee is **₹0 forever**—we never charge a platform or withdrawal fee, and there is no app wallet. Your approved shift payout of **₹{{AMOUNT_INR}}** (Shift `{{SHIFT_ID}}`) is routed via **Direct Bank DBT** to your verified account ending in `{{BANK_MASKED}}` (Status: `{{PAYOUT_STATUS}}`, UTR: `{{UTR_OR_PENDING}}`). Reply here with Shift `{{SHIFT_ID}}` if you do not see it within 1 banking day.
- **`te` (Telugu — `PENDING_NATIVE_QA`):**
  > నమస్కారం {{NAME}} గారు, అతిథిఆప్స్ (AtithiOps) లో **వర్కర్ ఫీజు ఎప్పటికీ ₹0 — ఎటువంటి కోతలు లేదా యాప్ వాలెట్ ఉండవు.** మీ షిఫ్ట్ (`{{SHIFT_ID}}`) మొత్తం **₹{{AMOUNT_INR}}** నేరుగా **డైరెక్ట్ బ్యాంక్ DBT** ద్వారా `{{BANK_MASKED}}` ఖాతాకు పంపబడింది (స్థితి: `{{PAYOUT_STATUS}}`, UTR: `{{UTR_OR_PENDING}}`). 1 బ్యాంకింగ్ రోజులో జమ కాకపోతే దయచేసి `{{SHIFT_ID}}` తో మాకు తెలపండి.
- **`hi` (Hindi — `PENDING_NATIVE_QA`):**
  > नमस्ते {{NAME}} जी, AtithiOps पर **वर्कर फीस हमेशा ₹0 है — कोई ऐप वॉलेट नहीं है और कोई कटौती नहीं की जाती।** आपकी शिफ्ट (`{{SHIFT_ID}}`) का भुगतान **₹{{AMOUNT_INR}}** सीधे **Direct Bank DBT** के ज़रिए आपके `{{BANK_MASKED}}` खाते में भेजा जा रहा है (स्थिति: `{{PAYOUT_STATUS}}`, UTR: `{{UTR_OR_PENDING}}`)। यदि 1 बैंकिंग दिन में राशि न दिखे तो कृपया `{{SHIFT_ID}}` साझा करें।

---

## Scenario 2: Offline QR `FAILED_EXPIRED`

**When to Use:** Worker scanned a gate QR in a low-network basement/banquet hall, and the offline queue item synced after the 15-minute token window expired (`FAILED_EXPIRED`).  
**Agent Guardrail:** Reassure the worker first that their shift attendance can still be verified; never blame the worker; direct them to scan a fresh gate QR or use Supervisor Sign-Off / Attendance Exception flow.

- **`en` (English):**
  > Hi {{NAME}}, don't worry—your offline clock-in QR for Shift `{{SHIFT_ID}}` showed `FAILED_EXPIRED` only because the 15-minute offline security window elapsed before mobile internet reconnected. Your shift record is **not** lost. Please ask your Hotel Gate Lead or Supervisor at the venue to display a fresh gate QR (or complete the Supervisor Sign-Off pad) so we can lock your attendance for full payout.
- **`te` (Telugu — `PENDING_NATIVE_QA`):**
  > నమస్కారం {{NAME}} గారు, కంగారు పడకండి — మొబైల్ నెట్‌వర్క్ ఆలస్యంగా రావడం వల్ల షిఫ్ట్ `{{SHIFT_ID}}` ఆఫ్‌లైన్ QR 15 నిమిషాల గడువు దాటి `FAILED_EXPIRED` అని చూపించింది. మీ హాజరు **రద్దు కాలేదు.** దయచేసి హోటల్ గేట్ లీడ్ లేదా సూపర్‌వైజర్ వద్ద కొత్త QR స్కాన్ చేయండి (లేదా సూపర్‌వైజర్ సైన్-ఆఫ్ పూర్తి చేయండి).
- **`hi` (Hindi — `PENDING_NATIVE_QA`):**
  > नमस्ते {{NAME}} जी, घबराएं नहीं — नेटवर्क देर से आने के कारण शिफ्ट `{{SHIFT_ID}}` का ऑफलाइन QR 15 मिनट की सुरक्षा समय-सीमा पार कर गया और `FAILED_EXPIRED` दिखा। आपकी हाज़िरी **रद्द नहीं हुई है।** कृपया वेन्यू पर होटल गेट लीड या सुपरवाइज़र से नया QR स्कैन करें (या सुपरवाइज़र साइन-ऑफ़ पूरा कराएं)।

---

## Scenario 3: `112` SOS Acknowledgement

**When to Use:** Worker or site coordinator triggers an SOS alert or reports an active safety threat/injury/harassment incident.  
**Agent Guardrail:** **ALWAYS prioritize `112` first.** Never imply that AtithiOps software automatically dispatches police or ambulance services. Confirm human ops escalation with `{{CASE_REF}}`.

- **`en` (English):**
  > **Urgent Safety Notice ({{CASE_REF}}):** If you are in immediate danger or need police/medical help right now, **please call `112` directly immediately.** We have received your safety alert (`{{CASE_REF}}`) at AtithiOps Ops, and our on-duty human safety coordinator is reviewing and reaching out to your venue contact right away. Reply "SAFE" when you are out of harm's way, or tell us if you need us to contact your emergency contact.
- **`te` (Telugu — `PENDING_NATIVE_QA`):**
  > **అత్యవసర భద్రతా సమాచారం ({{CASE_REF}}):** మీరు తక్షణ ప్రమాదంలో ఉంటే లేదా పోలీసు/వైద్య సహాయం అవసరమైతే, **వెంటనే నేరుగా `112` కు కాల్ చేయండి.** మీ SOS హెచ్చరిక (`{{CASE_REF}}`) మా సేఫ్టీ టీమ్‌కు అందింది మరియు మా ప్రతినిధి వెంటనే హోటల్ కోఆర్డినేటర్‌ను సంప్రదిస్తున్నారు. మీరు సురక్షితంగా ఉన్నప్పుడు దయచేసి తెలియజేయండి.
- **`hi` (Hindi — `PENDING_NATIVE_QA`):**
  > **तत्काल सुरक्षा सूचना ({{CASE_REF}}):** यदि आप अभी किसी तात्कालिक खतरे में हैं या पुलिस/चिकित्सा सहायता चाहिए, तो **कृपया तुरंत सीधे `112` पर कॉल करें।** आपका SOS अलर्ट (`{{CASE_REF}}`) हमारी सेफ्टी टीम को मिल गया है और ऑन-ड्यूटी अधिकारी तुरंत संपर्क कर रहे हैं। सुरक्षित होने पर कृपया हमें बताएं।

---

## Scenario 4: `Maker != Checker` Pending Approval

**When to Use:** Agency manager, hotel buyer, or ops user asks why a submitted payout batch, credit note, overtime adjustment, or compliance/settings change shows `PENDING_APPROVAL` and cannot be approved by the person who submitted it.  
**Agent Guardrail:** Explain clearly that dual-control (`Maker != Checker`) is a hard security lock protecting workers and funds—never suggest sharing logins or bypassing approval.

- **`en` (English):**
  > Hi {{NAME}}, request `{{PROPOSAL_REF}}` is currently waiting for a second independent reviewer (`Maker != Checker`). For financial and compliance safety, the person who submits a change cannot approve their own request—a different authorized checker with MFA verification must review and sign off. Your details are saved safely; we have notified the checker queue (`SLA: {{SLA_WINDOW}}`).
- **`te` (Telugu — `PENDING_NATIVE_QA`):**
  > నమస్కారం {{NAME}} గారు, మీ అభ్యర్థన (`{{PROPOSAL_REF}}`) రెండవ స్వతంత్ర అధికారి ఆమోదం (`Maker != Checker`) కోసం వేచి ఉంది. ఆర్థిక భద్రత కోసం, అభ్యర్థన పంపినవారే స్వయంగా ఆమోదించలేరు — వేరే అధికారి MFA ద్వారా నిర్ధారించాలి. మీ వివరాలు సురక్షితంగా ఉన్నాయి మరియు చెకర్ బృందానికి సమాచారం పంపబడింది.
- **`hi` (Hindi — `PENDING_NATIVE_QA`):**
  > नमस्ते {{NAME}} जी, आपका अनुरोध (`{{PROPOSAL_REF}}`) दूसरे स्वतंत्र अधिकारी की मंज़ूरी (`Maker != Checker`) के लिए लंबित है। वित्तीय सुरक्षा के लिए, अनुरोध भेजने वाला व्यक्ति स्वयं उसे स्वीकृत नहीं कर सकता — किसी अन्य अधिकृत चेकर द्वारा MFA सत्यापन आवश्यक है। आपका डेटा सुरक्षित है और चेकर टीम को सूचित कर दिया गया है।

---

## Scenario 5: DPDP Data-Copy Request

**When to Use:** Worker, agency staff, or buyer user requests a copy of their personal data (or asks how their data is stored/protected) under the Digital Personal Data Protection (DPDP) Act 2023.  
**Agent Guardrail:** Confirm request tracking ID `{{DPDP_REQ_ID}}`; clarify that Aadhaar/raw bank numbers are **never** stored in cleartext (`masked/hashed attestation only`); remind worker of `₹0` fee and non-retaliation guarantee.

- **`en` (English):**
  > Hi {{NAME}}, we have logged your DPDP 2023 personal data-copy request under reference **`{{DPDP_REQ_ID}}`**. There is **₹0 fee** for this request, and your shift access is unaffected. For your security, AtithiOps never stores raw Aadhaar or full bank numbers—your verified export packet will contain your profile summary, shift/attendance history, consent log, and masked references within **`{{DPDP_SLA_DAYS}}` days** via your verified account channel.
- **`te` (Telugu — `PENDING_NATIVE_QA`):**
  > నమస్కారం {{NAME}} గారు, మీ DPDP 2023 వ్యక్తిగత డేటా కాపీ అభ్యర్థన **`{{DPDP_REQ_ID}}`** గా నమోదు చేయబడింది. దీనికి **₹0 ఫీజు** మరియు మీ షిఫ్ట్ అవకాశాలపై ఎటువంటి ప్రభావం ఉండదు. భద్రత కోసం మేము పూర్తి ఆధార్ లేదా బ్యాంక్ నంబర్లను సేవ్ చేయము — మీ ధృవీకరించిన డేటా సారాంశం **`{{DPDP_SLA_DAYS}}` రోజుల్లో** పంపబడుతుంది.
- **`hi` (Hindi — `PENDING_NATIVE_QA`):**
  > नमस्ते {{NAME}} जी, आपका DPDP 2023 व्यक्तिगत डेटा कॉपी अनुरोध **`{{DPDP_REQ_ID}}`** के रूप में दर्ज हो गया है। इसके लिए **₹0 शुल्क** है और आपकी शिफ्ट या काम पर कोई असर नहीं पड़ेगा। सुरक्षा के लिए हम पूरा आधार या बैंक नंबर सेव नहीं करते — आपका सत्यापित डेटा पैकेट **`{{DPDP_SLA_DAYS}}` दिनों** में भेज दिया जाएगा।

---

## Localization & Readiness Sign-Off Table

| Locale | Scope | Verification Status | Sign-Off Gate Before Prod Lock |
|---|---|---|---|
| **`en` (English)** | All 5 Vizag pilot support macros | **`BASELINE_READY`** | Ops Lead approval |
| **`te` (Telugu)** | All 5 Vizag pilot support macros | **`PENDING_NATIVE_QA`** | Native Coastal-Andhra/Vizag speaker review + tone/terminology check |
| **`hi` (Hindi)** | All 5 Vizag pilot support macros | **`PENDING_NATIVE_QA`** | Native Hindi hospitality-ops speaker review + terminology check |
