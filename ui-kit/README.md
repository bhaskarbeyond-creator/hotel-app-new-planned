# AtithiOps V3.4.2 — Hospitality Intelligence Reusable UI Kit (`ui-kit/`)

> **Status:** Design Kit **ONLY** · **Version `3.4.2`** — **ZERO changes** to application code (`src/`, `server/`, `db/`, `package.json`, `package-lock.json`).
> **Baseline:** Approved V3 "Hospitality Intelligence" direction · **Light Mode ONLY (NO dark mode)**.
> **Platforms:** **Web** (CSS / React / Tailwind v4) · **Android** (Jetpack Compose / Material 3) · **iOS** (SwiftUI / Human Interface Guidelines).

---

## Folder Structure

```text
ui-kit/
├── README.md                          # Architecture, rules, adoption guide (v3.4.2)
├── tokens/
│   ├── tokens.json                    # DTCG-inspired AtithiOps token format ($value/$type/$extensions, v3.4.2)
│   ├── elevation-motion-z.json        # Parity-checked elevation 0..4, motion, z-index, breakpoints (ref -> media-packs.json icons)
│   ├── media-packs.json               # Canonical Brand Mark vs native UI icons, motion, M3 privacy, charts, 12 multi-tone SVGs (v3.4.2)
│   ├── web.css                        # Generated CSS custom properties + elevation/motion/z/bp/Indic/reduced-motion
│   ├── ios.swift                      # Generated SwiftUI AtithiTheme tokens (44pt + Dynamic Type + elevation/motion/z/bp/Indic)
│   └── android.kt                     # Generated Jetpack Compose M3 tokens (48dp + FontFamily + Indic lineHeightSp + elevation/motion/z/bp)
├── illustrations/
│   ├── LICENSE                        # MIT license — original in-house AtithiOps geometric SVG authorship
│   └── *.svg                          # 12 lightweight multi-tone Light-Mode-only geometric SVG illustrations
├── scripts/
│   └── generate-tokens.mjs            # Deterministic generator (0 npm deps, CRLF-safe) + SVG palette, unrounded WCAG AA, source light-mode, parity & drift gates
├── components/
│   └── COMPONENT_CATALOG.md           # 100 universal elements × 12 families × 17 UX states × 3 platforms (v3.4.2)
└── preview/
    └── index.html                     # Mobile-safe live gallery (system fonts default; optional webfonts commented out)
```

---

## Non-Negotiable Visual & Trust Rules

1. **Light Mode Exclusively:** Warm alabaster `#F7F5F0` → porcelain `#FFFDFC` → tonal `#EFEEE9` → hairline `#E2DED6`. Zero dark mode anywhere (enforced at both source JSON and generated output in `generate-tokens.mjs`).
2. **Contrast Lockdown (WCAG 2.1 AA, Unrounded):** Never place white text on brass/gold or muted mint `< 14px`. Brass text (`#7A4E14`) sits strictly on `#FBF4E6` tint (`6.55:1` contrast). Chart strokes and graphical series use `brassChart` `#8C6226` (`5.32:1` contrast on `#FFFDFC`, passing WCAG 1.4.11). `border.control` (`#7D766A`: `4.43:1` on card, `4.13:1` on canvas) is strictly **border-only** — never body text.
3. **One Brand Mark & Native System Icons:** One shared `AtithiOps` geometric monogram emblem across all products. UI system icons stay native-idiomatic: `lucide-react` on Web (`strokeWidthPx: 1.75`, Web-only), `Material Symbols Rounded` on Android, and `SF Symbols` on iOS. Typography pairs `Fraunces` (display KPIs) + `Inter` (UI, `Noto Sans Telugu` / `Devanagari` fallbacks) + `IBM Plex Mono` (`tabular-nums` for every `₹` amount, ID, and timer), with crisp offline-safe system fallbacks.
4. **Platform Touch Targets & Indic Safety:** **Web `44×44px`** · **iOS `44×44pt`** · **Android `48×48dp`**. Always use `minHeight` (never fixed `height`) with Indic line-heights (`en: 1.45`, `te: 1.6`, `hi: 1.55`) so Telugu/Devanagari matras never clip at 200% font scale.
5. **Honest Financial & Security Copy:**
   - Separate **guaranteed earnings** (`₹850`) from **conditional incentives** (`+₹100 if ≥90% QR & ≥4★`).
   - Show **human copy** (`Scan check-in QR`, `GST Registration`) — never raw API enums like `CLOCK_QR` or `GST_REG` in worker-facing UI.
   - Always render **disabled** unauthorized/maker-checker buttons with clear explanation (`You requested this change (403)`).
   - Never expose raw Aadhaar/PAN/OTP/phone/email/bank/exact GPS — masked last-4 (`••••4821`) only.
6. **Privacy-Hardened Analytics & Legend Every Viz:** Every chart shows scale/window/unit, and funnel charts show **both** cumulative `%` and **per-step `%` drop** (`−10.0%` / `−11.1%` / `−12.5%`). M3 zone maps enforce `k >= 5`, minimum 60-minute bucketing, rounded count bands, overlapping-query delta suppression, and cooldown/rate-limiting against differencing attacks.
7. **Zero App Coupling:** Nothing in `src/` imports `ui-kit/` yet. Implementation begins only after **unanimous `10 / 10` acceptance** from all 3 brutal auditors (`arena.ai`, DeepSeek, ChatGPT).
8. **Token Format Note:** Token manifests use the **DTCG-inspired AtithiOps token format** (`$value`, `$type`, and `$extensions.com.atithiops`) with pragmatic hex/number/CSS-string leaf values rather than strict DTCG 2025.10 color/dimension object serialization.
