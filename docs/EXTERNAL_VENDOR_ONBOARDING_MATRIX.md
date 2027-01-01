# External Vendor Onboarding & Cutover Matrix

Fail-closed credential checklist for the five external integrations guarded by `server/v4VendorCredentialGate.ts`. Missing, placeholder, or sandbox-in-production credentials return HTTP `503` (`PROVIDER_UNCONFIGURED` or `SANDBOX_KEY_IN_PROD`) and block synthetic `UTR`, `TRRN`, `ESIC_CHALLAN`, or `GST_IRN` generation.

## 1. Provider Env & Secret Matrix

| Provider | Required Credential Keys | Required Webhook / Callback Secrets | Sandbox Flags & Key Prefixes (Blocked in Prod) | Live Prefix Requirement |
| --- | --- | --- | --- | --- |
| `RAZORPAYX_PAYOUT` | `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER` | `RAZORPAY_WEBHOOK_SECRET` | `RAZORPAYX_SANDBOX_MODE`, `PAYMENT_PROVIDER_MODE=MOCK_SANDBOX`, `rzp_test_*`, `rzpx_test_*` | `RAZORPAYX_KEY_ID` starts with `rzp_live_` |
| `EPFO_ESIC_FILING` | `EPFO_ESTABLISHMENT_ID`, `EPFO_API_CLIENT_ID`, `EPFO_API_CLIENT_SECRET`, `ESIC_EMPLOYER_CODE` | `EPFO_WEBHOOK_SECRET` | `EPFO_SANDBOX_MODE`, `ESIC_SANDBOX_MODE`, `epfo_test_*`, `esic_test_*`, `uat_*` | No sandbox flags/prefixes |
| `WHATSAPP_SMS_OTP` | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `SMS_OTP_API_KEY` | `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | `WHATSAPP_SANDBOX_MODE`, `SMS_OTP_SANDBOX_MODE`, `WHATSAPP_PRODUCTION_ENABLED=false`, `wa_test_*`, `sms_test_*` | `WHATSAPP_PRODUCTION_ENABLED=true` |
| `EKYC_VERIFICATION` | `EKYC_PROVIDER_API_KEY`, `EKYC_PROVIDER_API_SECRET`, `EKYC_AGENCY_CODE` | `EKYC_WEBHOOK_SECRET` | `EKYC_SANDBOX_MODE`, `ekyc_test_*`, `kyc_sandbox_*`, `test_*` | Live agency credentials |
| `GST_TALLY_SYNC` | `GSTN_GSP_CLIENT_ID`, `GSTN_GSP_CLIENT_SECRET`, `GSTN_TAXPAYER_GSTIN`, `TALLY_CONNECTOR_TOKEN` | `GSTN_WEBHOOK_SECRET` | `GSTN_SANDBOX_MODE`, `TALLY_SANDBOX_MODE`, `gst_test_*`, `gsp_sandbox_*`, `tally_test_*` | Valid taxpayer GSTIN + GSP live ID |

## 2. Owner Onboarding Checklist (Per Provider)

1. **Provision secret manager entries**: Store every credential and webhook secret in the runtime secret store (Cloud Secret Manager / Vault) — never commit raw secrets or placeholders (`changeme`, `YOUR_*`, `<...>`, `< 8` char tokens) to `.env` or source files.
2. **Register signed webhooks**: Configure each provider's dashboard callback URL with TLS and copy its signing secret into the matching `*WEBHOOK_SECRET` / `WHATSAPP_APP_SECRET` key before enabling traffic.
3. **Verify synthetic reference prohibition**: Confirm `guardSyntheticReferenceGeneration(...)` is wired into payout (`UTR`), statutory challan (`TRRN`, `ESIC_CHALLAN`), eKYC, and GST e-Invoice (`GST_IRN`) routes so local fallback IDs can never be issued.
4. **Confirm zero-leak error handling**: Pipe external client exception strings through `redactSensitiveGateOutput(msg, process.env)` and emit `buildVendorGateHttpError(result)` (`503`, `Cache-Control: no-store`) on gate failures.

## 3. Sandbox -> Production Cutover Gates

- [ ] `auditAllVendorCredentialGates(process.env)` returns `allReady: true` (`readyCount === 5`, `blockedCount === 0`) under `NODE_ENV=production`.
- [ ] Zero `*_SANDBOX_MODE` flags are truthy and `WHATSAPP_PRODUCTION_ENABLED=true`.
- [ ] `RAZORPAYX_KEY_ID` carries the `rzp_live_` prefix and points to the live escrow/current account (`RAZORPAYX_ACCOUNT_NUMBER`).
- [ ] Staging smoke tests pass end-to-end with real sandbox credentials (`environmentMode: 'SANDBOX'`) before flipping production secrets.
- [ ] Incident / rollback plan verified: revoking or blanking a compromised secret automatically flips that integration back to `503 PROVIDER_UNCONFIGURED` without affecting unrelated endpoints.
