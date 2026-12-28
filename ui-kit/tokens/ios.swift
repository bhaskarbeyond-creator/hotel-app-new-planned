// GENERATED FROM ui-kit/tokens/tokens.json (v3.4.1) — DO NOT EDIT MANUALLY.
// Run: node ui-kit/scripts/generate-tokens.mjs
// Light Mode ONLY (NO dark mode by owner mandate).

import SwiftUI

public enum AtithiTheme {
    public static let version = "3.4.1"
    public static let mode = "light-only"

    public enum Colors {
        public static let canvas = Color(hex: 0xF7F5F0)
        public static let surface = Color(hex: 0xFFFDFC)
        public static let tonal = Color(hex: 0xEFEEE9)
        public static let tonalSoft = Color(hex: 0xFAF9F6)

        public static let hairline = Color(hex: 0xE2DED6)
        public static let borderStrong = Color(hex: 0xCFC9BE)
        /// UI boundary only — never use as body text color (4.43:1 on card, 4.13:1 on canvas).
        public static let borderControl = Color(hex: 0x7D766A)

        public static let ink = Color(hex: 0x132532)
        public static let inkSoft = Color(hex: 0x3B4E5E)
        public static let muted = Color(hex: 0x52606C)
        public static let inverse = Color(hex: 0xFFFDFC)

        public static let petrol = Color(hex: 0x14454C)
        public static let petrolDark = Color(hex: 0x0D3035)
        public static let petrolTint = Color(hex: 0xE8F1F2)
        public static let petrolBorder = Color(hex: 0xBDD3D6)
        public static let brass = Color(hex: 0x7A4E14)
        public static let brassTint = Color(hex: 0xFBF4E6)
        public static let brassBorder = Color(hex: 0xDFC38D)
        public static let brassChart = Color(hex: 0x8C6226)

        public static let successFg = Color(hex: 0x166534)
        public static let successBg = Color(hex: 0xECFDF5)
        public static let successBorder = Color(hex: 0xA7F3D0)
        public static let warnFg = Color(hex: 0x92400E)
        public static let warnBg = Color(hex: 0xFFFBEB)
        public static let warnBorder = Color(hex: 0xFCD34D)
        public static let dangerFg = Color(hex: 0x991B1B)
        public static let dangerBg = Color(hex: 0xFEF2F2)
        public static let dangerBorder = Color(hex: 0xFECACA)
    }

    public enum Spacing {
        public static let xs: CGFloat = 4
        public static let sm: CGFloat = 8
        public static let md: CGFloat = 12
        public static let lg: CGFloat = 16
        public static let xl: CGFloat = 24
        public static let xxl: CGFloat = 32
        public static let xxxl: CGFloat = 48
    }

    public enum Radius {
        public static let sm: CGFloat = 8
        public static let md: CGFloat = 10
        public static let lg: CGFloat = 12
        public static let card: CGFloat = 16
        public static let hero: CGFloat = 18
        public static let pill: CGFloat = 999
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
        public static let e0 = ElevationSpec(level: 0, primaryOpacity: 0.0, primaryRadius: 0, primaryY: 0, secondaryOpacity: 0.0, secondaryRadius: 0, secondaryY: 0)
        public static let e1 = ElevationSpec(level: 1, primaryOpacity: 0.04, primaryRadius: 2, primaryY: 1, secondaryOpacity: 0.05, secondaryRadius: 6, secondaryY: 2)
        public static let e2 = ElevationSpec(level: 2, primaryOpacity: 0.04, primaryRadius: 2, primaryY: 1, secondaryOpacity: 0.06, secondaryRadius: 12, secondaryY: 4)
        public static let e3 = ElevationSpec(level: 3, primaryOpacity: 0.05, primaryRadius: 4, primaryY: 2, secondaryOpacity: 0.11, secondaryRadius: 34, secondaryY: 14)
        public static let e4 = ElevationSpec(level: 4, primaryOpacity: 0.07, primaryRadius: 12, primaryY: 6, secondaryOpacity: 0.16, secondaryRadius: 56, secondaryY: 24)
    }

    public enum Motion {
        public static let instantMs: Int = 0
        public static let microMs: Int = 100
        public static let fastMs: Int = 160
        public static let normalMs: Int = 200
        public static let slowMs: Int = 280
        public static let sheetMs: Int = 320
        public static let instant: Double = 0
        public static let micro: Double = 0.1
        public static let fast: Double = 0.16
        public static let normal: Double = 0.2
        public static let slow: Double = 0.28
        public static let sheet: Double = 0.32
        public static let reducedMotionDuration: Double = 0.001

        public static let standardCurve: (Double, Double, Double, Double) = (0.2, 0.7, 0.3, 1)
        public static let decelerateCurve: (Double, Double, Double, Double) = (0, 0, 0.2, 1)
        public static let accelerateCurve: (Double, Double, Double, Double) = (0.4, 0, 1, 1)

        public static let springResponse: Double = 0.32
        public static let springDampingFraction: Double = 0.84

        public static func standard(duration: Double = normal) -> Animation {
            .timingCurve(0.2, 0.7, 0.3, 1, duration: duration)
        }

        public static func decelerate(duration: Double = sheet) -> Animation {
            .timingCurve(0, 0, 0.2, 1, duration: duration)
        }

        public static func accelerate(duration: Double = fast) -> Animation {
            .timingCurve(0.4, 0, 1, 1, duration: duration)
        }

        public static let spring: Animation = .spring(response: springResponse, dampingFraction: springDampingFraction)
    }

    public enum ZIndex {
        public static let base: Double = 0
        public static let sticky: Double = 10
        public static let dropdown: Double = 20
        public static let header: Double = 30
        public static let drawer: Double = 40
        public static let modalBackdrop: Double = 50
        public static let modal: Double = 60
        public static let popover: Double = 70
        public static let toast: Double = 80
        public static let tooltip: Double = 90
        public static let sosOverlay: Double = 100
    }

    public struct BreakpointSpec: Equatable, Sendable {
        public let minWidth: CGFloat
        public let columns: Int
        public let gutter: CGFloat
        public let margin: CGFloat
    }

    public enum Breakpoints {
        public static let xs = BreakpointSpec(minWidth: 0, columns: 4, gutter: 12, margin: 16)
        public static let sm = BreakpointSpec(minWidth: 640, columns: 8, gutter: 16, margin: 20)
        public static let md = BreakpointSpec(minWidth: 768, columns: 8, gutter: 16, margin: 24)
        public static let lg = BreakpointSpec(minWidth: 1024, columns: 12, gutter: 20, margin: 28)
        public static let xl = BreakpointSpec(minWidth: 1280, columns: 12, gutter: 24, margin: 32)
        public static let xxl = BreakpointSpec(minWidth: 1536, columns: 12, gutter: 24, margin: 40)
    }

    public enum IndicLineHeight {
        public static let en: CGFloat = 1.45
        public static let te: CGFloat = 1.6
        public static let hi: CGFloat = 1.55
        public static let useMinHeightNeverFixed: Bool = true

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
        public static let minSize: CGFloat = 44
        public static let useMinHeightNeverFixed: Bool = true
        public static let topNotchPadding: CGFloat = 59
        public static let homeIndicatorPadding: CGFloat = 34
    }

    public enum Interaction {
        public static let focusRing = Color(hex: 0x14454C)
        public static let hoverTint = Color(hex: 0xE8F1F2)
        public static let pressedDark = Color(hex: 0x0D3035)
        public static let disabledBg = Color(hex: 0xEFEEE9)
        public static let disabledFg = Color(hex: 0x52606C)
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

        public static let kpi = Font.custom(displayFamilyName, size: 36, relativeTo: .largeTitle).weight(.semibold).monospacedDigit()
        public static let title = Font.custom(displayFamilyName, size: 28, relativeTo: .title).weight(.semibold)
        public static let section = Font.custom(displayFamilyName, size: 20, relativeTo: .title3).weight(.semibold)
        public static let body = Font.custom(uiFamilyName, size: 14, relativeTo: .subheadline).weight(.regular)
        public static let bodyStrong = Font.custom(uiFamilyName, size: 14, relativeTo: .subheadline).weight(.semibold)
        public static let caption = Font.custom(uiFamilyName, size: 12, relativeTo: .caption).weight(.medium)
        public static let overline = Font.custom(uiFamilyName, size: 11, relativeTo: .caption2).weight(.bold)
        public static let money = Font.custom(monoFamilyName, size: 14, relativeTo: .body).weight(.semibold).monospacedDigit()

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
    func aoIndicLineSpacing(for languageCode: String, fontSize: CGFloat = 14) -> some View {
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
