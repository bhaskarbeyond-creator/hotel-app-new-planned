// GENERATED FROM ui-kit/tokens/tokens.json (v3.4.1) — DO NOT EDIT MANUALLY.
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
    const val Version = "3.4.1"
    const val Mode = "light-only"

    val Canvas = Color(0xFFF7F5F0)
    val Surface = Color(0xFFFFFDFC)
    val Tonal = Color(0xFFEFEEE9)
    val TonalSoft = Color(0xFFFAF9F6)

    val Hairline = Color(0xFFE2DED6)
    val BorderStrong = Color(0xFFCFC9BE)
    // UI boundary only — never use as body text color (4.43:1 on card, 4.13:1 on canvas).
    val BorderControl = Color(0xFF7D766A)

    val Ink = Color(0xFF132532)
    val InkSoft = Color(0xFF3B4E5E)
    val Muted = Color(0xFF52606C)
    val Inverse = Color(0xFFFFFDFC)

    val Petrol = Color(0xFF14454C)
    val PetrolDark = Color(0xFF0D3035)
    val PetrolTint = Color(0xFFE8F1F2)
    val PetrolBorder = Color(0xFFBDD3D6)
    val Brass = Color(0xFF7A4E14)
    val BrassTint = Color(0xFFFBF4E6)
    val BrassBorder = Color(0xFFDFC38D)
    val BrassChart = Color(0xFF8C6226)

    val SuccessFg = Color(0xFF166534)
    val SuccessBg = Color(0xFFECFDF5)
    val SuccessBorder = Color(0xFFA7F3D0)
    val WarnFg = Color(0xFF92400E)
    val WarnBg = Color(0xFFFFFBEB)
    val WarnBorder = Color(0xFFFCD34D)
    val DangerFg = Color(0xFF991B1B)
    val DangerBg = Color(0xFFFEF2F2)
    val DangerBorder = Color(0xFFFECACA)

    val SpaceXs = 4.dp
    val SpaceSm = 8.dp
    val SpaceMd = 12.dp
    val SpaceLg = 16.dp
    val SpaceXl = 24.dp
    val Space2xl = 32.dp
    val Space3xl = 48.dp

    // Always apply Modifier.defaultMinSize(minHeight = MinTouchTarget) — NEVER fixed height.
    val MinTouchTarget = 48.dp
    const val UseMinHeightNeverFixed = true
    val NavBarSafePadding = 48.dp

    val FocusRing = Color(0xFF14454C)
    val HoverTint = Color(0xFFE8F1F2)
    val PressedDark = Color(0xFF0D3035)
    val DisabledBg = Color(0xFFEFEEE9)
    val DisabledFg = Color(0xFF52606C)

    object Elevation {
        val E0: Dp = 0.dp
        val E1: Dp = 1.dp
        val E2: Dp = 3.dp
        val E3: Dp = 6.dp
        val E4: Dp = 12.dp
    }

    object Motion {
        const val InstantMs: Int = 0
        const val MicroMs: Int = 100
        const val FastMs: Int = 160
        const val NormalMs: Int = 200
        const val SlowMs: Int = 280
        const val SheetMs: Int = 320
        const val ReducedMotionMaxMs: Int = 1

        val EaseStandard = CubicBezierEasing(0.2f, 0.7f, 0.3f, 1.0f)
        val EaseDecelerate = CubicBezierEasing(0.0f, 0.0f, 0.2f, 1.0f)
        val EaseAccelerate = CubicBezierEasing(0.4f, 0.0f, 1.0f, 1.0f)
    }

    object ZIndex {
        const val Base: Float = 0f
        const val Sticky: Float = 10f
        const val Dropdown: Float = 20f
        const val Header: Float = 30f
        const val Drawer: Float = 40f
        const val ModalBackdrop: Float = 50f
        const val Modal: Float = 60f
        const val Popover: Float = 70f
        const val Toast: Float = 80f
        const val Tooltip: Float = 90f
        const val SosOverlay: Float = 100f
    }

    object Breakpoints {
        val Xs = AtithiBreakpointSpec(minWidth = 0.dp, columns = 4, gutter = 12.dp, margin = 16.dp)
        val Sm = AtithiBreakpointSpec(minWidth = 640.dp, columns = 8, gutter = 16.dp, margin = 20.dp)
        val Md = AtithiBreakpointSpec(minWidth = 768.dp, columns = 8, gutter = 16.dp, margin = 24.dp)
        val Lg = AtithiBreakpointSpec(minWidth = 1024.dp, columns = 12, gutter = 20.dp, margin = 28.dp)
        val Xl = AtithiBreakpointSpec(minWidth = 1280.dp, columns = 12, gutter = 24.dp, margin = 32.dp)
        val Xxl = AtithiBreakpointSpec(minWidth = 1536.dp, columns = 12, gutter = 24.dp, margin = 40.dp)
    }

    object IndicLineHeight {
        const val En: Float = 1.45f
        const val Te: Float = 1.6f
        const val Hi: Float = 1.55f
        const val UseMinHeightNeverFixed: Boolean = true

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
    small = RoundedCornerShape(8.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(16.dp),
    extraLarge = RoundedCornerShape(18.dp)
)

/** Builds locale-aware AtithiTypography with explicit Indic line-height clearance (en=1.45, te=1.6, hi=1.55). */
fun atithiTypography(
    lang: String = "en",
    displayFamily: FontFamily = AtithiFontFamilies.Display,
    uiFamily: FontFamily = AtithiFontFamilies.Ui
): Typography = Typography(
    displaySmall = TextStyle(
        fontFamily = displayFamily,
        fontSize = 36.sp,
        lineHeight = 38.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.9).sp,
        fontFeatureSettings = "tnum"
    ),
    headlineMedium = TextStyle(
        fontFamily = displayFamily,
        fontSize = 28.sp,
        lineHeight = 34.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.7).sp
    ),
    titleMedium = TextStyle(
        fontFamily = displayFamily,
        fontSize = 20.sp,
        lineHeight = 26.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.3).sp
    ),
    bodyLarge = TextStyle(
        fontFamily = uiFamily,
        fontSize = 14.sp,
        lineHeight = AtithiThemeTokens.IndicLineHeight.lineHeightSp(14f, lang),
        fontWeight = FontWeight.SemiBold
    ),
    bodyMedium = TextStyle(
        fontFamily = uiFamily,
        fontSize = 14.sp,
        lineHeight = AtithiThemeTokens.IndicLineHeight.lineHeightSp(14f, lang),
        fontWeight = FontWeight.Normal
    ),
    bodySmall = TextStyle(
        fontFamily = uiFamily,
        fontSize = 12.sp,
        lineHeight = AtithiThemeTokens.IndicLineHeight.lineHeightSp(12f, lang),
        fontWeight = FontWeight.Medium
    ),
    labelSmall = TextStyle(
        fontFamily = uiFamily,
        fontSize = 11.sp,
        lineHeight = 14.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.88.sp
    )
)

val AtithiTypography: Typography = atithiTypography(lang = "en")

val AtithiMoneyTextStyle = TextStyle(
    fontFamily = AtithiFontFamilies.Mono,
    fontSize = 14.sp,
    lineHeight = 20.sp,
    fontWeight = FontWeight.SemiBold,
    fontFeatureSettings = "tnum"
)
