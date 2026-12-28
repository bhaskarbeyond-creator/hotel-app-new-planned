#!/usr/bin/env node
/**
 * AtithiOps V3 Universal UI Kit — Deterministic Token Generator & Quality Gate (v3.4.2)
 *
 * Single source of truth: ui-kit/tokens/tokens.json (+ parity-verified elevation-motion-z.json & media-packs.json)
 * Format: DTCG-inspired AtithiOps token format ($value, $type, $extensions.com.atithiops).
 * Outputs:
 *   - ui-kit/tokens/web.css
 *   - ui-kit/tokens/ios.swift
 *   - ui-kit/tokens/android.kt
 *
 * Built-in gates:
 *   1. Source-level Light-Mode-Only assertion (meta.mode === "light-only", invariants.darkMode === false)
 *   2. Cross-file version, DTCG-inspired $extensions & canonical token parity assertions
 *   3. Border-only constraint assertion on color.border.control
 *   4. Unrounded mathematical WCAG 2.1 AA contrast matrix (15/15 pairs evaluated BEFORE display rounding)
 *   5. Automated SVG palette-hygiene gate (12/12 SVGs, zero off-palette hexes vs tokens.json)
 *   6. Generated-output dark-mode ban lint
 *   7. --check mode for CI drift detection with CRLF -> LF normalization (exits 1 if any output diverges)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tokensDir = path.resolve(__dirname, '..', 'tokens');
const checkOnly = process.argv.includes('--check');

const tokens = JSON.parse(fs.readFileSync(path.join(tokensDir, 'tokens.json'), 'utf8'));
const layout = JSON.parse(fs.readFileSync(path.join(tokensDir, 'elevation-motion-z.json'), 'utf8'));
const mediaPacks = JSON.parse(fs.readFileSync(path.join(tokensDir, 'media-packs.json'), 'utf8'));

// Helper to unwrap W3C DTCG { $value } leaves seamlessly
const val = (node) => (node && typeof node === 'object' && '$value' in node ? node.$value : node);
const ext = (node) => node?.$extensions?.['com.atithiops'];
const normalizeLf = (text) => text.replace(/\r\n/g, '\n');

function failGate(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Gate 1: Source-level Light-Mode-Only Assertion (runs BEFORE any generation)
// ---------------------------------------------------------------------------
if (tokens.meta?.mode !== 'light-only') {
  failGate(`Source light-mode assertion failed: tokens.json meta.mode must be "light-only" (got ${JSON.stringify(tokens.meta?.mode)}).`);
}
if (tokens.meta?.invariants?.darkMode !== false) {
  failGate(`Source light-mode assertion failed: tokens.json meta.invariants.darkMode must be false (got ${JSON.stringify(tokens.meta?.invariants?.darkMode)}).`);
}
if (layout.meta?.mode !== 'light-only') {
  failGate(`Source light-mode assertion failed: elevation-motion-z.json meta.mode must be "light-only" (got ${JSON.stringify(layout.meta?.mode)}).`);
}
if (mediaPacks.meta?.mode !== 'light-only') {
  failGate(`Source light-mode assertion failed: media-packs.json meta.mode must be "light-only" (got ${JSON.stringify(mediaPacks.meta?.mode)}).`);
}
console.log('SOURCE LIGHT-MODE ASSERTION: PASS (tokens.json + elevation-motion-z.json + media-packs.json === "light-only")');

// ---------------------------------------------------------------------------
// Gate 2: Cross-file Version, DTCG $extensions & Canonical Token Parity
// ---------------------------------------------------------------------------
const versions = {
  'tokens.json': tokens.meta?.version,
  'elevation-motion-z.json': layout.meta?.version,
  'media-packs.json': mediaPacks.meta?.version,
};
const uniqueVersions = new Set(Object.values(versions));
if (uniqueVersions.size !== 1 || !tokens.meta?.version) {
  failGate(`Version mismatch across token manifests: ${JSON.stringify(versions)}`);
}

const borderControlExt = ext(tokens.color.border.control);
if (borderControlExt?.usage !== 'border-only' || borderControlExt?.allowBodyText !== false) {
  failGate('color.border.control must declare $extensions.com.atithiops usage="border-only" and allowBodyText=false.');
}

const canonicalSections = [
  ['elevation', tokens.elevation, layout.elevation],
  ['zIndex', tokens.zIndex, layout.zIndex],
  ['breakpoints', tokens.breakpoints, layout.breakpoints],
  ['motion.durationsMs', tokens.motion.durationsMs, layout.motion.durationsMs],
  ['motion.easings', tokens.motion.easings, layout.motion.easings],
  ['motion.spring', tokens.motion.spring, layout.motion.spring],
];
for (const [label, a, b] of canonicalSections) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    failGate(`Parity mismatch in "${label}" between tokens.json and elevation-motion-z.json.`);
  }
}

for (const [k, v] of Object.entries(tokens.motion.durationsMs)) {
  if (mediaPacks.motion?.durationsMs?.[k] !== val(v)) {
    failGate(`Parity mismatch in media-packs.json motion.durationsMs.${k} (expected ${val(v)}, got ${mediaPacks.motion?.durationsMs?.[k]}).`);
  }
}
for (const [k, v] of Object.entries(tokens.motion.easings)) {
  if (mediaPacks.motion?.easings?.[k] !== val(v)) {
    failGate(`Parity mismatch in media-packs.json motion.easings.${k}.`);
  }
}
if ('iconography' in layout) {
  failGate('Duplicated "iconography" block must not exist in elevation-motion-z.json; use iconographyRef -> media-packs.json#/icons.');
}
console.log(`PARITY ASSERTION: PASS (version ${tokens.meta.version}, DTCG $extensions, border-only constraint, elevation 0..4, motion, zIndex 0..100, breakpoints xs..2xl)`);

// ---------------------------------------------------------------------------
// Gate 3: Unrounded Mathematical WCAG 2.1 AA Contrast Matrix (15/15 pairs)
// ---------------------------------------------------------------------------
function relLum(hex) {
  const clean = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => {
    const v = parseInt(clean.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

// Returns UNROUNDED contrast ratio so borderline pairs can never falsely pass via rounding.
function contrastRatio(fg, bg) {
  const l1 = relLum(fg);
  const l2 = relLum(bg);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

const c = tokens.color;
const contrastChecks = [
  ['ink / canvas', val(c.text.primary), val(c.surface.canvas), 4.5],
  ['ink / card', val(c.text.primary), val(c.surface.card), 4.5],
  ['secondary / card', val(c.text.secondary), val(c.surface.card), 4.5],
  ['muted / card', val(c.text.muted), val(c.surface.card), 4.5],
  ['petrol / card', val(c.brand.petrol), val(c.surface.card), 4.5],
  ['petrol / petrolTint', val(c.brand.petrol), val(c.brand.petrolTint), 4.5],
  ['inverse / petrol', val(c.text.inverse), val(c.brand.petrol), 4.5],
  ['brass / brassTint', val(c.brand.brass), val(c.brand.brassTint), 4.5],
  ['successFg / successBg', val(c.semantic.success.fg), val(c.semantic.success.bg), 4.5],
  ['warnFg / warnBg', val(c.semantic.warning.fg), val(c.semantic.warning.bg), 4.5],
  ['dangerFg / dangerBg', val(c.semantic.danger.fg), val(c.semantic.danger.bg), 4.5],
  ['brassChart / card (UI 3:1)', val(c.brand.brassChart), val(c.surface.card), 3.0],
  ['border.control / card (UI 3:1)', val(c.border.control), val(c.surface.card), 3.0],
  ['border.control / canvas (UI 3:1)', val(c.border.control), val(c.surface.canvas), 3.0],
  ['disabledFg / disabledBg (4.5:1)', val(tokens.interaction.disabledFg), val(tokens.interaction.disabledBg), 4.5],
];

let failed = false;
console.log('=== WCAG 2.1 AA Contrast Matrix (unrounded threshold check) ===');
for (const [label, fg, bg, min] of contrastChecks) {
  const rawRatio = contrastRatio(fg, bg);
  const ok = rawRatio >= min;
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(32)} ${fg} on ${bg}  =  ${rawRatio.toFixed(2)}:1 (min ${min.toFixed(1)}:1)`);
}
if (failed) {
  failGate('One or more contrast checks failed (evaluated unrounded).');
}

// Extract unwrapped token groups
const sp = tokens.spacing;
const rad = tokens.radius;
const elev = tokens.elevation;
const mot = tokens.motion;
const z = tokens.zIndex;
const bp = tokens.breakpoints;
const ty = tokens.typography;
const tt = tokens.touchTarget;
const sa = tokens.safeArea;
const inter = tokens.interaction;

const version = tokens.meta.version;
const durKeys = ['instant', 'micro', 'fast', 'normal', 'slow', 'sheet'];
const zKeys = ['base', 'sticky', 'dropdown', 'header', 'drawer', 'modalBackdrop', 'modal', 'popover', 'toast', 'tooltip', 'sosOverlay'];
const bpEntries = [
  ['xs', 'xs', 'Xs'],
  ['sm', 'sm', 'Sm'],
  ['md', 'md', 'Md'],
  ['lg', 'lg', 'Lg'],
  ['xl', 'xl', 'Xl'],
  ['2xl', 'xxl', 'Xxl'],
];

const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const pascal = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const fmtFloat = (n) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

const ePts = {
  standard: ext(mot.easings.standard).points,
  decelerate: ext(mot.easings.decelerate).points,
  accelerate: ext(mot.easings.accelerate).points,
};

// ---------------------------------------------------------------------------
// Generate Web CSS (web.css)
// ---------------------------------------------------------------------------
const css = `/* GENERATED FROM ui-kit/tokens/tokens.json (v${version}) — DO NOT EDIT MANUALLY.
 * Run: node ui-kit/scripts/generate-tokens.mjs
 * Light Mode ONLY (NO dark mode by owner mandate).
 */

:root {
  /* Surfaces */
  --ao-canvas: ${val(c.surface.canvas)};
  --ao-surface: ${val(c.surface.card)};
  --ao-tonal: ${val(c.surface.tonal)};
  --ao-tonal-soft: ${val(c.surface.tonalSoft)};

  /* Borders (--ao-border-control is border-only; never use for body text) */
  --ao-border: ${val(c.border.hairline)};
  --ao-border-strong: ${val(c.border.strong)};
  --ao-border-control: ${val(c.border.control)};

  /* Ink */
  --ao-ink: ${val(c.text.primary)};
  --ao-ink-soft: ${val(c.text.secondary)};
  --ao-muted: ${val(c.text.muted)};
  --ao-inverse: ${val(c.text.inverse)};

  /* Brand */
  --ao-petrol: ${val(c.brand.petrol)};
  --ao-petrol-dark: ${val(c.brand.petrolDark)};
  --ao-petrol-tint: ${val(c.brand.petrolTint)};
  --ao-petrol-border: ${val(c.brand.petrolBorder)};
  --ao-brass: ${val(c.brand.brass)};
  --ao-brass-tint: ${val(c.brand.brassTint)};
  --ao-brass-border: ${val(c.brand.brassBorder)};
  --ao-brass-chart: ${val(c.brand.brassChart)};

  /* Semantic */
  --ao-success-fg: ${val(c.semantic.success.fg)};
  --ao-success-bg: ${val(c.semantic.success.bg)};
  --ao-success-border: ${val(c.semantic.success.border)};
  --ao-warn-fg: ${val(c.semantic.warning.fg)};
  --ao-warn-bg: ${val(c.semantic.warning.bg)};
  --ao-warn-border: ${val(c.semantic.warning.border)};
  --ao-danger-fg: ${val(c.semantic.danger.fg)};
  --ao-danger-bg: ${val(c.semantic.danger.bg)};
  --ao-danger-border: ${val(c.semantic.danger.border)};

  /* Typography & Indic Line Heights */
  --ao-font-display: ${val(ty.family.display)};
  --ao-font-ui: ${val(ty.family.ui)};
  --ao-font-mono: ${val(ty.family.mono)};
  --ao-lh-en: ${val(ty.indicLineHeight.en)};
  --ao-lh-te: ${val(ty.indicLineHeight.te)};
  --ao-lh-hi: ${val(ty.indicLineHeight.hi)};

  /* Spacing (4px base / 8px grid) */
  --ao-space-1: ${val(sp.xs)}px;
  --ao-space-2: ${val(sp.sm)}px;
  --ao-space-3: ${val(sp.md)}px;
  --ao-space-4: ${val(sp.lg)}px;
  --ao-space-6: ${val(sp.xl)}px;
  --ao-space-8: ${val(sp['2xl'])}px;
  --ao-space-12: ${val(sp['3xl'])}px;

  /* Radii */
  --ao-radius-sm: ${val(rad.sm)}px;
  --ao-radius-md: ${val(rad.md)}px;
  --ao-radius-lg: ${val(rad.lg)}px;
  --ao-radius-card: ${val(rad.card)}px;
  --ao-radius-hero: ${val(rad.hero)}px;
  --ao-radius-pill: ${val(rad.pill)}px;

  /* Canonical Elevation Scale (0..4) */
  --ao-elevation-0: ${val(elev['0'])};
  --ao-elevation-1: ${val(elev['1'])};
  --ao-elevation-2: ${val(elev['2'])};
  --ao-elevation-3: ${val(elev['3'])};
  --ao-elevation-4: ${val(elev['4'])};

  /* Interaction States */
  --ao-focus-ring: ${val(inter.focusRing)};
  --ao-hover-tint: ${val(inter.hoverTint)};
  --ao-pressed-dark: ${val(inter.pressedDark)};
  --ao-disabled-bg: ${val(inter.disabledBg)};
  --ao-disabled-fg: ${val(inter.disabledFg)};

  /* Canonical Motion Durations & Easings */
${durKeys.map((k) => `  --ao-dur-${k}: ${val(mot.durationsMs[k])}ms;`).join('\n')}
  --ao-ease-standard: ${val(mot.easings.standard)};
  --ao-ease-decelerate: ${val(mot.easings.decelerate)};
  --ao-ease-accelerate: ${val(mot.easings.accelerate)};
  --ao-ease: var(--ao-ease-standard);

  /* Touch Targets & Safe Areas (Always use min-height, never fixed height) */
  --ao-touch-min: ${val(tt.webMinPx)}px;
  --ao-safe-ios-top: ${val(sa.iosTopNotchPt)}px;
  --ao-safe-ios-bottom: ${val(sa.iosHomeIndicatorPt)}px;
  --ao-safe-android-nav: ${val(sa.androidNavBarDp)}px;

  /* Canonical Z-Index / Layering Scale (0..100) */
${zKeys.map((k) => `  --ao-z-${kebab(k)}: ${val(z[k])};`).join('\n')}

  /* Canonical Responsive Breakpoints (xs..2xl) */
${bpEntries.map(([k]) => `  --ao-bp-${k}: ${val(bp[k].minPx)}px;`).join('\n')}
${bpEntries.map(([k]) => `  --ao-bp-${k}-cols: ${val(bp[k].columns)};`).join('\n')}
${bpEntries.map(([k]) => `  --ao-bp-${k}-gutter: ${val(bp[k].gutterPx)}px;`).join('\n')}
${bpEntries.map(([k]) => `  --ao-bp-${k}-margin: ${val(bp[k].marginPx)}px;`).join('\n')}
}

:lang(en) { line-height: var(--ao-lh-en); }
:lang(te) { line-height: var(--ao-lh-te); }
:lang(hi) { line-height: var(--ao-lh-hi); }

.ao-tabular {
  font-family: var(--ao-font-mono);
  font-variant-numeric: tabular-nums;
}

.ao-card {
  background: var(--ao-surface);
  border: 1px solid var(--ao-border);
  border-radius: var(--ao-radius-card);
  box-shadow: var(--ao-elevation-2);
}

/* Indic-safe touch target: ALWAYS min-height, NEVER fixed height */
.ao-touch-target {
  min-width: var(--ao-touch-min);
  min-height: var(--ao-touch-min);
}

.ao-focus:focus-visible {
  outline: 2px solid var(--ao-focus-ring);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  * {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
`;

// ---------------------------------------------------------------------------
// Generate iOS SwiftUI (ios.swift) — Dynamic Type-first Typography
// ---------------------------------------------------------------------------
const hexSwift = (h) => '0x' + h.replace('#', '').toUpperCase();

const swift = `// GENERATED FROM ui-kit/tokens/tokens.json (v${version}) — DO NOT EDIT MANUALLY.
// Run: node ui-kit/scripts/generate-tokens.mjs
// Light Mode ONLY (NO dark mode by owner mandate).

import SwiftUI

public enum AtithiTheme {
    public static let version = "${version}"
    public static let mode = "light-only"

    public enum Colors {
        public static let canvas = Color(hex: ${hexSwift(val(c.surface.canvas))})
        public static let surface = Color(hex: ${hexSwift(val(c.surface.card))})
        public static let tonal = Color(hex: ${hexSwift(val(c.surface.tonal))})
        public static let tonalSoft = Color(hex: ${hexSwift(val(c.surface.tonalSoft))})

        public static let hairline = Color(hex: ${hexSwift(val(c.border.hairline))})
        public static let borderStrong = Color(hex: ${hexSwift(val(c.border.strong))})
        /// UI boundary only — never use as body text color (4.43:1 on card, 4.13:1 on canvas).
        public static let borderControl = Color(hex: ${hexSwift(val(c.border.control))})

        public static let ink = Color(hex: ${hexSwift(val(c.text.primary))})
        public static let inkSoft = Color(hex: ${hexSwift(val(c.text.secondary))})
        public static let muted = Color(hex: ${hexSwift(val(c.text.muted))})
        public static let inverse = Color(hex: ${hexSwift(val(c.text.inverse))})

        public static let petrol = Color(hex: ${hexSwift(val(c.brand.petrol))})
        public static let petrolDark = Color(hex: ${hexSwift(val(c.brand.petrolDark))})
        public static let petrolTint = Color(hex: ${hexSwift(val(c.brand.petrolTint))})
        public static let petrolBorder = Color(hex: ${hexSwift(val(c.brand.petrolBorder))})
        public static let brass = Color(hex: ${hexSwift(val(c.brand.brass))})
        public static let brassTint = Color(hex: ${hexSwift(val(c.brand.brassTint))})
        public static let brassBorder = Color(hex: ${hexSwift(val(c.brand.brassBorder))})
        public static let brassChart = Color(hex: ${hexSwift(val(c.brand.brassChart))})

        public static let successFg = Color(hex: ${hexSwift(val(c.semantic.success.fg))})
        public static let successBg = Color(hex: ${hexSwift(val(c.semantic.success.bg))})
        public static let successBorder = Color(hex: ${hexSwift(val(c.semantic.success.border))})
        public static let warnFg = Color(hex: ${hexSwift(val(c.semantic.warning.fg))})
        public static let warnBg = Color(hex: ${hexSwift(val(c.semantic.warning.bg))})
        public static let warnBorder = Color(hex: ${hexSwift(val(c.semantic.warning.border))})
        public static let dangerFg = Color(hex: ${hexSwift(val(c.semantic.danger.fg))})
        public static let dangerBg = Color(hex: ${hexSwift(val(c.semantic.danger.bg))})
        public static let dangerBorder = Color(hex: ${hexSwift(val(c.semantic.danger.border))})
    }

    public enum Spacing {
        public static let xs: CGFloat = ${val(sp.xs)}
        public static let sm: CGFloat = ${val(sp.sm)}
        public static let md: CGFloat = ${val(sp.md)}
        public static let lg: CGFloat = ${val(sp.lg)}
        public static let xl: CGFloat = ${val(sp.xl)}
        public static let xxl: CGFloat = ${val(sp['2xl'])}
        public static let xxxl: CGFloat = ${val(sp['3xl'])}
    }

    public enum Radius {
        public static let sm: CGFloat = ${val(rad.sm)}
        public static let md: CGFloat = ${val(rad.md)}
        public static let lg: CGFloat = ${val(rad.lg)}
        public static let card: CGFloat = ${val(rad.card)}
        public static let hero: CGFloat = ${val(rad.hero)}
        public static let pill: CGFloat = ${val(rad.pill)}
    }

    public struct ElevationSpec: Equatable, Sendable {
        public let level: Int
        public let primaryOpacity: Double
        public let primaryRadius: CGFloat
        public let primaryY: CGFloat
        public let secondaryOpacity: Double
        public let secondaryRadius: CGFloat
        public let secondaryY: CGFloat
    }

    public enum Elevation {
${['0', '1', '2', '3', '4'].map((lv) => {
  const s = ext(elev[lv]).ios;
  return `        public static let e${lv} = ElevationSpec(level: ${lv}, primaryOpacity: ${fmtFloat(s.primaryOpacity)}, primaryRadius: ${s.primaryRadius}, primaryY: ${s.primaryY}, secondaryOpacity: ${fmtFloat(s.secondaryOpacity)}, secondaryRadius: ${s.secondaryRadius}, secondaryY: ${s.secondaryY})`;
}).join('\n')}
    }

    public enum Motion {
${durKeys.map((k) => `        public static let ${k}Ms: Int = ${val(mot.durationsMs[k])}`).join('\n')}
${durKeys.map((k) => `        public static let ${k}: Double = ${val(mot.durationsMs[k]) / 1000}`).join('\n')}
        public static let reducedMotionDuration: Double = 0.001

        public static let standardCurve: (Double, Double, Double, Double) = (${ePts.standard.join(', ')})
        public static let decelerateCurve: (Double, Double, Double, Double) = (${ePts.decelerate.join(', ')})
        public static let accelerateCurve: (Double, Double, Double, Double) = (${ePts.accelerate.join(', ')})

        public static let springResponse: Double = ${val(mot.spring.iosResponse)}
        public static let springDampingFraction: Double = ${val(mot.spring.iosDampingFraction)}

        public static func standard(duration: Double = normal) -> Animation {
            .timingCurve(${ePts.standard.join(', ')}, duration: duration)
        }

        public static func decelerate(duration: Double = sheet) -> Animation {
            .timingCurve(${ePts.decelerate.join(', ')}, duration: duration)
        }

        public static func accelerate(duration: Double = fast) -> Animation {
            .timingCurve(${ePts.accelerate.join(', ')}, duration: duration)
        }

        public static let spring: Animation = .spring(response: springResponse, dampingFraction: springDampingFraction)
    }

    public enum ZIndex {
${zKeys.map((k) => `        public static let ${k}: Double = ${val(z[k])}`).join('\n')}
    }

    public struct BreakpointSpec: Equatable, Sendable {
        public let minWidth: CGFloat
        public let columns: Int
        public let gutter: CGFloat
        public let margin: CGFloat
    }

    public enum Breakpoints {
${bpEntries.map(([k, swiftName]) => {
  const b = bp[k];
  return `        public static let ${swiftName} = BreakpointSpec(minWidth: ${val(b.minPx)}, columns: ${val(b.columns)}, gutter: ${val(b.gutterPx)}, margin: ${val(b.marginPx)})`;
}).join('\n')}
    }

    public enum IndicLineHeight {
        public static let en: CGFloat = ${val(ty.indicLineHeight.en)}
        public static let te: CGFloat = ${val(ty.indicLineHeight.te)}
        public static let hi: CGFloat = ${val(ty.indicLineHeight.hi)}
        public static let useMinHeightNeverFixed: Bool = ${val(tt.useMinHeightNeverFixedHeight)}

        public static func multiplier(for languageCode: String) -> CGFloat {
            switch languageCode.lowercased() {
            case "te": return te
            case "hi": return hi
            default: return en
            }
        }

        /// Extra lineSpacing (pt) to apply above natural font height for Indic matra clearance.
        public static func extraLineSpacing(for languageCode: String, fontSize: CGFloat) -> CGFloat {
            let target = fontSize * multiplier(for: languageCode)
            return max(0, target - (fontSize * 1.2))
        }
    }

    public enum TouchTarget {
        public static let minSize: CGFloat = ${val(tt.iosMinPt)}
        public static let useMinHeightNeverFixed: Bool = ${val(tt.useMinHeightNeverFixedHeight)}
        public static let topNotchPadding: CGFloat = ${val(sa.iosTopNotchPt)}
        public static let homeIndicatorPadding: CGFloat = ${val(sa.iosHomeIndicatorPt)}
    }

    public enum Interaction {
        public static let focusRing = Color(hex: ${hexSwift(val(inter.focusRing))})
        public static let hoverTint = Color(hex: ${hexSwift(val(inter.hoverTint))})
        public static let pressedDark = Color(hex: ${hexSwift(val(inter.pressedDark))})
        public static let disabledBg = Color(hex: ${hexSwift(val(inter.disabledBg))})
        public static let disabledFg = Color(hex: ${hexSwift(val(inter.disabledFg))})
    }

    public enum Typography {
        public static let displayFamilyName = "Fraunces"
        public static let uiFamilyName = "Inter"
        public static let monoFamilyName = "IBM Plex Mono"

        /// Dynamic Type-scaled custom font helper (prefers semantic Font.TextStyle over rigid fixed sizes).
        public static func scaledCustom(_ familyName: String, size: CGFloat, relativeTo style: Font.TextStyle, weight: Font.Weight = .regular) -> Font {
            Font.custom(familyName, size: size, relativeTo: style).weight(weight)
        }

        /// Dynamic Type-native system font helper aligned with HIG TextStyles.
        public static func system(_ style: Font.TextStyle, weight: Font.Weight = .regular) -> Font {
            Font.system(style, design: .default).weight(weight)
        }

        public static let kpi = Font.custom(displayFamilyName, size: ${val(ty.scale.kpi.size)}, relativeTo: .largeTitle).weight(.semibold).monospacedDigit()
        public static let title = Font.custom(displayFamilyName, size: ${val(ty.scale.title.size)}, relativeTo: .title).weight(.semibold)
        public static let section = Font.custom(displayFamilyName, size: ${val(ty.scale.section.size)}, relativeTo: .title3).weight(.semibold)
        public static let body = Font.custom(uiFamilyName, size: ${val(ty.scale.body.size)}, relativeTo: .subheadline).weight(.regular)
        public static let bodyStrong = Font.custom(uiFamilyName, size: ${val(ty.scale.bodyMedium.size)}, relativeTo: .subheadline).weight(.semibold)
        public static let caption = Font.custom(uiFamilyName, size: ${val(ty.scale.caption.size)}, relativeTo: .caption).weight(.medium)
        public static let overline = Font.custom(uiFamilyName, size: ${val(ty.scale.overline.size)}, relativeTo: .caption2).weight(.bold)
        public static let money = Font.custom(monoFamilyName, size: ${val(ty.scale.body.size)}, relativeTo: .body).weight(.semibold).monospacedDigit()

        /// Pure system Dynamic Type alternatives when optional custom fonts are not bundled.
        public static let systemBody = Font.system(.subheadline, design: .default).weight(.regular)
        public static let systemBodyStrong = Font.system(.subheadline, design: .default).weight(.semibold)
        public static let systemCaption = Font.system(.caption, design: .default).weight(.medium)
    }
}

public extension View {
    /// Applies a canonical AtithiOps elevation shadow (levels 0..4) using deep ink tint.
    func aoElevation(_ spec: AtithiTheme.ElevationSpec) -> some View {
        self
            .shadow(color: AtithiTheme.Colors.ink.opacity(spec.primaryOpacity), radius: spec.primaryRadius, x: 0, y: spec.primaryY)
            .shadow(color: AtithiTheme.Colors.ink.opacity(spec.secondaryOpacity), radius: spec.secondaryRadius, x: 0, y: spec.secondaryY)
    }

    /// Enforces Indic-safe minimum touch target (never fixed height) so matras never clip at 200% Dynamic Type.
    func aoTouchTarget() -> some View {
        self.frame(minWidth: AtithiTheme.TouchTarget.minSize, minHeight: AtithiTheme.TouchTarget.minSize)
    }

    /// Applies Indic-safe line spacing so Telugu/Devanagari matras never collide at large Dynamic Type sizes.
    func aoIndicLineSpacing(for languageCode: String, fontSize: CGFloat = ${val(ty.scale.body.size)}) -> some View {
        self.lineSpacing(AtithiTheme.IndicLineHeight.extraLineSpacing(for: languageCode, fontSize: fontSize))
    }
}

public extension Color {
    init(hex: UInt32, alpha: Double = 1.0) {
        let r = Double((hex >> 16) & 0xFF) / 255.0
        let g = Double((hex >> 8) & 0xFF) / 255.0
        let b = Double(hex & 0xFF) / 255.0
        self.init(.sRGB, red: r, green: g, blue: b, opacity: alpha)
    }
}
`;

// ---------------------------------------------------------------------------
// Generate Android Jetpack Compose M3 (android.kt) — FontFamily + Indic helpers
// ---------------------------------------------------------------------------
const hexKt = (h) => '0xFF' + h.replace('#', '').toUpperCase();
const kotlin = `// GENERATED FROM ui-kit/tokens/tokens.json (v${version}) — DO NOT EDIT MANUALLY.
// Run: node ui-kit/scripts/generate-tokens.mjs
// Light Mode ONLY (NO dark mode by owner mandate).

package com.atithiops.uikit

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

data class AtithiBreakpointSpec(
    val minWidth: Dp,
    val columns: Int,
    val gutter: Dp,
    val margin: Dp
)

/**
 * FontFamily token constants (bind bundled FontResource files in app layer when desired;
 * defaults safely to platform system families for zero-crash offline rendering).
 */
object AtithiFontFamilies {
    const val DisplayFamilyName = "Fraunces"
    const val UiFamilyName = "Inter"
    const val MonoFamilyName = "IBM Plex Mono"

    val Display: FontFamily = FontFamily.Serif
    val Ui: FontFamily = FontFamily.SansSerif
    val Mono: FontFamily = FontFamily.Monospace
}

object AtithiThemeTokens {
    const val Version = "${version}"
    const val Mode = "light-only"

    val Canvas = Color(${hexKt(val(c.surface.canvas))})
    val Surface = Color(${hexKt(val(c.surface.card))})
    val Tonal = Color(${hexKt(val(c.surface.tonal))})
    val TonalSoft = Color(${hexKt(val(c.surface.tonalSoft))})

    val Hairline = Color(${hexKt(val(c.border.hairline))})
    val BorderStrong = Color(${hexKt(val(c.border.strong))})
    // UI boundary only — never use as body text color (4.43:1 on card, 4.13:1 on canvas).
    val BorderControl = Color(${hexKt(val(c.border.control))})

    val Ink = Color(${hexKt(val(c.text.primary))})
    val InkSoft = Color(${hexKt(val(c.text.secondary))})
    val Muted = Color(${hexKt(val(c.text.muted))})
    val Inverse = Color(${hexKt(val(c.text.inverse))})

    val Petrol = Color(${hexKt(val(c.brand.petrol))})
    val PetrolDark = Color(${hexKt(val(c.brand.petrolDark))})
    val PetrolTint = Color(${hexKt(val(c.brand.petrolTint))})
    val PetrolBorder = Color(${hexKt(val(c.brand.petrolBorder))})
    val Brass = Color(${hexKt(val(c.brand.brass))})
    val BrassTint = Color(${hexKt(val(c.brand.brassTint))})
    val BrassBorder = Color(${hexKt(val(c.brand.brassBorder))})
    val BrassChart = Color(${hexKt(val(c.brand.brassChart))})

    val SuccessFg = Color(${hexKt(val(c.semantic.success.fg))})
    val SuccessBg = Color(${hexKt(val(c.semantic.success.bg))})
    val SuccessBorder = Color(${hexKt(val(c.semantic.success.border))})
    val WarnFg = Color(${hexKt(val(c.semantic.warning.fg))})
    val WarnBg = Color(${hexKt(val(c.semantic.warning.bg))})
    val WarnBorder = Color(${hexKt(val(c.semantic.warning.border))})
    val DangerFg = Color(${hexKt(val(c.semantic.danger.fg))})
    val DangerBg = Color(${hexKt(val(c.semantic.danger.bg))})
    val DangerBorder = Color(${hexKt(val(c.semantic.danger.border))})

    val SpaceXs = ${val(sp.xs)}.dp
    val SpaceSm = ${val(sp.sm)}.dp
    val SpaceMd = ${val(sp.md)}.dp
    val SpaceLg = ${val(sp.lg)}.dp
    val SpaceXl = ${val(sp.xl)}.dp
    val Space2xl = ${val(sp['2xl'])}.dp
    val Space3xl = ${val(sp['3xl'])}.dp

    // Always apply Modifier.defaultMinSize(minHeight = MinTouchTarget) — NEVER fixed height.
    val MinTouchTarget = ${val(tt.androidMinDp)}.dp
    const val UseMinHeightNeverFixed = ${val(tt.useMinHeightNeverFixedHeight)}
    val NavBarSafePadding = ${val(sa.androidNavBarDp)}.dp

    val FocusRing = Color(${hexKt(val(inter.focusRing))})
    val HoverTint = Color(${hexKt(val(inter.hoverTint))})
    val PressedDark = Color(${hexKt(val(inter.pressedDark))})
    val DisabledBg = Color(${hexKt(val(inter.disabledBg))})
    val DisabledFg = Color(${hexKt(val(inter.disabledFg))})

    object Elevation {
${['0', '1', '2', '3', '4'].map((lv) => `        val E${lv}: Dp = ${ext(elev[lv]).androidDp}.dp`).join('\n')}
    }

    object Motion {
${durKeys.map((k) => `        const val ${pascal(k)}Ms: Int = ${val(mot.durationsMs[k])}`).join('\n')}
        const val ReducedMotionMaxMs: Int = 1

        val EaseStandard = CubicBezierEasing(${ePts.standard.map((n) => `${fmtFloat(n)}f`).join(', ')})
        val EaseDecelerate = CubicBezierEasing(${ePts.decelerate.map((n) => `${fmtFloat(n)}f`).join(', ')})
        val EaseAccelerate = CubicBezierEasing(${ePts.accelerate.map((n) => `${fmtFloat(n)}f`).join(', ')})
    }

    object ZIndex {
${zKeys.map((k) => `        const val ${pascal(k)}: Float = ${val(z[k])}f`).join('\n')}
    }

    object Breakpoints {
${bpEntries.map(([k, , ktName]) => {
  const b = bp[k];
  return `        val ${ktName} = AtithiBreakpointSpec(minWidth = ${val(b.minPx)}.dp, columns = ${val(b.columns)}, gutter = ${val(b.gutterPx)}.dp, margin = ${val(b.marginPx)}.dp)`;
}).join('\n')}
    }

    object IndicLineHeight {
        const val En: Float = ${val(ty.indicLineHeight.en)}f
        const val Te: Float = ${val(ty.indicLineHeight.te)}f
        const val Hi: Float = ${val(ty.indicLineHeight.hi)}f
        const val UseMinHeightNeverFixed: Boolean = ${val(tt.useMinHeightNeverFixedHeight)}

        fun multiplier(lang: String): Float = when (lang.lowercase()) {
            "te" -> Te
            "hi" -> Hi
            else -> En
        }

        /** Returns explicit Indic-safe lineHeight in sp for a given base font size. */
        fun lineHeightSp(baseSizeSp: Float, lang: String): TextUnit =
            (baseSizeSp * multiplier(lang)).sp
    }
}

val AtithiLightColorScheme = lightColorScheme(
    primary = AtithiThemeTokens.Petrol,
    onPrimary = AtithiThemeTokens.Inverse,
    primaryContainer = AtithiThemeTokens.PetrolTint,
    onPrimaryContainer = AtithiThemeTokens.Petrol,
    secondary = AtithiThemeTokens.Brass,
    onSecondary = AtithiThemeTokens.Inverse,
    secondaryContainer = AtithiThemeTokens.BrassTint,
    onSecondaryContainer = AtithiThemeTokens.Brass,
    background = AtithiThemeTokens.Canvas,
    onBackground = AtithiThemeTokens.Ink,
    surface = AtithiThemeTokens.Surface,
    onSurface = AtithiThemeTokens.Ink,
    surfaceVariant = AtithiThemeTokens.Tonal,
    onSurfaceVariant = AtithiThemeTokens.InkSoft,
    outline = AtithiThemeTokens.BorderControl,
    outlineVariant = AtithiThemeTokens.Hairline,
    error = AtithiThemeTokens.DangerFg,
    onError = AtithiThemeTokens.Inverse,
    errorContainer = AtithiThemeTokens.DangerBg,
    onErrorContainer = AtithiThemeTokens.DangerFg
)

val AtithiShapes = Shapes(
    small = RoundedCornerShape(${val(rad.sm)}.dp),
    medium = RoundedCornerShape(${val(rad.lg)}.dp),
    large = RoundedCornerShape(${val(rad.card)}.dp),
    extraLarge = RoundedCornerShape(${val(rad.hero)}.dp)
)

/** Builds locale-aware AtithiTypography with explicit Indic line-height clearance (en=1.45, te=1.6, hi=1.55). */
fun atithiTypography(
    lang: String = "en",
    displayFamily: FontFamily = AtithiFontFamilies.Display,
    uiFamily: FontFamily = AtithiFontFamilies.Ui
): Typography = Typography(
    displaySmall = TextStyle(
        fontFamily = displayFamily,
        fontSize = ${val(ty.scale.kpi.size)}.sp,
        lineHeight = ${val(ty.scale.kpi.lineHeight)}.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.9).sp,
        fontFeatureSettings = "tnum"
    ),
    headlineMedium = TextStyle(
        fontFamily = displayFamily,
        fontSize = ${val(ty.scale.title.size)}.sp,
        lineHeight = ${val(ty.scale.title.lineHeight)}.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.7).sp
    ),
    titleMedium = TextStyle(
        fontFamily = displayFamily,
        fontSize = ${val(ty.scale.section.size)}.sp,
        lineHeight = ${val(ty.scale.section.lineHeight)}.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.3).sp
    ),
    bodyLarge = TextStyle(
        fontFamily = uiFamily,
        fontSize = ${val(ty.scale.bodyMedium.size)}.sp,
        lineHeight = AtithiThemeTokens.IndicLineHeight.lineHeightSp(${val(ty.scale.bodyMedium.size)}f, lang),
        fontWeight = FontWeight.SemiBold
    ),
    bodyMedium = TextStyle(
        fontFamily = uiFamily,
        fontSize = ${val(ty.scale.body.size)}.sp,
        lineHeight = AtithiThemeTokens.IndicLineHeight.lineHeightSp(${val(ty.scale.body.size)}f, lang),
        fontWeight = FontWeight.Normal
    ),
    bodySmall = TextStyle(
        fontFamily = uiFamily,
        fontSize = ${val(ty.scale.caption.size)}.sp,
        lineHeight = AtithiThemeTokens.IndicLineHeight.lineHeightSp(${val(ty.scale.caption.size)}f, lang),
        fontWeight = FontWeight.Medium
    ),
    labelSmall = TextStyle(
        fontFamily = uiFamily,
        fontSize = ${val(ty.scale.overline.size)}.sp,
        lineHeight = ${val(ty.scale.overline.lineHeight)}.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.88.sp
    )
)

val AtithiTypography: Typography = atithiTypography(lang = "en")

val AtithiMoneyTextStyle = TextStyle(
    fontFamily = AtithiFontFamilies.Mono,
    fontSize = ${val(ty.scale.body.size)}.sp,
    lineHeight = ${val(ty.scale.body.lineHeight)}.sp,
    fontWeight = FontWeight.SemiBold,
    fontFeatureSettings = "tnum"
)
`;

// ---------------------------------------------------------------------------
// Gate 4: Generated-output Dark-Mode Ban Lint
// ---------------------------------------------------------------------------
const banned = [
  /prefers-color-scheme\s*:\s*dark/i,
  /darkColorScheme/i,
  /preferredColorScheme\s*\(\s*\.dark\s*\)/i,
];
for (const [name, content] of [['web.css', css], ['ios.swift', swift], ['android.kt', kotlin]]) {
  for (const re of banned) {
    if (re.test(content)) {
      failGate(`Dark-mode pattern ${re} detected in generated ${name}!`);
    }
  }
}

// ---------------------------------------------------------------------------
// Gate 5: Automated SVG Palette-Hygiene Gate (12/12 SVGs, 0 off-palette hexes)
// ---------------------------------------------------------------------------
const approvedPalette = new Set();
const collectHexes = (node) => {
  if (!node || typeof node !== 'object') return;
  if (typeof node.$value === 'string' && /^#[0-9a-fA-F]{6}$/.test(node.$value)) {
    approvedPalette.add(node.$value.toUpperCase());
  }
  for (const child of Object.values(node)) {
    if (child && typeof child === 'object') collectHexes(child);
  }
};
collectHexes(tokens.color);
collectHexes(tokens.interaction);

const illustrationsDir = path.resolve(__dirname, '..', 'illustrations');
const svgFiles = fs.existsSync(illustrationsDir)
  ? fs.readdirSync(illustrationsDir).filter((f) => f.endsWith('.svg')).sort()
  : [];
if (svgFiles.length !== 12) {
  failGate(`SVG palette gate failed: expected exactly 12 *.svg files in ui-kit/illustrations/ (found ${svgFiles.length}).`);
}
const offPaletteHits = [];
for (const file of svgFiles) {
  const svgText = fs.readFileSync(path.join(illustrationsDir, file), 'utf8');
  const hexes = svgText.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  for (const hex of hexes) {
    const upper = hex.toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(upper) || !approvedPalette.has(upper)) {
      offPaletteHits.push(`${file}:${hex}`);
    }
  }
}
if (offPaletteHits.length > 0) {
  failGate(`SVG palette gate failed: off-palette hex literal(s) found: ${offPaletteHits.join(', ')}`);
}
console.log(`SVG PALETTE GATE: PASS (${svgFiles.length}/12 SVGs, 0 off-palette hexes)`);

// ---------------------------------------------------------------------------
// Gate 6: Write or CI Drift Check (--check with CRLF -> LF normalization)
// ---------------------------------------------------------------------------
const outputs = [
  ['web.css', css],
  ['ios.swift', swift],
  ['android.kt', kotlin],
];

for (const [name, content] of outputs) {
  const outPath = path.join(tokensDir, name);
  if (checkOnly) {
    const existing = fs.existsSync(outPath) ? normalizeLf(fs.readFileSync(outPath, 'utf8')) : '';
    if (existing !== normalizeLf(content)) {
      failGate(`DRIFT DETECTED: ${name} differs from generated output.`);
    }
    console.log(`SYNC OK: ${name}`);
  } else {
    fs.writeFileSync(outPath, normalizeLf(content), 'utf8');
    console.log(`WROTE: ${name}`);
  }
}
console.log(`ALL TOKEN GATES PASSED (v${version} · WCAG AA 15/15 unrounded + Source Light-Mode-Only + Full Native Parity).`);
