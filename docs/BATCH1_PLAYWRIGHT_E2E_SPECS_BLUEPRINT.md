> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. Target promotion state is `WIRED` (NEVER `VERIFIED`).

# AtithiOps V4 — Batch 1 Playwright E2E Specs Blueprint (20 Destinations)

```json
{
  "name": "batch1-playwright-e2e-specs-blueprint",
  "caveat": "BRANCH CAVEAT: Generated from a READ-ONLY static audit of stale origin/main (commit 5e29188), NOT audit/v4-isolated-slices. Zero application source files were modified and no runtime Playwright execution is claimed. Note that 10 of the selected destinations are currently NOT_AVAILABLE in origin/main src/navigation/manifest.ts and 1 endpoint set (v4PendingAgencyApi.ts) is unmounted in server/index.ts, so UI/API specs reference exact existing component testids + target mount paths.",
  "auditMode": "READ_ONLY_STATIC_BLUEPRINT",
  "snapshotRef": "origin/main (5e29188)",
  "sourceBlueprint": "v4_pack_stub_to_wired_batch1_blueprint.json",
  "totalSpecs": 20,
  "breakdown": {
    "integrationPendingNonBlocked": 17,
    "staticLocalNonBlocked": 3,
    "surfacesCovered": {
      "PUBLIC": 3,
      "BUYER": 7,
      "AGENCY": 3,
      "ADMIN": 1,
      "WORKER": 6
    }
  },
  "sharedPlaywrightHarness": {
    "existingSpecReferences": [
      "e2e/smoke.spec.ts",
      "e2e/mobile.spec.ts",
      "e2e/gm25.pg16.spec.ts",
      "e2e/v4PanIndiaComplianceAndZeroFee.spec.ts",
      "e2e/v4PendingPublicCatalog.spec.ts"
    ],
    "viewports": {
      "desktop": {
        "width": 1280,
        "height": 800
      },
      "mobile": {
        "width": 375,
        "height": 812
      }
    },
    "tapTargetInvariant": "Every visible interactive button, tab, link, and submit control in primary nav, mobile-nav drawer, tablist, and active form must measure boundingBox width >= 44px and height >= 44px at 375x812 with zero horizontal overflow (documentElement.scrollWidth <= window.innerWidth + 1).",
    "lightModeInvariant": "<html> and <body> must never contain class 'dark'; zero DOM nodes may expose Tailwind 'dark:*' utility classes; computed body background must remain light RGB and heading/body contrast >= 4.5:1 with 0 critical/serious @axe-core/playwright violations.",
    "localizationInvariant": {
      "liveUiSwitcherOriginMain": "src/i18n/index.tsx currently mounts live React UI dictionaries for ['en', 'te', 'hi'] via data-testid='global-lang-toggle' (desktop) and data-testid='mobile-nav' (mobile).",
      "panIndia5LocaleDictionary": "src/domain/gm25/gm25L10nKeys.ts#GM25_PAN_INDIA_L10N_DICTIONARY enforces 100% key parity across ['en', 'te', 'hi', 'ta', 'kn'] with ₹0 pledge and zero broken tokens (/\\bundefined\\b|\\bNaN\\b|\\[object Object\\]|\\bmissing\\.|\\{\\{.+\\}\\}/). Tests verify live EN/TE/HI UI switching plus 5-locale (en/te/hi/ta/kn) dictionary parity and flag ta/kn UI bundle wiring before live DOM assertion in ta/kn."
    },
    "authAndCsrfSessionHelper": {
      "loginEndpoint": "POST /api/v1/auth/login (cookie jar sets __Host-ao_session / ao_session + csrfToken)",
      "csrfHeadersRequired": [
        "X-CSRF-Token: <session.csrfToken>",
        "Origin: <same-origin BASE_URL>"
      ],
      "forbiddenRoles": [
        "SYSTEM",
        "UNKNOWN_ROLE"
      ],
      "allowedRoles": [
        "ADMIN",
        "BUYER",
        "AGENCY",
        "WORKER"
      ],
      "workerFeeInvariant": "workerFeePaise === '0' (BigInt paise string; zero Number() money floats; zero worker wallet copy)."
    }
  },
  "specs": [
    {
      "index": 1,
      "destinationId": "public.access.sign-in",
      "surface": "PUBLIC",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "NOT_AVAILABLE in src/navigation/manifest.ts (auth shell live in src/views/ProductShellView.tsx + server/productApi.ts)",
      "externalCredentialBlocker": {
        "blocked": false,
        "note": "Cookie password login is local-DB backed; OTP delivery via MSG91 remains optional/excluded."
      },
      "uiTarget": {
        "panelFile": "src/views/ProductShellView.tsx",
        "companionPanel": "src/components/ShellAuthOpsPanel.tsx",
        "selectors": [
          "#product-tenant-id",
          "#product-email",
          "#product-password",
          "[data-testid='reauth-session-banner']",
          "[data-testid='login-lockout-banner']",
          "[data-testid='active-sessions-trigger']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Navigate to / (or /dev -> open Live App (/api/v1) in data-testid='primary-nav').",
          "Assert single <main> landmark and <nav aria-label> landmark exist.",
          "Assert #product-tenant-id, #product-email, #product-password (required=true) and submit button are visible without clipping."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Click 'Open menu' button (verify boundingBox >= 44x44px), open data-testid='mobile-nav', select Live App.",
          "Verify #product-tenant-id, #product-email, #product-password inputs and submit button have height >= 44px and width >= 44px.",
          "Assert documentElement.scrollWidth <= window.innerWidth + 1."
        ]
      },
      "lightModeOnlyAssertions": [
        "Assert document.documentElement.classList and document.body.classList do not include 'dark'.",
        "Assert querySelectorAll('[class*=\"dark:\"]').length === 0 and AxeBuilder({ page }) returns 0 critical/serious violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN -> TE -> HI via global-lang-toggle / mobile-nav and assert login labels & aria-labels switch without undefined/NaN/[object Object].",
        "Verify GM25_PAN_INDIA_L10N_DICTIONARY[locale]['public.access.sign-in'] across ['en','te','hi','ta','kn'] is non-empty and free of broken placeholders."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/auth/login with { tenantId, email, password } + same-origin Origin header -> expect 200 and Set-Cookie session + csrfToken.",
        "getStep": "GET /api/v1/auth/session & GET /api/v1/me using browser cookie jar -> expect 200 matching user.id, role in ['ADMIN','BUYER','AGENCY','WORKER'], and tenantId."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "POST /api/v1/auth/login claiming or tampered to role='SYSTEM' or GET /api/v1/admin/users using WORKER cookie -> expect 403.",
          "Unauthenticated GET /api/v1/me -> expect 401."
        ],
        "csrf403": [
          "POST /api/v1/auth/logout with valid session cookie but missing X-CSRF-Token header -> expect 403 CSRF_INVALID.",
          "POST /api/v1/auth/login with spoofed cross-site header Origin: https://evil.example -> expect 403."
        ]
      }
    },
    {
      "index": 2,
      "destinationId": "public.overview.zero-fee",
      "surface": "PUBLIC",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "NOT_AVAILABLE in src/navigation/manifest.ts (LandingPage.tsx live; /api/v1/public/catalog/* contract in e2e/v4PendingPublicCatalog.spec.ts)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/views/LandingPage.tsx",
        "companionPanel": "src/components/PendingDestinationBlueprint.tsx",
        "selectors": [
          "[data-testid='landing-honesty-strip']",
          "[data-testid='landing-hero-role-worker']",
          "a, button"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Navigate to / at 1280x800.",
          "Assert H1 heading is visible, copy contains '₹0' and 'Direct bank DBT' / 'No worker wallet', and never contains 'Rs. 0'.",
          "Navigate to zero-fee trust pledge section/catalog card and verify Pan-India multi-city coverage copy."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Navigate to / at 375x812.",
          "Assert every CTA button/tab and mobile nav trigger satisfies boundingBox width >= 44px and height >= 44px.",
          "Assert zero horizontal overflow (scrollWidth <= innerWidth + 1)."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify light RGB body background, zero 'dark' classes on <html>/<body>, zero '[class*=\"dark:\"]' nodes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Switch EN/TE/HI on shell / catalog view and assert zero broken tokens.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['public.overview.zero-fee'] and GM25_SHARED_ACTION_KEYS[locale].zeroWorkerFeePledge contain '₹0' across all 5 locales ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "Verify public catalog endpoints reject write probes (POST/PUT/DELETE /api/v1/public/catalog/zero-fee -> 403/405 fail-closed); execute paired authenticated POST /api/v1/bookings quote or DPDP consent check confirming workerFeePaise === '0' surfaces consistently.",
        "getStep": "GET /api/v1/public/catalog and GET /api/v1/public/catalog/zero-fee -> expect 200 JSON with X-Content-Type-Options: nosniff, Cache-Control header, '₹0', and zero PII/secrets."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "GET /api/v1/public/catalog/__proto__ and ../etc/passwd traversal slugs -> expect 400/404 with zero prototype pollution.",
          "Unauthenticated GET /api/v1/commercial/invoices from same anonymous context -> expect 401/403."
        ],
        "csrf403": [
          "POST /api/v1/public/catalog/zero-fee with cross-site Origin: https://evil.example and no CSRF token -> expect 403/405 and zero state change."
        ]
      }
    },
    {
      "index": 3,
      "destinationId": "public.pricing.gst",
      "surface": "PUBLIC",
      "sourceCatalog": "STATIC_LOCAL",
      "originMainStatus": "NOT_AVAILABLE in src/navigation/manifest.ts (static/local pricing & GST schedule)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/views/LandingPage.tsx",
        "companionPanel": "src/components/CommercialOpsPanel.tsx",
        "selectors": [
          "[data-testid='landing-role-hotels']",
          "[data-testid='commercial-ops-panel']",
          "main",
          "nav[aria-label]"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Open Pricing & GST Schedule section on / (or Pricing destination in shell).",
          "Verify GST 18% (SAC 998519), intra-state CGST 9% + SGST 9% vs inter-state IGST 18%, TDS 0.1% / TCS 0.5% disclosure, and ₹0 worker fee disclosure."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Verify pricing/GST comparison cards stack vertically without table overflow (scrollWidth <= innerWidth + 1).",
          "Verify all accordion/tab/CTA buttons measure >= 44x44px."
        ]
      },
      "lightModeOnlyAssertions": [
        "Assert zero 'dark' / 'dark:*' classes, light surface contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Verify EN/TE/HI toggle updates navigation/pricing headers with zero broken tokens.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['public.pricing.overview'] and tax terminology render non-empty across ['en','te','hi','ta','kn'] (flag ta/kn UI bundle gap)."
      ],
      "apiRoundTripSpec": {
        "postStep": "Authenticate as BUYER/ADMIN against sibling tax engine POST /api/v1/commercial/invoices/preview (or quote calculation POST /api/v1/standby/quote) with X-CSRF-Token -> expect 200 integer-paise CGST/SGST/IGST split and workerFeePaise === '0'.",
        "getStep": "GET /api/v1/public/catalog/pricing-overview (once mounted; or GET public landing route /) -> expect 200 nosniff with ₹0 worker fee and GST 18% metadata."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "Anonymous or WORKER cookie calling POST /api/v1/commercial/invoices/:bookingId/issue -> expect 401/403."
        ],
        "csrf403": [
          "BUYER/ADMIN cookie calling POST /api/v1/commercial/invoices/:bookingId/issue without X-CSRF-Token or with Origin: https://evil.example -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 4,
      "destinationId": "buyer.home.today-shifts",
      "surface": "BUYER",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "NOT_AVAILABLE in manifest.ts (backend GET /api/v1/portals/buyer/today-shifts live in server/waveKApi.ts)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/PortalReadViewsPanel.tsx",
        "companionPanel": "src/views/ProductShellView.tsx",
        "selectors": [
          "[data-testid='portal-read-views-panel']",
          "[data-testid='portal-read-views-source-badge']",
          "[data-testid='buyer-event-context-bar']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as BUYER via cookie auth, navigate to Today's Shifts destination.",
          "Assert data-testid='portal-read-views-panel' loads without hardcoded fake rows and shows today's shift counts + check-in arrival stats."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Open mobile-nav drawer (>= 44x44px menu trigger), open Today's Shifts.",
          "Verify refresh/jump controls >= 44x44px and zero horizontal overflow."
        ]
      },
      "lightModeOnlyAssertions": [
        "Assert light mode only (zero 'dark' classes, zero 'dark:*'), contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Switch EN/TE/HI and verify panel headings & empty/refresh labels render cleanly.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['buyer.home.today-shifts'] non-empty across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/bookings creating a booking scheduled for today with BUYER cookie + X-CSRF-Token + Idempotency-Key -> expect 201.",
        "getStep": "GET /api/v1/portals/buyer/today-shifts -> expect 200 containing the newly created bookingId/venue summary scoped strictly to caller Tenant A (workerFeePaise === '0')."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "WORKER or AGENCY or SYSTEM cookie calling GET /api/v1/portals/buyer/today-shifts -> expect 403.",
          "Tenant B BUYER calling GET /api/v1/portals/buyer/today-shifts never sees Tenant A booking IDs (RLS verified)."
        ],
        "csrf403": [
          "BUYER POST /api/v1/bookings without X-CSRF-Token or with bad Origin -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 5,
      "destinationId": "buyer.home.quick-rebook",
      "surface": "BUYER",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "NOT_AVAILABLE in manifest.ts (contract src/domain/v4BuyerRebookContract.ts present)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/CoreOpsPanel.tsx",
        "companionPanel": "src/components/PortalReadViewsPanel.tsx",
        "selectors": [
          "[role='tablist'][aria-label='Core operating loop tabs']",
          "[role='status']",
          "[role='alert']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as BUYER, select past banquet booking from Buyer Event Context bar (data-testid='buyer-event-context-bar').",
          "Trigger Quick Rebook flow, confirm BigInt paise quote preview shows '₹0' worker fee and submit rebook."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Verify quick-rebook submit button and event selector controls >= 44x44px.",
          "Assert zero horizontal overflow at 375px width."
        ]
      },
      "lightModeOnlyAssertions": [
        "Assert light mode only, zero 'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Test EN/TE/HI UI toggle on Quick Rebook labels and receipt banner.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['buyer.home.quick-rebook'] parity across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/bookings/:id/quick-rebook (with X-CSRF-Token + Idempotency-Key + workerFeePaise='0') -> expect 201 with newBookingId; repeat same Idempotency-Key -> deterministic replay without duplicate row.",
        "getStep": "GET /api/v1/bookings/:newBookingId -> expect 200 matching cloned headcount/role mix and integer paise totals."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "WORKER or AGENCY cookie calling POST /api/v1/bookings/:id/quick-rebook -> expect 403.",
          "Tenant B BUYER calling quick-rebook on Tenant A bookingId -> expect 403/404."
        ],
        "csrf403": [
          "BUYER POST /api/v1/bookings/:id/quick-rebook missing X-CSRF-Token or with Origin: https://evil.example -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 6,
      "destinationId": "buyer.gate.supervisor-pad",
      "surface": "BUYER",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "NOT_AVAILABLE in manifest.ts (UI component src/components/SupervisorSignOffPad.tsx present)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/SupervisorSignOffPad.tsx",
        "companionPanel": "src/components/BuyerMusterPanel.tsx",
        "selectors": [
          "section[aria-label]",
          "canvas[aria-label]",
          "p[role='alert']",
          "[data-testid='buyer-muster-panel']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as BUYER supervisor, open Supervisor Sign-Off Pad.",
          "Draw signature stroke on canvas[aria-label], enter headcount/outage reason, submit recovery attestation."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Perform touch drag gesture inside canvas[aria-label] ensuring canvas touch-action prevents page scroll drift.",
          "Assert Clear & Submit buttons measure >= 44x44px and zero horizontal overflow occurs."
        ]
      },
      "lightModeOnlyAssertions": [
        "Assert light canvas background (non-dark surface), zero 'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Switch EN/TE/HI verifying supervisedRecoveryNotice & pad labels localize cleanly.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['buyer.gate.supervisor-pad'] + supervisedRecoveryNotice across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/bookings/:id/muster/supervisor-signoff (with X-CSRF-Token + Idempotency-Key + SHA-256 signature digest & reason) -> expect 201.",
        "getStep": "GET /api/v1/bookings/:id/muster/summary -> expect 200 showing persisted supervisorAttestation timestamp and digest (no raw base64 bloat in summary)."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "WORKER or SYSTEM cookie calling POST /api/v1/bookings/:id/muster/supervisor-signoff -> expect 403.",
          "Tenant B BUYER posting sign-off on Tenant A bookingId -> expect 403/404."
        ],
        "csrf403": [
          "BUYER POST /api/v1/bookings/:id/muster/supervisor-signoff omitting X-CSRF-Token or with spoofed Origin -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 7,
      "destinationId": "buyer.gate.replacements",
      "surface": "BUYER",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "WIRED (UNVERIFIED, legacyTabId='standby-replacements') in manifest.ts; server/standbyReplacementApi.ts live",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/StandbyReplacementsPanel.tsx",
        "selectors": [
          "[data-testid='standby-replacements-panel']",
          "[data-testid='standby-zero-fee-banner']",
          "[data-testid='standby-quote-form']",
          "[data-testid='standby-quote-result']",
          "[data-testid='standby-propose-form']",
          "[data-testid='standby-action-notice']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as BUYER, navigate to Standby Replacements (data-testid='standby-replacements-panel').",
          "Assert data-testid='standby-zero-fee-banner' displays ₹0 worker fee.",
          "Submit data-testid='standby-quote-form', verify data-testid='standby-quote-result' renders integer INR breakdown, then submit data-testid='standby-propose-form'."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Open Standby Replacements via mobile-nav.",
          "Verify quote/propose/refresh buttons and inspector actions all >= 44x44px with zero horizontal overflow."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI on panel labels and zero-fee banner.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['buyer.gate.replacements'] across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/quotes (or standby quote) then POST /api/v1/swap-requests with X-CSRF-Token + Idempotency-Key -> expect 201 with BigInt paise quote and workerFeePaise === '0'.",
        "getStep": "GET /api/v1/swap-requests -> expect 200 containing created swapId with status 'PROPOSED' and valid informedConsent summary."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "Unrelated BUYER (Tenant B) or WORKER calling POST /api/v1/swap-requests on Tenant A assignment -> expect 403.",
          "Any call with role='SYSTEM' -> expect 403."
        ],
        "csrf403": [
          "BUYER POST /api/v1/swap-requests missing X-CSRF-Token or with Origin: https://evil.example -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 8,
      "destinationId": "buyer.approvals.pending-reports",
      "surface": "BUYER",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "WIRED (UNVERIFIED, legacyTabId='unified-approvals') in manifest.ts; server/unifiedApprovalsApi.ts live",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/UnifiedApprovalsPanel.tsx",
        "selectors": [
          "[data-testid='unified-approvals-panel']",
          "[data-testid='unified-approvals-kind-filter']",
          "[data-testid='unified-approvals-list']",
          "[data-testid='unified-approvals-decision-receipt']",
          "[data-testid='unified-approvals-empty-state']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as BUYER (checker != report maker), open Pending Reports / Unified Approvals.",
          "Filter by report kind via data-testid='unified-approvals-kind-filter', enter reason in approval-reason-input-<id>, click approval-approve-btn-<id>."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Verify filter select, approve/reject buttons, refresh button, and load-more button measure >= 44x44px.",
          "Assert zero horizontal overflow inside data-testid='unified-approvals-list'."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying status labels, empty state, and decision receipt localize cleanly.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['buyer.approvals.pending-reports'] across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/approvals/:targetId/decide with distinct BUYER checker cookie + X-CSRF-Token + Idempotency-Key -> expect 200 and updated decision receipt.",
        "getStep": "GET /api/v1/approvals/queue?kind=SHIFT_REPORT -> expect 200 reflecting transitioned APPROVED/DECIDED state."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "Same user who submitted the shift report (maker === checker) or WORKER calling POST /api/v1/approvals/:targetId/decide -> expect 403 Maker!=Checker violation.",
          "Tenant B BUYER deciding Tenant A approval item -> expect 403/404."
        ],
        "csrf403": [
          "BUYER POST /api/v1/approvals/:targetId/decide without X-CSRF-Token or with bad Origin -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 9,
      "destinationId": "buyer.compliance.muster-archive",
      "surface": "BUYER",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "NOT_AVAILABLE in manifest.ts (BuyerMusterPanel.tsx + server/waveBApi.ts shift-closes live)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/BuyerMusterPanel.tsx",
        "selectors": [
          "[data-testid='buyer-muster-panel']",
          "[data-testid='muster-venue-coverage-section']",
          "[data-testid='finance-shift-close-section']",
          "[data-testid='shift-close-headcount']",
          "[data-testid='shift-close-status']",
          "[data-testid='shift-close-submit']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as BUYER, navigate to Buyer Muster & Shift Close panel.",
          "Verify committed/arrived/shortfall KPI cards and submit a shift-close verification via data-testid='shift-close-submit'."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Assert refresh button, shift-close form controls, and submit CTA >= 44x44px.",
          "Assert zero horizontal overflow across KPI summary and venue coverage cards."
        ]
      },
      "lightModeOnlyAssertions": [
        "Assert light mode only (zero 'dark'/'dark:*'), contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying KPI headings and muster unavailable/empty copy localize with zero broken tokens.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['buyer.compliance.muster-archive'] parity across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/pilot-ops/shift-closes (or /api/v1/bookings/:id/shift-close) with BUYER cookie + X-CSRF-Token + Idempotency-Key -> expect 201.",
        "getStep": "GET /api/v1/buyer/compliance/muster-archive (and GET /api/v1/bookings/:id/attendance-summary) -> expect 200 containing persisted shift close record and masked worker identifiers."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "WORKER or SYSTEM cookie calling GET /api/v1/buyer/compliance/muster-archive or POST shift-close -> expect 403.",
          "Tenant B BUYER accessing Tenant A muster archive -> expect 403/404."
        ],
        "csrf403": [
          "BUYER POST shift-close missing X-CSRF-Token or with Origin: https://evil.example -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 10,
      "destinationId": "buyer.invoices.overview",
      "surface": "BUYER",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "WIRED (VERIFIED) in origin/main manifest.ts; server/waveEApi.ts + CommercialOpsPanel.tsx live",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/CommercialOpsPanel.tsx",
        "selectors": [
          "[data-testid='commercial-ops-panel']",
          "[data-testid='commercial-source-badge']",
          "[data-testid='non-cash-credits-notice']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as BUYER/ADMIN, open Invoices Overview (data-testid='commercial-ops-panel').",
          "Assert GST 18% Rule 46 invoice serial (<=16 chars), intra-state CGST/SGST vs IGST breakdown, and integer INR display."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Verify invoice actions and filter/download buttons measure >= 44x44px.",
          "Assert zero horizontal overflow on invoice rows/cards at 375px."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying invoice headers and notices render cleanly.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['buyer.invoices.overview'] across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/commercial/invoices/:bookingId/issue (ADMIN/BUYER allowed scope + X-CSRF-Token + Idempotency-Key) -> expect 201 with <=16-char Rule 46 serial, workerFeePaise === '0', and exact integer-paise CGST+SGST/IGST split.",
        "getStep": "GET /api/v1/commercial/invoices -> expect 200 listing issued immutable invoice with zero float rupee fields."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "WORKER cookie calling GET /api/v1/commercial/invoices or POST .../issue -> expect 403.",
          "Attempt PATCH/PUT mutating an issued GST invoice -> expect 403/405 (immutable; must use Credit/Debit Note)."
        ],
        "csrf403": [
          "Authenticated POST /api/v1/commercial/invoices/:bookingId/issue missing X-CSRF-Token or with bad Origin -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 11,
      "destinationId": "agency.dispatch.board",
      "surface": "AGENCY",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "NOT_AVAILABLE in manifest.ts (unmounted handler ready in server/v4PendingAgencyApi.ts)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/PortalReadViewsPanel.tsx",
        "companionPanel": "src/views/ProductShellView.tsx",
        "selectors": [
          "[data-testid='portal-read-views-panel']",
          "[data-testid='portal-read-views-source-badge']",
          "main",
          "nav[aria-label]"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as AGENCY, navigate to Dispatch Board.",
          "Assert active banquet shifts assigned to caller agency render with real roster fill ratios and ₹0 worker fee notice."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Open Dispatch Board from mobile-nav drawer (>= 44x44px triggers).",
          "Assert shift action buttons >= 44x44px and scrollWidth <= innerWidth + 1."
        ]
      },
      "lightModeOnlyAssertions": [
        "Assert light mode only (zero 'dark'/'dark:*'), contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying dispatch status chips and empty state localize cleanly.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['agency.dispatch.board'] parity across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "PUT /api/v1/bookings/:id/assignments (and verify POST /api/v1/bookings/:id/assignments or dispatch assign) with AGENCY cookie + X-CSRF-Token + Idempotency-Key -> expect 200/201 assigning agency crew.",
        "getStep": "GET /api/v1/pending/agency/dispatch/board?limit=20 (mounted from server/v4PendingAgencyApi.ts) -> expect 200 reflecting updated assigned headcount and valid nextCursor."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "WORKER or BUYER or SYSTEM cookie calling GET /api/v1/pending/agency/dispatch/board -> expect 403.",
          "Invalid cursor query (?cursor=not_valid_json) -> expect 400 with zero 500 stack trace; Tenant B AGENCY never reads Tenant A bookings."
        ],
        "csrf403": [
          "AGENCY PUT /api/v1/bookings/:id/assignments without X-CSRF-Token or with Origin: https://evil.example -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 12,
      "destinationId": "agency.dispatch.no-show",
      "surface": "AGENCY",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "NOT_AVAILABLE in manifest.ts (OpsViewsPanel.tsx + StandbyReplacementsPanel.tsx + standbyReplacementApi.ts live)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/OpsViewsPanel.tsx",
        "companionPanel": "src/components/StandbyReplacementsPanel.tsx",
        "selectors": [
          "[data-testid='ops-views-panel']",
          "[data-testid='ops-views-source-badge']",
          "[data-testid='standby-replacements-panel']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as AGENCY, open No-Show & Replacement Alerts.",
          "Assert attendance alerts render cleanly and respond/assign standby crew using replacement action controls."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Verify accept/respond replacement controls >= 44x44px at 375px.",
          "Assert zero horizontal overflow across alert cards."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying alert severity and replacement button copy localize.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['agency.dispatch.no-show'] parity across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/swap-requests/:id/respond (ACCEPT/PROPOSE_REPLACEMENT with AGENCY cookie + X-CSRF-Token + Idempotency-Key) -> expect 200.",
        "getStep": "GET /api/v1/ops-views/agency/attendance-alerts -> expect 200 reflecting updated replacement coverage state."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "Rival AGENCY (not assigned to booking) or WORKER calling POST /api/v1/swap-requests/:id/respond -> expect 403.",
          "BUYER calling GET /api/v1/ops-views/agency/attendance-alerts -> expect 403."
        ],
        "csrf403": [
          "AGENCY POST /api/v1/swap-requests/:id/respond missing X-CSRF-Token or bad Origin -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 13,
      "destinationId": "agency.crew.csv-import",
      "surface": "AGENCY",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "WIRED (VERIFIED) in origin/main manifest.ts (AgencyCsvImportPanel.tsx + server/wavePApi.ts live)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/AgencyCsvImportPanel.tsx",
        "selectors": [
          "[data-testid='csv-onboarding-panel']",
          "[data-testid='csv-file-input']",
          "#agency-csv-paste",
          "[data-testid='csv-total-count']",
          "[data-testid='csv-valid-count']",
          "[data-testid='csv-invalid-count']",
          "[data-testid='csv-duplicate-count']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as AGENCY, open Crew CSV Import (data-testid='csv-onboarding-panel').",
          "Paste multi-city CSV roster containing valid, invalid phone, and duplicate rows into #agency-csv-paste.",
          "Assert counters (total=4, valid=2, invalid=2, duplicate=1) and trigger server import commit."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Open CSV Import via mobile-nav.",
          "Assert file upload trigger, normalize download button, and server import submit button measure >= 44x44px with zero horizontal overflow."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying counter labels and validation summary localize with zero broken tokens.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['agency.crew.csv-import'] parity across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/core-ops/roster-imports (AGENCY cookie + X-CSRF-Token + Idempotency-Key; plus test CSV formula-injection payload '=CMD|...' rejected/neutralized -> 400 or escaped) -> expect 201 for clean CSV.",
        "getStep": "GET /api/v1/core-ops/roster-imports -> expect 200 showing created import batch summary without returning unmasked Aadhaar/PAN/mobile secrets."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "WORKER or BUYER or SYSTEM cookie calling POST /api/v1/core-ops/roster-imports -> expect 403.",
          "Payload > max row cap / CSV formula injection '=HYPERLINK(...)' -> expect 400/422 fail-closed."
        ],
        "csrf403": [
          "AGENCY POST /api/v1/core-ops/roster-imports missing X-CSRF-Token or with Origin: https://evil.example -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 14,
      "destinationId": "admin.approvals.inbox",
      "surface": "ADMIN",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "WIRED (VERIFIED) in origin/main manifest.ts (UnifiedApprovalsPanel.tsx + unifiedApprovalsApi.ts live)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/UnifiedApprovalsPanel.tsx",
        "selectors": [
          "[data-testid='unified-approvals-panel']",
          "[data-testid='admin-approvals-destination']",
          "[data-testid='unified-approvals-sync-status']",
          "[data-testid='unified-approvals-decision-receipt']",
          "[data-testid='unified-approvals-error-banner']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as ADMIN (distinct from proposal maker), complete MFA step-up via approval-mfa-stepup-<id> drawer.",
          "Approve a pending governance item with mandatory reason and verify data-testid='unified-approvals-decision-receipt' renders."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Verify refresh, kind filter, approve/reject, and MFA step-up submit buttons measure >= 44x44px.",
          "Assert zero horizontal overflow across approval cards."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying MFA step-up prompt and approval status labels localize cleanly.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['admin.approvals.inbox'] parity across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/auth/mfa/step-up -> obtain fresh X-MFA-Step-Up grant (< 300s), then POST /api/v1/approvals/:targetId/decide with distinct ADMIN checker cookie + X-CSRF-Token + Idempotency-Key -> expect 200.",
        "getStep": "GET /api/v1/approvals/queue -> expect 200 confirming item resolved with checkerUserId !== makerUserId."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "WORKER, AGENCY, or SYSTEM cookie calling GET /api/v1/approvals/queue or POST .../decide on ADMIN-scoped policy -> expect 403.",
          "ADMIN self-approval (makerUserId === checkerUserId), missing MFA step-up, expired step-up (>300s), or replayed step-up token -> expect 403/409."
        ],
        "csrf403": [
          "ADMIN POST /api/v1/approvals/:targetId/decide missing X-CSRF-Token or with bad Origin -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 15,
      "destinationId": "worker.shift.current",
      "surface": "WORKER",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "WIRED (VERIFIED) in origin/main manifest.ts (WorkerMyShiftPanel.tsx + server/waveKApi.ts live)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/WorkerMyShiftPanel.tsx",
        "selectors": [
          "[data-testid='worker-my-shift-panel']",
          "[data-testid='myshift-sync-status']",
          "[data-testid='myshift-scan-qr-cta']",
          "[data-testid='myshift-toggle-late']",
          "[data-testid='myshift-toggle-sos']",
          "[data-testid='myshift-confirmation']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as WORKER, view Current Shift (data-testid='worker-my-shift-panel').",
          "Assert venue location, reporting time, ₹0 worker fee notice, Scan QR CTA, and Late/SOS quick actions are visible."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Primary mobile worker workflow: verify myshift-scan-qr-cta, myshift-toggle-late, myshift-toggle-sos, and late/SOS modal buttons >= 44x44px.",
          "Trigger SOS emergency toggle (immediate ack, ZERO MFA delay) and verify zero horizontal overflow."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, high-contrast sunlight-readable light surfaces >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Switch EN -> TE -> HI on Worker My Shift view (high-priority multilingual surface) verifying zero broken tokens or overflowing Telugu/Hindi badges.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['worker.shift.current'] across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/safety/sos (or late check-in notification) from active shift with WORKER cookie + X-CSRF-Token + Idempotency-Key -> expect 201 immediately (NO MFA step-up required for WORKER SOS).",
        "getStep": "GET /api/v1/portals/worker/shifts -> expect 200 showing assigned shift scoped strictly to caller workerUserId with workerFeePaise === '0'."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "Worker B attempting to view/mutate Worker A's assignment or BUYER calling WORKER-only portal -> expect 403.",
          "Unauthenticated GET /api/v1/portals/worker/shifts -> expect 401."
        ],
        "csrf403": [
          "WORKER POST /api/v1/safety/sos missing X-CSRF-Token or with cross-site Origin -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 16,
      "destinationId": "worker.scan.gate",
      "surface": "WORKER",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "WIRED (VERIFIED) in origin/main manifest.ts (QrCameraScannerPanel.tsx + offlineActionQueue.ts)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/QrCameraScannerPanel.tsx",
        "companionPanel": "src/components/AppStates.tsx (OfflineBanner) + src/components/OfflineQrTokenCard.tsx",
        "selectors": [
          "[role='region'][aria-label]",
          "#qr-scan-purpose",
          "[role='status']",
          "[role='alert']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as WORKER, navigate to Gate QR Scan panel.",
          "Select check-in purpose (#qr-scan-purpose), verify graceful manual/bound QR fallback UI if camera permission unavailable in headless desktop."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Simulate offline mode via context.setOffline(true), queue bound QR clock-in action (bounded queue + clientActionId UUID), verify offline queued notice renders.",
          "Restore online mode via context.setOffline(false), replay queue once, assert all controls >= 44x44px and zero double clock-in."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying offlineQueueNotice & QR scanner instructions localize cleanly.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['worker.scan.gate'] + offlineQueueNotice across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/assignments/:id/clock with signed bound gate token + geo coordinates + X-CSRF-Token + Idempotency-Key -> expect 200/201; replay identical Idempotency-Key / jti -> idempotent no-duplicate attendance.",
        "getStep": "GET /api/v1/portals/worker/shifts -> expect 200 showing clockedInAt persisted exactly once."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "Worker B using Worker A's assignmentId or replayed expired QR token -> expect 403/409.",
          "Tampered QR HMAC signature or cross-venue token -> expect 403 fail-closed."
        ],
        "csrf403": [
          "WORKER POST /api/v1/assignments/:id/clock missing X-CSRF-Token or with bad Origin -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 17,
      "destinationId": "worker.earnings.overview",
      "surface": "WORKER",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "WIRED (VERIFIED) in origin/main manifest.ts (PortalReadViewsPanel.tsx + ProductShellView zero-fee banner + waveKApi.ts)",
      "externalCredentialBlocker": {
        "blocked": false,
        "note": "Read summary & ₹0 fee ledger view runs purely on PG16; live RazorpayX bank transfer stays explicitly decoupled."
      },
      "uiTarget": {
        "panelFile": "src/components/PortalReadViewsPanel.tsx",
        "companionPanel": "src/views/ProductShellView.tsx",
        "selectors": [
          "[data-testid='worker-earnings-zero-fee-banner']",
          "[data-testid='portal-read-views-panel']",
          "[data-testid='portal-read-views-source-badge']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as WORKER, navigate to Earnings Overview.",
          "Assert data-testid='worker-earnings-zero-fee-banner' clearly states '₹0 worker fee' and 'Direct bank DBT', with zero wallet balance or withdrawal fee copy."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Verify refresh/export/appeal shortcut buttons >= 44x44px at 375px.",
          "Assert INR tabular numerals never wrap awkwardly or cause scrollWidth > innerWidth + 1."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying zero-fee guarantee and bank DBT labels render cleanly.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['worker.earnings.overview'] + zeroWorkerFeePledge across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/safety/dpdp/consents (or shift completion record) with WORKER cookie + X-CSRF-Token + Idempotency-Key -> expect 200/201; verify read-only earnings endpoints reject client fee-mutation payloads.",
        "getStep": "GET /api/v1/portals/worker/earnings-summary (and GET /api/v1/trust/payout-status) -> expect 200 with grossPaise, netPaise === grossPaise, workerFeePaise === '0', and masked bank last4 only."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "AGENCY or BUYER calling GET /api/v1/portals/worker/earnings-summary without worker ownership -> expect 403.",
          "Worker B attempting to query Worker A earnings -> expect 403."
        ],
        "csrf403": [
          "WORKER POST /api/v1/safety/dpdp/consents missing X-CSRF-Token or with Origin: https://evil.example -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 18,
      "destinationId": "worker.appeals.submit",
      "surface": "WORKER",
      "sourceCatalog": "INTEGRATION_PENDING",
      "originMainStatus": "WIRED (UNVERIFIED, legacyTabId='worker-appeals') in manifest.ts; SafetySosIncidentsPanel.tsx + waveI/safetySosApi.ts",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/SafetySosIncidentsPanel.tsx",
        "selectors": [
          "[data-testid='worker-appeal-form-card']",
          "[data-testid='appeal-submit-btn']",
          "[data-testid='worker-appeals-list']",
          "[data-testid='appeals-resource-error']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as WORKER, navigate to Fairness Appeals via data-testid='worker-jump-appeals' or Trust & Safety.",
          "Fill clean appeal description (no raw Aadhaar/PAN/OTP/mobile), submit via data-testid='appeal-submit-btn', and verify it appears in data-testid='worker-appeals-list'."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Verify appeal textarea, category selector, data-testid='appeal-submit-btn', and retry button measure >= 44x44px.",
          "Assert zero horizontal overflow at 375px."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying appeal form labels and ₹0 appeal fee reassurance localize cleanly.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale]['worker.appeals.submit'] across ['en','te','hi','ta','kn']."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/disputes/appeals (and/or POST /api/v1/safety/appeals) with WORKER cookie + X-CSRF-Token + Idempotency-Key + workerFeePaise='0' -> expect 201.",
        "getStep": "GET /api/v1/disputes/appeals -> expect 200 listing created appeal scoped to caller worker; Worker B GET does not see Worker A appeal."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "BUYER or AGENCY calling POST /api/v1/disputes/appeals (worker appeal filing) or WORKER calling PATCH/decide to self-approve own appeal -> expect 403.",
          "Raw PII (12-digit Aadhaar, PAN, OTP, UPI) or workerFeePaise > '0' in appeal notes -> expect 400/422 fail-closed."
        ],
        "csrf403": [
          "WORKER POST /api/v1/disputes/appeals missing X-CSRF-Token or with bad Origin -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 19,
      "destinationId": "worker.safety.guidelines",
      "surface": "WORKER",
      "sourceCatalog": "STATIC_LOCAL",
      "originMainStatus": "NOT_AVAILABLE in manifest.ts (static/local safety card inside SafetySosIncidentsPanel.tsx + WorkerTrustPanel.tsx)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/SafetySosIncidentsPanel.tsx",
        "companionPanel": "src/views/ProductShellView.tsx",
        "selectors": [
          "[data-testid='worker-safety-appeals-shortcuts']",
          "[data-testid='worker-jump-safety-sos']",
          "[data-testid='sos-call-112-link']",
          "[data-testid='worker-sos-form-card']",
          "[data-testid='sos-trigger-submit']"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as WORKER, open Worker Safety Guidelines section.",
          "Verify clear India 112 emergency guidance link (tel:112 / data-testid='sos-call-112-link'), zero-harassment policy, and quick link to SOS form."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Verify 112 emergency CTA link, SOS quick jump button, and SOS trigger button all measure >= 44x44px.",
          "Assert readable font sizing & line-height with zero clipping in EN/TE/HI at 375px."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, high-contrast safety callout contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying safety guidelines & 112 callout render cleanly with zero broken keys.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale] worker safety/appeal shared keys & SUPPORTED_GM25_LOCALES ['en','te','hi','ta','kn'] parity (flag ta/kn live UI bundle wiring)."
      ],
      "apiRoundTripSpec": {
        "postStep": "Interactive sibling safety round-trip: POST /api/v1/safety/sos (no MFA delay for worker) with WORKER cookie + X-CSRF-Token + Idempotency-Key -> expect 201 and sos-delivery-recorded banner.",
        "getStep": "GET /api/v1/safety/summary & GET /api/v1/safety/sos -> expect 200 showing persisted SOS event and M3 k >= 5 band-only zone summary (data-testid='safety-m3-withheld' when n < 5)."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "Worker attempting POST /api/v1/safety/incidents/:id/decide or cross-tenant BUYER/AGENCY viewing another tenant's worker SOS -> expect 403.",
          "Role='SYSTEM' on /api/v1/safety/* -> expect 403."
        ],
        "csrf403": [
          "WORKER POST /api/v1/safety/sos missing X-CSRF-Token or with Origin: https://evil.example -> expect 403 CSRF_INVALID."
        ]
      }
    },
    {
      "index": 20,
      "destinationId": "worker.trust.conduct",
      "surface": "WORKER",
      "sourceCatalog": "STATIC_LOCAL",
      "originMainStatus": "NOT_AVAILABLE in manifest.ts (static/local Code of Conduct & PoSH charter in WorkerTrustPanel.tsx)",
      "externalCredentialBlocker": {
        "blocked": false
      },
      "uiTarget": {
        "panelFile": "src/components/WorkerTrustPanel.tsx",
        "selectors": [
          "[data-testid='worker-trust-panel']",
          "[data-testid='trust-source-badge']",
          "main",
          "nav[aria-label]"
        ]
      },
      "desktop1280Spec": {
        "viewport": {
          "width": 1280,
          "height": 800
        },
        "steps": [
          "Sign in as WORKER, navigate to Worker Trust & Code of Conduct panel (data-testid='worker-trust-panel').",
          "Verify hospitality workplace conduct rules, PoSH zero-tolerance terms, and ₹0 worker fee charter display cleanly."
        ]
      },
      "mobile375Spec": {
        "viewport": {
          "width": 375,
          "height": 812
        },
        "steps": [
          "Verify PoSH acknowledgement / trust actions >= 44x44px at 375px.",
          "Assert zero horizontal overflow (scrollWidth <= innerWidth + 1)."
        ]
      },
      "lightModeOnlyAssertions": [
        "Verify zero 'dark'/'dark:*' classes, contrast >= 4.5:1, and 0 critical/serious axe violations."
      ],
      "localization5LocaleSpec": [
        "Toggle EN/TE/HI verifying WorkerTrustPanel copy and aria-labels localize cleanly.",
        "Assert GM25_PAN_INDIA_L10N_DICTIONARY[locale] shared keys & SUPPORTED_GM25_LOCALES ['en','te','hi','ta','kn'] parity (noting ta/kn UI bundle pending in src/i18n/index.tsx)."
      ],
      "apiRoundTripSpec": {
        "postStep": "POST /api/v1/trust/posh-ack with WORKER cookie + X-CSRF-Token + valid 64-char SHA-256 charter digest -> expect 200/201 acknowledging Code of Conduct & PoSH charter.",
        "getStep": "GET /api/v1/trust/passport -> expect 200 confirming poshAck recorded and masked trust passport fields only."
      },
      "securityNegativeSpecs": {
        "rbac403": [
          "BUYER/AGENCY/SYSTEM calling worker-scoped POST /api/v1/trust/posh-ack without worker role, or invalid SHA-256 digest / extra forbidden field -> expect 403/400.",
          "Cross-worker passport lookup -> expect 403."
        ],
        "csrf403": [
          "WORKER POST /api/v1/trust/posh-ack missing X-CSRF-Token or with cross-site Origin: https://evil.example -> expect 403 CSRF_INVALID."
        ]
      }
    }
  ]
}
```
