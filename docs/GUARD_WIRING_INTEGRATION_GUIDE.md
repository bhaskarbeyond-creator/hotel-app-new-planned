# V4 Runtime Security Guard Integration Guide

This guide explains how to activate `applyV4RuntimeGuards(req, res)` in `server/index.ts` with a single-line non-destructive check that composes request-safety validation, hardened security headers, `X-Powered-By` removal, `X-Request-Id` generation/echo, and fail-closed `{ ok: false, error, requestId }` responses without breaking existing routes, webhooks, CORS preflight, or cookie sessions.

## Exact 5-Line Diff in `server/index.ts`

Import `applyV4RuntimeGuards` at the top of `server/index.ts` and invoke it right at the entry of `http.createServer(async (req, res) => { ... })` before route dispatch (lines 502–507):

```diff
 import { parseIndianMobile } from './phoneValidation';
+import { applyV4RuntimeGuards } from './v4RuntimeGuardMiddleware';
 
   return http.createServer(async (req, res) => {
+    if (!applyV4RuntimeGuards(req, res)) return;
     const startMs = Date.now();
-    // H-09: Use a single server-generated UUID for both X-Request-Id response header and logger reqId
-    const reqId = crypto.randomUUID();
-    res.setHeader('X-Request-Id', reqId);
+    const reqId = String(res.getHeader('X-Request-Id') ?? crypto.randomUUID());
```

## Optional JSON Body Guard (`readGuardedJsonBody`)

For JSON endpoints that want stream-level `__proto__`, BiDi, null-byte, nesting-depth, and payload byte-cap enforcement (while keeping raw-body HMAC webhooks untouched):

```ts
const parsed = await readGuardedJsonBody(req, res);
if (!parsed.ok) return; // fail-closed 400/413 { ok: false, error, requestId } already sent
```

## Compatibility Guarantees

- **Zero stream consumption in `applyV4RuntimeGuards`**: `req` readable events remain intact for raw-body HMAC webhooks (`/api/webhooks/razorpay`, `/api/integrations/whatsapp/webhook`) and `handleProductApiRequest`.
- **CORS & Cookies preserved**: `OPTIONS` preflight requests, `Cookie`, and `Set-Cookie` headers pass through untouched while `X-Powered-By` is suppressed even across `res.writeHead` calls.
- **Indic UTF-8 safe**: Valid English, Telugu, Hindi, Tamil, and Kannada query parameters and JSON values pass through cleanly.
