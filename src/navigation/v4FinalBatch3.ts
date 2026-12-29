/**
 * AtithiOps V15.10 — Wave V4-09C/D-BATCH3: Typed Manifest-Ready Entries for 27 WORKER Destinations
 *
 * Pure TypeScript registry (zero React / DOM imports) matching `src/navigation/manifest.ts` contracts.
 * Covers the 27 remaining Batch-3 WORKER destinations across 6 lazy Light Mode EN/TE/HI panels:
 *   1. V4WorkerShiftOpsPanel     (5): reporting, captain, checklist, break-timer, summary
 *   2. V4WorkerScanOpsPanel      (5): offline-queue, receipts, fallback, history, tips
 *   3. V4WorkerTrustOpsPanel     (4): badges, conduct, support, appeals.rights
 *   4. V4WorkerScheduleOpsPanel  (4): availability, past, reminders, cancellation
 *   5. V4WorkerSafetyGuidePanel  (5): emergency, guidelines, respect, check-in, training
 *   6. V4WorkerAccountOpsPanel   (4): language, profile, notifications, help
 */

import type { ManifestDestination } from './manifest';

export type V4Batch3PanelName =
  | 'V4WorkerShiftOpsPanel'
  | 'V4WorkerScanOpsPanel'
  | 'V4WorkerTrustOpsPanel'
  | 'V4WorkerScheduleOpsPanel'
  | 'V4WorkerSafetyGuidePanel'
  | 'V4WorkerAccountOpsPanel';

export interface V4Batch3DestinationBinding {
  readonly destination: ManifestDestination;
  readonly panelComponent: V4Batch3PanelName;
  readonly sectionKey: string;
}

function batch3Wired(
  moduleId: string,
  order: number,
  id: string,
  label: string,
  shortLabel: string,
  description: string,
  legacyTabId: string,
  panelComponent: V4Batch3PanelName,
  sectionKey: string
): V4Batch3DestinationBinding {
  return {
    destination: {
      id,
      surface: 'WORKER',
      moduleId,
      label,
      shortLabel,
      description,
      legacyTabId,
      capabilityStatus: 'API_READY',
      deliveryStatus: 'WIRED',
      verificationStatus: 'UNVERIFIED',
      mobilePrimary: false,
      showInCommandPalette: true,
      order,
    },
    panelComponent,
    sectionKey,
  };
}

export const V4_FINAL_BATCH3_BINDINGS: readonly V4Batch3DestinationBinding[] = [
  // 1. V4WorkerShiftOpsPanel (5)
  batch3Wired(
    'worker-shift',
    2,
    'worker.shift.reporting',
    'Reporting Guide',
    'Reporting',
    'Gate location, timing, and uniform checklist.',
    'v4-worker-shift-ops',
    'V4WorkerShiftOpsPanel',
    'reporting'
  ),
  batch3Wired(
    'worker-shift',
    3,
    'worker.shift.captain',
    'Team Lead Contact',
    'Captain',
    'Masked shift captain escalation instructions.',
    'v4-worker-shift-ops',
    'V4WorkerShiftOpsPanel',
    'captain'
  ),
  batch3Wired(
    'worker-shift',
    4,
    'worker.shift.checklist',
    'Shift Checklist',
    'Checklist',
    'Pre-shift safety and arrival confirmation steps.',
    'v4-worker-shift-ops',
    'V4WorkerShiftOpsPanel',
    'checklist'
  ),
  batch3Wired(
    'worker-shift',
    5,
    'worker.shift.break-timer',
    'Break Log',
    'Breaks',
    'Simple shift start, break, and finish timestamps.',
    'v4-worker-shift-ops',
    'V4WorkerShiftOpsPanel',
    'break-timer'
  ),
  batch3Wired(
    'worker-shift',
    6,
    'worker.shift.summary',
    'Shift Summary',
    'Summary',
    'Post-shift verified attendance confirmation.',
    'v4-worker-shift-ops',
    'V4WorkerShiftOpsPanel',
    'summary'
  ),

  // 2. V4WorkerScanOpsPanel (5)
  batch3Wired(
    'worker-scan',
    2,
    'worker.scan.offline-queue',
    'Offline Retry Queue',
    'Offline Queue',
    'Pending gate scans synced safely when back online.',
    'v4-worker-scan-ops',
    'V4WorkerScanOpsPanel',
    'offline-queue'
  ),
  batch3Wired(
    'worker-scan',
    3,
    'worker.scan.receipts',
    'Scan Receipts',
    'Receipts',
    'Timestamped confirmation proofs for check-in/out.',
    'v4-worker-scan-ops',
    'V4WorkerScanOpsPanel',
    'receipts'
  ),
  batch3Wired(
    'worker-scan',
    4,
    'worker.scan.fallback',
    'Manual Help Desk',
    'Manual Help',
    'Request captain verification when camera fails.',
    'v4-worker-scan-ops',
    'V4WorkerScanOpsPanel',
    'fallback'
  ),
  batch3Wired(
    'worker-scan',
    5,
    'worker.scan.history',
    'Recent Scans',
    'Scan Log',
    'Past verified check-in and check-out timestamps.',
    'v4-worker-scan-ops',
    'V4WorkerScanOpsPanel',
    'history'
  ),
  batch3Wired(
    'worker-scan',
    6,
    'worker.scan.tips',
    'Scanner Guide',
    'Tips',
    'Quick tips for low-light banquet service gates.',
    'v4-worker-scan-ops',
    'V4WorkerScanOpsPanel',
    'tips'
  ),

  // 3. V4WorkerTrustOpsPanel (4)
  batch3Wired(
    'worker-trust',
    2,
    'worker.trust.badges',
    'Verified Badges',
    'Badges',
    'Role skill tags and completed shift milestones.',
    'v4-worker-trust-ops',
    'V4WorkerTrustOpsPanel',
    'badges'
  ),
  batch3Wired(
    'worker-trust',
    3,
    'worker.trust.conduct',
    'Rights & Conduct',
    'Rights',
    'Worker protections, fair pay, and safe-work rules.',
    'v4-worker-trust-ops',
    'V4WorkerTrustOpsPanel',
    'conduct'
  ),
  batch3Wired(
    'worker-trust',
    6,
    'worker.trust.support',
    'Help & Escalation',
    'Support',
    'Direct worker support desk contact pathways.',
    'v4-worker-trust-ops',
    'V4WorkerTrustOpsPanel',
    'support'
  ),
  batch3Wired(
    'worker-appeals',
    6,
    'worker.appeals.rights',
    'Fairness Policy',
    'Fairness',
    'Plain-language guide to worker protection rules.',
    'v4-worker-trust-ops',
    'V4WorkerTrustOpsPanel',
    'appeals.rights'
  ),

  // 4. V4WorkerScheduleOpsPanel (4)
  batch3Wired(
    'worker-schedule',
    3,
    'worker.schedule.availability',
    'My Availability',
    'Availability',
    'Set preferred days, shift windows, and zones.',
    'v4-worker-schedule-ops',
    'V4WorkerScheduleOpsPanel',
    'availability'
  ),
  batch3Wired(
    'worker-schedule',
    4,
    'worker.schedule.past',
    'Past Shifts',
    'Past Shifts',
    'Completed assignments and verified hours.',
    'v4-worker-schedule-ops',
    'V4WorkerScheduleOpsPanel',
    'past'
  ),
  batch3Wired(
    'worker-schedule',
    5,
    'worker.schedule.reminders',
    'Arrival Reminders',
    'Reminders',
    'Manage pre-shift reporting reminders.',
    'v4-worker-schedule-ops',
    'V4WorkerScheduleOpsPanel',
    'reminders'
  ),
  batch3Wired(
    'worker-schedule',
    6,
    'worker.schedule.cancellation',
    'Cancellation Notice',
    'Cancel Rules',
    'Transparent notice rules if plans change.',
    'v4-worker-schedule-ops',
    'V4WorkerScheduleOpsPanel',
    'cancellation'
  ),

  // 5. V4WorkerSafetyGuidePanel (5)
  batch3Wired(
    'worker-safety',
    2,
    'worker.safety.emergency',
    'Emergency Contacts',
    'Emergency',
    'Venue security and rapid escalation numbers.',
    'v4-worker-safety-guide',
    'V4WorkerSafetyGuidePanel',
    'emergency'
  ),
  batch3Wired(
    'worker-safety',
    3,
    'worker.safety.guidelines',
    'Venue Safety Rules',
    'Safety Rules',
    'Kitchen, banquet floor, and late-night transport tips.',
    'v4-worker-safety-guide',
    'V4WorkerSafetyGuidePanel',
    'guidelines'
  ),
  batch3Wired(
    'worker-safety',
    4,
    'worker.safety.respect',
    'Dignity Charter',
    'Dignity',
    'Zero-tolerance harassment policy and reporting path.',
    'v4-worker-safety-guide',
    'V4WorkerSafetyGuidePanel',
    'respect'
  ),
  batch3Wired(
    'worker-safety',
    5,
    'worker.safety.check-in',
    'Safe Arrival Note',
    'Safe Return',
    'Confirm safe return after late banquet shifts.',
    'v4-worker-safety-guide',
    'V4WorkerSafetyGuidePanel',
    'check-in'
  ),
  batch3Wired(
    'worker-safety',
    6,
    'worker.safety.training',
    'Quick Refresher',
    'Refresher',
    'Short mobile-friendly hospitality safety guides.',
    'v4-worker-safety-guide',
    'V4WorkerSafetyGuidePanel',
    'training'
  ),

  // 6. V4WorkerAccountOpsPanel (4)
  batch3Wired(
    'worker-account',
    1,
    'worker.account.language',
    'Language Choice',
    'Language',
    'Switch between English and supported Indian languages.',
    'v4-worker-account-ops',
    'V4WorkerAccountOpsPanel',
    'language'
  ),
  batch3Wired(
    'worker-account',
    2,
    'worker.account.profile',
    'Work Profile',
    'Profile',
    'Display name, preferred roles, and operating city.',
    'v4-worker-account-ops',
    'V4WorkerAccountOpsPanel',
    'profile'
  ),
  batch3Wired(
    'worker-account',
    3,
    'worker.account.notifications',
    'Alert Settings',
    'Alerts',
    'Control shift offer and payout notification preferences.',
    'v4-worker-account-ops',
    'V4WorkerAccountOpsPanel',
    'notifications'
  ),
  batch3Wired(
    'worker-account',
    6,
    'worker.account.help',
    'FAQ & Help',
    'FAQ & Help',
    'Answers to common check-in, QR, and shift questions.',
    'v4-worker-account-ops',
    'V4WorkerAccountOpsPanel',
    'help'
  ),
] as const;

export const V4_FINAL_BATCH3_WORKER_ENTRIES: readonly ManifestDestination[] =
  V4_FINAL_BATCH3_BINDINGS.map((b) => b.destination);

export const V4_FINAL_BATCH3_DESTINATION_IDS: readonly string[] =
  V4_FINAL_BATCH3_WORKER_ENTRIES.map((d) => d.id);

export const V4_FINAL_BATCH3_BY_ID: Readonly<Record<string, V4Batch3DestinationBinding>> =
  Object.fromEntries(V4_FINAL_BATCH3_BINDINGS.map((b) => [b.destination.id, b]));
