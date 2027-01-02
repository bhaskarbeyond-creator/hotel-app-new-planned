# AtithiOps V4 — Porcelain & Ink — Hospitality Indigo
## Token migration specification and owner-approval contract

**Base:** 75a6d31b90280b1180efd27d3121f5300b6eac83 (audit/v4-isolated-slices). **Disposition:** implementation contract READY; foundation candidate patch HOLD until explicit owner approval of exact frozen blobs and complete checkout CI evidence. No remote write, push, deploy, or destination promotion.

## 0. Evidence boundaries and invariants

| Gate | Baseline / requirement |
|---|---|
| WIRED | 202/288 (70.14%) as supplied; unchanged |
| VERIFIED | 0 as supplied; no theme-based promotion |
| PG16 | 4,859/4,859 green as supplied; not rerun here |
| Initial CSS | 8,889 B supplied / 9,724 B hard maximum; 835 B available |
| Entry JS / largest lazy JS | 28,015 / 124,732 B existing rollout ratchets; no new runtime deps |
| Roles | ADMIN, BUYER, AGENCY, WORKER only authenticated; PUBLIC unauthenticated |
| Money / security | ₹0 worker fee, DBT direct bank only, no wallet, BigInt/decimal-string paise, no Number conversion, keep RBAC, RLS, Maker ≠ Checker, MFA, consent, privacy, idempotency, provider fail-closed |
| Platform | Light Mode only, zero dark utilities/media variants, 44×44 actual tap targets at 375px, no new network font or package |
| Locales | en, te, hi, ta, kn; actual existing translations/locale attributes |

**Independently read at base:** web.css blob 75f08a7211f3647abae2f70aed6a4ba5083abb57; tokens.json 4e26f42e985f6398377628c5eea0abbd20535152; generator a4967ad7af9c74e23a3dd1286d4d8282e15ecede; src/index.css 054b74f0efb040da8b7ab33cc770c9de372c86b7; Button.tsx 5c530a886d316e5ef756e4e9124cda02892e0f31; MobileBottomDock.tsx 65d4e0611bcfc21a9fe1bc9dc38160c16ad6e7b9; ZeroFeeTrustShield.tsx d1f9ca8fe6732ac251576c8925eb52e5745a7ae7. GitHub authenticated file access succeeded; full git checkout did not. Candidate diff assembled only from byte-exact SHA-1 verified blobs; no ZIP or guessed context. Full compiled bundle, browser tests and PG16 were not run.

**Critical discoveries:** web.css is GENERATED, not canonical. The generator asserts native parity plus exactly 12 SVGs in the palette. Existing rollout gate freezes ui-kit/, docs/, server/, db/, package files and metadata; generic audit exceptions expressly exclude ui-kit/. Preserve old petrol/brass compatibility identifiers in CSS, Tailwind, TSX and native APIs. Never maintain two themes. Existing accent button active background uses decorative border; new Amber on that pale border is 4.3543:1 (normal AA FAIL). Replace it with pressed tint. Danger hover/active opacity is replaced with opaque fills. ZeroFeeTrustShield moves from brass to emerald without changing fee logic. Existing root TE override applied 1.55 to some elements while canonical TE token is 1.6; choose 1.6 consistently (intentional layout decision).

## 1. Canonical color table and contrast rules

WCAG 2.1 references: https://www.w3.org/TR/WCAG21/ (1.4.3, 1.4.6, 1.4.11, 2.4.7, 1.4.10, 1.4.12); https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html. Each normalized sRGB channel c <= 0.04045 maps to c/12.92; otherwise ((c+0.055)/1.055)^2.4. Relative luminance L = 0.2126R + 0.7152G + 0.0722B. Ratio = (Lighter+0.05)/(Darker+0.05). Historic 0.03928 cutoff gives identical results for these 8-bit values. Decisions use UNROUNDED results; four-decimal display below. Normal text AA >=4.5, AAA >=7; large text AA >=3, AAA >=4.5 (>=24 CSS px regular or >=18.667 CSS px bold). AtithiOps requires >=4.5 for all text, including KPI. Essential icons, active-control boundaries and focus indicators >=3 against adjacent colors; WCAG 2.1 1.4.11 is AA, no equivalent AAA non-text threshold. Decorative lines and disabled components exempt, but readable disabled text voluntarily required. No whole-app AA/AAA claim.

**Fixed anchors:** Primary #293A63, Deep Navy #1C2B4C, Surface #FFFFFF, Tint #EDF1FA, Emerald #166534, Amber #92400E, Crisis Red #991B1B, Border #C1CBE1. No raw component hex, opacity text, brand gradients, or duplicate custom props for chip/stripe/divider synonyms. Preserve existing shadow scale, geometry, spacing, safe-area, z-index and motion values; shadows are decorative. Token format/compatibility version remains 3.4.2; named paletteRevision porcelain-ink-hospitality-indigo-v1 identifies this intentional content change. New variables only for genuinely distinct interactions.

### 1.1 Exhaustive generated color inventory

Ratios against white and tint are mathematical color comparisons, not permitted-use claims. All border tokens except border-control are decorative even if a particular pairing reaches 3.

| CSS variable | Hex | Purpose | vs white | vs tint |
|---|---|---|---:|---:|
| --ao-canvas | #F6F8FC | Page canvas | 1.0632:1 | 1.0640:1 |
| --ao-surface | #FFFFFF | White card, input, sheet, modal | 1.0000:1 | 1.1313:1 |
| --ao-tonal | #EDF1FA | Indigo tint / segmented track / disabled / table header | 1.1313:1 | 1.0000:1 |
| --ao-tonal-soft | #F6F8FC | Recessed stripe / neutral empty panel | 1.0632:1 | 1.0640:1 |
| --ao-border | #C1CBE1 | Decorative card edge / divider; never an active control boundary | 1.6283:1 | 1.4393:1 |
| --ao-border-strong | #A6B3CF | Decorative strong divider / neutral chip outline | 2.1062:1 | 1.8618:1 |
| --ao-border-control | #687A9E | Required control boundary; never body text | 4.3155:1 | 3.8148:1 |
| --ao-ink | #1C2B4C | Deep Navy headline and body | 14.0067:1 | 12.3815:1 |
| --ao-ink-soft | #3F4F6E | Secondary body/label | 8.2195:1 | 7.2658:1 |
| --ao-muted | #52617A | Placeholder, captions and metadata | 6.2693:1 | 5.5419:1 |
| --ao-inverse | #FFFFFF | White label/icon on opaque dark fills | 1.0000:1 | 1.1313:1 |
| --ao-petrol | #293A63 | Hospitality Indigo primary / link / active dock indicator | 11.1721:1 | 9.8759:1 |
| --ao-petrol-dark | #1C2B4C | Deep Navy legacy primary dark / pressed | 14.0067:1 | 12.3815:1 |
| --ao-petrol-tint | #EDF1FA | Info / selected background | 1.1313:1 | 1.0000:1 |
| --ao-petrol-border | #C1CBE1 | Decorative indigo chip outline | 1.6283:1 | 1.4393:1 |
| --ao-brass | #92400E | Legacy accent foreground (Amber), not success | 7.0900:1 | 6.2674:1 |
| --ao-brass-tint | #FFFBEB | Accent tint | 1.0370:1 | 1.0909:1 |
| --ao-brass-border | #FCD34D | Decorative amber outline | 1.4419:1 | 1.2746:1 |
| --ao-brass-chart | #76501C | Ochre chart stroke, directly labelled | 7.1561:1 | 6.3258:1 |
| --ao-success-fg | #166534 | Emerald status / trust foreground | 7.1303:1 | 6.3030:1 |
| --ao-success-bg | #ECFDF5 | Success/trust background | 1.0534:1 | 1.0739:1 |
| --ao-success-border | #A7F3D0 | Decorative success chip edge | 1.2825:1 | 1.1337:1 |
| --ao-warn-fg | #92400E | Amber status foreground | 7.0900:1 | 6.2674:1 |
| --ao-warn-bg | #FFFBEB | Warning background | 1.0370:1 | 1.0909:1 |
| --ao-warn-border | #FCD34D | Decorative warning edge | 1.4419:1 | 1.2746:1 |
| --ao-danger-fg | #991B1B | Crisis Red / error text / danger fill / count badge | 8.3101:1 | 7.3459:1 |
| --ao-danger-bg | #FEF2F2 | Error banner/chip tint | 1.0939:1 | 1.0341:1 |
| --ao-danger-border | #FECACA | Decorative error chip edge | 1.4468:1 | 1.2789:1 |
| --ao-focus-ring | #293A63 | Indigo 2px outline with 2px offset | 11.1721:1 | 9.8759:1 |
| --ao-hover-tint | #EDF1FA | Secondary/tertiary/accent/dock hover | 1.1313:1 | 1.0000:1 |
| --ao-pressed-dark | #1C2B4C | Primary active/pressed Deep Navy | 14.0067:1 | 12.3815:1 |
| --ao-disabled-bg | #EDF1FA | Opaque disabled fill | 1.1313:1 | 1.0000:1 |
| --ao-disabled-fg | #52617A | Readable disabled label, no opacity | 6.2693:1 | 5.5419:1 |
| --ao-primary-hover | #243456 | Opaque primary hover | 12.3487:1 | 10.9159:1 |
| --ao-pressed-tint | #DFE6F6 | Secondary/tertiary/accent pressed / selection | 1.2510:1 | 1.1058:1 |
| --ao-danger-hover | #821919 | Opaque danger hover | 9.9893:1 | 8.8303:1 |
| --ao-danger-pressed | #701414 | Opaque danger active/pressed | 11.6724:1 | 10.3181:1 |


### 1.2 Text pair matrix

AAA/AA = normal text. Large only = not permitted as AtithiOps normal text; FAIL <3. Text on white/canvas/tint/pressed tint uses ink, secondary, muted, indigo, or a matching semantic foreground. Semantic tint uses its own foreground or dark ink. Additional comparisons below are diagnostic; do not pair a warning foreground with a success tint simply because it passes. Underline inline links; color alone does not reliably distinguish indigo links from dark navy text.

| Foreground | White | Canvas/stripe | Tint | Pressed tint | Success tint | Warning tint | Error tint |
|---|---:|---:|---:|---:|---:|---:|---:|
| ink | 14.0067:1 AAA | 13.1737:1 AAA | 12.3815:1 AAA | 11.1967:1 AAA | 13.2965:1 AAA | 13.5068:1 AAA | 12.8042:1 AAA |
| ink-soft | 8.2195:1 AAA | 7.7307:1 AAA | 7.2658:1 AAA | 6.5705:1 AA | 7.8027:1 AAA | 7.9261:1 AAA | 7.5139:1 AAA |
| muted | 6.2693:1 AA | 5.8964:1 AA | 5.5419:1 AA | 5.0116:1 AA | 5.9514:1 AA | 6.0455:1 AA | 5.7311:1 AA |
| petrol | 11.1721:1 AAA | 10.5078:1 AAA | 9.8759:1 AAA | 8.9308:1 AAA | 10.6057:1 AAA | 10.7734:1 AAA | 10.2130:1 AAA |
| success-fg | 7.1303:1 AAA | 6.7063:1 AA | 6.3030:1 AA | 5.6999:1 AA | 6.7688:1 AA | 6.8758:1 AA | 6.5182:1 AA |
| warn-fg | 7.0900:1 AAA | 6.6684:1 AA | 6.2674:1 AA | 5.6677:1 AA | 6.7305:1 AA | 6.8370:1 AA | 6.4814:1 AA |
| danger-fg | 8.3101:1 AAA | 7.8159:1 AAA | 7.3459:1 AAA | 6.6429:1 AA | 7.8887:1 AAA | 8.0135:1 AAA | 7.5966:1 AAA |
| brass-chart | 7.1561:1 AAA | 6.7306:1 AA | 6.3258:1 AA | 5.7205:1 AA | 6.7933:1 AA | 6.9007:1 AA | 6.5418:1 AA |


### 1.3 Solid fills, icons and control boundaries

| White inverse label/icon on fill | Ratio and normal text class | Fill vs canvas (UI >=3) |
|---|---:|---:|
| petrol | 11.1721:1 AAA | 10.5078:1 |
| primary-hover | 12.3487:1 AAA | 11.6143:1 |
| pressed-dark | 14.0067:1 AAA | 13.1737:1 |
| danger-fg | 8.3101:1 AAA | 7.8159:1 |
| danger-hover | 9.9893:1 AAA | 9.3952:1 |
| danger-pressed | 11.6724:1 AAA | 10.9783:1 |
| success-fg | 7.1303:1 AAA | 6.7063:1 |
| warn-fg | 7.0900:1 AAA | 6.6684:1 |


| Boundary/icon | White | Canvas/stripe | Tint | Pressed tint | Success tint | Warning tint | Error tint |
|---|---:|---:|---:|---:|---:|---:|---:|
| border-control | 4.3155:1 | 4.0589:1 | 3.8148:1 | 3.4498:1 | 4.0967:1 | 4.1615:1 | 3.9450:1 |
| focus-ring | 11.1721:1 | 10.5078:1 | 9.8759:1 | 8.9308:1 | 10.6057:1 | 10.7734:1 | 10.2130:1 |
| petrol | 11.1721:1 | 10.5078:1 | 9.8759:1 | 8.9308:1 | 10.6057:1 | 10.7734:1 | 10.2130:1 |
| success-fg | 7.1303:1 | 6.7063:1 | 6.3030:1 | 5.6999:1 | 6.7688:1 | 6.8758:1 | 6.5182:1 |
| warn-fg | 7.0900:1 | 6.6684:1 | 6.2674:1 | 5.6677:1 | 6.7305:1 | 6.8370:1 | 6.4814:1 |
| danger-fg | 8.3101:1 | 7.8159:1 | 7.3459:1 | 6.6429:1 | 7.8887:1 | 8.0135:1 | 7.5966:1 |


### 1.4 Chips, badges, stripes, dividers and interaction aliases

All names in triplets are --ao- tokens. Decorative borders do not identify controls. Semantic localized text and icons (supplemental) reflect actual state.

| Derived use | FG / BG / border | FG vs BG | Border vs BG |
|---|---|---:|---:|
| neutral/unknown/suppressed | ink-soft / tonal / border-strong | 7.2658:1 AAA | 1.8618:1 |
| info/active nav | petrol / petrol-tint / petrol-border | 9.8759:1 AAA | 1.4393:1 |
| legacy accent | brass / brass-tint / brass-border | 6.8370:1 AA | 1.3905:1 |
| success/confirmed/₹0 trust | success-fg / success-bg / success-border | 6.7688:1 AA | 1.2175:1 |
| warning/pending/stale/NOT_CONFIGURED | warn-fg / warn-bg / warn-border | 6.8370:1 AA | 1.3905:1 |
| error/rejected/blocked | danger-fg / danger-bg / danger-border | 7.5966:1 AAA | 1.3226:1 |
| disabled control | disabled-fg / disabled-bg / border-control | 5.5419:1 AA | 3.8148:1 |
| empty panel/zebra stripe | ink-soft / tonal-soft / border | 7.7307:1 AAA | 1.5314:1 |
| table header | ink / tonal / border | 12.3815:1 AAA | 1.4393:1 |
| card | ink / surface / border | 14.0067:1 AAA | 1.6283:1 |
| secondary default | ink / surface / border-control | 14.0067:1 AAA | 4.3155:1 |
| secondary hover | ink / hover-tint / border-control | 12.3815:1 AAA | 3.8148:1 |
| secondary pressed | ink / pressed-tint / border-control | 11.1967:1 AAA | 3.4498:1 |
| accent default | brass / brass-tint / brass | 6.8370:1 AA | 6.8370:1 |
| accent hover | brass / hover-tint / brass | 6.2674:1 AA | 6.2674:1 |
| accent pressed | brass / pressed-tint / brass | 5.6677:1 AA | 5.6677:1 |
| selection | ink / pressed-tint / border | 11.1967:1 AAA | 1.3016:1 |

- Dock notification count inverse/Crisis Red: 8.3101:1; display 99+ cap, accessible full count.
- Stripe vs white: 1.0632:1; tint header vs white: 1.1313:1; subtle divider vs white: 1.6283:1. All decorative, not selected/checked/error/focus markers. Border-control vs white 4.3155:1: passes UI AA, fails normal-text AA. Never text.
- Disabled text vs disabled fill: 5.5419:1 AA; no opacity/hover/actions. Disabled is not a semantic error.
- Focus: 2px solid focus-ring, 2px offset; ensure 4px exterior room and light surrounding surface. Against a dark surrounding surface use white inverse outline; if transitioning between dark fill and light surrounding surface keep light 2px gap. Never rely on indigo on navy. In forced colors retain system outline; never force-color-adjust:none. White vs dark fills given in §1.3. Scrim not contrast-bearing: Wave C existing color-mix uses 35% Ink on underlying page, inert background, no text on scrim; sheet sits on opaque white.
- Charts: indigo, ochre, emerald, amber, crisis red on white. Direct data labels/dashes/patterns + accessible table, no reliance on series hue discrimination. No eager chart imports.

### 1.5 Exact generated CSS declarations (replacement, not a second theme)

Modify canonical tokens.json and generator; verify generated web.css matches. Keep all non-color variables. Candidate includes generated web.css, ios.swift, android.kt.

~~~css
:root {
  --ao-canvas: #F6F8FC;
  --ao-surface: #FFFFFF;
  --ao-tonal: #EDF1FA;
  --ao-tonal-soft: #F6F8FC;
  --ao-border: #C1CBE1;
  --ao-border-strong: #A6B3CF;
  --ao-border-control: #687A9E;
  --ao-ink: #1C2B4C;
  --ao-ink-soft: #3F4F6E;
  --ao-muted: #52617A;
  --ao-inverse: #FFFFFF;
  --ao-petrol: #293A63;
  --ao-petrol-dark: #1C2B4C;
  --ao-petrol-tint: #EDF1FA;
  --ao-petrol-border: #C1CBE1;
  --ao-brass: #92400E;
  --ao-brass-tint: #FFFBEB;
  --ao-brass-border: #FCD34D;
  --ao-brass-chart: #76501C;
  --ao-success-fg: #166534;
  --ao-success-bg: #ECFDF5;
  --ao-success-border: #A7F3D0;
  --ao-warn-fg: #92400E;
  --ao-warn-bg: #FFFBEB;
  --ao-warn-border: #FCD34D;
  --ao-danger-fg: #991B1B;
  --ao-danger-bg: #FEF2F2;
  --ao-danger-border: #FECACA;
  --ao-focus-ring: #293A63;
  --ao-hover-tint: #EDF1FA;
  --ao-pressed-dark: #1C2B4C;
  --ao-disabled-bg: #EDF1FA;
  --ao-disabled-fg: #52617A;
  --ao-primary-hover: #243456;
  --ao-pressed-tint: #DFE6F6;
  --ao-danger-hover: #821919;
  --ao-danger-pressed: #701414;
  --ao-lh-en: 1.45;
  --ao-lh-te: 1.6;
  --ao-lh-hi: 1.55;
  --ao-lh-ta: 1.6;
  --ao-lh-kn: 1.6;
}
:lang(en) { line-height:var(--ao-lh-en); }
:lang(te) { line-height:var(--ao-lh-te); }
:lang(hi) { line-height:var(--ao-lh-hi); }
:lang(ta) { line-height:var(--ao-lh-ta); }
:lang(kn) { line-height:var(--ao-lh-kn); }
.ao-focus:focus-visible { outline:2px solid var(--ao-focus-ring); outline-offset:2px; }
.ao-touch-target { min-width:var(--ao-touch-min); min-height:var(--ao-touch-min); }
~~~

## 2. Component-by-component style matrix

Typography: preserve existing UI/display/mono stacks, add Tamil/Kannada system fallbacks, no external fonts. Body and label baseline 14px, forms 16px where possible to avoid iOS zoom, metadata >=12px (existing dock 11px only if legible at 200% text zoom). KPI 24–36px weight 600–700, dark ink. EN 1.45, HI 1.55, TE/TA/KN 1.6; never tighter on Indic control labels/cells/headings. Use logical spacing, min-width:0, wrap long IDs/words, no ellipsis/clamp of required content. Currency, counts, timestamps, IDs and numeric table cells use tabular-nums; don't force monospace on Indic prose. Use existing BigInt exact formatter, never Number(paise), unknown separate from actual zero. Spacing 4/8/12/16/24/32, radius 8/10/12/16/999, elevation 0–4 as base. 44×44 actual min-height/min-width clickable target, never fixed height.

| Component / actual mount | Default and geometry | Interactive states / behavior |
|---|---|---|
| SurfaceCard, .ao-card, Wave C surface/form | surface/ink/subtle border; elevation1–2, radius16, 16px pad mobile/24 desktop | Static card no hover cursor. Actionable card actual link/button, control border, tint hover, pressed tint, clear focus; no nested action trap. |
| KPI/finance/evidence tiles | surface + ink; muted label, tabular value, 16px pad, radius12; responsive minmax(0,1fr) | No invented totals/trends, privacy/k-anonymity preserved; UNKNOWN/SUPPRESSED distinct; real actions >=44px. |
| StatusPill tones neutral/petrol/brass/success/warn/danger | exact triplets §1.4, 12px text, pad4×10, 6px gap, pill radius, wrap | Static badge no hover/focus. Interactive filter real button 44px, aria-pressed + visible check/text. Labels reflect actual state; status not by color only. |
| Button primary, submit | inverse/indigo/indigo, radius10, >=44×44, px16 py8, semibold | enabled hover primary-hover, active pressed-dark, focus; disabled opaque disabled pair+control border, no action; busy prevents duplicate submit, aria-busy, visible label and decorative spinner. |
| Secondary button | ink/surface/control border | hover-tint/pressed-tint, retain control border; same disabled/focus/busy. |
| Tertiary / inline link | indigo text on explicit light surface; transparent button | hover-tint/pressed-tint; underline prose links, same focus & disabled, real action only. |
| Accent (legacy brass) | Amber/warn tint/Amber border | hover-tint/pressed-tint, no border-colored active fill; accent not success. |
| Danger button | inverse/Crisis Red/Crisis Red | opaque danger-hover/danger-pressed; no opacity, keep typed confirmation/MFA/CAS/role logic, no fake success. |
| Input/select/textarea, StandbyReplacementsPanel picker | surface/ink/control border1 radius8, width100%, min-width0, min-height44, px12 py8 | label, placeholder muted opacity1, native arrow; focus; invalid 2px danger FG + translated associated error, disabled opaque pair, readonly labeled; preserve name pickers and manual UUID fallback, never fabricate options. |
| Checkbox/radio/toggle/tab segment | actual label clickable >=44×44; 22px visual glyph permissible inside label, indigo accent-color; control boundary | checked mark inverse; pressed selected indigo/tint plus visible marker and native aria; appropriate roving tabindex for tablist only. |
| Focus (all roles, sheets and dock) | 2px outline + 2px offset, 4px uncut exterior | Keyboard visible, no outline-none without replacement, no obscuring dock/sticky header, restore trigger focus on dialog close; forced-colors. |
| Data table/Wave C .wavec-table | header tint/ink, white/stripe rows, decorative divider; cell 12px; numeric end alignment tabular; th scope, name | Desktop scannable; <640px existing same data row cards, no duplicate exposed screen-reader content; local overflow only; controls >=44; row selection explicit. Sorting, amounts, export semantics unchanged. |
| MobileBottomDock (src/ui), rail | surface, border-top, safe-area pad; five flex items min-width0, >=44×44, icon+wrapped label | inactive muted, hover ink/tint; selected indigo/tint + weight + underline, aria-current actual route only; disabled no enabled marker, preserve exact 99+ and full count. Reserve actual wrapped dock height; no sticky overlap/keypad obstruction. |
| Mobile sheet/native dialog | opaque surface/ink/control edge, radius top16, max-height85dvh, inner scroll, safe-area bottom >=16 | native dialog/inert background, aria-labelledby, restore focus, Escape only safe, close44, actions wrap; never dismiss pending operation as canceled. |
| ₹0 Worker Fee trust badge | emerald/success tint/success border; ShieldCheck + localized fee text, wrap | noninteractive; no paid/VERIFIED claim; no DBT wallet or fee behavior changed. |
| Empty/no rows | stripe + ink-soft + decorative dashed border; pad16 radius10 | localized truthful state, real next action or retry only; don't use zero for missing. |
| Loading/sync | white/tint, ink/muted, indigo icon; decorative skeleton | aria-busy and meaningful polite status, retain stale evidence only with explicit stale label; reduce motion, no fake data. |
| Error/crisis banner | crisis text+tint+decorative edge, 4px crisis accent, pad12–16 | role=alert for new failure; actionable localized remediation; distinguish 401 sign in,403 denied,409 conflict,422 validation,503 NOT_CONFIGURED. No raw sensitive response. |
| Warning/offline/pending config | amber triplet + 4px amber accent | visible status/icon, genuine retry only, no optimistic persistence. |
| Success/completion | emerald triplet + 4px emerald accent | only persisted evidence, polite status, no optimistic paid/verified. |
| Charts/exports | existing lazy chart library, direct labels/table, tabular nums | preserve exact data, masking, totals; patterns/dashes; no eager chart import. |

## 3. Exact reuse blocks for remaining route cohorts

Foundation candidate changes tokens/generator/native/SVG assets, existing Button, ZeroFeeTrustShield, MobileBottomDock, src/index.css, PWA theme color and lazy Wave C stylesheet. SurfaceCard and StatusPill automatically inherit the new palette via legacy compatibility keys. Keep existing props/type unions, queries, routes and event logic. The following CSS is the precise route-local recipe when an equivalent selector is absent. Import only rules actually used into the existing lazy stylesheet, not wholesale into initial CSS.

~~~css
.ao-field { min-width:0; display:grid; gap:4px; }
.ao-field :is(input,select,textarea) {
  box-sizing:border-box; width:100%; max-width:100%; min-width:0;
  min-height:44px; padding:8px 12px; font:inherit;
  background:var(--ao-surface); color:var(--ao-ink);
  border:1px solid var(--ao-border-control); border-radius:var(--ao-radius-sm);
}
.ao-field :is(input,textarea)::placeholder { color:var(--ao-muted); opacity:1; }
.ao-field :is(input,select,textarea)[aria-invalid="true"] { border:2px solid var(--ao-danger-fg); }
.ao-field :is(input,select,textarea):disabled { background:var(--ao-disabled-bg); color:var(--ao-disabled-fg); opacity:1; }
.ao-field-error { color:var(--ao-danger-fg); overflow-wrap:anywhere; }
.ao-pane-table { max-width:100%; overflow-x:auto; padding:4px; }
.ao-pane-table table { border-collapse:collapse; width:100%; }
.ao-pane-table th { background:var(--ao-tonal); color:var(--ao-ink); text-align:start; }
.ao-pane-table :is(th,td) { padding:12px; border-bottom:1px solid var(--ao-border); overflow-wrap:anywhere; }
.ao-pane-table tbody tr:nth-child(even) td { background:var(--ao-tonal-soft); }
.ao-pane-table [data-numeric] { text-align:end; font-variant-numeric:tabular-nums; }
.ao-note { min-width:0; padding:12px 16px; border:1px solid var(--ao-border);
  border-radius:var(--ao-radius-md); background:var(--ao-tonal-soft); color:var(--ao-ink-soft); overflow-wrap:anywhere; }
.ao-note[data-tone="error"] { background:var(--ao-danger-bg); color:var(--ao-danger-fg); border-inline-start:4px solid var(--ao-danger-fg); }
.ao-note[data-tone="warning"] { background:var(--ao-warn-bg); color:var(--ao-warn-fg); border-inline-start:4px solid var(--ao-warn-fg); }
.ao-note[data-tone="success"] { background:var(--ao-success-bg); color:var(--ao-success-fg); border-inline-start:4px solid var(--ao-success-fg); }
.ao-sheet { box-sizing:border-box; max-width:100%; max-height:85dvh; overflow:auto;
  color:var(--ao-ink); background:var(--ao-surface); border:1px solid var(--ao-border-control);
  border-radius:var(--ao-radius-card); padding:16px 16px max(16px,env(safe-area-inset-bottom)); }
@media(max-width:639px) { .ao-sheet { width:100%; margin:auto 0 0; border-radius:16px 16px 0 0; } }
~~~

Controlled presentation (caller passes translated text, real data/options and actual existing API handlers; no hardcoded enum copy, fixtures or optimistic writes):

~~~tsx
import { useId } from 'react';
type Option = { value:string; label:string };
export function TokenSelect({label,value,options,error,disabled,onChange}:{
  label:string; value:string; options:readonly Option[]; error?:string;
  disabled:boolean; onChange:(value:string)=>void;
}) {
  const id=useId();
  return <div className="ao-field">
    <label htmlFor={id}>{label}</label>
    <select id={id} className="ao-focus" value={value} disabled={disabled}
      aria-invalid={Boolean(error)} aria-describedby={error?id+'-error':undefined}
      onChange={event=>onChange(event.currentTarget.value)}>
      {options.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
    {error && <span id={id+'-error'} className="ao-field-error">{error}</span>}
  </div>;
}
export function TokenFeedback({tone,text}:{
  tone:'empty'|'loading'|'error'|'warning'|'success'; text:string;
}) {
  return <div className="ao-note" data-tone={tone}
    role={tone==='error'?'alert':tone==='loading'||tone==='success'?'status':undefined}>{text}</div>;
}
~~~

Use current primitives from src/ui; don't duplicate them. Preserve FinalSixOpsPanel Landmark bank icon and formatExactInrFromPaiseBigInt aggregation, StandbyReplacementsPanel human-readable pickers, and MobileBottomDock wrapping. Never alter data logic in a style-only migration. Existing translations provide labels, options, errors, currency meaning. When no option selected include explicit no-selection option from actual locale and form requirement; do not preselect a worker.

## 4. Exact phased execution

### P0 — pristine baseline

Run in full git-native checkout. Record base SHA, status, node/npm versions, lock hash, route status inventory and CI jobs; if calculated baseline differs from supplied 8,889 B, stop and reconcile.

~~~bash
git rev-parse HEAD
test "$(git rev-parse HEAD)" = 75a6d31b90280b1180efd27d3121f5300b6eac83
test -z "$(git status --porcelain)"
npm ci
npm run build
node ui-kit/scripts/generate-tokens.mjs --check
node scripts/check-ui-rollout-gates.mjs
npm run lint
~~~

### P1 — explicit owner unfreeze, exact blobs only

Owner must explicitly approve only the precise diff of canonical palette/generator/generated/native/media/12 SVGs, new spec and narrow freeze-gate change. **Do not remove ui-kit/ or docs/ from FROZEN_PATHS; never remove the never-audit-exempt prefixes; never disable the gate or add wildcard exceptions.** Candidate includes dedicated path→exact new Git blob SHA exceptions checked ahead of existing maps; deletion/mutation does not pass. It is a proposal, not an approved waiver. The older frozen mandate remains enforced outside this narrow content-bound change. Do not add ui-kit to generic audit exemptions. Preserve all previous CI guards and package lock. Keep old v3.4.2 compatibility identifier, paletteRevision separately. Owner review before applying.

~~~bash
git apply --check PORCELAIN_AND_INK_75a6d31_candidate.patch
git apply --index PORCELAIN_AND_INK_75a6d31_candidate.patch
git diff --cached --check
node ui-kit/scripts/generate-tokens.mjs --check
~~~

Check the generated artifacts; if ever intentionally editing canonical values, regenerate all three outputs and recolor all 12 assets simultaneously from originals (no cascading substitutions). Keep SVG path geometry, image count and strict palette gate. No permissive legacy colors whitelist. Media pack references match palette. PWA theme/background and index meta canvas align; do not change cache policy/providers.

### P2 — shared primitives and byte checkpoint

Candidate adjusts state-specific Button, Emerald trust, dock current marker, Light Mode color-scheme, Indic line-height and existing Wave C lazy CSS. Review actual component callers and className overrides. Source index scans ../src and ../ui-kit: Tailwind candidates in lazy route TSX may still inflate entry CSS. Reuse existing utilities; use scoped route CSS for unique selectors. No new runtime CSS library, global duplicate palette, eager route import or broad resets. Build and run gate.

### P3 — role-by-role adoption across 288 destinations

Inventory actual registry and rendered shell; map destination ID, role, wiring status, source, tone pairs and control states. Process ADMIN high-risk finance/governance/approvals/SOS first; BUYER bookings/payments; AGENCY roster/quotes/standby; WORKER scan/schedule/earnings/consent; PUBLIC policy/auth. One cohort commit and build per role. Preserve DB state, role guards, route inventory, all tests; unavailable remains unavailable. No fake data or claim of operational readiness. Inspect CSS, JSX classes, inline style/SVG, chart colors and all states; replace only by semantic context. Diagnostic commands (not automatic replacements):

~~~bash
rg -n --glob '*.{css,tsx,ts}' '(#[0-9A-Fa-f]{3,8}\b|rgba?\(|hsla?\(|color-mix\(|opacity-|bg-white|text-(gray|slate)-|--ao-(border|border-strong|border-control))' src
rg -n --glob '*.{tsx,css,ts}' '(truncate|whitespace-nowrap|line-clamp|outline-none|dark:|prefers-color-scheme\s*:\s*dark|color-scheme\s*:\s*dark)' src index.html
rg -n 'initialCssGzBytes|entryJsGzBytes|largestLazyChunkGzBytes' scripts/ui-rollout-baseline.json
~~~

Production dark variants zero; no active body text using border variables; no new raw component hex; no unsafe foreground opacity; no truncation of meaningful Indic labels. Keep literal PWA metadata color reviewed. Do not touch FinalSixOpsPanel or StandbyReplacementsPanel behavior.

### P4 — verification and refreeze

Run exact existing .github/workflows/ci.yml verify, postgres16 (live app_runtime/PG16), e2e jobs; run npm run lint, npm run build, node ui-kit/scripts/generate-tokens.mjs --check, node scripts/check-ui-rollout-gates.mjs, npm audit --omit=dev --audit-level=moderate. Do not weaken tests/decrease count/skip/vacuous. Per-cohort rehash only edited entries in inherited exact-blob manifest, not unrelated files. Restricted candidate map automatically refreezes those precise bytes; any further token change requires new owner approval. No route state promotion.

### CSS budget gates (numeric stop criteria)

Base supplied 8,889 B; absolute 9,724 B; headroom 835 B. Suggested engineering quotas below are **not measured results**. Each checkpoint independently measures whole compiled entry CSS sum; compressed byte differences are non-additive.

| Checkpoint | Cumulative gzip maximum | Uplift vs supplied base |
|---|---:|---:|
| P0 baseline | 8,889 B | 0 |
| P1 token/gen | 9,089 B | +200 B |
| P2 shared primitive/base | 9,339 B | +450 B |
| P3 role-cohort completion | 9,589 B | +700 B |
| P4 release soft target | 9,589 B | +700 B |
| Hard VETO | 9,724 B | +835 B |

Reserve 135 bytes at soft target. If stage quota exceeded HOLD; reclaim proven duplicate/unused selectors, reduce Tailwind candidate churn, move unique styles into already-lazy route CSS; build and measure. Never remove live selectors without coverage, alter compressor or bypass ratchets. Hard maximum exceeded by one byte = VETO. Existing entry JS 28,015 B/largest lazy JS 124,732 B; Wave C route CSS <=8 KiB and route JS <=32 KiB in existing mandate; stricter gate wins. Keep Workbox out of authenticated API data / heavy route and locale precache; compare actual built SW manifest, HOLD on preexisting mismatch. Never assume tree-shaking removes global styles. Gate uses Node gzipSync over full assets, not Vite rounded console.

After build use authoritative scripts/check-ui-rollout-gates.mjs, optionally this diagnostic for independent full initial CSS sum and SHA:

~~~bash
node --input-type=module <<'JS'
import fs from 'node:fs';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const root=path.resolve('dist');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const links=[...html.matchAll(/<link\b[^>]*>/gi)].map(x=>x[0]);
const files=[...new Set(links.filter(x=>/\brel\s*=\s*["']stylesheet["']/i.test(x)).map(x=>{
  const href=x.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
  if(!href||/^(?:https?:|\/\/)/i.test(href)) throw Error('Unaccounted stylesheet');
  const file=path.resolve(root,href.split(/[?#]/)[0].replace(/^\.?(\/)+/,''));
  if(!file.startsWith(root+path.sep)) throw Error('Unexpected CSS path');
  return file;
}))];
if(!files.length) throw Error('No compiled initial CSS');
let sum=0;
for(const file of files){
  const buf=fs.readFileSync(file),g=gzipSync(buf).length;sum+=g;
  console.log(path.relative(root,file),buf.length,g,createHash('sha256').update(buf).digest('hex'));
}
console.log({initialCssGzBytes:sum,headroom:9724-sum});
if(sum>9724) process.exitCode=1;
JS
~~~

**Measured only on source blobs (Node default gzip)**: web.css 1,862 → 1,906 B (+44); src/index.css 686 → 759 B (+73); lazy Wave C CSS 4,265 → 4,420 B (+155). These are standalone source figures, NOT compiled initial CSS, and not additive. Full build unavailable here; no claim of budget pass.

## 5. Acceptance evidence

| Gate | Required verification |
|---|---|
| Token generator | 92/92 unrounded mandatory contrasts (includes existing 15 checks); 12/12 SVGs; deterministic web/iOS/Android --check; expanded diagnostic matrices in this document. |
| Freeze | exact proposed blob map and approved paths, existing exclusions unchanged, no unrelated changes/deletions, frozen API/SQL/deps/lockfile unchanged, baseline unchanged. |
| UI reflow | 375×812 primary, 320×568 reflow, 1280×800 desktop, 200% text resize and zoom; all five locales; no clipping, glyph collision, horizontal document overflow, hidden CTA or dock overlap. Local required table overflow keyboard-accessible. |
| Browser states | hover/pressed/focus/disabled/invalid/loading/empty/error/stale/success; keyboard Tab/Shift+Tab/Enter/Space; modal focus/restore, Escape safe only; touch tests; dark OS preference still light; reduced motion and forced-colors focus. |
| Touch | actual clickable bounds >=44×44 each axis; label is actual checkbox hit area; no target overlap; static chips not interactive. |
| Contrast | computed colors incl composited surroundings with axe WCAG2A/AA and manual inspection; every text >=4.5, required active UI>=3, no color-only signal, no claim of full AA from automated scans. |
| Locale | document/subtree lang; correct EN/HI/TE/TA/KN line-heights; wrap dock labels and option names; translated validation/status; no clipped Indic marks at 200%. |
| Money | exact BigInt values >Number.MAX_SAFE_INTEGER, negative/refund paise, actual zero vs null, INR tabular; no worker fee/wallet and DBT unchanged. |
| Wiring/security | 288 unique destination IDs; 202 WIRED / 0 VERIFIED unchanged; role/tenant/RLS, consent, MFA, idempotency and provider fail-closed evidence; no UI stubs pretending to persist. |
| CI | verify, postgres16, e2e green on exact SHA; 4,859 previous contract tests pass plus additions, no skips/vacuous; npm audit --omit=dev --audit-level=moderate passes. |
| PWA | manifest/index #F6F8FC; offline shell and SW update/cache tested, no API/auth caching and no new eager Wave C/locale assets. |
| Performance | actual compiled initial CSS <=9,724, no JS/lazy ratchet regression, per-stage asset proof. |
| Approval | explicit owner consent for frozen files, peer review, no remote changes before approval; refreeze precise content. |

For every destination record ID/role/locale, actual route, source, wiring truth, screenshot 375+1280 and 200%, computed contrast and touch dimensions, axe/keyboard result, persisted route proof unchanged, build asset bytes and PASS/FAIL/NOT RUN. Any required NOT RUN or failure = HOLD; freeze/privacy/security/money/test-weakening/dark or byte cap breach = VETO. Rollback cohesive commits (including matching exact blob map changes) using owner-approved Git revert and full rebuilt checks; no DB/data rollback required for a visual-only change.

## 6. Brutal release verdict

Design contract ready; foundation patch is a precise candidate, not a release certificate for 288 routes. Approved color pairings are normal-text AA but not universally AAA (Amber/Emerald semantic tints and muted disabled metadata are intentionally AA-only). Border/stripe are decorative. Full checkout/build/browser/PG16 gate and explicit owner unfreeze are mandatory. Keep VERIFIED at 0. No 10/10 implementation rating without that evidence.
