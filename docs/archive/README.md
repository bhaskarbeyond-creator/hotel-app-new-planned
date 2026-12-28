# Archived Wireframe & Superseded Spec Directory

> **Archive Status (`V3-04`):** No redundant standalone wireframe `.md` files were found in `docs/` or the repository root during the Wave `V3-04` audit, so no files were moved or deleted.

## Authoritative Sources of Truth (Use These Instead)

- **Frozen Design System (`ui-kit/` `v3.4.2`):** `ui-kit-v3.4.2-frozen @ f496821`
  - Component catalog: `../../ui-kit/components/COMPONENT_CATALOG.md`
  - Design tokens (`light-only`): `../../ui-kit/tokens/tokens.json` and `../../ui-kit/tokens/web.css`
  - Shared React primitives: `../../src/ui/`
- **UI Token Rollout Freeze:** `ui-token-rollout-v1.0-frozen @ 57dc727`
- **Live React Product Screens & Certified Baseline:** `042b97e` (`V3-03`, `CI #216` `3/3 GREEN`)
  - Canonical screen & API inventory (`132` total = `108` `API_READY` + `6` `SPEC_TAB_PREVIEW` + `18` `WIREFRAME_SPEC`, `0` missing): `../ALL_132_SCREENS_REFERENCE.md`
  - Interactive wireframe explorer in app: `../../src/views/WireframesView.tsx` (backed by `../../src/domain/wireframes.ts`)

## Files Intentionally Kept Outside `docs/archive/`

- `../FREEZE_NOTES_V14_48_4.md` — Immutable historical freeze record.
- `../COMPETITOR_SWOT_AND_10OF10_PLAN.md` — Historical strategy & competitor SWOT brief (not a wireframe spec).
- `../MARKET-RESEARCH-AND-FRAUD-CONTROLS.md` — Market research, statutory compliance, and fraud-control brief (not a wireframe spec).
- `../../Staffing-V12.2.1-Final/` — Checksum-sealed historical baseline pack (`SHA256SUMS.txt` / `baseline.sha256`); left untouched to preserve integrity verification.

## Archiving Policy

Any future superseded wireframe `.md` specs should be moved here only after confirming zero references across `src/**`, `server/**`, `e2e/**`, `scripts/**`, and active documentation. Never hard-delete historical freeze notes.
