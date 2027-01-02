# AtithiOps V4 — Razorpay TEST-Mode (rzp_test_*) Dry-Run Playbook (docs/RAZORPAY_TEST_MODE_DRY_RUN_PLAYBOOK.md)

**Environment Scope:** Local Development / Dry-Run ONLY (PAYMENT_PROVIDER=RAZORPAY, rzp_test_* keys)
**External Legal / Compliance Gate Status:**

- **Standard Payments (v1/orders / Checkout / Webhooks):** Test Mode active (prior read-only API probe returned HTTP 200, entity=collection, count=0).
- **RazorpayX DBT Payouts (RAZORPAYX_DBT):** **NOT ENABLED** on this test account — CA_ESCROW_RECONCILIATION_SIGN_OFF remains **PENDING**. Do not assert live payout or bank settlement readiness from this dry run (scripts/verify-release-readiness.mjs:227-282).

---

## 0. Verified Local Configuration & Route Behavior (Zero Secrets)

- **Secret Storage:** .env.local is gitignored (.gitignore:5) and holds PAYMENT_PROVIDER=RAZORPAY, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_PAYMENTS_WEBHOOK_SECRET, and RAZORPAY_WEBHOOK_SECRET (**never** print, commit, or echo these values into logs, shell history screenshots, or chat).
- **Local Webhook Routes (server/index.ts):**
  
  1. POST /api/integrations/razorpay/payments/webhook (server/index.ts:1204-1275):
     
     - Reads **RAZORPAY_PAYMENTS_WEBHOOK_SECRET** exclusively (L450-454; never falls back to RAZORPAY_WEBHOOK_SECRET).
     - Fails closed **503** (RAZORPAY_PAYMENTS_WEBHOOK_SECRET_NOT_CONFIGURED) when unset/blank, and **401** (INVALID_WEBHOOK_SIGNATURE) on missing/bad x-razorpay-signature (L1205-1220).
     - **Important Repo Invariant (L1203, 1237-1274):** Because Standard Payments durable DB persistence is intentionally gated post-freeze, sending a validly signed payment.captured / order.paid payload returns **503 DURABLE_STORE_REQUIRED** (L1237-1247 if !activePgPool || NODE_ENV === 'production' || REQUIRE_DURABLE_WEBHOOK_STORE === 'true', or L1263-1273 with signatureVerified: true, duplicate in non-durable local mode).
  2. POST /api/webhooks/razorpay (server/index.ts:1435-1595):
     
     - Reads **RAZORPAY_WEBHOOK_SECRET** via verifyRazorpayWebhookSignature() (server/webhooks.ts:24-71).
     - Fails closed **503** (WEBHOOK_SECRET_NOT_CONFIGURED) when unset, **401** (INVALID_WEBHOOK_SIGNATURE) on bad x-razorpay-signature, **503** (WEBHOOK_STORE_UNAVAILABLE) without DATABASE_URL / PostgreSQL 16, and **403** (UNMAPPED_WEBHOOK_ACCOUNT) if RAZORPAY_WEBHOOK_TENANT_MAP is set and parsed.account_id is unmapped (or 503 if neither RAZORPAY_WEBHOOK_TENANT_MAP nor RAZORPAY_WEBHOOK_TENANT_ID is configured).
     - On PostgreSQL 16 (atithi_v14.webhook_events), returns **200** (PROCESSED or IGNORED) on first delivery, **200** (DUPLICATE_IGNORED, payoutReconciled: false) on identical replay, and **409** (PAYLOAD_FINGERPRINT_MISMATCH) on altered-body replay for the same signed eventId (L1552-1586, server/webhooks.ts:133-199).

---

## 1. Offline HMAC-SHA256 Replay Test Suite (Zero Hardcoded Secrets)

Run all commands from the repository root after starting the local API server on http://127.0.0.1:4000 (with .env.local loaded into the server process + PostgreSQL running for POST /api/webhooks/razorpay).

### 1.1 Pre-Flight Health & Key Presence Check (No Secret Echo)

 code Bash
```
# Confirm local API health without printing any env values
curl -sS http://127.0.0.1:4000/api/health
```

Expected: 200 JSON with "webhookSecretConfigured": true and "databaseConnected": true (when DATABASE_URL is configured).

---

### 1.2 Automated Offline Replay Script (Node + .env.local)

Run this single non-destructive Node script (reads RAZORPAY_WEBHOOK_SECRET and RAZORPAY_PAYMENTS_WEBHOOK_SECRET directly from .env.local in memory; prints **HTTP status + JSON response only**, never secret bytes):

 code Bash
```
node --env-file=.env.local --input-type=module - <<'EOF'
import crypto from 'node:crypto';

const BASE = process.env.DRY_RUN_BASE_URL || 'http://127.0.0.1:4000';
const rzpSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
const paySecret = (process.env.RAZORPAY_PAYMENTS_WEBHOOK_SECRET || '').trim();

if (!rzpSecret || !paySecret) {
  console.error('ABORT: Set RAZORPAY_WEBHOOK_SECRET and RAZORPAY_PAYMENTS_WEBHOOK_SECRET in .env.local');
  process.exit(1);
}

const sign = (rawBody, secret) =>
  crypto.createHmac('sha256', secret).update(Buffer.from(rawBody, 'utf8')).digest('hex');

async function postWebhook(path, rawBody, signature) {
  const headers = { 'Content-Type': 'application/json' };
  if (signature !== undefined) headers['x-razorpay-signature'] = signature;
  const res = await fetch(`${BASE}${path}`, { method: 'POST', headers, body: rawBody });
  const text = await res.text();
  console.log(`${path} -> HTTP ${res.status} ${text}`);
  return res.status;
}

const eventId = `evt_dryrun_${Date.now()}`;
const payoutPayload = JSON.stringify({
  id: eventId,
  entity: 'event',
  event: 'payout.processed',
  created_at: Math.floor(Date.now() / 1000),
  payload: {
    payout: {
      entity: {
        id: 'pout_dryrun_test_001',
        amount: 150000, // integer paise (₹1,500.00)
        currency: 'INR',
        status: 'processed',
        utr: `UTRTEST${Date.now()}`,
        notes: { payout_id: '00000000-0000-4000-8000-000000000000' },
      },
    },
  },
});

const badHexSig = '0'.repeat(64);
const validRzpSig = sign(payoutPayload, rzpSecret);

console.log('--- 1. /api/webhooks/razorpay: Bad HMAC signature (expect 401) ---');
await postWebhook('/api/webhooks/razorpay', payoutPayload, badHexSig);

console.log('--- 2. /api/webhooks/razorpay: Valid HMAC first delivery (expect 200 IGNORED/PROCESSED) ---');
await postWebhook('/api/webhooks/razorpay', payoutPayload, validRzpSig);

console.log('--- 3. /api/webhooks/razorpay: Identical event/UTR replay (expect 200 DUPLICATE_IGNORED, no double-credit) ---');
await postWebhook('/api/webhooks/razorpay', payoutPayload, validRzpSig);

console.log('--- 4. /api/webhooks/razorpay: Altered payload same eventId (expect 409 PAYLOAD_FINGERPRINT_MISMATCH) ---');
const tamperedPayload = payoutPayload.replace('150000', '250000');
await postWebhook('/api/webhooks/razorpay', tamperedPayload, sign(tamperedPayload, rzpSecret));

console.log('--- 5. /api/integrations/razorpay/payments/webhook: Bad sig vs Valid sig ---');
const paymentPayload = JSON.stringify({
  event: 'payment.captured',
  created_at: Math.floor(Date.now() / 1000),
  payload: {
    payment: {
      entity: {
        id: `pay_dryrun_${Date.now()}`,
        order_id: 'order_dryrun_001',
        amount: 150000,
        currency: 'INR',
        status: 'captured',
      },
    },
  },
});
await postWebhook('/api/integrations/razorpay/payments/webhook', paymentPayload, badHexSig);
await postWebhook('/api/integrations/razorpay/payments/webhook', paymentPayload, sign(paymentPayload, paySecret));
EOF
```

### 1.3 Curl Matrix for Missing Secret (503) & Account Mapping (403)

To test fail-closed **503** behavior cleanly, launch a **separate temporary server process** with the webhook secret omitted from its environment (never modify .env.local):

 code Bash
```
# Missing RAZORPAY_PAYMENTS_WEBHOOK_SECRET -> expect HTTP 503 RAZORPAY_PAYMENTS_WEBHOOK_SECRET_NOT_CONFIGURED
curl -i -sS -X POST http://127.0.0.1:4001/api/integrations/razorpay/payments/webhook \
  -H 'Content-Type: application/json' \
  -d '{"event":"payment.captured"}'

# Missing RAZORPAY_WEBHOOK_SECRET -> expect HTTP 503 WEBHOOK_SECRET_NOT_CONFIGURED
curl -i -sS -X POST http://127.0.0.1:4001/api/webhooks/razorpay \
  -H 'Content-Type: application/json' \
  -d '{"event":"payout.processed"}'
```

| Test Case | Endpoint | Precondition / Signature | Expected HTTP Status & Code | Expected Persistence / Effect |
| --- | --- | --- | --- | --- |
| **T-01** Valid HMAC (payout.*) | POST /api/webhooks/razorpay | Valid x-razorpay-signature (RAZORPAY_WEBHOOK_SECRET), PG16 running, tenant configured | **200** (status: 'PROCESSED' if matching payout_outbox UUID exists, else 'IGNORED', reason: 'PAYOUT_NOT_FOUND') | Inserted once into atithi_v14.webhook_events (signature_verified=true). |
| **T-02** Duplicate event/UTR replay | POST /api/webhooks/razorpay | Exact same raw bytes + valid x-razorpay-signature re-sent | **200** (status: 'DUPLICATE_IGNORED', payoutReconciled: false) | **Zero** duplicate ledger/outbox writes (ON CONFLICT (tenant_id, provider, provider_event_id) DO NOTHING). |
| **T-03** Altered payload replay | POST /api/webhooks/razorpay | Same signed parsed.id, modified amount/UTR, re-signed | **409** (status: 'PAYLOAD_FINGERPRINT_MISMATCH', accepted: false) | Blocked by SHA-256 payload_fingerprint comparison (server/webhooks.ts:181-190). |
| **T-04** Invalid / malformed signature | Both Razorpay webhook routes | x-razorpay-signature missing, non-64-hex, or wrong HMAC | **401** (error: 'INVALID_WEBHOOK_SIGNATURE') | Rejected via crypto.timingSafeEqual; zero DB writes. |
| **T-05** Unmapped account_id | POST /api/webhooks/razorpay | RAZORPAY_WEBHOOK_TENANT_MAP active; unknown/missing account_id | **403** (error: 'UNMAPPED_WEBHOOK_ACCOUNT') | Rejected before DB transaction (server/index.ts:1490-1495). |
| **T-06** Missing webhook secret | Both Razorpay webhook routes | Target env var blank/unset | **503** (WEBHOOK_SECRET_NOT_CONFIGURED / RAZORPAY_PAYMENTS_WEBHOOK_SECRET_NOT_CONFIGURED) | Fail-closed; refuses unverified delivery. |
| **T-07** Valid HMAC Standard Payments | POST /api/integrations/razorpay/payments/webhook | Valid x-razorpay-signature (RAZORPAY_PAYMENTS_WEBHOOK_SECRET) | **503** (error: 'DURABLE_STORE_REQUIRED'; signatureVerified: true in non-durable dev mode) | Signature & JSON schema verified (L1212-1236); durable store intentionally gated (L1237-1273). |

---

## 2. Optional cloudflared Quick-Tunnel Setup (Test Dashboard -> Localhost) & Teardown

Use **only** for temporary **Test Mode (rzp_test_*)** webhook validation from the Razorpay Test Dashboard. Never point a quick tunnel at production credentials or live customer data.

### 2.1 Install & Start Ephemeral Tunnel (Windows PowerShell)

 code Powershell
```
# 1. Install official Cloudflare Tunnel CLI (Windows)
winget install --id Cloudflare.cloudflared

# 2. Ensure local AtithiOps API is running on 127.0.0.1:4000, then expose ephemeral HTTPS URL
cloudflared tunnel --url http://127.0.0.1:4000
```

Copy the ephemeral https://<random-subdomain>.trycloudflare.com URL printed by cloudflared.

### 2.2 Razorpay Test Dashboard Configuration

1. Switch Razorpay Dashboard toggle strictly to **Test Mode** (confirm API key prefix is rzp_test_*, never rzp_live_*).
2. Navigate to **Account & Settings -> Webhooks -> Add New Webhook**:
   
   - **Webhook URL:** https://<random-subdomain>.trycloudflare.com/api/webhooks/razorpay (and optionally a second webhook entry for /api/integrations/razorpay/payments/webhook using RAZORPAY_PAYMENTS_WEBHOOK_SECRET).
   - **Secret:** Set distinct strong secrets matching .env.local (RAZORPAY_WEBHOOK_SECRET and RAZORPAY_PAYMENTS_WEBHOOK_SECRET — never reuse the same secret across endpoints).
   - **Active Events (Test Payments):** payment.captured, payment.failed, order.paid (remember RazorpayX payout events are **not** active until CA_ESCROW_RECONCILIATION_SIGN_OFF passes).
3. Trigger a Test Mode checkout payment from Razorpay Dashboard / test payment page and inspect local server logs + atithi_v14.webhook_events rows (for /api/webhooks/razorpay).

### 2.3 Mandatory Post-Test Teardown & Secret Rotation

Immediately after finishing the dry run:

1. **Stop the tunnel:** Press Ctrl+C in the cloudflared terminal (destroys the ephemeral trycloudflare.com route).
2. **Disable/Delete the temporary webhook** inside Razorpay Test Dashboard so no stale endpoint retries remain queued.
3. **Rotate secrets:** Regenerate RAZORPAY_PAYMENTS_WEBHOOK_SECRET and RAZORPAY_WEBHOOK_SECRET (and rotate RAZORPAY_KEY_SECRET if exposed to any extra local debug tool), then update .env.local without committing.
4. **Verify clean workspace before any git action:**
   
    code Bash
   ```
   git status --ignored -s   # Confirm .env.local remains untracked/ignored
   node scripts/check-secrets.mjs
   ```

---

## 3. Non-Negotiable Financial & Security Invariant Checklist

Every dry-run execution must satisfy **all** invariants below before signing off:
- Exact BigInt/integer paise (`MIN=100, MAX=100_000_000`).
- ₹0 worker fee / zero wallet / direct DBT.
- RazorpayX DBT disabled (`CA_ESCROW_RECONCILIATION_SIGN_OFF` pending).
- Strict secret separation (`RAZORPAY_PAYMENTS_WEBHOOK_SECRET` vs `RAZORPAY_WEBHOOK_SECRET`).
- Replay/tamper protection (`200 DUPLICATE_IGNORED` / `409 PAYLOAD_FINGERPRINT_MISMATCH`).
- Zero secret leaks in logs or git.
