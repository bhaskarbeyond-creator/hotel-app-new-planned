# AtithiOps V4 — UI/UX, CSS and JavaScript mandate

**Owner-authorized replacement of Wave C byte/class lock.** Light Mode only; frozen ui-kit v3.4.2 tokens, package lock and existing role/worker-fee/payment invariants remain protected. This document prescribes direction; it does not certify every existing screen.

## Design architecture

- One token-driven hospitality visual system, not per-agent themes. Use the existing `ui-kit/` design tokens (ink, muted text, surface, border, semantic status), semantic HTML and existing UI primitives. No raw custom brand hexes, external fonts, dark-mode classes or additional runtime packages.
- Wave C adopts a single lazily loaded `src/components/waveC/wavec-executive.css`, scoped to its route and six shell surfaces. Avoid global resets and CSS duplication. Use mobile-first fluid grids, 44px interactive targets, min-width:0 wrapping, no horizontal document overflow, native dialogs and keyboard/focus behavior.
- Prioritize the operational job, not decorative dashboards: **what happened, what's blocked, who's responsible, what can be done next**. Neutral unknown/absent states; no invented totals or success. Evidence and actual decisions before action buttons.
- Dual-control queues show independent-maker/checker guidance and before/requested evidence as distinct values; do not imply canonical application or provider dispatch without proof. Show exact integer paise via decimal strings/BigInt, formatted INR without unsafe Number casts. High-risk decisions require fresh authenticator verification as required by backend, intent-derived grant, typed confirmation and CAS; in-flight requests cannot be dismissed as if cancelled.
- Tables: scannable desktop columns; cards on narrow widths; detail dialogs with focus restoration, escape when safe and accessible names. Forms: labels, validation, actionable server errors, explicit retry versus stale conflict, preserve legitimate editing state, never persist credentials.
- Operational accessibility: light-mode WCAG 2.1 AA, contrast-tested semantics beyond color, visible focus, meaningful heading hierarchy, live status with no excessive announcement, reduced-motion media query. Test actual flow with keyboard, axe and 375/1280 px. No claim of whole-app AA from testing one shell.
- Localization: central EN/TE/HI/TA/KN dictionaries, appropriate Indic system fallback fonts and line-height, no hardcoded raw domain enums in final customer-facing strings where translation is possible. Locale-specific number formatting while storing canonical codes. At this delta, the Wave C locale layer is five-language; legacy session panel and app-wide localization are incomplete.
- Progressive enhancement: no fake local API, optimistic approval or fabricated provider success. Distinguish 401, 403, 409, 422, 503, empty, unavailable and persisted data; all actionable destinations must have real PG16 contracts.

## Engineering gates

| Measure | Maximum (gzip) |
|---|---:|
| Initial CSS | 14 KiB |
| Entry JavaScript | 36 KiB |
| Lazy Wave C CSS | 8 KiB |
| Lazy Wave C route JS | 32 KiB |

Retain existing stricter general rollout ratchets unless explicitly redesigned; the above owner-approved Wave C ceilings replace its special hardcoded byte/class restrictions. Measure actual build, report per-chunk deltas and retain lazy delivery; never precache Wave C route or locales. No dependency additions; lock SHA-256 and ui-kit token blobs must match base. All performance assertions are real build tests, not promises of performance on field hardware.

## Competitor-backed acceptance

The repository's `docs/WAVE_C_BRUTAL_3AUDITOR_COMPETITOR_REPORT.md` is the starting benchmark, not a proof of competitive superiority. Prioritize staffing discovery and fill speed (Instawork, Apna, WorkIndia); roster, schedule and multi-property operations (Deputy, Shiftboard, 7shifts); workforce compliance and safety (BetterPlace); immutable finance/export/provider reconciliation (RazorpayX). Validate any new feature against actual role-scoped AtithiOps requirements and current competitor evidence; avoid copying competitor screens.

For every destination, prove real PG16 persistence, ownership, role and tenant isolation, error recovery, freshness/concurrency and actual browser interaction. Require responsive and keyboard/axe results at 375 and 1280 px, all five scripts, reduced motion, exact money/privacy and explicit evidence before marking VERIFIED. No promotion merely because one shared shell mounts. Record scores for Colour, Brand, Typography, Mobile, Desktop, Enterprise, Navigation, Workflow, Analytics and Operational Controls only after rendered and functional evidence; missing evidence = unassessed, not 10/10.

This mandate does not waive external-provider availability, legal/CA review, pilot gates or independent auditor acceptance.
