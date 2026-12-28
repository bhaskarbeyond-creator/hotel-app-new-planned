// GENERATED FROM ui-kit/tokens/tokens.json — DO NOT EDIT MANUALLY.
// Run: node ui-kit/scripts/generate-tokens.mjs
// Light Mode ONLY (NO dark mode by owner mandate).

import SwiftUI

public enum AtithiTheme {
    public enum Colors {
        public static let canvas = Color(hex: 0xF7F5F0)
        public static let surface = Color(hex: 0xFFFDFC)
        public static let tonal = Color(hex: 0xEFEEE9)
        public static let tonalSoft = Color(hex: 0xFAF9F6)

        public static let hairline = Color(hex: 0xE2DED6)
        public static let borderStrong = Color(hex: 0xCFC9BE)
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

    public enum TouchTarget {
        public static let minSize: CGFloat = 44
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
        public static let kpi = Font.custom("Fraunces", size: 36, relativeTo: .largeTitle).weight(.semibold).monospacedDigit()
        public static let title = Font.custom("Fraunces", size: 28, relativeTo: .title).weight(.semibold)
        public static let section = Font.custom("Fraunces", size: 20, relativeTo: .title3).weight(.semibold)
        public static let body = Font.system(size: 14, weight: .regular)
        public static let bodyStrong = Font.system(size: 14, weight: .semibold)
        public static let caption = Font.system(size: 12, weight: .medium)
        public static let money = Font.custom("IBM Plex Mono", size: 14, relativeTo: .body).weight(.semibold).monospacedDigit()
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
