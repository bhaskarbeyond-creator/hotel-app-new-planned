#!/usr/bin/env node
/**
 * AtithiOps V3 Universal UI Kit — Deterministic Token Generator & Quality Gate
 *
 * Single source of truth: ui-kit/tokens/tokens.json (+ elevation-motion-z.json)
 * Outputs:
 *   - ui-kit/tokens/web.css
 *   - ui-kit/tokens/ios.swift
 *   - ui-kit/tokens/android.kt
 *
 * Built-in gates:
 *   1. Mathematical WCAG 2.1 AA contrast check (>=4.5:1 text, >=3.0:1 UI/charts)
 *   2. Light-mode-only enforcement (bans prefers-color-scheme: dark / darkColorScheme)
 *   3. --check mode for CI drift detection (exits non-zero if any output diverges)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tokensDir = path.resolve(__dirname, '..', 'tokens');
const checkOnly = process.argv.includes('--check');

const tokens = JSON.parse(fs.readFileSync(path.join(tokensDir, 'tokens.json'), 'utf8'));
const layout = JSON.parse(fs.readFileSync(path.join(tokensDir, 'elevation-motion-z.json'), 'utf8'));

function relLum(hex) {
  const clean = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => {
    const v = parseInt(clean.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(fg, bg) {
  const l1 = relLum(fg);
  const l2 = relLum(bg);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

const c = tokens.color;
const contrastChecks = [
  ['ink / canvas', c.text.primary.$value, c.surface.canvas.$value, 4.5],
  ['ink / card', c.text.primary.$value, c.surface.card.$value, 4.5],
  ['secondary / card', c.text.secondary.$value, c.surface.card.$value, 4.5],
  ['muted / card', c.text.muted.$value, c.surface.card.$value, 4.5],
  ['petrol / card', c.brand.petrol.$value, c.surface.card.$value, 4.5],
  ['petrol / petrolTint', c.brand.petrol.$value, c.brand.petrolTint.$value, 4.5],
  ['inverse / petrol', c.text.inverse.$value, c.brand.petrol.$value, 4.5],
  ['brass / brassTint', c.brand.brass.$value, c.brand.brassTint.$value, 4.5],
  ['successFg / successBg', c.semantic.success.fg.$value, c.semantic.success.bg.$value, 4.5],
  ['warnFg / warnBg', c.semantic.warning.fg.$value, c.semantic.warning.bg.$value, 4.5],
  ['dangerFg / dangerBg', c.semantic.danger.fg.$value, c.semantic.danger.bg.$value, 4.5],
  ['brassChart / card (UI 3:1)', c.brand.brassChart.$value, c.surface.card.$value, 3.0],
  ['border.control / card (UI 3:1)', c.border.control.$value, c.surface.card.$value, 3.0],
  ['border.control / canvas (UI 3:1)', c.border.control.$value, c.surface.canvas.$value, 3.0],
  ['disabledFg / disabledBg (4.5:1)', tokens.interaction.disabledFg.$value, tokens.interaction.disabledBg.$value, 4.5],
];

let failed = false;
console.log('=== WCAG 2.1 AA Contrast Matrix ===');
for (const [label, fg, bg, min] of contrastChecks) {
  const ratio = contrastRatio(fg, bg);
  const ok = ratio >= min;
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(32)} ${fg} on ${bg}  =  ${ratio.toFixed(2)}:1 (min ${min.toFixed(1)}:1)`);
}
if (failed) {
  console.error('ERROR: One or more contrast checks failed.');
  process.exit(1);
}

const css = `/* GENERATED FROM ui-kit/tokens/tokens.json — DO NOT EDIT MANUALLY.
 * Run: node ui-kit/scripts/generate-tokens.mjs
 * Light Mode ONLY (NO dark mode by owner mandate).
 */

:root {
  /* Surfaces */
  --ao-canvas: ${c.surface.canvas.$value};
  --ao-surface: ${c.surface.card.$value};
  --ao-tonal: ${c.surface.tonal.$value};
  --ao-tonal-soft: ${c.surface.tonalSoft.$value};

  /* Borders */
  --ao-border: ${c.border.hairline.$value};
  --ao-border-strong: ${c.border.strong.$value};
  --ao-border-control: ${c.border.control.$value};

  /* Ink */
  --ao-ink: ${c.text.primary.$value};
  --ao-ink-soft: ${c.text.secondary.$value};
  --ao-muted: ${c.text.muted.$value};
  --ao-inverse: ${c.text.inverse.$value};

  /* Brand */
  --ao-petrol: ${c.brand.petrol.$value};
  --ao-petrol-dark: ${c.brand.petrolDark.$value};
  --ao-petrol-tint: ${c.brand.petrolTint.$value};
  --ao-petrol-border: ${c.brand.petrolBorder.$value};
  --ao-brass: ${c.brand.brass.$value};
  --ao-brass-tint: ${c.brand.brassTint.$value};
  --ao-brass-border: ${c.brand.brassBorder.$value};
  --ao-brass-chart: ${c.brand.brassChart.$value};

  /* Semantic */
  --ao-success-fg: ${c.semantic.success.fg.$value};
  --ao-success-bg: ${c.semantic.success.bg.$value};
  --ao-success-border: ${c.semantic.success.border.$value};
  --ao-warn-fg: ${c.semantic.warning.fg.$value};
  --ao-warn-bg: ${c.semantic.warning.bg.$value};
  --ao-warn-border: ${c.semantic.warning.border.$value};
  --ao-danger-fg: ${c.semantic.danger.fg.$value};
  --ao-danger-bg: ${c.semantic.danger.bg.$value};
  --ao-danger-border: ${c.semantic.danger.border.$value};

  /* Typography & Indic Line Heights */
  --ao-font-display: ${tokens.typography.family.display};
  --ao-font-ui: ${tokens.typography.family.ui};
  --ao-font-mono: ${tokens.typography.family.mono};
  --ao-lh-en: ${tokens.typography.indicLineHeight.en};
  --ao-lh-te: ${tokens.typography.indicLineHeight.te};
  --ao-lh-hi: ${tokens.typography.indicLineHeight.hi};

  /* Spacing (4px base / 8px grid) */
  --ao-space-1: ${tokens.spacing.xs}px;
  --ao-space-2: ${tokens.spacing.sm}px;
  --ao-space-3: ${tokens.spacing.md}px;
  --ao-space-4: ${tokens.spacing.lg}px;
  --ao-space-6: ${tokens.spacing.xl}px;
  --ao-space-8: ${tokens.spacing['2xl']}px;
  --ao-space-12: ${tokens.spacing['3xl']}px;

  /* Radii */
  --ao-radius-sm: ${tokens.radius.sm}px;
  --ao-radius-md: ${tokens.radius.md}px;
  --ao-radius-lg: ${tokens.radius.lg}px;
  --ao-radius-card: ${tokens.radius.card}px;
  --ao-radius-hero: ${tokens.radius.hero}px;
  --ao-radius-pill: ${tokens.radius.pill}px;

  /* Elevation, Interaction & Motion */
  --ao-shadow-sm: ${tokens.elevation.sm};
  --ao-shadow-md: ${tokens.elevation.md};
  --ao-focus-ring: ${tokens.interaction.focusRing.$value};
  --ao-hover-tint: ${tokens.interaction.hoverTint.$value};
  --ao-pressed-dark: ${tokens.interaction.pressedDark.$value};
  --ao-disabled-bg: ${tokens.interaction.disabledBg.$value};
  --ao-disabled-fg: ${tokens.interaction.disabledFg.$value};
  --ao-ease: ${tokens.motion.easing};
  --ao-dur-fast: ${tokens.motion.fastMs}ms;
  --ao-dur-normal: ${tokens.motion.normalMs}ms;
  --ao-touch-min: ${tokens.touchTarget.webMinPx}px;

  /* Z-Index */
  --ao-z-sticky: ${layout.zIndex.sticky};
  --ao-z-dropdown: ${layout.zIndex.dropdown};
  --ao-z-header: ${layout.zIndex.header};
  --ao-z-drawer: ${layout.zIndex.drawer};
  --ao-z-modal: ${layout.zIndex.modal};
  --ao-z-toast: ${layout.zIndex.toast};
  --ao-z-sos: ${layout.zIndex.sosOverlay};
}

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
  box-shadow: var(--ao-shadow-sm);
}

.ao-focus:focus-visible {
  outline: 2px solid var(--ao-petrol);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  * {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
`;

const hexSwift = (h) => '0x' + h.replace('#', '').toUpperCase();
const swift = `// GENERATED FROM ui-kit/tokens/tokens.json — DO NOT EDIT MANUALLY.
// Run: node ui-kit/scripts/generate-tokens.mjs
// Light Mode ONLY (NO dark mode by owner mandate).

import SwiftUI

public enum AtithiTheme {
    public enum Colors {
        public static let canvas = Color(hex: ${hexSwift(c.surface.canvas.$value)})
        public static let surface = Color(hex: ${hexSwift(c.surface.card.$value)})
        public static let tonal = Color(hex: ${hexSwift(c.surface.tonal.$value)})
        public static let tonalSoft = Color(hex: ${hexSwift(c.surface.tonalSoft.$value)})

        public static let hairline = Color(hex: ${hexSwift(c.border.hairline.$value)})
        public static let borderStrong = Color(hex: ${hexSwift(c.border.strong.$value)})
        public static let borderControl = Color(hex: ${hexSwift(c.border.control.$value)})

        public static let ink = Color(hex: ${hexSwift(c.text.primary.$value)})
        public static let inkSoft = Color(hex: ${hexSwift(c.text.secondary.$value)})
        public static let muted = Color(hex: ${hexSwift(c.text.muted.$value)})
        public static let inverse = Color(hex: ${hexSwift(c.text.inverse.$value)})

        public static let petrol = Color(hex: ${hexSwift(c.brand.petrol.$value)})
        public static let petrolDark = Color(hex: ${hexSwift(c.brand.petrolDark.$value)})
        public static let petrolTint = Color(hex: ${hexSwift(c.brand.petrolTint.$value)})
        public static let petrolBorder = Color(hex: ${hexSwift(c.brand.petrolBorder.$value)})
        public static let brass = Color(hex: ${hexSwift(c.brand.brass.$value)})
        public static let brassTint = Color(hex: ${hexSwift(c.brand.brassTint.$value)})
        public static let brassBorder = Color(hex: ${hexSwift(c.brand.brassBorder.$value)})
        public static let brassChart = Color(hex: ${hexSwift(c.brand.brassChart.$value)})

        public static let successFg = Color(hex: ${hexSwift(c.semantic.success.fg.$value)})
        public static let successBg = Color(hex: ${hexSwift(c.semantic.success.bg.$value)})
        public static let successBorder = Color(hex: ${hexSwift(c.semantic.success.border.$value)})
        public static let warnFg = Color(hex: ${hexSwift(c.semantic.warning.fg.$value)})
        public static let warnBg = Color(hex: ${hexSwift(c.semantic.warning.bg.$value)})
        public static let warnBorder = Color(hex: ${hexSwift(c.semantic.warning.border.$value)})
        public static let dangerFg = Color(hex: ${hexSwift(c.semantic.danger.fg.$value)})
        public static let dangerBg = Color(hex: ${hexSwift(c.semantic.danger.bg.$value)})
        public static let dangerBorder = Color(hex: ${hexSwift(c.semantic.danger.border.$value)})
    }

    public enum Spacing {
        public static let xs: CGFloat = ${tokens.spacing.xs}
        public static let sm: CGFloat = ${tokens.spacing.sm}
        public static let md: CGFloat = ${tokens.spacing.md}
        public static let lg: CGFloat = ${tokens.spacing.lg}
        public static let xl: CGFloat = ${tokens.spacing.xl}
        public static let xxl: CGFloat = ${tokens.spacing['2xl']}
        public static let xxxl: CGFloat = ${tokens.spacing['3xl']}
    }

    public enum Radius {
        public static let sm: CGFloat = ${tokens.radius.sm}
        public static let md: CGFloat = ${tokens.radius.md}
        public static let lg: CGFloat = ${tokens.radius.lg}
        public static let card: CGFloat = ${tokens.radius.card}
        public static let hero: CGFloat = ${tokens.radius.hero}
        public static let pill: CGFloat = ${tokens.radius.pill}
    }

    public enum TouchTarget {
        public static let minSize: CGFloat = ${tokens.touchTarget.iosMinPt}
        public static let homeIndicatorPadding: CGFloat = ${tokens.safeArea.iosHomeIndicatorPt}
    }

    public enum Interaction {
        public static let focusRing = Color(hex: ${hexSwift(tokens.interaction.focusRing.$value)})
        public static let hoverTint = Color(hex: ${hexSwift(tokens.interaction.hoverTint.$value)})
        public static let pressedDark = Color(hex: ${hexSwift(tokens.interaction.pressedDark.$value)})
        public static let disabledBg = Color(hex: ${hexSwift(tokens.interaction.disabledBg.$value)})
        public static let disabledFg = Color(hex: ${hexSwift(tokens.interaction.disabledFg.$value)})
    }

    public enum Typography {
        public static let kpi = Font.custom("Fraunces", size: ${tokens.typography.scale.kpi.size}, relativeTo: .largeTitle).weight(.semibold).monospacedDigit()
        public static let title = Font.custom("Fraunces", size: ${tokens.typography.scale.title.size}, relativeTo: .title).weight(.semibold)
        public static let section = Font.custom("Fraunces", size: ${tokens.typography.scale.section.size}, relativeTo: .title3).weight(.semibold)
        public static let body = Font.system(size: ${tokens.typography.scale.body.size}, weight: .regular)
        public static let bodyStrong = Font.system(size: ${tokens.typography.scale.bodyMedium.size}, weight: .semibold)
        public static let caption = Font.system(size: ${tokens.typography.scale.caption.size}, weight: .medium)
        public static let money = Font.custom("IBM Plex Mono", size: ${tokens.typography.scale.body.size}, relativeTo: .body).weight(.semibold).monospacedDigit()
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

const hexKt = (h) => '0xFF' + h.replace('#', '').toUpperCase();
const kotlin = `// GENERATED FROM ui-kit/tokens/tokens.json — DO NOT EDIT MANUALLY.
// Run: node ui-kit/scripts/generate-tokens.mjs
// Light Mode ONLY (NO dark mode by owner mandate).

package com.atithiops.uikit

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

object AtithiThemeTokens {
    val Canvas = Color(${hexKt(c.surface.canvas.$value)})
    val Surface = Color(${hexKt(c.surface.card.$value)})
    val Tonal = Color(${hexKt(c.surface.tonal.$value)})
    val TonalSoft = Color(${hexKt(c.surface.tonalSoft.$value)})

    val Hairline = Color(${hexKt(c.border.hairline.$value)})
    val BorderStrong = Color(${hexKt(c.border.strong.$value)})
    val BorderControl = Color(${hexKt(c.border.control.$value)})

    val Ink = Color(${hexKt(c.text.primary.$value)})
    val InkSoft = Color(${hexKt(c.text.secondary.$value)})
    val Muted = Color(${hexKt(c.text.muted.$value)})
    val Inverse = Color(${hexKt(c.text.inverse.$value)})

    val Petrol = Color(${hexKt(c.brand.petrol.$value)})
    val PetrolDark = Color(${hexKt(c.brand.petrolDark.$value)})
    val PetrolTint = Color(${hexKt(c.brand.petrolTint.$value)})
    val PetrolBorder = Color(${hexKt(c.brand.petrolBorder.$value)})
    val Brass = Color(${hexKt(c.brand.brass.$value)})
    val BrassTint = Color(${hexKt(c.brand.brassTint.$value)})
    val BrassBorder = Color(${hexKt(c.brand.brassBorder.$value)})
    val BrassChart = Color(${hexKt(c.brand.brassChart.$value)})

    val SuccessFg = Color(${hexKt(c.semantic.success.fg.$value)})
    val SuccessBg = Color(${hexKt(c.semantic.success.bg.$value)})
    val SuccessBorder = Color(${hexKt(c.semantic.success.border.$value)})
    val WarnFg = Color(${hexKt(c.semantic.warning.fg.$value)})
    val WarnBg = Color(${hexKt(c.semantic.warning.bg.$value)})
    val WarnBorder = Color(${hexKt(c.semantic.warning.border.$value)})
    val DangerFg = Color(${hexKt(c.semantic.danger.fg.$value)})
    val DangerBg = Color(${hexKt(c.semantic.danger.bg.$value)})
    val DangerBorder = Color(${hexKt(c.semantic.danger.border.$value)})

    val SpaceXs = ${tokens.spacing.xs}.dp
    val SpaceSm = ${tokens.spacing.sm}.dp
    val SpaceMd = ${tokens.spacing.md}.dp
    val SpaceLg = ${tokens.spacing.lg}.dp
    val SpaceXl = ${tokens.spacing.xl}.dp
    val Space2xl = ${tokens.spacing['2xl']}.dp
    val Space3xl = ${tokens.spacing['3xl']}.dp

    val MinTouchTarget = ${tokens.touchTarget.androidMinDp}.dp
    val NavBarSafePadding = ${tokens.safeArea.androidNavBarDp}.dp
    val FocusRing = Color(${hexKt(tokens.interaction.focusRing.$value)})
    val HoverTint = Color(${hexKt(tokens.interaction.hoverTint.$value)})
    val PressedDark = Color(${hexKt(tokens.interaction.pressedDark.$value)})
    val DisabledBg = Color(${hexKt(tokens.interaction.disabledBg.$value)})
    val DisabledFg = Color(${hexKt(tokens.interaction.disabledFg.$value)})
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
    small = RoundedCornerShape(${tokens.radius.sm}.dp),
    medium = RoundedCornerShape(${tokens.radius.lg}.dp),
    large = RoundedCornerShape(${tokens.radius.card}.dp),
    extraLarge = RoundedCornerShape(${tokens.radius.hero}.dp)
)

val AtithiTypography = Typography(
    displaySmall = TextStyle(
        fontSize = ${tokens.typography.scale.kpi.size}.sp,
        lineHeight = ${tokens.typography.scale.kpi.lineHeight}.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.9).sp,
        fontFeatureSettings = "tnum"
    ),
    headlineMedium = TextStyle(
        fontSize = ${tokens.typography.scale.title.size}.sp,
        lineHeight = ${tokens.typography.scale.title.lineHeight}.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.7).sp
    ),
    titleMedium = TextStyle(
        fontSize = ${tokens.typography.scale.section.size}.sp,
        lineHeight = ${tokens.typography.scale.section.lineHeight}.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.3).sp
    ),
    bodyMedium = TextStyle(
        fontSize = ${tokens.typography.scale.body.size}.sp,
        lineHeight = ${tokens.typography.scale.body.lineHeight}.sp,
        fontWeight = FontWeight.Normal
    ),
    labelSmall = TextStyle(
        fontSize = ${tokens.typography.scale.overline.size}.sp,
        lineHeight = ${tokens.typography.scale.overline.lineHeight}.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.88.sp
    )
)
`;

// Light-mode-only lint
const banned = [/prefers-color-scheme\s*:\s*dark/i, /darkColorScheme/i];
for (const [name, content] of [['web.css', css], ['ios.swift', swift], ['android.kt', kotlin]]) {
  for (const re of banned) {
    if (re.test(content)) {
      console.error(`ERROR: Dark-mode pattern ${re} detected in generated ${name}!`);
      process.exit(1);
    }
  }
}

const outputs = [
  ['web.css', css],
  ['ios.swift', swift],
  ['android.kt', kotlin],
];

for (const [name, content] of outputs) {
  const outPath = path.join(tokensDir, name);
  if (checkOnly) {
    const existing = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : '';
    if (existing !== content) {
      console.error(`DRIFT DETECTED: ${name} differs from generated output.`);
      process.exit(1);
    }
    console.log(`SYNC OK: ${name}`);
  } else {
    fs.writeFileSync(outPath, content, 'utf8');
    console.log(`WROTE: ${name}`);
  }
}
console.log('ALL TOKEN GATES PASSED (WCAG AA + Light-Mode-Only + Parity).');
