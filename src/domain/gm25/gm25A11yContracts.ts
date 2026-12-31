/**
 * AtithiOps V4 — GM25 WCAG 2.1 AA Accessibility Contracts
 *
 * Pure, deterministic TypeScript validators (zero DOM / CSS side effects):
 *   1. Landmark uniqueness validator (aria-label / aria-labelledby uniqueness + single `main` invariant).
 *   2. Touch-target validator (`>= 44px` minimum width and height).
 *   3. Keyboard focus-trap descriptor & validator (`tabIndex`, `Escape`, initial & restore focus refs).
 *   4. Light-Mode-only contrast ratio validator implementing the exact W3C WCAG 2.1
 *      relative luminance formula (`>= 4.5:1` normal text, `>= 3.0:1` large text / UI components,
 *      plus Light Mode canvas guard rejecting dark background surfaces).
 */

export const WCAG_MIN_TOUCH_TARGET_PX = 44;
export const WCAG_AA_NORMAL_TEXT_RATIO = 4.5;
export const WCAG_AA_LARGE_OR_UI_RATIO = 3.0;
export const LIGHT_MODE_MIN_BG_LUMINANCE = 0.5;

export type A11yErrorCode =
  | 'DUPLICATE_LANDMARK_LABEL'
  | 'MISSING_LANDMARK_LABEL'
  | 'MULTIPLE_MAIN_LANDMARKS'
  | 'EMPTY_LANDMARK_SET'
  | 'TOUCH_TARGET_TOO_SMALL'
  | 'INVALID_FOCUS_TRAP'
  | 'INVALID_HEX_COLOR'
  | 'DARK_MODE_FORBIDDEN'
  | 'CONTRAST_RATIO_BELOW_AA'
  | 'INVALID_INPUT';

export type A11yResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: A11yErrorCode; readonly message: string };

export type LandmarkRole =
  | 'main'
  | 'navigation'
  | 'region'
  | 'complementary'
  | 'banner'
  | 'contentinfo'
  | 'search'
  | 'form';

export interface LandmarkDescriptor {
  readonly id: string;
  readonly role: LandmarkRole;
  readonly ariaLabel?: string;
  readonly ariaLabelledBy?: string;
}

export interface LandmarkAuditSummary {
  readonly landmarkCount: number;
  readonly uniqueLabels: readonly string[];
  readonly mainLandmarkCount: number;
}

/**
 * Validates that every landmark descriptor has an accessible label (required for `region`, `navigation`,
 * `complementary`, `form`, `search`, and multiple instances), at most one `main` landmark exists, and
 * all landmark `ariaLabel` values are strictly unique (case-insensitive).
 */
export function validateLandmarkUniqueness(
  landmarks: readonly LandmarkDescriptor[]
): A11yResult<LandmarkAuditSummary> {
  if (!Array.isArray(landmarks) || landmarks.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_LANDMARK_SET',
      message: 'At least one landmark descriptor is required',
    };
  }

  const seenIds = new Set<string>();
  const seenLabels = new Set<string>();
  const uniqueLabels: string[] = [];
  let mainCount = 0;

  for (const lm of landmarks) {
    const id = typeof lm?.id === 'string' ? lm.id.trim() : '';
    if (!id) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        message: 'Every landmark requires a non-empty id',
      };
    }
    if (seenIds.has(id)) {
      return {
        ok: false,
        code: 'DUPLICATE_LANDMARK_LABEL',
        message: `Duplicate landmark id "${id}"`,
      };
    }
    seenIds.add(id);

    if (lm.role === 'main') {
      mainCount += 1;
      if (mainCount > 1) {
        return {
          ok: false,
          code: 'MULTIPLE_MAIN_LANDMARKS',
          message: 'WCAG requires at most one primary <main> landmark per view',
        };
      }
    }

    const label = typeof lm.ariaLabel === 'string' ? lm.ariaLabel.trim() : '';
    const labelledBy = typeof lm.ariaLabelledBy === 'string' ? lm.ariaLabelledBy.trim() : '';

    if (!label && !labelledBy) {
      return {
        ok: false,
        code: 'MISSING_LANDMARK_LABEL',
        message: `Landmark "${id}" (${lm.role}) requires ariaLabel or ariaLabelledBy`,
      };
    }

    const effectiveKey = label
      ? `label:${label.toLowerCase()}`
      : `ref:${labelledBy.toLowerCase()}`;

    if (seenLabels.has(effectiveKey)) {
      return {
        ok: false,
        code: 'DUPLICATE_LANDMARK_LABEL',
        message: `Duplicate landmark accessible name "${label || labelledBy}" on "${id}"`,
      };
    }
    seenLabels.add(effectiveKey);
    uniqueLabels.push(label || labelledBy);
  }

  return {
    ok: true,
    value: Object.freeze({
      landmarkCount: landmarks.length,
      uniqueLabels: Object.freeze(uniqueLabels),
      mainLandmarkCount: mainCount,
    }),
  };
}

export interface TouchTargetSpec {
  readonly controlId: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly label?: string;
}

/**
 * Validates WCAG 2.1 AA / AtithiOps mobile touch-target invariant (>= 44px width AND height).
 */
export function validateTouchTarget(
  target: TouchTargetSpec
): A11yResult<Readonly<TouchTargetSpec>> {
  const controlId = typeof target?.controlId === 'string' ? target.controlId.trim() : '';
  if (!controlId) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Touch target controlId is required',
    };
  }
  const { widthPx, heightPx } = target;
  if (
    typeof widthPx !== 'number' ||
    typeof heightPx !== 'number' ||
    !Number.isFinite(widthPx) ||
    !Number.isFinite(heightPx)
  ) {
    return {
      ok: false,
      code: 'TOUCH_TARGET_TOO_SMALL',
      message: `Control "${controlId}" has non-finite dimensions`,
    };
  }
  if (widthPx < WCAG_MIN_TOUCH_TARGET_PX || heightPx < WCAG_MIN_TOUCH_TARGET_PX) {
    return {
      ok: false,
      code: 'TOUCH_TARGET_TOO_SMALL',
      message: `Control "${controlId}" (${widthPx}x${heightPx}px) violates minimum ${WCAG_MIN_TOUCH_TARGET_PX}x${WCAG_MIN_TOUCH_TARGET_PX}px touch target`,
    };
  }
  return {
    ok: true,
    value: Object.freeze({
      controlId,
      widthPx,
      heightPx,
      label: target.label?.trim(),
    }),
  };
}

export function validateTouchTargetBatch(
  targets: readonly TouchTargetSpec[]
): A11yResult<readonly Readonly<TouchTargetSpec>[]> {
  if (!Array.isArray(targets) || targets.length === 0) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'At least one touch target descriptor is required',
    };
  }
  const validated: Readonly<TouchTargetSpec>[] = [];
  for (const target of targets) {
    const res = validateTouchTarget(target);
    if (!res.ok) return res;
    validated.push(res.value);
  }
  return { ok: true, value: Object.freeze(validated) };
}

export interface FocusTrapDescriptor {
  readonly trapId: string;
  readonly active: boolean;
  readonly containerRole: 'dialog' | 'alertdialog' | 'drawer';
  readonly ariaModal: boolean;
  readonly tabIndex: number;
  readonly escapeHandlerBound: boolean;
  readonly wrapsForwardAndBackward: boolean;
  readonly initialFocusElementId: string;
  readonly restoreFocusElementId: string;
  readonly focusableElementIds: readonly string[];
}

/**
 * Validates modal/drawer keyboard focus-trap accessibility contract:
 *   - `ariaModal === true`, `tabIndex === -1` (or `0`),
 *   - `escapeHandlerBound === true` & bidirectional Tab/Shift+Tab wrapping,
 *   - explicit valid `initialFocusElementId` inside the trap and non-empty `restoreFocusElementId` outside.
 */
export function validateFocusTrapDescriptor(
  descriptor: FocusTrapDescriptor
): A11yResult<Readonly<FocusTrapDescriptor>> {
  if (!descriptor || typeof descriptor !== 'object') {
    return { ok: false, code: 'INVALID_INPUT', message: 'Focus trap descriptor is required' };
  }
  const trapId = typeof descriptor.trapId === 'string' ? descriptor.trapId.trim() : '';
  const initialId =
    typeof descriptor.initialFocusElementId === 'string'
      ? descriptor.initialFocusElementId.trim()
      : '';
  const restoreId =
    typeof descriptor.restoreFocusElementId === 'string'
      ? descriptor.restoreFocusElementId.trim()
      : '';

  if (!trapId) {
    return { ok: false, code: 'INVALID_FOCUS_TRAP', message: 'trapId is required' };
  }
  if (descriptor.ariaModal !== true) {
    return {
      ok: false,
      code: 'INVALID_FOCUS_TRAP',
      message: `Focus trap "${trapId}" must set ariaModal: true`,
    };
  }
  if (descriptor.tabIndex !== -1 && descriptor.tabIndex !== 0) {
    return {
      ok: false,
      code: 'INVALID_FOCUS_TRAP',
      message: `Focus trap "${trapId}" container tabIndex must be -1 or 0`,
    };
  }
  if (descriptor.escapeHandlerBound !== true) {
    return {
      ok: false,
      code: 'INVALID_FOCUS_TRAP',
      message: `Focus trap "${trapId}" must bind an Escape key dismissal handler`,
    };
  }
  if (descriptor.wrapsForwardAndBackward !== true) {
    return {
      ok: false,
      code: 'INVALID_FOCUS_TRAP',
      message: `Focus trap "${trapId}" must wrap both Tab and Shift+Tab focus cycles`,
    };
  }
  if (!Array.isArray(descriptor.focusableElementIds) || descriptor.focusableElementIds.length === 0) {
    return {
      ok: false,
      code: 'INVALID_FOCUS_TRAP',
      message: `Focus trap "${trapId}" must contain at least one focusable element`,
    };
  }

  const normalizedFocusable = descriptor.focusableElementIds.map((id) =>
    typeof id === 'string' ? id.trim() : ''
  );
  if (
    normalizedFocusable.some((id) => id.length === 0) ||
    new Set(normalizedFocusable).size !== normalizedFocusable.length
  ) {
    return {
      ok: false,
      code: 'INVALID_FOCUS_TRAP',
      message: `Focus trap "${trapId}" focusableElementIds must be unique non-empty strings`,
    };
  }

  if (!initialId || (!normalizedFocusable.includes(initialId) && initialId !== trapId)) {
    return {
      ok: false,
      code: 'INVALID_FOCUS_TRAP',
      message: `Focus trap "${trapId}" initialFocusElementId must reference trap container or focusable child`,
    };
  }
  if (!restoreId || normalizedFocusable.includes(restoreId) || restoreId === trapId) {
    return {
      ok: false,
      code: 'INVALID_FOCUS_TRAP',
      message: `Focus trap "${trapId}" restoreFocusElementId must reference an external trigger element`,
    };
  }

  return {
    ok: true,
    value: Object.freeze({
      ...descriptor,
      trapId,
      initialFocusElementId: initialId,
      restoreFocusElementId: restoreId,
      focusableElementIds: Object.freeze(normalizedFocusable),
    }),
  };
}

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export type WcagTextKind = 'NORMAL_TEXT' | 'LARGE_TEXT' | 'UI_COMPONENT';

export interface LightModeContrastInput {
  readonly foregroundHex: string;
  readonly backgroundHex: string;
  readonly textKind: WcagTextKind;
}

export interface LightModeContrastReport {
  readonly foregroundHex: string;
  readonly backgroundHex: string;
  readonly textKind: WcagTextKind;
  readonly foregroundLuminance: number;
  readonly backgroundLuminance: number;
  readonly contrastRatio: number;
  readonly requiredMinRatio: number;
  readonly lightModeSurfaceVerified: true;
}

const SHORT_HEX_REGEX = /^#([0-9a-f]{3})$/i;
const FULL_HEX_REGEX = /^#([0-9a-f]{6})$/i;

export function parseHexRgb(hex: string): RgbColor | null {
  if (typeof hex !== 'string') return null;
  const trimmed = hex.trim();
  const shortMatch = SHORT_HEX_REGEX.exec(trimmed);
  if (shortMatch) {
    const [rH, gH, bH] = shortMatch[1].split('');
    return {
      r: parseInt(rH + rH, 16),
      g: parseInt(gH + gH, 16),
      b: parseInt(bH + bH, 16),
    };
  }
  const fullMatch = FULL_HEX_REGEX.exec(trimmed);
  if (fullMatch) {
    const h = fullMatch[1];
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    };
  }
  return null;
}

function linearizeSrgbChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

/**
 * Exact W3C WCAG 2.1 relative luminance formula:
 * `L = 0.2126 * R + 0.7152 * G + 0.0722 * B`
 */
export function computeRelativeLuminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) {
    throw new RangeError(`Invalid hex color: ${hex}`);
  }
  const rLin = linearizeSrgbChannel(rgb.r);
  const gLin = linearizeSrgbChannel(rgb.g);
  const bLin = linearizeSrgbChannel(rgb.b);
  return 0.2126 * rLin + 0.7152 * gLin + 0.0722 * bLin;
}

/**
 * Exact W3C WCAG 2.1 contrast ratio `(L1 + 0.05) / (L2 + 0.05)`.
 */
export function computeWcagContrastRatio(foregroundHex: string, backgroundHex: string): number {
  const lFg = computeRelativeLuminance(foregroundHex);
  const lBg = computeRelativeLuminance(backgroundHex);
  const lighter = Math.max(lFg, lBg);
  const darker = Math.min(lFg, lBg);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Validates Light-Mode-only WCAG 2.1 AA contrast (`>= 4.5:1` normal text, `>= 3.0:1` large text/UI)
 * and rejects dark-mode backgrounds (`backgroundLuminance < 0.50`).
 */
export function validateLightModeContrast(
  input: LightModeContrastInput
): A11yResult<LightModeContrastReport> {
  if (!input || typeof input !== 'object') {
    return { ok: false, code: 'INVALID_INPUT', message: 'Contrast validation input is required' };
  }
  const fgRgb = parseHexRgb(input.foregroundHex);
  const bgRgb = parseHexRgb(input.backgroundHex);
  if (!fgRgb || !bgRgb) {
    return {
      ok: false,
      code: 'INVALID_HEX_COLOR',
      message: 'Valid #RGB or #RRGGBB hex colors are required',
    };
  }

  const fgLum = computeRelativeLuminance(input.foregroundHex);
  const bgLum = computeRelativeLuminance(input.backgroundHex);

  if (bgLum < LIGHT_MODE_MIN_BG_LUMINANCE) {
    return {
      ok: false,
      code: 'DARK_MODE_FORBIDDEN',
      message: `Background ${input.backgroundHex.trim()} violates AtithiOps Light-Mode-only policy (luminance=${bgLum.toFixed(3)} < ${LIGHT_MODE_MIN_BG_LUMINANCE})`,
    };
  }

  const ratio = (Math.max(fgLum, bgLum) + 0.05) / (Math.min(fgLum, bgLum) + 0.05);
  const requiredMinRatio =
    input.textKind === 'NORMAL_TEXT' ? WCAG_AA_NORMAL_TEXT_RATIO : WCAG_AA_LARGE_OR_UI_RATIO;

  if (ratio < requiredMinRatio) {
    return {
      ok: false,
      code: 'CONTRAST_RATIO_BELOW_AA',
      message: `Contrast ratio ${ratio.toFixed(2)}:1 between ${input.foregroundHex.trim()} and ${input.backgroundHex.trim()} is below WCAG 2.1 AA ${requiredMinRatio}:1 minimum for ${input.textKind}`,
    };
  }

  return {
    ok: true,
    value: Object.freeze({
      foregroundHex: input.foregroundHex.trim().toUpperCase(),
      backgroundHex: input.backgroundHex.trim().toUpperCase(),
      textKind: input.textKind,
      foregroundLuminance: fgLum,
      backgroundLuminance: bgLum,
      contrastRatio: ratio,
      requiredMinRatio,
      lightModeSurfaceVerified: true,
    }),
  };
}
