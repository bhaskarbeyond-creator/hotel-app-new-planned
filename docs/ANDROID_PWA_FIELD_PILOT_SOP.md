# AtithiOps V4 — Vizag Banquet Field Pilot SOP (Android PWA)

> **Quick Reference for Vizag Pilot Coordinators & Banquet Workers**  
> **Device Baseline:** Budget Android (Chrome, `375px` width, Light Mode only, `>=44px` tap targets)  
> **Languages:** `EN` / `TE` (తెలుగు) / `HI` (हिन्दी) / `TA` (தமிழ்) / `KN` (ಕನ್ನಡ) *(Note: `ta`/`kn` remain `PENDING_NATIVE_QA`)*  
> **Worker Pay Promise:** **`₹0` worker fee forever · Direct DBT bank transfer only · Zero in-app wallet**

---

## 0. Fast Orientation (`WORKER` Mobile View)

- Tap the top-bar language button (`EN / తె / हि / த / ಕ`) to switch screens into your preferred language.
- Use the 4 bottom-dock tabs (`>=44px` height, no horizontal scroll): **My Shift** · **Scan QR** · **Earnings** · **Trust & KYC**.
- Open the **`WORKER` mobile sheet** to reach all **`32/32` wired worker destinations** (standby offers, shift schedule, gate scan, past shifts, earnings/DBT bank details, devices, safety/SOS, and DPDP controls).
- **Verify Before Every Shift:** **Earnings** shows your bank payout via **Direct DBT** and **`₹0` Worker Fee**. If you ever see a fee deduction or wallet balance prompt, stop and file a **P0** bug report immediately.

---

## 1. Install AtithiOps PWA to Android Home Screen

1. Open **Google Chrome** on your Android phone (do **not** use in-app WhatsApp/Facebook browsers) and open the Vizag pilot AtithiOps URL.
2. Sign in with your assigned worker/coordinator credentials (`credentials` cookie session — no OTP wallet).
3. Tap the **`Install App`** button in the header banner (or tap Chrome **`⋮` -> Add to Home screen / Install app** -> **Install**).
4. Wait ~5 seconds for the **AtithiOps** icon to appear on your Android home screen, then **close Chrome** and launch **AtithiOps** from the home-screen icon (runs full-screen in Light Mode).
5. When opening **Scan QR** for the first time, tap **Allow** on the Android Chrome camera permission popup.
   - *If camera permission was blocked or the camera fails in low light:* tap the **Torch / Flash** icon if available, or paste the **8-segment `v3.` gate token** provided by the gate coordinator into the manual token field.

---

## 2. Shift Check-In & Offline Recovery Checklist

### A. Normal Online Gate Scan (`CHECK_IN` / `CHECK_OUT`)
- [ ] Stand at the banquet hall gate and confirm **My Shift** shows today's active assignment.
- [ ] Open **Scan QR**, select **Check-In** (at arrival) or **Check-Out** (at shift end), and scan the coordinator's live gate QR (`v3...`, valid for **15 minutes**).
- [ ] Wait for the green online confirmation message before walking away from the gate.

### B. Basement / Low-Signal Offline Queue & Reconnect Recovery
- [ ] If the banquet basement has no mobile signal, scanning a valid **8-segment `v3` gate QR token** saves it locally in the phone's encrypted queue (`PENDING`) — **this is NOT final server confirmation yet**.
- [ ] Walk back to lobby/outdoor signal **within 15 minutes** of scanning (before the `v3` QR token expires).
- [ ] Open **Scan QR** or the offline queue banner and tap **Sync / Retry** so each `PENDING` scan reaches the server and clears from the local queue.
- [ ] **If you see `409` / `AMBIGUOUS_USED` or `FAILED_EXPIRED`:**
  1. Do **not** re-scan the old screenshot/QR paper — gate QRs are single-use (`jti`) and expire after 15 minutes.
  2. Ask the hall coordinator for a **fresh live gate QR**, or ask them to submit a **gate attendance correction** (subject to buyer/coordinator `Maker != Checker` review).
  3. Discard permanently expired (`FAILED_EXPIRED`) queue items once the coordinator confirms your muster status.
- [ ] **Shared-phone rule:** Always tap **Log Out** after syncing at shift end; logging out wipes your local offline queue from the device.

---

## 3. `112` SOS & Safety Escalation Card

> **LIFE-SAFETY EMERGENCY: DIAL `112` FIRST — DO NOT WAIT FOR APP APPROVAL.**

1. **Immediate Danger (Medical, Fire, Violence, Harassment):**
   - Tap **`Call 112`** (`tel:112`) or dial **`112`** directly on your phone keypad immediately.
   - Move to a well-lit public hall exit or security desk with at least one colleague.
2. **Log In-App SOS Alert (Zero MFA Delay):**
   - Open **Trust & KYC -> Safety / SOS** and tap **Trigger SOS** (executes immediately without MFA step-up).
   - Select **coarse hall/zone name only** (e.g., *Main Lawn Gate*, *Service Corridor*) — **NEVER enter exact GPS coordinates, room numbers of guests, or personal phone numbers**.
   - Confirm status shows **`SOS recorded — responder acknowledgement pending`** until the coordinator acknowledges.
3. **Coordinator Escalation SLA (`ADMIN` / Venue Lead):**
   - Acknowledge SOS immediately on receipt -> confirm worker physical safety -> open formal incident report (**Injury / Property / Harassment / Safety**) -> preserve CCTV/gate logs. Zero retaliation and `₹0` worker penalty apply to good-faith SOS alerts.

---

## 4. Field Bug Report Template (Send to Pilot Ops Group)

```text
ATITHIOPS FIELD BUG REPORT — VIZAG PILOT
- Date & Time (IST): YYYY-MM-DD HH:MM
- Venue / Banquet Hall Name:
- User Role & Destination: [WORKER / COORDINATOR / BUYER / AGENCY] -> e.g., WORKER > Scan QR
- Language & Screen Width: [en / te / hi / ta / kn] | 375px portrait
- Phone Model / Android Version / Chrome Version: e.g., Redmi A3 / Android 14 / Chrome 131
- Network State: [Online 4G / Weak 3G / Basement Offline]
- Severity: [P0 Safety or ₹0-Fee/DBT Break | P1 Shift/QR Blocked | P2 Text Clip/Layout]
- Exact Error Code or Banner Shown: (e.g., 409, 403, FAILED_EXPIRED, raw i18n key, button <44px)
- Steps to Reproduce (1-3 lines):
  1.
  2.
- Expected vs Actual Result:
- Screenshot / Screen Recording Attached?: [YES / NO]
```
