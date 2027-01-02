# AtithiOps V4 — Chromium E2E Visual Regression Audit Checklist (`docs/E2E_CHROMIUM_VISUAL_REGRESSION_CHECKLIST.md`)

> **Audit Gate Status:** `PENDING_VISUAL_AUDIT` (execute after Batch 1–13 Chromium Playwright E2E suite passes green)  
> **Target Viewports:** `375 × 812` (mobile portrait) & `1280 × 800` (desktop standard) · **Locales:** `en`, `te`, `hi`, `ta`, `kn`

## 1. Pre-Capture & Light Mode Checks
- [ ] Light Mode only (`0 dark:*`, `--ao-*` palette, zero auto-dark bleed).
- [ ] `375 × 812`: zero horizontal overflow (`scrollWidth <= innerWidth + 1`), all tap targets `>= 44×44px`.
- [ ] `1280 × 800`: `AppShellRail` expanded (`w-64`) & collapsed (`w-16`), `aria-label` + sibling `sr-only` badges.
- [ ] `WORKER` mobile sheet reaches all `32/32` wired destinations; `₹0` fee trust banner visible.

## 2. 5-Locale Typography Matrix
| Criterion | `en` | `te` | `hi` | `ta` | `kn` |
| --- | --- | --- | --- | --- | --- |
| Complex script shaping (no broken matras/conjuncts) | [ ] | [ ] | [ ] | [ ] | [ ] |
| Vertical clipping / ascenders / descenders | [ ] | [ ] | [ ] | [ ] | [ ] |
| Button/tab wrapping at `375px` (`>= 44px`) | [ ] | [ ] | [ ] | [ ] | [ ] |
| Zero untranslated English leaks on core flows | [ ] | [ ] | [ ] | [ ] | [ ] |
| INR grouping & IST date/time readability | [ ] | [ ] | [ ] | [ ] | [ ] |

## 3. Sign-Off Scorecard
| Gate | Status | Reviewer |
| --- | --- | --- |
| Chromium E2E Batch 1–13 Pass | `PENDING_EXECUTION` | `TBD` |
| `375px` Mobile & `WORKER` Sheet (`32/32`) | `PENDING_VISUAL_AUDIT` | `TBD` |
| `1280px` Desktop & `AppShellRail` Badges | `PENDING_VISUAL_AUDIT` | `TBD` |
| 5-Locale Visual QA (`en/te/hi/ta/kn`) | `PENDING_NATIVE_QA_SIGN_OFF` | `TBD` |
