// GENERATED FROM ui-kit/tokens/tokens.json — DO NOT EDIT MANUALLY.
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
    val Canvas = Color(0xFFF7F5F0)
    val Surface = Color(0xFFFFFDFC)
    val Tonal = Color(0xFFEFEEE9)
    val TonalSoft = Color(0xFFFAF9F6)

    val Hairline = Color(0xFFE2DED6)
    val BorderStrong = Color(0xFFCFC9BE)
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

    val MinTouchTarget = 48.dp
    val NavBarSafePadding = 48.dp
    val FocusRing = Color(0xFF14454C)
    val HoverTint = Color(0xFFE8F1F2)
    val PressedDark = Color(0xFF0D3035)
    val DisabledBg = Color(0xFFEFEEE9)
    val DisabledFg = Color(0xFF52606C)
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

val AtithiTypography = Typography(
    displaySmall = TextStyle(
        fontSize = 36.sp,
        lineHeight = 38.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.9).sp,
        fontFeatureSettings = "tnum"
    ),
    headlineMedium = TextStyle(
        fontSize = 28.sp,
        lineHeight = 34.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.7).sp
    ),
    titleMedium = TextStyle(
        fontSize = 20.sp,
        lineHeight = 26.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.3).sp
    ),
    bodyMedium = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.Normal
    ),
    labelSmall = TextStyle(
        fontSize = 11.sp,
        lineHeight = 14.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.88.sp
    )
)
