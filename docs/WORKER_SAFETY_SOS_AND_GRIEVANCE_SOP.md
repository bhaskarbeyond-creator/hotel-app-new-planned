# AtithiOps V4 — Worker `Safety & SOS`, Appeals & Grievance SOP

> **Target Baseline:** AtithiOps V4 (`HEAD = 75a6d31`) — End-to-End Operational SOP for **`Safety & SOS`**
> **Primary Life-Safety Rule:** In any injury, medical distress, harassment, fire, or physical threat, **dial [`112`](tel:112) (`tel:112`) immediately before using any app workflow**.
> **Worker Rights Guarantee:** **`₹0` worker fee forever · Direct Bank DBT only (zero wallet) · Strict zero-retaliation protection**.

---

## 1. Immediate `tel:112` Boundary, Coarse Zone SOS & Zero MFA Delay

| Step | Actor | API / Control | Mandatory Rule & Privacy Boundary |
| :---: | --- | --- | --- |
| **1. Dial `112` First** | `WORKER` / Witness | **`tel:112`** (`SAFETY_EMERGENCY_PHONE_HREF`) | Call `112` for police, ambulance, or fire immediately; move to a lit hotel exit or security desk with a colleague. |
| **2. Log Coarse SOS** | `WORKER` / On-Site Staff | **`POST /api/v1/safety/sos`** | Select **coarse banquet hall / gate zone only**. **Never enter exact GPS coordinates (`exactGpsExposed: false`) or personal phone numbers**. |
| **3. Honest Pending Copy** | System UI | `"SOS recorded — responder acknowledgement pending"` | UI must never display fake `"Help dispatched"` confirmation before responder action. |
| **4. Immediate SOS Ack** | Coordinator / `ADMIN` Responder | **`POST /api/v1/safety/sos/:id/ack`** | Executes **immediately with ZERO MFA step-up delay**. |

- **Privacy Banding (`M3 k >= 5`):** `GET /api/v1/safety/summary` reports zone supply strictly in `k >= 5` bands (`<5`, `5-9`, `10-14`, `15+`, `UNKNOWN`) with `rawPiiExposed: false` and `exactGpsExposed: false`.

---

## 2. Incident Reporting, PoSH Triage & `Maker != Checker` Closures

1. **File Formal Incident (`POST /api/v1/safety/incidents`):** Categories: `INJURY`, `PROPERTY`, `HARASSMENT` (triggers PoSH Act 2013 escalation), `NO_SHOW_SAFETY`, or `OTHER`. Narrative strictly PII-free (`<= 500` chars).
2. **Evidence & Proposal (`POST /api/v1/safety/incidents/:id/propose`):** `Maker` records findings without mutating immutable `safety_case_events`.
3. **Terminal Closure (`POST /api/v1/safety/incidents/:id/decide`):** Requires distinct `ADMIN` `Checker` (`403 SELF_APPROVAL_FORBIDDEN`), single-use 5-min **`X-MFA-Step-Up`**, and matching CAS `expectedRowVersion` (`409 VERSION_CONFLICT`).

---

## 3. Worker Grievances & Fairness Appeals (`POST /api/v1/safety/appeals`)

1. Worker submits appeal kind **`RATING`**, **`PUNCTUALITY`**, or **`NO_SHOW_FLAG`** with a factual, PII-free note.
2. `BUYER` and `AGENCY` **cannot self-decide or dismiss worker appeals** (`403`).
3. Independent `ADMIN` `Maker` proposes → distinct `ADMIN` `Checker` enters **`UPHELD`** or **`DISMISSED`** with `X-MFA-Step-Up` + CAS `row_version`.

---

## 4. `legal_hold` & Statutory Preservation Rules

- Active `legal_hold = true` pins linked safety/DPDP records so audit logs cannot be erased prematurely.
- Any DPDP `ERASURE` attempt against held records fails closed with **`409 LEGAL_HOLD_ACTIVE`** or **`409 STATUTORY_RETENTION_ACTIVE`**.
- Even an `ADMIN` with `X-MFA-Step-Up` cannot clear `legal_hold` atomically while completing an erasure request.

---

## 5. Zero-Retaliation & `₹0` Worker Fee Guarantee

- Filing a `112` SOS, PoSH/safety incident, or attendance appeal carries **`₹0` fee** (`worker_fee_paise = 0`) and **zero wallet deduction** (Direct Bank DBT only).
- Retaliation (blocking shifts, withholding verified payouts) triggers immediate compliance review (`HARD_BLOCK`).

---

## 6. Five-Locale Worker Rights Notice (`en`, `te`, `hi`, `ta`, `kn`)

| Locale | QA Status | Worker Safety, `112` SOS, Appeal & Zero-Fee Rights Notice |
| --- | --- | --- |
| **`en`** | `PENDING_HUMAN_QA` | **Your Safety & Full Pay Come First:** Dial **`112`** first and tap **Safety & SOS** (hall zone only — never share exact GPS or phone numbers). File a fairness appeal if a gate QR scan failed; **your platform fee is always `₹0`** via Direct Bank DBT (no wallet, zero retaliation). |
| **`te`** | `PENDING_HUMAN_QA` | **మీ భద్రత & పూర్తి వేతనం మొదటి ప్రాధాన్యత:** ముందుగా **`112`** కు కాల్ చేయండి, తర్వాత **Safety & SOS** నొక్కండి (హాల్ జోన్ మాత్రమే). QR లోపం వస్తే అప్పీల్ చేయవచ్చు; **మీ యాప్ ఫీజు ఎప్పటికీ `₹0`** (నేరుగా బ్యాంక్ DBT మాత్రమే, వాలెట్ లేదు). |
| **`hi`** | `PENDING_HUMAN_QA` | **आपकी सुरक्षा और पूरा वेतन सबसे पहले:** पहले **`112`** पर कॉल करें और **Safety & SOS** दबाएँ (केवल हॉल ज़ोन चुनें)। गेट QR त्रुटि पर अपील दर्ज कर सकते हैं; **आपका प्लेटफ़ॉर्म शुल्क हमेशा `₹0`** है (सीधे बैंक DBT, कोई वॉलेट नहीं)। |
| **`ta`** | **`PENDING_NATIVE_QA`** | **உங்கள் பாதுகாப்பும் முழு ஊதியமும் முதன்மையானது:** முதலில் **`112`** அழைக்கவும், பின்னர் **Safety & SOS** பயன்படுத்தவும் (மண்டபப் பகுதி மட்டும்). QR பிழைக்கு மேல்முறையீடு செய்யலாம்; **தளக் கட்டணம் எப்போதும் `₹0`** (நேரடி வங்கி DBT மட்டுமே, வாலெட் இல்லை). |
| **`kn`** | **`PENDING_NATIVE_QA`** | **ನಿಮ್ಮ ಸುರಕ್ಷತೆ ಮತ್ತು ಪೂರ್ಣ ವೇತನವೇ ಮೊದಲ ಆದ್ಯತೆ:** ಮೊದಲು **`112`** ಗೆ ಕರೆ ಮಾಡಿ ಮತ್ತು **Safety & SOS** ಒತ್ತಿರಿ (ಹಾಲ್ ವಲಯ ಮಾತ್ರ). QR ದೋಷಕ್ಕೆ ಮೇಲ್ಮನವಿ ಸಲ್ಲಿಸಬಹುದು; **ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ಶುಲ್ಕ ಯಾವಾಗಲೂ `₹0`** (ನೇರ ಬ್ಯಾಂಕ್ DBT ಮಾತ್ರ, ವಾಲೆಟ್ ಇಲ್ಲ). |
