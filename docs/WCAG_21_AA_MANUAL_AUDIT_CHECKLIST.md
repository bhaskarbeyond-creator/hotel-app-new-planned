# AtithiOps V4 — Manual WCAG 2.1 AA Audit Checklist

> **Audit Scope:** Manual accessibility verification across Desktop (`1280x800`, NVDA + Keyboard) and Mobile (`375px`, Android Chrome + TalkBack) for AtithiOps V4 (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`).  
> **Guardrails:** **Light Mode only** (zero `dark:` CSS), **`>=44px` tap targets**, **zero horizontal scroll at `375px`**, and **`en / te / hi / ta / kn`** *(note: `ta` & `kn` remain `PENDING_NATIVE_QA`)*.  
> **Global Status:** **`Status: PENDING_MANUAL_QA`**

---

## 1. Visual, Contrast & Mobile Geometry
| Check ID | WCAG SC | Target | Pass Criteria | Status |
| --- | --- | --- | --- | --- |
| **A11Y-01** | 1.4.3 / 1.4.11 | Light Mode Token Contrast | Normal text `>= 4.5:1`, large text/UI/focus ring `>= 3.0:1`; OS Dark Mode never activates dark theme | `PENDING_MANUAL_QA` |
| **A11Y-02** | 2.5.5 / 1.4.10 | `375px` `>=44px` Touch Targets | All dock items, `More` buttons, language pills, and inline controls `>= 44x44px`, `scrollWidth <= 375` | `PENDING_MANUAL_QA` |
| **A11Y-03** | 1.4.4 / 1.4.12 | Indic Scripts @ 200% Zoom | Zero clipped ascenders/descenders/matras in `te/hi/ta/kn`; `html[lang]` updates dynamically | `PENDING_MANUAL_QA` |
| **A11Y-04** | 2.4.7 | Keyboard Focus Ring | Visible unclipped `--ao-focus-ring` on every interactive control | `PENDING_MANUAL_QA` |

## 2. Landmarks & `AppShellRail`
| Check ID | WCAG SC | Target | Pass Criteria | Status |
| --- | --- | --- | --- | --- |
| **A11Y-05** | 1.3.1 / 2.4.1 | Landmarks & Headings | Single `<main>`, distinct `<nav aria-label="...">`, sequential `<h1> -> <h2> -> <h3>` | `PENDING_MANUAL_QA` |
| **A11Y-06** | 4.1.2 / 1.3.1 | `AppShellRail` `aria-label` + `sr-only` | Both expanded & collapsed states announce destination + badge count + `aria-current="page"` | `PENDING_MANUAL_QA` |
| **A11Y-07** | 4.1.2 | Rail Collapse Toggle | `aria-label` toggles accurately; focus remains visible | `PENDING_MANUAL_QA` |
| **A11Y-08** | 4.1.3 | Live Status & Error Announcements | `role="status"` / `role="alert"` announces once without stealing focus | `PENDING_MANUAL_QA` |

## 3. Drawers, Sheets, `Escape` & Focus Return
| Check ID | Surface | Control | Pass Criteria | Status |
| --- | --- | --- | --- | --- |
| **A11Y-09** | `WORKER` | `WORKER` Mobile Sheet (`32/32`) | `role="dialog"`, `aria-modal="true"`, `Tab` trap, `Escape` closes & restores focus | `PENDING_MANUAL_QA` |
| **A11Y-10..12** | `ADMIN`/`BUYER`/`AGENCY` | `More` Drawer | `aria-modal="true"`, `Escape` closes & restores focus to `More` trigger | `PENDING_MANUAL_QA` |
| **A11Y-13** | ALL | Command Palette & Modals | `Arrow`/`Enter`/`Escape` keyboard flow + focus restoration | `PENDING_MANUAL_QA` |

## 4. Sign-Off Table (`PENDING_MANUAL_QA`)
| Audit Gate | Environment | Scope | Tester | Commit SHA | Status |
| --- | --- | --- | --- | --- | --- |
| **WCAG-01** | Keyboard-Only (`1280px`) | `ADMIN`/`BUYER`/`AGENCY` | `____` | `____` | **`PENDING_MANUAL_QA`** |
| **WCAG-02** | NVDA (`1280px`) | `AppShellRail` + `sr-only` badges + tables | `____` | `____` | **`PENDING_MANUAL_QA`** |
| **WCAG-03** | Contrast Meter | Light Mode `4.5:1` / `3.0:1`, `200%` zoom | `____` | `____` | **`PENDING_MANUAL_QA`** |
| **WCAG-04** | Android TalkBack (`375px`) | `WORKER` sheet (`32/32`), QR & `112` SOS | `____` | `____` | **`PENDING_MANUAL_QA`** |
| **WCAG-05** | Native QA (`375px`) | `ta`/`kn` TalkBack & glyph clipping | `____` | `____` | **`PENDING_MANUAL_QA`** |
