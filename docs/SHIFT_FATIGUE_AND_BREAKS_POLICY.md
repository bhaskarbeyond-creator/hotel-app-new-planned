# AtithiOps V4 — Shift Fatigue, Meal Breaks & Night-Safety Policy

## 1. Purpose
Banquet, stewarding, kitchen, and housekeeping shifts in hospitality frequently run across split events and late-night teardown windows. `v4BanquetMealBreakGuard.ts` enforces hard fatigue, rest, and night-safety baselines before any shift assignment is confirmed.

## 2. Fatigue, Break & Safety Thresholds
| Rule | Threshold / Requirement | Guard Behavior | Violation Code |
|---|---|---|---|
| **Continuous Work Before Break** | Max `300` min (`5h`) before a qualifying `≥ 30` min break | Blocks assignment | `CONTINUOUS_WORK_WITHOUT_BREAK_EXCEEDED` |
| **Daily Spread-Over Window** | Max `630` min (`10.5h`) start-to-end including breaks | Blocks assignment (`WARNING` past `570` min) | `SPREAD_OVER_EXCEEDED` |
| **Inter-Shift Turnaround Rest** | Min `660` min (`11h`) between consecutive shifts | Blocks overlapping shifts (`OVERLAPPING_SHIFT_CONFLICT`) or `< 11h` rest (`WARNING` `< 12h`) | `TURNAROUND_REST_INSUFFICIENT` |
| **Night Window (`22:00`–`06:00` IST)** | Any overlap requires `safeTransportAttested: true` and `supervisorOnSite: true` | Blocks assignment if either attestation is false | `NIGHT_SHIFT_SAFE_TRANSPORT_UNATTESTED` / `NIGHT_SHIFT_SUPERVISOR_REQUIRED` |
| **Minor (`< 18` Years) Safeguard** | Zero night shifts (`22:00`–`06:00` IST) and zero overtime (`> 480` min / OT flag) | Hard block without leaking raw DOB | `MINOR_NIGHT_SHIFT_PROHIBITED` / `MINOR_OVERTIME_PROHIBITED` |

## 3. External State Labour Act Sign-Off Gate
Because hospitality hours, spread-over caps, weekly holidays, and state-level night-shift conditions vary across Indian states and Union Territories (e.g., Andhra Pradesh, Maharashtra, Karnataka, Delhi NCR, Tamil Nadu, Goa):
- Every evaluation result explicitly stamps `stateLegalSignOffRequired: true` and `legalJurisdictionNotice`.
- Before onboarding any new state or property pilot, operations and legal counsel must ratify the applicable **State Shops & Establishments Act** exemption notifications, women night-shift consent & GPS-tracked cab SLA protocols, and state overtime multipliers.
