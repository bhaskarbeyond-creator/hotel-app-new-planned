# AtithiOps V3 — Hospitality Intelligence Reusable UI Kit (`ui-kit/`)

> **Status:** Design Kit **ONLY** — **ZERO changes** to application code (`src/`, `server/`, `db/`, `package.json`, `package-lock.json`).
> **Baseline:** Approved V3 "Hospitality Intelligence" direction · **Light Mode ONLY (NO dark mode)**.
> **Platforms:** **Web** (CSS / React / Tailwind v4) · **Android** (Jetpack Compose / Material 3) · **iOS** (SwiftUI / Human Interface Guidelines).

---

## Folder Structure

```text
ui-kit/
├── README.md                          # Architecture, rules, adoption guide
├── tokens/
│   ├── tokens.json                    # W3C DTCG single source of truth
│   ├── elevation-motion-z.json        # Breakpoints, z-index, elevation 0..4, motion, icons
│   ├── media-packs.json               # Approved Icon/Motion/Map/Infographic/SVG packs
│   ├── web.css                        # Generated CSS custom properties + reduced-motion
│   ├── ios.swift                      # Generated SwiftUI AtithiTheme tokens (44pt)
│   └── android.kt                     # Generated Jetpack Compose M3 tokens (48dp)
├── scripts/
│   └── generate-tokens.mjs            # Deterministic generator + WCAG AA + dark-mode ban gate
├── components/
│   └── COMPONENT_CATALOG.md           # 100 universal elements × 12 families × 17 UX states × 3 platforms
└── preview/
    └── index.html                     # Live interactive component library preview (0 deps)
```

---

## Non-Negotiable Visual & Trust Rules

1. **Light Mode Exclusively:** Warm alabaster `#F7F5F0` → porcelain `#FFFDFC` → tonal `#EFEEE9` → hairline `#E2DED6`. Zero dark mode anywhere.
2. **Contrast Lockdown (WCAG 2.1 AA):** Never place white text on brass/gold or muted mint `< 14px`. Brass text (`#7A4E14`) sits strictly on `#FBF4E6` tint (`6.9:1` contrast). `#B99760` is strictly for chart strokes.
3. **One Brand Mark & Type System:** Single `AtithiOps` monogram emblem across all 5 products. `Fraunces` (display KPIs) + `Inter` (UI, `Noto Sans Telugu` / `Devanagari` fallbacks) + `IBM Plex Mono` (`tabular-nums` for every `₹` amount, ID, and timer).
4. **Platform Touch Targets:** **Web `44×44px`** · **iOS `44×44pt`** · **Android `48×48dp`**.
5. **Honest Financial & Security Copy:**
   - Separate **guaranteed earnings** (`₹850`) from **conditional incentives** (`+₹100 if ≥90% QR & ≥4★`).
   - Show **human copy** (`Scan check-in QR`, `GST Registration`) — never raw API enums like `CLOCK_QR` or `GST_REG` in worker-facing UI.
   - Always render **disabled** unauthorized/maker-checker buttons with clear explanation (`You requested this change (403)`).
   - Never expose raw Aadhaar/PAN/OTP/phone/email/bank/exact GPS — masked last-4 (`••••4821`) only.
6. **Exact Math & Legend Every Viz:** Every chart shows scale/window/unit, and funnel charts show **both** cumulative `%` and **per-step `%` drop** (`−10.0%` / `−11.1%` / `−12.5%`).
7. **Zero App Coupling:** Nothing in `src/` imports `ui-kit/` yet. Implementation begins only after **unanimous `10 / 10` acceptance** from all 3 brutal auditors (`arena.ai`, DeepSeek, ChatGPT).
