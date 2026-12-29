/**
 * Customer-Safe Localized Public Copy for Pending Destinations (Wave V4-08NAV.1)
 *
 * CRITICAL INVARIANTS:
 * - ZERO engineering jargon, wave IDs, SQL/table names, auditor names, or promised dates.
 * - ZERO React/DOM imports; imported ONLY by lazy `src/components/PendingDestinationBlueprint.tsx`
 *   so entry HTML/JS bundles and service-worker precache stay clean.
 */
import type { AppSurface, NavDestination } from './types';

export type SupportedPublicLang = 'en' | 'te' | 'hi';

export type PublicPendingAvailability =
  | 'COMING_SOON'
  | 'UNAVAILABLE'
  | 'APPROVAL_REQUIRED';

export interface PendingPublicCopyEntry {
  readonly titleKey: string;
  readonly descriptionKey: string;
  readonly availability: PublicPendingAvailability;
}

export const PENDING_PUBLIC_DICTIONARY: Readonly<
  Record<SupportedPublicLang, Readonly<Record<string, string>>>
> = {
  en: {
    'ui.notYetAvailable': 'Not yet available',
    'ui.backToOverview': 'Back to Overview',
    'ui.badge.COMING_SOON': 'Coming Soon',
    'ui.badge.UNAVAILABLE': 'Unavailable',
    'ui.badge.APPROVAL_REQUIRED': 'Approval Required',
    'ui.explanation.COMING_SOON':
      'This workspace feature is not yet available for your account. Your active bookings, QR check-in, and verified shift tools remain ready in the main overview.',
    'ui.explanation.UNAVAILABLE':
      'This section is currently unavailable in this workspace. Please return to the overview to manage active shifts and verified records.',
    'ui.explanation.APPROVAL_REQUIRED':
      'This feature requires organization approval before it can be opened. Return to the overview or contact your workspace administrator for access.',
    'ui.roadmapTitle': 'Upcoming Features Overview',
    'ui.roadmapSubtitle':
      'Inspect upcoming workspace capabilities across portals. Unavailable items remain read-only until enabled.',
    'ui.filterAllSurfaces': 'All Portals',
    'ui.selectPrompt': 'Select an item to preview its customer availability notice.',
    'ui.moduleLabel': 'Area',
    'ui.statusLabel': 'Availability',
    'ui.surface.ADMIN': 'Operations HQ',
    'ui.surface.BUYER': 'Hotel & Venue',
    'ui.surface.AGENCY': 'Staffing Agency',
    'ui.surface.WORKER': 'Worker',
    'ui.surface.PUBLIC': 'Public Portal',

    'cat.admin-command.title': 'Operations Command Tools',
    'cat.admin-command.desc':
      'Extended city-level monitoring, alerts, and desk handover tools are not yet available here.',
    'cat.admin-approvals.title': 'Extended Commercial Approvals',
    'cat.admin-approvals.desc':
      'Additional commercial sign-off queues require dual review enablement before use.',
    'cat.admin-finance.title': 'Finance & Settlement Registers',
    'cat.admin-finance.desc':
      'Expanded batch payout monitoring, tax registers, and month-close tools require finance setup.',
    'cat.admin-reports.title': 'Operational & Executive Reports',
    'cat.admin-reports.desc':
      'Additional fill-rate, punctuality, and scheduled export summaries are not yet available.',
    'cat.admin-workforce.title': 'Field Lead Coordination Tools',
    'cat.admin-workforce.desc':
      'Extended captain directories, pre-shift checklists, and coverage maps are not yet available.',
    'cat.admin-disputes.title': 'Dispute & Fairness Case Tools',
    'cat.admin-disputes.desc':
      'Extended arbitration and corrective review workflows require formal policy activation.',
    'cat.admin-compliance.title': 'Compliance & Privacy Records',
    'cat.admin-compliance.desc':
      'Additional statutory document tracking and privacy request tools require compliance sign-off.',
    'cat.admin-governance.title': 'Governance & Policy Controls',
    'cat.admin-governance.desc':
      'Governance audit indexes and policy matrices require administrator approval.',
    'cat.admin-adapters.title': 'Messaging & Partner Connectors',
    'cat.admin-adapters.desc':
      'External notification templates and partner rail settings are not yet available in this workspace.',
    'cat.admin-tenants.title': 'Workspace Provisioning & Quotas',
    'cat.admin-tenants.desc':
      'New property workspace onboarding and rollout controls require operator approval.',
    'cat.admin-access.title': 'Extended Access Policies',
    'cat.admin-access.desc':
      'Additional invitation and security policy settings require administrator confirmation.',

    'cat.buyer-home.title': 'Hotel Live Shift Shortcuts',
    'cat.buyer-home.desc':
      'Expanded event shift timelines, quick rebooking, and duty contact shortcuts are not yet available.',
    'cat.buyer-bookings.title': 'Booking Templates & Drafts',
    'cat.buyer-bookings.desc':
      'Reusable event staffing templates, saved drafts, and quote comparisons are not yet available.',
    'cat.buyer-gate.title': 'Extended Gate & Sign-Off Tools',
    'cat.buyer-gate.desc':
      'Additional checkout queues and uniform checklists are not yet available for your venue.',
    'cat.buyer-approvals.title': 'Property Approval History',
    'cat.buyer-approvals.desc':
      'Detailed early-release, break, and headcount revision workflows require property setup.',
    'cat.buyer-venues.title': 'Multi-Zone & Property Controls',
    'cat.buyer-venues.desc':
      'Additional hall gate rules and sister-property switchers are not yet available.',
    'cat.buyer-leads.title': 'Shift Captain Feedback & Briefs',
    'cat.buyer-leads.desc':
      'Preferred captain lists, event briefing notes, and post-shift feedback are not yet available.',
    'cat.buyer-invoices.title': 'Billing Schedules & Tax Downloads',
    'cat.buyer-invoices.desc':
      'Monthly spend schedules, cost centre tags, and invoice downloads require finance activation.',
    'cat.buyer-disputes.title': 'Extended Dispute Tracking',
    'cat.buyer-disputes.desc':
      'Detailed case timers and resolution history views require dispute desk activation.',
    'cat.buyer-analytics.title': 'Hospitality Spend Insights',
    'cat.buyer-analytics.desc':
      'Detailed budget, overtime, and role-mix summaries are not yet available.',
    'cat.buyer-agencies.title': 'Agency Partner Directory',
    'cat.buyer-agencies.desc':
      'Partner scorecards, rate agreements, and routing preferences require organization approval.',
    'cat.buyer-compliance.title': 'Property Safety & Audit Packs',
    'cat.buyer-compliance.desc':
      'Safety briefings and historical muster packs require compliance enablement.',
    'cat.buyer-settings.title': 'Property Preferences',
    'cat.buyer-settings.desc':
      'Extended property team, alert, and billing entity settings are not yet available here.',

    'cat.agency-home.title': 'Agency Dispatch Alerts',
    'cat.agency-home.desc':
      'Expanded urgent shift gap feeds and live arrival summaries are not yet available.',
    'cat.agency-jobs.title': 'Shift Bids & Completed History',
    'cat.agency-jobs.desc':
      'Open hotel bid boards and closed shift archives are not yet available.',
    'cat.agency-dispatch.title': 'Seat Dispatch & Shift Reports',
    'cat.agency-dispatch.desc':
      'Expanded dispatch boards and reporting logistics tools are not yet available.',
    'cat.agency-crew.title': 'Crew Directory & Availability',
    'cat.agency-crew.desc':
      'Skill tags, weekly availability grids, and crew attendance logs are not yet available.',
    'cat.agency-leads.title': 'Supervisor Assignments',
    'cat.agency-leads.desc':
      'Captain allocations, pre-shift checklists, and briefing notices are not yet available.',
    'cat.agency-vault.title': 'Statutory Document Renewals',
    'cat.agency-vault.desc':
      'Licence reminders, statutory deposit packs, and insurance tracking require verification.',
    'cat.agency-onboarding.title': 'Agency Verification Steps',
    'cat.agency-onboarding.desc':
      'Additional business, bank, and city coverage steps require verification approval.',
    'cat.agency-disputes.title': 'Dispute Evidence & Timers',
    'cat.agency-disputes.desc':
      'Extended dispute response timers and closed case logs require compliance setup.',
    'cat.agency-settlements.title': 'Settlement & Tax Statements',
    'cat.agency-settlements.desc':
      'Cleared settlement batch statements and ledger exports require finance enablement.',
    'cat.agency-reliability.title': 'Fill Rate & Service Standing',
    'cat.agency-reliability.desc':
      'Agency reliability scorecards and variance breakdowns are not yet available.',
    'cat.agency-standby.title': 'Standby Callout Automation',
    'cat.agency-standby.desc':
      'Rapid zone callouts and backup confirmation queues are not yet available.',
    'cat.agency-settings.title': 'Agency Workspace Settings',
    'cat.agency-settings.desc':
      'Team role preferences, roster templates, and privacy summaries are not yet available.',

    'cat.worker-shift.title': 'Extended Shift Guides',
    'cat.worker-shift.desc':
      'Detailed reporting guides, checklists, and break logs are not yet available.',
    'cat.worker-scan.title': 'QR Scan Receipts & Guides',
    'cat.worker-scan.desc':
      'Past scan receipts and scanner tips are not yet available. Use Scan QR for active shifts.',
    'cat.worker-earnings.title': 'Shift Pay Statements',
    'cat.worker-earnings.desc':
      'Detailed monthly pay statements and bank transfer timelines are not yet available here.',
    'cat.worker-trust.title': 'Badges & Worker Support',
    'cat.worker-trust.desc':
      'Skill badges, rights guides, and consent controls are not yet available here.',
    'cat.worker-schedule.title': 'Availability & Past Shifts',
    'cat.worker-schedule.desc':
      'Weekly availability preferences and completed shift history are not yet available.',
    'cat.worker-appeals.title': 'Zero-Fee Fairness Appeals',
    'cat.worker-appeals.desc':
      'Direct shift fairness appeals and outcome timelines require worker support activation.',
    'cat.worker-safety.title': 'Venue Safety & Respect Guides',
    'cat.worker-safety.desc':
      'Safety reporting, emergency contacts, and venue guidelines are not yet available here.',
    'cat.worker-account.title': 'Account & Help Guides',
    'cat.worker-account.desc':
      'Extended profile preferences, device lists, and shift FAQs are not yet available.',

    'cat.public-overview.title': 'Platform Overview Pages',
    'cat.public-overview.desc':
      'Public overview, city coverage, and role catalog pages are currently unavailable here.',
    'cat.public-hotels.title': 'Hotel Solutions Pages',
    'cat.public-hotels.desc':
      'Public hotel workflow and walkthrough request pages are currently unavailable here.',
    'cat.public-agencies.title': 'Agency Solutions Pages',
    'cat.public-agencies.desc':
      'Public staffing agency information and partner application pages are unavailable here.',
    'cat.public-workers.title': 'Worker Charter Pages',
    'cat.public-workers.desc':
      'Public worker rights and shift guide pages are currently unavailable here.',
    'cat.public-security.title': 'Trust & Privacy Notices',
    'cat.public-security.desc':
      'Public privacy and terms notice pages are currently unavailable in this view.',
    'cat.public-pricing.title': 'Pricing Information',
    'cat.public-pricing.desc':
      'Public fee transparency and billing FAQ pages are currently unavailable here.',
    'cat.public-access.title': 'Support & Sign-In Links',
    'cat.public-access.desc':
      'Public invitation and support pages are unavailable here. Use the workspace overview.',

    'dest.admin.approvals.inbox.title': 'Approvals Inbox',
    'dest.admin.approvals.inbox.desc':
      'Tenant-wide approvals inbox across flags, overtime, and disputes is not yet enabled here.',
    'dest.admin.approvals.history.title': 'Approval History',
    'dest.admin.approvals.history.desc':
      'Unified tenant-wide maker-checker approval history is not yet enabled for this workspace.',
    'dest.buyer.approvals.pending-reports.title': 'Shift Report Review',
    'dest.buyer.approvals.pending-reports.desc':
      'Consolidated property review queue for shift reports and edits is not yet enabled here.',
    'dest.buyer.approvals.history.title': 'Decision History',
    'dest.buyer.approvals.history.desc':
      'Historical audit log of property approval decisions is not yet enabled for this account.',
    'dest.buyer.venues.map.title': 'Venue Map & Geofence',
    'dest.buyer.venues.map.desc':
      'Interactive property geofence and gate preview is currently unavailable here.',
    'dest.agency.crew.csv-import.title': 'Crew CSV Import',
    'dest.agency.crew.csv-import.desc':
      'Bulk worker CSV validation and onboarding is not yet enabled for this workspace.',
    'dest.agency.standby.pool.title': 'Standby Pool',
    'dest.agency.standby.pool.desc':
      'Dedicated standby pool roster management is not yet enabled here.',
    'dest.worker.schedule.offers.title': 'Shift Offers',
    'dest.worker.schedule.offers.desc':
      'Direct shift offer acceptance and invitations are not yet available in this workspace.',
  },
  te: {
    'ui.notYetAvailable': 'ఇంకా అందుబాటులో లేదు',
    'ui.backToOverview': 'అవలోకనానికి తిరిగి వెళ్ళండి',
    'ui.badge.COMING_SOON': 'త్వరలో వస్తుంది',
    'ui.badge.UNAVAILABLE': 'అందుబాటులో లేదు',
    'ui.badge.APPROVAL_REQUIRED': 'అనుమతి అవసరం',
    'ui.explanation.COMING_SOON':
      'ఈ వర్క్‌స్పేస్ ఫీచర్ మీ ఖాతాకు ఇంకా అందుబాటులో లేదు. మీ ప్రస్తుత బుకింగ్‌లు, QR చెక్-ఇన్ మరియు షిఫ్ట్ సాధనాలు ప్రధాన అవలోకనంలో సిద్ధంగా ఉన్నాయి.',
    'ui.explanation.UNAVAILABLE':
      'ఈ విభాగం ప్రస్తుతం ఈ వర్క్‌స్పేస్‌లో అందుబాటులో లేదు. యాక్టివ్ షిఫ్ట్‌లను నిర్వహించడానికి అవలోకనానికి తిరిగి వెళ్ళండి.',
    'ui.explanation.APPROVAL_REQUIRED':
      'ఈ ఫీచర్‌ను తెరవడానికి ముందుగా సంస్థ అనుమతి అవసరం. అవలోకనానికి వెళ్ళండి లేదా మీ నిర్వాహకుడిని సంప్రదించండి.',
    'ui.roadmapTitle': 'రాబోయే ఫీచర్ల అవలోకనం',
    'ui.roadmapSubtitle':
      'పోర్టల్‌ల వారీగా రాబోయే వర్క్‌స్పేస్ ఫీచర్లను చూడండి. అందుబాటులోకి వచ్చే వరకు ఇవి రీడ్-ఓన్లీగా ఉంటాయి.',
    'ui.filterAllSurfaces': 'అన్ని పోర్టల్‌లు',
    'ui.selectPrompt': 'వినియోగదారు సమాచారం చూడటానికి ఒక అంశాన్ని ఎంచుకోండి.',
    'ui.moduleLabel': 'విభాగం',
    'ui.statusLabel': 'స్థితి',
    'ui.surface.ADMIN': 'ఆపరేషన్స్ HQ',
    'ui.surface.BUYER': 'హోటల్ & వేదిక',
    'ui.surface.AGENCY': 'స్టాఫింగ్ ఏజెన్సీ',
    'ui.surface.WORKER': 'కార్మికులు',
    'ui.surface.PUBLIC': 'పబ్లిక్ పోర్టల్',

    'cat.admin-command.title': 'ఆపరేషన్స్ కమాండ్ సాధనాలు',
    'cat.admin-command.desc': 'నగర స్థాయి పర్యవేక్షణ మరియు షిఫ్ట్ హ్యాండోవర్ సాధనాలు ఇంకా అందుబాటులో లేవు.',
    'cat.admin-approvals.title': 'అదనపు వాణిజ్య ఆమోదాలు',
    'cat.admin-approvals.desc': 'అదనపు ఆమోద క్యూలకు సంస్థ అనుమతి అవసరం.',
    'cat.admin-finance.title': 'ఫైనాన్స్ మరియు సెటిల్‌మెంట్ విభాగం',
    'cat.admin-finance.desc': 'చెల్లింపు బ్యాచ్ మరియు నెలవారీ క్లోజ్ సాధనాలకు ఫైనాన్స్ అనుమతి అవసరం.',
    'cat.admin-reports.title': 'నిర్వహణ నివేదికలు',
    'cat.admin-reports.desc': 'అదనపు ఫిల్-రేట్ మరియు హాజరు నివేదికలు ఇంకా అందుబాటులో లేవు.',
    'cat.admin-workforce.title': 'ఫీల్డ్ లీడ్ సమన్వయం',
    'cat.admin-workforce.desc': 'కెప్టెన్ జాబితా మరియు షిఫ్ట్ చెక్‌లిస్ట్‌లు ఇంకా అందుబాటులో లేవు.',
    'cat.admin-disputes.title': 'వివాద పరిష్కార సాధనాలు',
    'cat.admin-disputes.desc': 'అదనపు వివాద సమీక్ష ప్రక్రియలకు అనుమతి అవసరం.',
    'cat.admin-compliance.title': 'నిబంధన మరియు గోప్యతా రికార్డులు',
    'cat.admin-compliance.desc': 'డాక్యుమెంట్ తనిఖీ మరియు గోప్యతా అభ్యర్థన సాధనాలకు అనుమతి అవసరం.',
    'cat.admin-governance.title': 'విధాన మరియు అనుమతి నియంత్రణలు',
    'cat.admin-governance.desc': 'విధాన నియంత్రణ విభాగాలకు నిర్వాహకుడి అనుమతి అవసరం.',
    'cat.admin-adapters.title': 'సందేశ మరియు భాగస్వామి సెట్టింగ్‌లు',
    'cat.admin-adapters.desc': 'నోటిఫికేషన్ టెంప్లేట్‌లు మరియు భాగస్వామి సెట్టింగ్‌లు ఇంకా అందుబాటులో లేవు.',
    'cat.admin-tenants.title': 'వర్క్‌స్పేస్ మరియు కోటా నియంత్రణలు',
    'cat.admin-tenants.desc': 'కొత్త వర్క్‌స్పేస్ నమోదు సాధనాలకు నిర్వాహకుడి అనుమతి అవసరం.',
    'cat.admin-access.title': 'అదనపు యాక్సెస్ విధానాలు',
    'cat.admin-access.desc': 'ఆహ్వానాలు మరియు భద్రతా నియమాలకు నిర్వాహకుడి ఆమోదం అవసరం.',

    'cat.buyer-home.title': 'హోటల్ లైవ్ షిఫ్ట్ షార్ట్‌కట్‌లు',
    'cat.buyer-home.desc': 'షిఫ్ట్ కాలక్రమం మరియు త్వరిత రీబుకింగ్ సాధనాలు ఇంకా అందుబాటులో లేవు.',
    'cat.buyer-bookings.title': 'బుకింగ్ టెంప్లేట్‌లు మరియు డ్రాఫ్ట్‌లు',
    'cat.buyer-bookings.desc': 'ఈవెంట్ టెంప్లేట్‌లు మరియు సేవ్ చేసిన డ్రాఫ్ట్‌లు ఇంకా అందుబాటులో లేవు.',
    'cat.buyer-gate.title': 'అదనపు గేట్ మరియు సైన్-ఆఫ్ సాధనాలు',
    'cat.buyer-gate.desc': 'చెక్‌అవుట్ క్యూలు మరియు యూనిఫాం చెక్‌లిస్ట్‌లు ఇంకా అందుబాటులో లేవు.',
    'cat.buyer-approvals.title': 'హోటల్ ఆమోద చరిత్ర',
    'cat.buyer-approvals.desc': 'సవరణ ఆమోదాలకు ప్రాపర్టీ సెటప్ అనుమతి అవసరం.',
    'cat.buyer-venues.title': 'బహుళ-జోన్ మరియు ప్రాపర్టీ సెట్టింగ్‌లు',
    'cat.buyer-venues.desc': 'హాల్ గేట్ నియమాలు మరియు ప్రాపర్టీ స్విచ్చర్లు ఇంకా అందుబాటులో లేవు.',
    'cat.buyer-leads.title': 'షిఫ్ట్ కెప్టెన్ సూచనలు',
    'cat.buyer-leads.desc': 'ఈవెంట్ సూచనలు మరియు షిఫ్ట్ ఫీడ్‌బ్యాక్ ఇంకా అందుబాటులో లేవు.',
    'cat.buyer-invoices.title': 'బిల్లింగ్ మరియు పన్ను డౌన్‌లోడ్‌లు',
    'cat.buyer-invoices.desc': 'నెలవారీ బిల్లింగ్ మరియు పన్ను ఇన్‌వాయిస్‌లకు ఫైనాన్స్ అనుమతి అవసరం.',
    'cat.buyer-disputes.title': 'అదనపు వివాద ట్రాకింగ్',
    'cat.buyer-disputes.desc': 'వివరణాత్మక వివాద స్థితి టైమర్‌లకు విభాగ అనుమతి అవసరం.',
    'cat.buyer-analytics.title': 'వ్యయ విశ్లేషణలు',
    'cat.buyer-analytics.desc': 'బడ్జెట్ మరియు ఓవర్‌టైమ్ సారాంశాలు ఇంకా అందుబాటులో లేవు.',
    'cat.buyer-agencies.title': 'ఏజెన్సీ భాగస్వాముల జాబితా',
    'cat.buyer-agencies.desc': 'భాగస్వామి స్కోర్‌కార్డులు మరియు రేటు ఒప్పందాలకు సంస్థ అనుమతి అవసరం.',
    'cat.buyer-compliance.title': 'భద్రత మరియు హాజరు రికార్డులు',
    'cat.buyer-compliance.desc': 'భద్రతా మార్గదర్శకాలు మరియు చారిత్రక హాజరు ప్యాక్‌లకు అనుమతి అవసరం.',
    'cat.buyer-settings.title': 'ప్రాపర్టీ ప్రాధాన్యాలు',
    'cat.buyer-settings.desc': 'బృంద యాక్సెస్ మరియు హెచ్చరిక సెట్టింగ్‌లు ఇంకా అందుబాటులో లేవు.',

    'cat.agency-home.title': 'ఏజెన్సీ డిస్పాచ్ హెచ్చరికలు',
    'cat.agency-home.desc': 'అత్యవసర షిఫ్ట్ అవసరాలు మరియు రాక వివరాలు ఇంకా అందుబాటులో లేవు.',
    'cat.agency-jobs.title': 'షిఫ్ట్ బిడ్‌లు మరియు పూర్తయిన షిఫ్ట్‌లు',
    'cat.agency-jobs.desc': 'ఓపెన్ హోటల్ బిడ్‌లు మరియు పాత షిఫ్ట్ రికార్డులు ఇంకా అందుబాటులో లేవు.',
    'cat.agency-dispatch.title': 'సీటు డిస్పాచ్ మరియు షిఫ్ట్ నివేదికలు',
    'cat.agency-dispatch.desc': 'డిస్పాచ్ బోర్డు మరియు రిపోర్టింగ్ సాధనాలు ఇంకా అందుబాటులో లేవు.',
    'cat.agency-crew.title': 'సిబ్బంది డైరెక్టరీ మరియు లభ్యత',
    'cat.agency-crew.desc': 'నైపుణ్య ట్యాగ్‌లు మరియు వారపు లభ్యత పట్టికలు ఇంకా అందుబాటులో లేవు.',
    'cat.agency-leads.title': 'సూపర్‌వైజర్ కేటాయింపులు',
    'cat.agency-leads.desc': 'కెప్టెన్ కేటాయింపులు మరియు ప్రీ-షిఫ్ట్ చెక్‌లిస్ట్‌లు ఇంకా అందుబాటులో లేవు.',
    'cat.agency-vault.title': 'చట్టబద్ధ పత్రాల పునరుద్ధరణ',
    'cat.agency-vault.desc': 'లైసెన్స్ గడువు మరియు బీమా పత్రాలకు ధృవీకరణ అవసరం.',
    'cat.agency-onboarding.title': 'ఏజెన్సీ ధృవీకరణ దశలు',
    'cat.agency-onboarding.desc': 'వ్యాపార మరియు బ్యాంక్ ఖాతా దశలకు ధృవీకరణ అనుమతి అవసరం.',
    'cat.agency-disputes.title': 'వివాద ఆధారాలు మరియు సమయపాలన',
    'cat.agency-disputes.desc': 'అదనపు వివాద ప్రతిస్పందన టైమర్‌లకు అనుమతి అవసరం.',
    'cat.agency-settlements.title': 'సెటిల్‌మెంట్ మరియు పన్ను వివరాలు',
    'cat.agency-settlements.desc': 'సెటిల్‌మెంట్ బ్యాచ్ నివేదికలకు ఫైనాన్స్ అనుమతి అవసరం.',
    'cat.agency-reliability.title': 'ఫిల్ రేట్ మరియు సేవా స్థితి',
    'cat.agency-reliability.desc': 'ఏజెన్సీ పనితీరు స్కోర్‌కార్డులు ఇంకా అందుబాటులో లేవు.',
    'cat.agency-standby.title': 'స్టాండ్‌బై కాల్‌అవుట్ సాధనాలు',
    'cat.agency-standby.desc': 'త్వరిత జోన్ కాల్‌అవుట్‌లు ఇంకా అందుబాటులో లేవు.',
    'cat.agency-settings.title': 'ఏజెన్సీ వర్క్‌స్పేస్ సెట్టింగ్‌లు',
    'cat.agency-settings.desc': 'రోస్టర్ టెంప్లేట్‌లు మరియు హెచ్చరిక సెట్టింగ్‌లు ఇంకా అందుబాటులో లేవు.',

    'cat.worker-shift.title': 'అదనపు షిఫ్ట్ మార్గదర్శకాలు',
    'cat.worker-shift.desc': 'వివరణాత్మక రిపోర్టింగ్ గైడ్‌లు మరియు విరామ లాగ్‌లు ఇంకా అందుబాటులో లేవు.',
    'cat.worker-scan.title': 'QR స్కాన్ రసీదులు మరియు గైడ్',
    'cat.worker-scan.desc': 'పాత స్కాన్ రసీదులు ఇంకా అందుబాటులో లేవు. యాక్టివ్ షిఫ్ట్‌ల కోసం Scan QR ఉపయోగించండి.',
    'cat.worker-earnings.title': 'షిఫ్ట్ చెల్లింపు వివరాలు',
    'cat.worker-earnings.desc': 'నెలవారీ చెల్లింపు నివేదికలు మరియు బ్యాంక్ బదిలీ వివరాలు ఇంకా అందుబాటులో లేవు.',
    'cat.worker-trust.title': 'బ్యాడ్జ్‌లు మరియు కార్మిక సహాయం',
    'cat.worker-trust.desc': 'నైపుణ్య బ్యాడ్జ్‌లు మరియు హక్కుల మార్గదర్శకాలు ఇంకా అందుబాటులో లేవు.',
    'cat.worker-schedule.title': 'లభ్యత మరియు పాత షిఫ్ట్‌లు',
    'cat.worker-schedule.desc': 'వారపు లభ్యత మరియు పూర్తయిన షిఫ్ట్ చరిత్ర ఇంకా అందుబాటులో లేవు.',
    'cat.worker-appeals.title': 'సున్నా-రుసుము న్యాయ అప్పీళ్ళు',
    'cat.worker-appeals.desc': 'కార్మిక అప్పీలు మరియు స్థితి ట్రాకింగ్ కోసం సహాయ కేంద్ర అనుమతి అవసరం.',
    'cat.worker-safety.title': 'పని ప్రదేశ భద్రతా మార్గదర్శకాలు',
    'cat.worker-safety.desc': 'భద్రతా నివేదికలు మరియు అత్యవసర నంబర్లు ఇంకా ఇక్కడ అందుబాటులో లేవు.',
    'cat.worker-account.title': 'ఖాతా మరియు సహాయ మార్గదర్శకాలు',
    'cat.worker-account.desc': 'ప్రొఫైల్ ప్రాధాన్యాలు మరియు తరచుగా అడిగే ప్రశ్నలు ఇంకా అందుబాటులో లేవు.',

    'cat.public-overview.title': 'ప్లాట్‌ఫారమ్ పరిచయ పేజీలు',
    'cat.public-overview.desc': 'పబ్లిక్ పరిచయ మరియు నగర కవరేజ్ పేజీలు ప్రస్తుతం ఇక్కడ అందుబాటులో లేవు.',
    'cat.public-hotels.title': 'హోటల్ సమాచార పేజీలు',
    'cat.public-hotels.desc': 'పబ్లిక్ హోటల్ వర్క్‌ఫ్లో పేజీలు ప్రస్తుతం ఇక్కడ అందుబాటులో లేవు.',
    'cat.public-agencies.title': 'ఏజెన్సీ సమాచార పేజీలు',
    'cat.public-agencies.desc': 'పబ్లిక్ ఏజెన్సీ దరఖాస్తు పేజీలు ప్రస్తుతం ఇక్కడ అందుబాటులో లేవు.',
    'cat.public-workers.title': 'కార్మిక హక్కుల పేజీలు',
    'cat.public-workers.desc': 'పబ్లిక్ కార్మిక సమాచార పేజీలు ప్రస్తుతం ఇక్కడ అందుబాటులో లేవు.',
    'cat.public-security.title': 'భద్రత మరియు గోప్యతా నోటీసులు',
    'cat.public-security.desc': 'పబ్లిక్ గోప్యతా నోటీసు పేజీలు ప్రస్తుతం ఇక్కడ అందుబాటులో లేవు.',
    'cat.public-pricing.title': 'రుసుము సమాచారం',
    'cat.public-pricing.desc': 'పబ్లిక్ బిల్లింగ్ మరియు ధరల పేజీలు ప్రస్తుతం ఇక్కడ అందుబాటులో లేవు.',
    'cat.public-access.title': 'సహాయం మరియు సైన్-ఇన్ లింకులు',
    'cat.public-access.desc': 'పబ్లిక్ సహాయ పేజీలు ఇక్కడ అందుబాటులో లేవు. దయచేసి వర్క్‌స్పేస్ అవలోకనాన్ని ఉపయోగించండి.',

    'dest.admin.approvals.inbox.title': 'ఆమోదాల ఇన్‌బాక్స్',
    'dest.admin.approvals.inbox.desc': 'ఫ్లాగ్‌లు, ఓవర్‌టైమ్ మరియు వివాదాల కోసం ఏకీకృత ఆమోద క్యూ ఇంకా అందుబాటులో లేదు.',
    'dest.admin.approvals.history.title': 'ఆమోద చరిత్ర',
    'dest.admin.approvals.history.desc': 'ఏకీకృత ఆమోద నిర్ణయాల చరిత్ర ఈ వర్క్‌స్పేస్‌లో ఇంకా అందుబాటులో లేదు.',
    'dest.buyer.approvals.pending-reports.title': 'షిఫ్ట్ నివేదిక సమీక్ష',
    'dest.buyer.approvals.pending-reports.desc': 'ప్రాపర్టీ షిఫ్ట్ నివేదికలు మరియు సవరణల సమీక్ష క్యూ ఇంకా అందుబాటులో లేదు.',
    'dest.buyer.approvals.history.title': 'నిర్ణయ చరిత్ర',
    'dest.buyer.approvals.history.desc': 'హోటల్ ఆమోద నిర్ణయాల చరిత్ర లాగ్ ఈ ఖాతాకు ఇంకా అందుబాటులో లేదు.',
    'dest.buyer.venues.map.title': 'వేదిక మ్యాప్ & జియోఫెన్స్',
    'dest.buyer.venues.map.desc': 'ప్రాపర్టీ గేట్ మరియు జియోఫెన్స్ మ్యాప్ వీక్షణ ప్రస్తుతం అందుబాటులో లేదు.',
    'dest.agency.crew.csv-import.title': 'సిబ్బంది CSV దిగుమతి',
    'dest.agency.crew.csv-import.desc': 'బల్క్ సిబ్బంది CSV తనిఖీ మరియు నమోదు సాధనం ఇంకా అందుబాటులో లేదు.',
    'dest.agency.standby.pool.title': 'స్టాండ్‌బై పూల్',
    'dest.agency.standby.pool.desc': 'స్టాండ్‌బై సిబ్బంది పూల్ నిర్వహణ విభాగం ఇంకా అందుబాటులో లేదు.',
    'dest.worker.schedule.offers.title': 'షిఫ్ట్ ఆఫర్‌లు',
    'dest.worker.schedule.offers.desc': 'కొత్త షిఫ్ట్ ఆహ్వానాలు మరియు ఆఫర్‌లను స్వీకరించడం ఇంకా అందుబాటులో లేదు.',
  },
  hi: {
    'ui.notYetAvailable': 'अभी उपलब्ध नहीं है',
    'ui.backToOverview': 'ओवरव्यू पर वापस जाएं',
    'ui.badge.COMING_SOON': 'जल्द आ रहा है',
    'ui.badge.UNAVAILABLE': 'उपलब्ध नहीं',
    'ui.badge.APPROVAL_REQUIRED': 'स्वीकृति आवश्यक',
    'ui.explanation.COMING_SOON':
      'यह कार्यक्षेत्र सुविधा अभी आपके खाते के लिए उपलब्ध नहीं है। आपकी सक्रिय बुकिंग, QR चेक-इन और सत्यापित शिफ्ट टूल मुख्य ओवरव्यू में तैयार हैं।',
    'ui.explanation.UNAVAILABLE':
      'यह अनुभाग वर्तमान में इस कार्यक्षेत्र में उपलब्ध नहीं है। सक्रिय शिफ्ट प्रबंधित करने के लिए ओवरव्यू पर वापस जाएं।',
    'ui.explanation.APPROVAL_REQUIRED':
      'इसे खोलने से पहले संगठन की स्वीकृति आवश्यक है। ओवरव्यू पर वापस जाएं या अपने कार्यक्षेत्र प्रशासक से संपर्क करें।',
    'ui.roadmapTitle': 'आगामी सुविधाओं का विवरण',
    'ui.roadmapSubtitle':
      'सभी पोर्टलों में आने वाली सुविधाओं को देखें। सक्षम होने तक ये केवल पढ़ने योग्य रहेंगी।',
    'ui.filterAllSurfaces': 'सभी पोर्टल',
    'ui.selectPrompt': 'ग्राहक उपलब्धता सूचना देखने के लिए कोई आइटम चुनें।',
    'ui.moduleLabel': 'अनुभाग',
    'ui.statusLabel': 'उपलब्धता',
    'ui.surface.ADMIN': 'ऑपरेशंस HQ',
    'ui.surface.BUYER': 'होटल और वेन्यू',
    'ui.surface.AGENCY': 'स्टाफिंग एजेंसी',
    'ui.surface.WORKER': 'वर्कर',
    'ui.surface.PUBLIC': 'पब्लिक पोर्टल',

    'cat.admin-command.title': 'ऑपरेशंस कमांड टूल',
    'cat.admin-command.desc': 'शहर-स्तरीय निगरानी और शिफ्ट हैंडओवर टूल अभी उपलब्ध नहीं हैं।',
    'cat.admin-approvals.title': 'विस्तारित वाणिज्यिक स्वीकृतियां',
    'cat.admin-approvals.desc': 'अतिरिक्त स्वीकृति कतारों को खोलने से पहले प्रशासनिक अनुमति आवश्यक है।',
    'cat.admin-finance.title': 'वित्त और निपटान रजिस्टर',
    'cat.admin-finance.desc': 'पेआउट बैच निगरानी और मासिक क्लोज़ टूल के लिए वित्त अनुभाग की अनुमति आवश्यक है।',
    'cat.admin-reports.title': 'परिचालन और कार्यकारी रिपोर्ट',
    'cat.admin-reports.desc': 'अतिरिक्त फिल-रेट और उपस्थिति सारांश रिपोर्ट अभी उपलब्ध नहीं हैं।',
    'cat.admin-workforce.title': 'फील्ड लीड समन्वय टूल',
    'cat.admin-workforce.desc': 'कैप्टन निर्देशिका और प्री-शिफ्ट चेकलिस्ट अभी उपलब्ध नहीं हैं।',
    'cat.admin-disputes.title': 'विवाद और निष्पक्षता समीक्षा',
    'cat.admin-disputes.desc': 'अतिरिक्त विवाद मध्यस्थता प्रक्रियाओं के लिए नीति स्वीकृति आवश्यक है।',
    'cat.admin-compliance.title': 'अनुपालन और गोपनीयता रिकॉर्ड',
    'cat.admin-compliance.desc': 'दस्तावेज़ ट्रैकिंग और गोपनीयता अनुरोध टूल के लिए अनुपालन स्वीकृति आवश्यक है।',
    'cat.admin-governance.title': 'नीति और पहुंच नियंत्रण',
    'cat.admin-governance.desc': 'नीति और अनुपालन सूचकांकों के लिए व्यवस्थापक अनुमोदन आवश्यक है।',
    'cat.admin-adapters.title': 'संदेश और साझेदार सेटिंग्स',
    'cat.admin-adapters.desc': 'सूचना टेम्प्लेट और साझेदार कनेक्टर अभी उपलब्ध नहीं हैं।',
    'cat.admin-tenants.title': 'कार्यक्षेत्र और उपयोग सीमाएं',
    'cat.admin-tenants.desc': 'नए कार्यक्षेत्र पंजीकरण और रोलआउट नियंत्रणों के लिए ऑपरेटर स्वीकृति आवश्यक है।',
    'cat.admin-access.title': 'विस्तारित पहुंच नीतियां',
    'cat.admin-access.desc': 'अतिरिक्त आमंत्रण और सुरक्षा नियमों के लिए व्यवस्थापक पुष्टि आवश्यक है।',

    'cat.buyer-home.title': 'होटल लाइव शिफ्ट शॉर्टकट',
    'cat.buyer-home.desc': 'शिफ्ट समयरेखा और त्वरित रीबुकिंग शॉर्टकट अभी उपलब्ध नहीं हैं।',
    'cat.buyer-bookings.title': 'बुकिंग टेम्प्लेट और ड्राफ्ट',
    'cat.buyer-bookings.desc': 'इवेंट स्टाफिंग टेम्प्लेट और सहेजे गए ड्राफ्ट अभी उपलब्ध नहीं हैं।',
    'cat.buyer-gate.title': 'अतिरिक्त गेट और साइन-ऑफ टूल',
    'cat.buyer-gate.desc': 'चेकआउट कतारें और यूनिफॉर्म जांच सूची अभी उपलब्ध नहीं हैं।',
    'cat.buyer-approvals.title': 'प्रॉपर्टी स्वीकृति इतिहास',
    'cat.buyer-approvals.desc': 'संशोधन स्वीकृतियों के लिए प्रॉपर्टी सेटअप अनुमति आवश्यक है।',
    'cat.buyer-venues.title': 'मल्टी-ज़ोन और प्रॉपर्टी नियंत्रण',
    'cat.buyer-venues.desc': 'हॉल गेट नियम और सिस्टर-प्रॉपर्टी स्विचर अभी उपलब्ध नहीं हैं।',
    'cat.buyer-leads.title': 'शिफ्ट कैप्टन ब्रीफ और फीडबैक',
    'cat.buyer-leads.desc': 'पसंदीदा कैप्टन सूची और पोस्ट-शिफ्ट फीडबैक अभी उपलब्ध नहीं हैं।',
    'cat.buyer-invoices.title': 'बिलिंग शेड्यूल और कर डाउनलोड',
    'cat.buyer-invoices.desc': 'मासिक व्यय विवरण और कर चालान डाउनलोड के लिए वित्त सक्रियण आवश्यक है।',
    'cat.buyer-disputes.title': 'विस्तारित विवाद ट्रैकिंग',
    'cat.buyer-disputes.desc': 'विस्तृत विवाद समय-सीमा और समाधान इतिहास के लिए अनुभाग स्वीकृति आवश्यक है।',
    'cat.buyer-analytics.title': 'व्यय और स्टाफिंग विश्लेषण',
    'cat.buyer-analytics.desc': 'बजट और ओवरटाइम विश्लेषण सारांश अभी उपलब्ध नहीं हैं।',
    'cat.buyer-agencies.title': 'एजेंसी साझेदार निर्देशिका',
    'cat.buyer-agencies.desc': 'साझेदार स्कोरकार्ड और दर समझौतों के लिए संगठन स्वीकृति आवश्यक है।',
    'cat.buyer-compliance.title': 'सुरक्षा और उपस्थिति रिकॉर्ड',
    'cat.buyer-compliance.desc': 'सुरक्षा निर्देश और ऐतिहासिक उपस्थिति संग्रह के लिए अनुपालन अनुमति आवश्यक है।',
    'cat.buyer-settings.title': 'प्रॉपर्टी प्राथमिकताएं',
    'cat.buyer-settings.desc': 'टीम एक्सेस और अलर्ट प्राथमिकताएं अभी यहां उपलब्ध नहीं हैं।',

    'cat.agency-home.title': 'एजेंसी डिस्पैच अलर्ट',
    'cat.agency-home.desc': 'आपातकालीन शिफ्ट अंतराल और आगमन अपडेट अभी उपलब्ध नहीं हैं।',
    'cat.agency-jobs.title': 'शिफ्ट बोलियां और पूर्ण कार्य',
    'cat.agency-jobs.desc': 'ओपन होटल बोली बोर्ड और पूर्ण शिफ्ट इतिहास अभी उपलब्ध नहीं हैं।',
    'cat.agency-dispatch.title': 'सीट डिस्पैच और शिफ्ट रिपोर्ट',
    'cat.agency-dispatch.desc': 'विस्तारित डिस्पैच बोर्ड और लॉजिस्टिक्स टूल अभी उपलब्ध नहीं हैं।',
    'cat.agency-crew.title': 'क्रू निर्देशिका और उपलब्धता',
    'cat.agency-crew.desc': 'कौशल टैग और साप्ताहिक उपलब्धता ग्रिड अभी उपलब्ध नहीं हैं।',
    'cat.agency-leads.title': 'सुपरवाइज़र असाइनमेंट',
    'cat.agency-leads.desc': 'कैप्टन आवंटन और प्री-शिफ्ट चेकलिस्ट अभी उपलब्ध नहीं हैं।',
    'cat.agency-vault.title': 'वैधानिक दस्तावेज़ नवीनीकरण',
    'cat.agency-vault.desc': 'लाइसेंस समाप्ति अनुस्मारक और बीमा रिकॉर्ड के लिए सत्यापन आवश्यक है।',
    'cat.agency-onboarding.title': 'एजेंसी सत्यापन चरण',
    'cat.agency-onboarding.desc': 'व्यवसाय और बैंक खाता विवरण चरणों के लिए सत्यापन स्वीकृति आवश्यक है।',
    'cat.agency-disputes.title': 'विवाद साक्ष्य और समय-सीमा',
    'cat.agency-disputes.desc': 'विस्तारित विवाद प्रतिक्रिया टाइमर के लिए अनुपालन सेटअप आवश्यक है।',
    'cat.agency-settlements.title': 'निपटान और कर विवरण',
    'cat.agency-settlements.desc': 'निपटान बैच विवरण और खाता निर्यात के लिए वित्त स्वीकृति आवश्यक है।',
    'cat.agency-reliability.title': 'फिल रेट और सेवा स्तर',
    'cat.agency-reliability.desc': 'एजेंसी विश्वसनीयता स्कोरकार्ड अभी उपलब्ध नहीं हैं।',
    'cat.agency-standby.title': 'स्टैंडबाय कॉलआउट टूल',
    'cat.agency-standby.desc': 'त्वरित ज़ोन कॉलआउट और बैकअप पुष्टि कतारें अभी उपलब्ध नहीं हैं।',
    'cat.agency-settings.title': 'एजेंसी कार्यक्षेत्र सेटिंग्स',
    'cat.agency-settings.desc': 'रोस्टर टेम्प्लेट और अलर्ट नियम अभी उपलब्ध नहीं हैं।',

    'cat.worker-shift.title': 'विस्तारित शिफ्ट गाइड',
    'cat.worker-shift.desc': 'विस्तृत रिपोर्टिंग गाइड, चेकलिस्ट और ब्रेक लॉग अभी उपलब्ध नहीं हैं।',
    'cat.worker-scan.title': 'QR स्कैन रसीदें और गाइड',
    'cat.worker-scan.desc': 'पिछली स्कैन रसीदें अभी उपलब्ध नहीं हैं। सक्रिय शिफ्ट के लिए Scan QR का उपयोग करें।',
    'cat.worker-earnings.title': 'शिफ्ट भुगतान विवरण',
    'cat.worker-earnings.desc': 'मासिक भुगतान विवरण और बैंक ट्रांसफर समयरेखा अभी यहां उपलब्ध नहीं हैं।',
    'cat.worker-trust.title': 'बैज और वर्कर सहायता',
    'cat.worker-trust.desc': 'कौशल बैज और अधिकार मार्गदर्शिकाएं अभी यहां उपलब्ध नहीं हैं।',
    'cat.worker-schedule.title': 'उपलब्धता और पिछली शिफ्ट्स',
    'cat.worker-schedule.desc': 'साप्ताहिक उपलब्धता और पूर्ण शिफ्ट इतिहास अभी उपलब्ध नहीं हैं।',
    'cat.worker-appeals.title': 'शून्य-शुल्क निष्पक्षता अपील',
    'cat.worker-appeals.desc': 'वर्कर अपील और स्थिति ट्रैकिंग के लिए सहायता डेस्क सक्रियण आवश्यक है।',
    'cat.worker-safety.title': 'कार्यस्थल सुरक्षा मार्गदर्शन',
    'cat.worker-safety.desc': 'सुरक्षा रिपोर्ट और आपातकालीन संपर्क अभी यहां उपलब्ध नहीं हैं।',
    'cat.worker-account.title': 'खाता और सहायता गाइड',
    'cat.worker-account.desc': 'प्रोफ़ाइल प्राथमिकताएं, डिवाइस सूची और शिफ्ट प्रश्न अभी उपलब्ध नहीं हैं।',

    'cat.public-overview.title': 'प्लेटफ़ॉर्म परिचय पृष्ठ',
    'cat.public-overview.desc': 'सार्वजनिक परिचय और शहर कवरेज पृष्ठ वर्तमान में यहां उपलब्ध नहीं हैं।',
    'cat.public-hotels.title': 'होटल समाधान पृष्ठ',
    'cat.public-hotels.desc': 'सार्वजनिक होटल कार्यप्रवाह पृष्ठ वर्तमान में यहां उपलब्ध नहीं हैं।',
    'cat.public-agencies.title': 'एजेंसी समाधान पृष्ठ',
    'cat.public-agencies.desc': 'सार्वजनिक स्टाफिंग एजेंसी और आवेदन पृष्ठ वर्तमान में उपलब्ध नहीं हैं।',
    'cat.public-workers.title': 'वर्कर अधिकार पृष्ठ',
    'cat.public-workers.desc': 'सार्वजनिक वर्कर अधिकार और मार्गदर्शिका पृष्ठ वर्तमान में उपलब्ध नहीं हैं।',
    'cat.public-security.title': 'सुरक्षा और गोपनीयता सूचनाएं',
    'cat.public-security.desc': 'सार्वजनिक गोपनीयता और नियम पृष्ठ वर्तमान में इस दृश्य में उपलब्ध नहीं हैं।',
    'cat.public-pricing.title': 'शुल्क और बिलिंग जानकारी',
    'cat.public-pricing.desc': 'सार्वजनिक शुल्क पारदर्शिता पृष्ठ वर्तमान में यहां उपलब्ध नहीं हैं।',
    'cat.public-access.title': 'सहायता और साइन-इन लिंक',
    'cat.public-access.desc': 'सार्वजनिक सहायता पृष्ठ यहां उपलब्ध नहीं हैं। कृपया कार्यक्षेत्र ओवरव्यू का उपयोग करें।',

    'dest.admin.approvals.inbox.title': 'स्वीकृति इनबॉक्स',
    'dest.admin.approvals.inbox.desc': 'फ्लैग, ओवरटाइम और विवादों के लिए एकीकृत स्वीकृति कतार अभी उपलब्ध नहीं है।',
    'dest.admin.approvals.history.title': 'स्वीकृति इतिहास',
    'dest.admin.approvals.history.desc': 'एकीकृत स्वीकृति निर्णय इतिहास इस कार्यक्षेत्र में अभी उपलब्ध नहीं है।',
    'dest.buyer.approvals.pending-reports.title': 'शिफ्ट रिपोर्ट समीक्षा',
    'dest.buyer.approvals.pending-reports.desc': 'प्रॉपर्टी शिफ्ट रिपोर्ट और संशोधनों की समीक्षा कतार अभी उपलब्ध नहीं है।',
    'dest.buyer.approvals.history.title': 'निर्णय इतिहास',
    'dest.buyer.approvals.history.desc': 'प्रॉपर्टी स्वीकृति निर्णयों का ऐतिहासिक लॉग अभी उपलब्ध नहीं है।',
    'dest.buyer.venues.map.title': 'वेन्यू मानचित्र और जियोफेंस',
    'dest.buyer.venues.map.desc': 'प्रॉपर्टी गेट और जियोफेंस मानचित्र दृश्य वर्तमान में यहां उपलब्ध नहीं है।',
    'dest.agency.crew.csv-import.title': 'क्रू CSV आयात',
    'dest.agency.crew.csv-import.desc': 'बल्क वर्कर CSV सत्यापन और ऑनबोर्डिंग टूल अभी उपलब्ध नहीं है।',
    'dest.agency.standby.pool.title': 'स्टैंडबाय पूल',
    'dest.agency.standby.pool.desc': 'समर्पित स्टैंडबाय वर्कर पूल प्रबंधन अभी उपलब्ध नहीं है।',
    'dest.worker.schedule.offers.title': 'शिफ्ट ऑफ़र',
    'dest.worker.schedule.offers.desc': 'सीधे शिफ्ट ऑफ़र और निमंत्रण स्वीकार करने की सुविधा अभी उपलब्ध नहीं है।',
  },
};

function entry(
  moduleId: string,
  availability: PublicPendingAvailability
): PendingPublicCopyEntry {
  return {
    titleKey: `cat.${moduleId}.title`,
    descriptionKey: `cat.${moduleId}.desc`,
    availability,
  };
}

function destEntry(
  destId: string,
  availability: PublicPendingAvailability
): PendingPublicCopyEntry {
  return {
    titleKey: `dest.${destId}.title`,
    descriptionKey: `dest.${destId}.desc`,
    availability,
  };
}

export const PENDING_PUBLIC_BY_ID: Readonly<Record<string, PendingPublicCopyEntry>> = {
  // ADMIN (50)
  'admin.command.city-board': entry('admin-command', 'COMING_SOON'),
  'admin.command.sla-timers': entry('admin-command', 'COMING_SOON'),
  'admin.command.broadcasts': entry('admin-command', 'COMING_SOON'),
  'admin.command.handover': entry('admin-command', 'COMING_SOON'),
  'admin.approvals.inbox': destEntry('admin.approvals.inbox', 'APPROVAL_REQUIRED'),
  'admin.approvals.rate-cards': entry('admin-approvals', 'APPROVAL_REQUIRED'),
  'admin.approvals.credit-limits': entry('admin-approvals', 'APPROVAL_REQUIRED'),
  'admin.approvals.payout-releases': entry('admin-approvals', 'APPROVAL_REQUIRED'),
  'admin.approvals.waivers': entry('admin-approvals', 'APPROVAL_REQUIRED'),
  'admin.approvals.history': destEntry('admin.approvals.history', 'APPROVAL_REQUIRED'),
  'admin.finance.payout-batches': entry('admin-finance', 'APPROVAL_REQUIRED'),
  'admin.finance.dead-letter': entry('admin-finance', 'APPROVAL_REQUIRED'),
  'admin.finance.credit-notes': entry('admin-finance', 'APPROVAL_REQUIRED'),
  'admin.finance.tds-register': entry('admin-finance', 'APPROVAL_REQUIRED'),
  'admin.finance.month-close': entry('admin-finance', 'APPROVAL_REQUIRED'),
  'admin.reports.fill-rate': entry('admin-reports', 'COMING_SOON'),
  'admin.reports.attendance-sla': entry('admin-reports', 'COMING_SOON'),
  'admin.reports.dispute-ratios': entry('admin-reports', 'COMING_SOON'),
  'admin.reports.scheduled-exports': entry('admin-reports', 'COMING_SOON'),
  'admin.reports.board-pack': entry('admin-reports', 'COMING_SOON'),
  'admin.team-leads.roster': entry('admin-workforce', 'COMING_SOON'),
  'admin.team-leads.briefings': entry('admin-workforce', 'COMING_SOON'),
  'admin.team-leads.escalations': entry('admin-workforce', 'COMING_SOON'),
  'admin.team-leads.ratings': entry('admin-workforce', 'COMING_SOON'),
  'admin.team-leads.coverage': entry('admin-workforce', 'COMING_SOON'),
  'admin.disputes.arbitration': entry('admin-disputes', 'APPROVAL_REQUIRED'),
  'admin.disputes.evidence-hashes': entry('admin-disputes', 'APPROVAL_REQUIRED'),
  'admin.disputes.recovery-ledger': entry('admin-disputes', 'APPROVAL_REQUIRED'),
  'admin.disputes.preventive-actions': entry('admin-disputes', 'APPROVAL_REQUIRED'),
  'admin.compliance.retention': entry('admin-compliance', 'APPROVAL_REQUIRED'),
  'admin.compliance.vendor-docs': entry('admin-compliance', 'APPROVAL_REQUIRED'),
  'admin.compliance.grievance-log': entry('admin-compliance', 'APPROVAL_REQUIRED'),
  'admin.compliance.certifications': entry('admin-compliance', 'APPROVAL_REQUIRED'),
  'admin.governance.rbac-matrix': entry('admin-governance', 'APPROVAL_REQUIRED'),
  'admin.governance.rls-register': entry('admin-governance', 'APPROVAL_REQUIRED'),
  'admin.governance.change-log': entry('admin-governance', 'APPROVAL_REQUIRED'),
  'admin.governance.risk-register': entry('admin-governance', 'APPROVAL_REQUIRED'),
  'admin.governance.board-evidence': entry('admin-governance', 'APPROVAL_REQUIRED'),
  'admin.adapters.webhooks': entry('admin-adapters', 'UNAVAILABLE'),
  'admin.adapters.messaging': entry('admin-adapters', 'UNAVAILABLE'),
  'admin.adapters.payments': entry('admin-adapters', 'UNAVAILABLE'),
  'admin.adapters.api-clients': entry('admin-adapters', 'UNAVAILABLE'),
  'admin.tenants.provisioning': entry('admin-tenants', 'APPROVAL_REQUIRED'),
  'admin.tenants.rollouts': entry('admin-tenants', 'APPROVAL_REQUIRED'),
  'admin.tenants.quotas': entry('admin-tenants', 'APPROVAL_REQUIRED'),
  'admin.tenants.maintenance': entry('admin-tenants', 'APPROVAL_REQUIRED'),
  'admin.access.invitations': entry('admin-access', 'APPROVAL_REQUIRED'),
  'admin.access.audit-stream': entry('admin-access', 'APPROVAL_REQUIRED'),
  'admin.access.mfa-policy': entry('admin-access', 'APPROVAL_REQUIRED'),
  'admin.access.ip-rules': entry('admin-access', 'APPROVAL_REQUIRED'),

  // BUYER (54)
  'buyer.home.today-shifts': entry('buyer-home', 'COMING_SOON'),
  'buyer.home.alerts': entry('buyer-home', 'COMING_SOON'),
  'buyer.home.quick-rebook': entry('buyer-home', 'COMING_SOON'),
  'buyer.home.shift-feed': entry('buyer-home', 'COMING_SOON'),
  'buyer.home.contacts': entry('buyer-home', 'COMING_SOON'),
  'buyer.bookings.templates': entry('buyer-bookings', 'COMING_SOON'),
  'buyer.bookings.drafts': entry('buyer-bookings', 'COMING_SOON'),
  'buyer.bookings.quotes': entry('buyer-bookings', 'COMING_SOON'),
  'buyer.gate.checkouts': entry('buyer-gate', 'COMING_SOON'),
  'buyer.gate.supervisor-pad': entry('buyer-gate', 'COMING_SOON'),
  'buyer.gate.uniform-check': entry('buyer-gate', 'COMING_SOON'),
  'buyer.approvals.pending-reports': destEntry('buyer.approvals.pending-reports', 'APPROVAL_REQUIRED'),
  'buyer.approvals.early-release': entry('buyer-approvals', 'APPROVAL_REQUIRED'),
  'buyer.approvals.break-rules': entry('buyer-approvals', 'APPROVAL_REQUIRED'),
  'buyer.approvals.headcount-edits': entry('buyer-approvals', 'APPROVAL_REQUIRED'),
  'buyer.approvals.history': destEntry('buyer.approvals.history', 'APPROVAL_REQUIRED'),
  'buyer.venues.map': destEntry('buyer.venues.map', 'UNAVAILABLE'),
  'buyer.venues.zones': entry('buyer-venues', 'COMING_SOON'),
  'buyer.venues.check-in-rules': entry('buyer-venues', 'COMING_SOON'),
  'buyer.venues.walkthrough': entry('buyer-venues', 'COMING_SOON'),
  'buyer.venues.multi-property': entry('buyer-venues', 'COMING_SOON'),
  'buyer.venues.assets': entry('buyer-venues', 'COMING_SOON'),
  'buyer.leads.preferred': entry('buyer-leads', 'COMING_SOON'),
  'buyer.leads.briefing-notes': entry('buyer-leads', 'COMING_SOON'),
  'buyer.leads.feedback': entry('buyer-leads', 'COMING_SOON'),
  'buyer.invoices.fy-schedule': entry('buyer-invoices', 'APPROVAL_REQUIRED'),
  'buyer.invoices.gst-downloads': entry('buyer-invoices', 'APPROVAL_REQUIRED'),
  'buyer.invoices.purchase-orders': entry('buyer-invoices', 'APPROVAL_REQUIRED'),
  'buyer.invoices.credit-notes': entry('buyer-invoices', 'APPROVAL_REQUIRED'),
  'buyer.invoices.payment-status': entry('buyer-invoices', 'APPROVAL_REQUIRED'),
  'buyer.disputes.new-case': entry('buyer-disputes', 'APPROVAL_REQUIRED'),
  'buyer.disputes.sla-status': entry('buyer-disputes', 'APPROVAL_REQUIRED'),
  'buyer.disputes.outcomes': entry('buyer-disputes', 'APPROVAL_REQUIRED'),
  'buyer.disputes.appeals': entry('buyer-disputes', 'APPROVAL_REQUIRED'),
  'buyer.disputes.patterns': entry('buyer-disputes', 'APPROVAL_REQUIRED'),
  'buyer.analytics.spend': entry('buyer-analytics', 'COMING_SOON'),
  'buyer.analytics.role-mix': entry('buyer-analytics', 'COMING_SOON'),
  'buyer.analytics.overtime': entry('buyer-analytics', 'COMING_SOON'),
  'buyer.analytics.fill-speed': entry('buyer-analytics', 'COMING_SOON'),
  'buyer.analytics.exports': entry('buyer-analytics', 'COMING_SOON'),
  'buyer.agencies.directory': entry('buyer-agencies', 'APPROVAL_REQUIRED'),
  'buyer.agencies.scorecards': entry('buyer-agencies', 'APPROVAL_REQUIRED'),
  'buyer.agencies.preferences': entry('buyer-agencies', 'APPROVAL_REQUIRED'),
  'buyer.agencies.agreements': entry('buyer-agencies', 'APPROVAL_REQUIRED'),
  'buyer.agencies.restrictions': entry('buyer-agencies', 'APPROVAL_REQUIRED'),
  'buyer.compliance.records': entry('buyer-compliance', 'APPROVAL_REQUIRED'),
  'buyer.compliance.safety': entry('buyer-compliance', 'APPROVAL_REQUIRED'),
  'buyer.compliance.muster-archive': entry('buyer-compliance', 'APPROVAL_REQUIRED'),
  'buyer.settings.profile': entry('buyer-settings', 'COMING_SOON'),
  'buyer.settings.team': entry('buyer-settings', 'COMING_SOON'),
  'buyer.settings.approvals': entry('buyer-settings', 'COMING_SOON'),
  'buyer.settings.notifications': entry('buyer-settings', 'COMING_SOON'),
  'buyer.settings.integrations': entry('buyer-settings', 'COMING_SOON'),
  'buyer.settings.sessions': entry('buyer-settings', 'COMING_SOON'),

  // AGENCY (57)
  'agency.home.urgent-fill': entry('agency-home', 'COMING_SOON'),
  'agency.home.check-in-live': entry('agency-home', 'COMING_SOON'),
  'agency.home.sla-health': entry('agency-home', 'COMING_SOON'),
  'agency.home.notifications': entry('agency-home', 'COMING_SOON'),
  'agency.home.handover': entry('agency-home', 'COMING_SOON'),
  'agency.jobs.open-bids': entry('agency-jobs', 'COMING_SOON'),
  'agency.jobs.history': entry('agency-jobs', 'COMING_SOON'),
  'agency.dispatch.board': entry('agency-dispatch', 'COMING_SOON'),
  'agency.dispatch.no-show': entry('agency-dispatch', 'COMING_SOON'),
  'agency.dispatch.transport': entry('agency-dispatch', 'COMING_SOON'),
  'agency.dispatch.reports': entry('agency-dispatch', 'COMING_SOON'),
  'agency.crew.csv-import': destEntry('agency.crew.csv-import', 'COMING_SOON'),
  'agency.crew.directory': entry('agency-crew', 'COMING_SOON'),
  'agency.crew.skills': entry('agency-crew', 'COMING_SOON'),
  'agency.crew.availability': entry('agency-crew', 'COMING_SOON'),
  'agency.crew.attendance-log': entry('agency-crew', 'COMING_SOON'),
  'agency.crew.training': entry('agency-crew', 'COMING_SOON'),
  'agency.leads.assignments': entry('agency-leads', 'COMING_SOON'),
  'agency.leads.checklists': entry('agency-leads', 'COMING_SOON'),
  'agency.leads.performance': entry('agency-leads', 'COMING_SOON'),
  'agency.leads.communications': entry('agency-leads', 'COMING_SOON'),
  'agency.vault.licences': entry('agency-vault', 'APPROVAL_REQUIRED'),
  'agency.vault.pf-esic': entry('agency-vault', 'APPROVAL_REQUIRED'),
  'agency.vault.gst': entry('agency-vault', 'APPROVAL_REQUIRED'),
  'agency.vault.insurance': entry('agency-vault', 'APPROVAL_REQUIRED'),
  'agency.vault.audits': entry('agency-vault', 'APPROVAL_REQUIRED'),
  'agency.onboarding.kyb': entry('agency-onboarding', 'APPROVAL_REQUIRED'),
  'agency.onboarding.bank': entry('agency-onboarding', 'APPROVAL_REQUIRED'),
  'agency.onboarding.agreements': entry('agency-onboarding', 'APPROVAL_REQUIRED'),
  'agency.onboarding.service-cities': entry('agency-onboarding', 'APPROVAL_REQUIRED'),
  'agency.onboarding.go-live': entry('agency-onboarding', 'APPROVAL_REQUIRED'),
  'agency.disputes.evidence': entry('agency-disputes', 'APPROVAL_REQUIRED'),
  'agency.disputes.appeals': entry('agency-disputes', 'APPROVAL_REQUIRED'),
  'agency.disputes.sla': entry('agency-disputes', 'APPROVAL_REQUIRED'),
  'agency.disputes.splits': entry('agency-disputes', 'APPROVAL_REQUIRED'),
  'agency.disputes.history': entry('agency-disputes', 'APPROVAL_REQUIRED'),
  'agency.settlements.summary': entry('agency-settlements', 'APPROVAL_REQUIRED'),
  'agency.settlements.invoices': entry('agency-settlements', 'APPROVAL_REQUIRED'),
  'agency.settlements.holds': entry('agency-settlements', 'APPROVAL_REQUIRED'),
  'agency.settlements.tds': entry('agency-settlements', 'APPROVAL_REQUIRED'),
  'agency.settlements.exports': entry('agency-settlements', 'APPROVAL_REQUIRED'),
  'agency.reliability.metrics': entry('agency-reliability', 'COMING_SOON'),
  'agency.reliability.variance': entry('agency-reliability', 'COMING_SOON'),
  'agency.reliability.hotels': entry('agency-reliability', 'COMING_SOON'),
  'agency.reliability.tier': entry('agency-reliability', 'COMING_SOON'),
  'agency.reliability.actions': entry('agency-reliability', 'COMING_SOON'),
  'agency.standby.pool': destEntry('agency.standby.pool', 'COMING_SOON'),
  'agency.standby.callouts': entry('agency-standby', 'COMING_SOON'),
  'agency.standby.confirmations': entry('agency-standby', 'COMING_SOON'),
  'agency.standby.zones': entry('agency-standby', 'COMING_SOON'),
  'agency.standby.history': entry('agency-standby', 'COMING_SOON'),
  'agency.settings.profile': entry('agency-settings', 'COMING_SOON'),
  'agency.settings.team': entry('agency-settings', 'COMING_SOON'),
  'agency.settings.notifications': entry('agency-settings', 'COMING_SOON'),
  'agency.settings.templates': entry('agency-settings', 'COMING_SOON'),
  'agency.settings.privacy': entry('agency-settings', 'COMING_SOON'),
  'agency.settings.sessions': entry('agency-settings', 'COMING_SOON'),

  // WORKER (38)
  'worker.shift.reporting': entry('worker-shift', 'COMING_SOON'),
  'worker.shift.captain': entry('worker-shift', 'COMING_SOON'),
  'worker.shift.checklist': entry('worker-shift', 'COMING_SOON'),
  'worker.shift.break-timer': entry('worker-shift', 'COMING_SOON'),
  'worker.shift.summary': entry('worker-shift', 'COMING_SOON'),
  'worker.scan.offline-queue': entry('worker-scan', 'COMING_SOON'),
  'worker.scan.receipts': entry('worker-scan', 'COMING_SOON'),
  'worker.scan.fallback': entry('worker-scan', 'COMING_SOON'),
  'worker.scan.history': entry('worker-scan', 'COMING_SOON'),
  'worker.scan.tips': entry('worker-scan', 'COMING_SOON'),
  'worker.earnings.statements': entry('worker-earnings', 'COMING_SOON'),
  'worker.earnings.overtime': entry('worker-earnings', 'COMING_SOON'),
  'worker.earnings.zero-fee': entry('worker-earnings', 'COMING_SOON'),
  'worker.earnings.status': entry('worker-earnings', 'COMING_SOON'),
  'worker.earnings.history': entry('worker-earnings', 'COMING_SOON'),
  'worker.trust.badges': entry('worker-trust', 'COMING_SOON'),
  'worker.trust.conduct': entry('worker-trust', 'COMING_SOON'),
  'worker.trust.documents': entry('worker-trust', 'COMING_SOON'),
  'worker.trust.support': entry('worker-trust', 'COMING_SOON'),
  'worker.schedule.offers': destEntry('worker.schedule.offers', 'COMING_SOON'),
  'worker.schedule.availability': entry('worker-schedule', 'COMING_SOON'),
  'worker.schedule.past': entry('worker-schedule', 'COMING_SOON'),
  'worker.schedule.reminders': entry('worker-schedule', 'COMING_SOON'),
  'worker.schedule.cancellation': entry('worker-schedule', 'COMING_SOON'),
  'worker.appeals.resolved': entry('worker-appeals', 'APPROVAL_REQUIRED'),
  'worker.appeals.evidence': entry('worker-appeals', 'APPROVAL_REQUIRED'),
  'worker.appeals.sla': entry('worker-appeals', 'APPROVAL_REQUIRED'),
  'worker.appeals.rights': entry('worker-appeals', 'APPROVAL_REQUIRED'),
  'worker.safety.emergency': entry('worker-safety', 'COMING_SOON'),
  'worker.safety.guidelines': entry('worker-safety', 'COMING_SOON'),
  'worker.safety.respect': entry('worker-safety', 'COMING_SOON'),
  'worker.safety.check-in': entry('worker-safety', 'COMING_SOON'),
  'worker.safety.training': entry('worker-safety', 'COMING_SOON'),
  'worker.account.language': entry('worker-account', 'COMING_SOON'),
  'worker.account.profile': entry('worker-account', 'COMING_SOON'),
  'worker.account.notifications': entry('worker-account', 'COMING_SOON'),
  'worker.account.data-copy': entry('worker-account', 'COMING_SOON'),
  'worker.account.devices': entry('worker-account', 'COMING_SOON'),
  'worker.account.help': entry('worker-account', 'COMING_SOON'),

  // PUBLIC (33)
  'public.overview.home': entry('public-overview', 'UNAVAILABLE'),
  'public.overview.how-it-works': entry('public-overview', 'UNAVAILABLE'),
  'public.overview.cities': entry('public-overview', 'UNAVAILABLE'),
  'public.overview.roles': entry('public-overview', 'UNAVAILABLE'),
  'public.overview.zero-fee': entry('public-overview', 'UNAVAILABLE'),
  'public.hotels.overview': entry('public-hotels', 'UNAVAILABLE'),
  'public.hotels.qr-gate': entry('public-hotels', 'UNAVAILABLE'),
  'public.hotels.reconciliation': entry('public-hotels', 'UNAVAILABLE'),
  'public.hotels.chains': entry('public-hotels', 'UNAVAILABLE'),
  'public.hotels.demo': entry('public-hotels', 'UNAVAILABLE'),
  'public.agencies.overview': entry('public-agencies', 'UNAVAILABLE'),
  'public.agencies.csv': entry('public-agencies', 'UNAVAILABLE'),
  'public.agencies.replacements': entry('public-agencies', 'UNAVAILABLE'),
  'public.agencies.settlements': entry('public-agencies', 'UNAVAILABLE'),
  'public.agencies.apply': entry('public-agencies', 'UNAVAILABLE'),
  'public.workers.overview': entry('public-workers', 'UNAVAILABLE'),
  'public.workers.safety': entry('public-workers', 'UNAVAILABLE'),
  'public.workers.appeals': entry('public-workers', 'UNAVAILABLE'),
  'public.workers.privacy': entry('public-workers', 'UNAVAILABLE'),
  'public.workers.guides': entry('public-workers', 'UNAVAILABLE'),
  'public.security.architecture': entry('public-security', 'UNAVAILABLE'),
  'public.security.dpdp': entry('public-security', 'UNAVAILABLE'),
  'public.security.audit': entry('public-security', 'UNAVAILABLE'),
  'public.security.disclosures': entry('public-security', 'UNAVAILABLE'),
  'public.security.terms': entry('public-security', 'UNAVAILABLE'),
  'public.pricing.overview': entry('public-pricing', 'UNAVAILABLE'),
  'public.pricing.gst': entry('public-pricing', 'UNAVAILABLE'),
  'public.pricing.enterprise': entry('public-pricing', 'UNAVAILABLE'),
  'public.pricing.faq': entry('public-pricing', 'UNAVAILABLE'),
  'public.access.sign-in': entry('public-access', 'UNAVAILABLE'),
  'public.access.invite': entry('public-access', 'UNAVAILABLE'),
  'public.access.support': entry('public-access', 'UNAVAILABLE'),
  'public.access.status': entry('public-access', 'UNAVAILABLE'),
};

export function getPendingPublicLabel(lang: SupportedPublicLang, key: string): string {
  return PENDING_PUBLIC_DICTIONARY[lang]?.[key] ?? PENDING_PUBLIC_DICTIONARY.en[key] ?? key;
}

export function getSurfacePublicLabel(lang: SupportedPublicLang, surface: AppSurface): string {
  return getPendingPublicLabel(lang, `ui.surface.${surface}`);
}

export function resolvePendingPublicCopy(
  dest: NavDestination,
  lang: SupportedPublicLang
): {
  title: string;
  categoryTitle: string;
  description: string;
  availability: PublicPendingAvailability;
  availabilityLabel: string;
  explanation: string;
  notYetAvailableLabel: string;
  backToOverviewLabel: string;
  areaLabel: string;
  statusLabel: string;
  surfaceLabel: string;
} {
  const mapped = PENDING_PUBLIC_BY_ID[dest.id] ?? entry(dest.moduleId, 'UNAVAILABLE');
  return {
    title: dest.label,
    categoryTitle: getPendingPublicLabel(lang, mapped.titleKey),
    description: getPendingPublicLabel(lang, mapped.descriptionKey),
    availability: mapped.availability,
    availabilityLabel: getPendingPublicLabel(lang, `ui.badge.${mapped.availability}`),
    explanation: getPendingPublicLabel(lang, `ui.explanation.${mapped.availability}`),
    notYetAvailableLabel: getPendingPublicLabel(lang, 'ui.notYetAvailable'),
    backToOverviewLabel: getPendingPublicLabel(lang, 'ui.backToOverview'),
    areaLabel: getPendingPublicLabel(lang, 'ui.moduleLabel'),
    statusLabel: getPendingPublicLabel(lang, 'ui.statusLabel'),
    surfaceLabel: getSurfacePublicLabel(lang, dest.surface),
  };
}
