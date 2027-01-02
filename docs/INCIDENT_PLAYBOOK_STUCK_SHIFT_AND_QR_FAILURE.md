# AtithiOps V4 — Day-1 Incident Playbook: Stuck Shifts, QR Failures & `SupervisorSignOffPad` Escalation

> **Target Baseline:** AtithiOps V4 (`HEAD = 75a6d31`) — Practical Vizag Hotel-Floor Operations Runbook
> **Safety Boundary First:** If any gate dispute involves medical emergency, injury, harassment, fire, or unsafe working conditions, **stop QR troubleshooting immediately — dial [`112`](tel:112) (`tel:112`) first**, move staff to safety, and log **`Safety & SOS`** using coarse hall zone only.

---

## 1. Fast Triage Decision Tree (On-Floor Coordinator)

| Symptom Observed at Gate | Likely Cause | Immediate Floor Action | Escalation Path |
| --- | --- | --- | --- |
| **`CHECK_OUT` rejected or shift stuck open** | Missing `CHECK_IN`, worker assigned to a `REPLACED` row, or expired `v3` QR | Check live assignment row status (exclude `REPLACED`), verify `CHECK_IN` timestamp, mint fresh purpose-bound QR (`CHECK_IN` then `CHECK_OUT`) | Escalate to **`SupervisorSignOffPad`** + `Maker != Checker` muster edit |
| **Camera black screen / permission denied** | Chrome camera blocked, in-app WhatsApp browser used, or dim basement lighting | Switch to full Chrome → enable Camera → try Flash/Torch → else use **`manualToken` paste** for 8-segment `v3.` token | Log device/OS bug if Chrome camera hardware fails |
| **`409 QR_ALREADY_USED` / `AMBIGUOUS_USED`** | Printed/screenshotted QR reused, or flaky retry after server already accepted first scan | **Do NOT discard yet** — inspect booking attendance row (`CHECK_IN`/`CHECK_OUT` recorded?) before clearing queue item | If scan never recorded, mint fresh single-use `v3` QR (`jti`) |
| **Basement offline queue backlog (`PENDING`)** | Extended >15m basement dead-zone, `100`-item cap, or idle session expired (`AUTH_REQUIRED`) | Walk to lobby/outdoor 4G/Wi-Fi, re-sign in if prompted (`AUTH_REQUIRED` keeps queue safe), tap Retry/Sync | Any `FAILED_EXPIRED` (>15 min) requires manual muster + independent `Checker` |
| **Physical injury / threat / lock-in** | Life-safety or workplace hazard | **Tap `tel:112` / call `112` immediately** → Trigger in-app SOS (coarse zone only, zero MFA delay) | Hotel GM + Police/Ambulance (`112`) + Incident report |

---

## 2. Stuck `CHECK_IN` / `CHECK_OUT` Recovery Procedure

`POST /api/v1/assignments/:id/clock` enforces strict **`CHECK_IN` before `CHECK_OUT`** ordering and matches `{ jti, action }` against server confirmation.

1. **Verify Active Assignment Row (Ignore `REPLACED` Rows):** Confirm the worker is viewing their active assignment ID (`CONFIRMED` / `CHECKED_IN`), **not** an older `REPLACED` standby swap row.
2. **Resolve Missing `CHECK_IN` Before `CHECK_OUT`:** Either mint a fresh `CHECK_IN` QR → sync → mint a `CHECK_OUT` QR, **or** record arrival/departure via **`SupervisorSignOffPad`** manual muster edit (requires distinct `Checker`).
3. **Preserve `₹0` Worker Fee & Direct DBT:** Manual muster corrections retain `workerFeePaise = 0` and settle via Direct Bank DBT only.

---

## 3. Dead Camera Permissions & `QrCameraScannerPanel` Fallback

1. Ensure the PWA is opened in **Google Chrome** (never WhatsApp/Instagram in-app webviews).
2. Tap Chrome address-bar **Site settings → Permissions → Camera → Allow**, reload, and try **Flash/Torch** inside dim corridors.
3. **Zero-Camera Manual Token Fallback:** In `QrCameraScannerPanel`, keep purpose (`CHECK_IN` or `CHECK_OUT`), paste the live **8-segment `v3.` gate token**, and submit.

---

## 4. `409 QR_ALREADY_USED` & Offline Queue Backlog Recovery

### A. Handling `409 QR_ALREADY_USED` / `AMBIGUOUS_USED`
- Gate QRs are single-use per `jti`. `409 QR_ALREADY_USED` **never logs the user out**.
- **3-Step Check:** (1) Refresh booking attendance view; (2) If confirmed on server, discard `AMBIGUOUS_USED` item; (3) If missing on server, discard spent entry and mint a **brand-new live `v3` QR** (or use `SupervisorSignOffPad` if departed).

### B. Clearing an Offline Queue Backlog (`atithiops-offline-queue`)
- Max **`100` pending items** per `[userId, tenantId]`; every `v3` token expires in **`<= 15 minutes`**; queue accepts **`CLOCK_QR` `v3` tokens only**.
- Restore signal → tap **Retry**. If `AUTH_REQUIRED` (`401`/`403`) appears, re-authenticate cleanly (**do NOT clear site data or log out before syncing**). Discard `FAILED_EXPIRED` (>15m) entries and escalate via `SupervisorSignOffPad` with independent `Maker != Checker` sign-off. On shared devices, log out once `0` pending items remain.

---

## 5. Manual `SupervisorSignOffPad` Escalation (`Maker != Checker`)

- **Option A (`DRAWN_CANVAS`):** Draw signature cleanly (`Clear` / `Capture Sign-Off`).
- **Option B (`TYPED_ATTESTATION`, `>=44px`):** Enter Full Legal Name, check attestation box, submit.
- Bound to active session, `"Booking Row Version"` (`expectedRowVersion` CAS guard → `409 VERSION_CONFLICT` if stale), and SHA-256 hash (`sha256Hex`). Operational witness trail only — **NOT** a statutory Aadhaar DSC.
- `Maker` cannot self-approve (`403 SELF_APPROVAL_FORBIDDEN`). Distinct `BUYER` Duty Manager (`Checker`) — or `ADMIN` (`X-MFA-Step-Up`) if disputed/post-lock — must confirm.

---

## 6. Exact `tel:112` Safety Boundary (Zero Exceptions)

1. Tap **`tel:112`** (`SAFETY_EMERGENCY_PHONE_HREF = 'tel:112'`) or dial **`112`** immediately.
2. Escort worker to a well-lit public exit / hotel security desk.
3. Submit **Safety & SOS** in-app (zero MFA delay, coarse hall/zone only — **NEVER** enter exact GPS or phone numbers).
4. **Zero-Penalty Guarantee:** Workers who miss a QR scan due to an active `112` safety incident incur **`₹0` fee / zero penalty**.
