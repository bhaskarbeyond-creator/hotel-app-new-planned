/**
 * AtithiOps — Enterprise Workspace Hub (Preview & Live PG16 Panels)
 *
 * Wires all 6 reusable archetypes + centralized useI18n() (EN / తెలుగు / हिन्दी).
 * Live PG16 panels fail closed when unauthenticated; preview tabs use synthetic data only.
 */
import React, { Suspense, lazy, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Database,
  FileSpreadsheet,
  IdCard,
  Info,
  Layers,
  LayoutList,
  PhoneCall,
  PlusSquare,
  QrCode,
  Scale,
  ShieldCheck,
  Smartphone,
  Upload,
  Users,
  GitBranch,
  MapPin,
} from 'lucide-react';
import {
  ApprovalQueuePage,
  DataTablePage,
  DetailWorkspacePage,
  FieldMobileFlow,
  FormFlowPage,
  KpiDashboardPage,
  type ApprovalQueueItem,
  type DashboardKpiCard,
  type DashboardPeriod,
  type DataTableColumn,
  type DetailTimelineItem,
  type FormFlowField,
} from '../components/archetypes';
import { SuccessToast } from '../components/AppStates';
import { CityReadinessPanel } from '../components/CityReadinessPanel';
import { useI18n, type SupportedLang } from '../i18n';
import { getScreenRegistrySummary } from '../data/screenRegistry';

import type { ClientSessionUser } from '../domain/productApiClient';

const LazyAgencyCsvImportPanel = lazy(() => import('../components/AgencyCsvImportPanel'));
const LazySupervisorSignOffPad = lazy(() => import('../components/SupervisorSignOffPad'));
const LazyDpdpConsentPanel = lazy(() => import('../components/DpdpConsentPanel'));
const LazyWorkerKycPanel = lazy(() => import('../components/WorkerKycPanel'));
const LazyBuyerMusterPanel = lazy(() => import('../components/BuyerMusterPanel'));
const LazyWorkerMyShiftPanel = lazy(() => import('../components/WorkerMyShiftPanel'));
const LazyScreenCatalogWorkbench = lazy(() => import('../components/ScreenCatalogWorkbench'));
const LazyOwnerCommandCentrePanel = lazy(() => import('../components/OwnerCommandCentrePanel'));
const LazyMarketplaceOpsPanel = lazy(() => import('../components/MarketplaceOpsPanel'));
const LazyWorkerTrustPanel = lazy(() => import('../components/WorkerTrustPanel'));
const LazyCommercialOpsPanel = lazy(() => import('../components/CommercialOpsPanel'));
const LazyGovernanceOpsPanel = lazy(() => import('../components/GovernanceOpsPanel'));
const LazyOpsEnginePanel = lazy(() => import('../components/OpsEnginePanel'));
const LazyDisputesOpsPanel = lazy(() => import('../components/DisputesOpsPanel'));
const LazyFinanceReportsPanel = lazy(() => import('../components/FinanceReportsPanel'));
const LazyPortalReadViewsPanel = lazy(() => import('../components/PortalReadViewsPanel'));
const LazyOpsViewsPanel = lazy(() => import('../components/OpsViewsPanel'));
const LazyReadinessViewsPanel = lazy(() => import('../components/ReadinessViewsPanel'));
const LazyFinalViewsPanel = lazy(() => import('../components/FinalViewsPanel'));
const LazyOnboardingOpsPanel = lazy(() => import('../components/OnboardingOpsPanel'));
const LazyCoreOpsPanel = lazy(() => import('../components/CoreOpsPanel'));
const LazyDayOneOpsPanel = lazy(() => import('../components/DayOneOpsPanel'));

type HubTab =
  | 'directory'
  | 'command'
  | 'marketplace'
  | 'trust'
  | 'commercial'
  | 'governance'
  | 'ops-engine'
  | 'disputes'
  | 'finance-reports'
  | 'portals'
  | 'ops-views'
  | 'readiness-views'
  | 'final-views'
  | 'onboarding'
  | 'core-ops'
  | 'day-one'
  | 'all-screens'
  | 'muster'
  | 'approvals'
  | 'reports'
  | 'cities'
  | 'csv'
  | 'mobile'
  | 'myshift'
  | 'kyc'
  | 'dpdp'
  | 'composer'
  | 'detail';
type ShiftStatus = 'OPEN' | 'ALLOCATED' | 'IN_PROGRESS' | 'RECONCILING' | 'CLOSED' | 'CANCELLED';

interface PreviewBookingRow {
  id: string;
  title: string;
  venue: string;
  roleCode: string;
  headcount: number;
  verifiedCount: number;
  shiftWindow: string;
  status: ShiftStatus;
  agencyName: string;
  estimateInr: string;
}

const PREVIEW_BOOKINGS: readonly PreviewBookingRow[] = [
  {
    id: 'BK-2601',
    title: 'Grand Ballroom Wedding Reception',
    venue: 'Grand Palace Convention, Hyderabad',
    roleCode: 'BANQUET_SERVER',
    headcount: 12,
    verifiedCount: 12,
    shiftWindow: '18:00–00:00 IST',
    status: 'RECONCILING',
    agencyName: 'Deccan Crew Services',
    estimateInr: '₹14,400',
  },
  {
    id: 'BK-2602',
    title: 'Q4 Pharma Summit Lunch',
    venue: 'Hitec Executive Suites, Madhapur',
    roleCode: 'BUFFET_RUNNER',
    headcount: 8,
    verifiedCount: 6,
    shiftWindow: '11:30–16:30 IST',
    status: 'IN_PROGRESS',
    agencyName: 'Deccan Crew Services',
    estimateInr: '₹8,800',
  },
  {
    id: 'BK-2603',
    title: 'Lakeside Sangeet Cocktail Service',
    venue: 'Pearl Heritage Resort, Jubilee Hills',
    roleCode: 'BARTENDER',
    headcount: 6,
    verifiedCount: 0,
    shiftWindow: '19:00–01:00 IST',
    status: 'ALLOCATED',
    agencyName: 'Nizam Hospitality Guild',
    estimateInr: '₹9,600',
  },
  {
    id: 'BK-2604',
    title: 'Morning Corporate Conclave Setup',
    venue: 'Banjara Summit Hall, Hyderabad',
    roleCode: 'HOUSEKEEPING',
    headcount: 10,
    verifiedCount: 0,
    shiftWindow: '06:30–12:30 IST',
    status: 'OPEN',
    agencyName: 'Unassigned',
    estimateInr: '₹9,500',
  },
  {
    id: 'BK-2605',
    title: 'Anniversary Gala Dinner',
    venue: 'Royal Court Banquet, Secunderabad',
    roleCode: 'BANQUET_CAPTAIN',
    headcount: 14,
    verifiedCount: 14,
    shiftWindow: '18:30–23:30 IST',
    status: 'CLOSED',
    agencyName: 'Deccan Crew Services',
    estimateInr: '₹18,200',
  },
  {
    id: 'BK-2606',
    title: 'Rain-Delayed Lawn Brunch',
    venue: 'Green Pavilion Club, Gachibowli',
    roleCode: 'BANQUET_SERVER',
    headcount: 6,
    verifiedCount: 0,
    shiftWindow: '09:00–14:00 IST',
    status: 'CANCELLED',
    agencyName: 'Nizam Hospitality Guild',
    estimateInr: '₹0',
  },
];

const INITIAL_APPROVALS: readonly ApprovalQueueItem[] = [
  {
    id: 'AP-101',
    title: 'Report Revision #2 · BK-2601 Grand Ballroom',
    referenceCode: 'RPT-2601-REV2',
    submittedBy: 'agency@deccancrew.demo',
    submittedAt: '2026-12-26 14:20 IST',
    amountLabel: '12 / 12 shifts',
    evidenceSummary:
      'All 12 assigned seats recorded both CHECK_IN and CHECK_OUT QR gate events. Snapshot matches live completed-shift count (synthetic preview).',
  },
  {
    id: 'AP-102',
    title: 'Agency KYC Onboarding · Nizam Hospitality Guild',
    referenceCode: 'KYC-NHG-004',
    submittedBy: 'onboarding@nizamguild.demo',
    submittedAt: '2026-12-26 11:05 IST',
    amountLabel: 'GST Pending CA',
    evidenceSummary:
      'Synthetic preview dossier: Labour licence check queued, PAN/GST verification pending external CA sign-off before live payout eligibility.',
  },
  {
    id: 'AP-103',
    title: 'Dispute Review · Overtime Break Adjustment (Self-Submitted Guard)',
    referenceCode: 'DSP-2602-01',
    submittedBy: 'ops-preview-actor',
    submittedAt: '2026-12-26 09:42 IST',
    amountLabel: '₹300 est.',
    evidenceSummary:
      'Submitted by current preview reviewer (ops-preview-actor). Approve and Reject stay disabled to demonstrate maker-checker segregation.',
  },
];

const STATUTORY_ROWS = [
  {
    code: '§393 (formerly 194-O)',
    category: 'Income-tax Act 2025 TDS',
    applicability: 'E-commerce operator / marketplace facilitation review',
    rateLabel: 'Pending CA review (FY 2026–27)',
    status: 'PENDING_CA_REVIEW',
  },
  {
    code: 'SAC 998513',
    category: 'GST — Contract Staffing',
    applicability: 'Supply of temporary hospitality manpower via agencies',
    rateLabel: '18% (verify with CA)',
    status: 'PENDING_CA_REVIEW',
  },
  {
    code: 'SAC 998514',
    category: 'GST — Temporary Staffing Services',
    applicability: 'Short-term banquet and event crew placements',
    rateLabel: '18% (verify with CA)',
    status: 'PENDING_CA_REVIEW',
  },
  {
    code: 'SAC 998519',
    category: 'GST — Other Employment Services',
    applicability: 'Support staffing categories outside core placement',
    rateLabel: 'Pending CA classification',
    status: 'PENDING_CA_REVIEW',
  },
  {
    code: 'SAC 998596',
    category: 'GST — Event Support Services',
    applicability: 'Bundled on-site hospitality coordination',
    rateLabel: 'Pending CA classification',
    status: 'PENDING_CA_REVIEW',
  },
  {
    code: 'SAC 998315',
    category: 'GST — Hosting & Platform IT Services',
    applicability: 'SaaS subscription and platform fee billing',
    rateLabel: '18% (verify with CA)',
    status: 'PENDING_CA_REVIEW',
  },
] as const;

const LIFECYCLE_STEPS: readonly ShiftStatus[] = [
  'OPEN',
  'ALLOCATED',
  'IN_PROGRESS',
  'RECONCILING',
  'CLOSED',
];

const STATUS_BADGE_CLASSES: Record<ShiftStatus, string> = {
  OPEN: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  ALLOCATED: 'bg-[#EFF6FF] text-[#1E3A8A] border-[#93C5FD]',
  IN_PROGRESS: 'bg-[#FFFBEB] text-[#78350F] border-[#FCD34D]',
  RECONCILING: 'bg-[#F5F3FF] text-[#5B21B6] border-[#DDD6FE]',
  CLOSED: 'bg-[#F0FDF4] text-[#14532D] border-[#86EFAC]',
  CANCELLED: 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FCA5A5]',
};

const HUB_COPY: Record<
  SupportedLang,
  {
    heading: string;
    notice: string;
    tabs: Record<HubTab, string>;
    directoryTitle: string;
    directorySubtitle: string;
    simulateEmpty: string;
    showSampleRows: string;
    viewDetail: string;
    approvalsTitle: string;
    approvalsSubtitle: string;
    reportsTitle: string;
    reportsSubtitle: string;
    statutoryHeading: string;
    mobileTitle: string;
    mobileSubtitle: string;
    toggleOffline: string;
    zeroFeeBadge: string;
    qrPreviewNote: string;
    sosNotice: string;
    composerTitle: string;
    composerSubtitle: string;
    simulate401: string;
    simulate409: string;
    submitPreview: string;
    detailSubtitle: string;
  }
> = {
  en: {
    heading: 'Enterprise Workspace Hub',
    notice:
      'Synthetic preview data only — no live financial settlement, statutory filing, or production database writes occur in this hub.',
    tabs: {
      directory: 'Bookings',
      command: 'Command Centre',
      marketplace: 'Marketplace Ops',
      trust: 'Trust & Safety',
      commercial: 'Commercial & GST',
      governance: 'Governance',
      'ops-engine': 'Ops Engine',
      disputes: 'Disputes & Appeals',
      'finance-reports': 'Finance Reports',
      portals: 'Portal Views',
      'ops-views': 'Ops & Gates',
      'readiness-views': 'Readiness Views',
      'final-views': 'Final Views',
      onboarding: 'Onboarding',
      'core-ops': 'Core Ops',
      'day-one': 'Day-One Ops',
      'all-screens': 'All {total} Screens',
      muster: 'Muster',
      approvals: 'Approvals',
      reports: 'Reports & Tax',
      cities: 'City Readiness',
      csv: 'CSV Import',
      mobile: 'Worker Pass',
      myshift: 'My Shift',
      kyc: 'Worker KYC',
      dpdp: 'DPDP Consent',
      composer: 'Post Shift',
      detail: 'Shift Detail',
    },
    directoryTitle: 'Bookings & Shifts Directory',
    directorySubtitle: 'DataTablePage archetype · search, status filters, formula-safe CSV export, and Empty/Zero-Result states.',
    simulateEmpty: 'Preview Empty State',
    showSampleRows: 'Show Sample Rows',
    viewDetail: 'Open Detail',
    approvalsTitle: 'Agency KYC, Report & Dispute Queue',
    approvalsSubtitle: 'ApprovalQueuePage archetype · maker-checker self-approval guard with 44px review controls.',
    reportsTitle: 'Reports & Statutory Snapshot',
    reportsSubtitle: 'KpiDashboardPage archetype · §393 Income-tax Act 2025 & GST SAC codes pending external CA review.',
    statutoryHeading: 'Statutory Classification Matrix (Pending CA Sign-Off)',
    mobileTitle: 'Worker ₹0 Shift Pass',
    mobileSubtitle: 'Free forever for workers · Preview mode',
    toggleOffline: 'Simulate Offline Banner',
    zeroFeeBadge: '₹0 Worker Fee Forever',
    qrPreviewNote: 'QR Check-In Ready (preview token only — not a live gate credential).',
    sosNotice: 'SOS 112 preview triggered: dial 112 immediately in a real emergency.',
    composerTitle: 'Post Shift & Venue Pin Composer',
    composerSubtitle: 'FormFlowPage archetype · labeled fields, 44px targets, 401 draft bar & 409 conflict preview.',
    simulate401: 'Preview 401 Draft Bar',
    simulate409: 'Preview 409 Conflict',
    submitPreview: 'Validate Shift Draft',
    detailSubtitle: 'DetailWorkspacePage archetype · shift lifecycle & audit timeline.',
  },
  te: {
    heading: 'ఎంటర్‌ప్రైజ్ వర్క్‌స్పేస్ హబ్',
    notice:
      'ఇది నమూనా ప్రివ్యూ డేటా మాత్రమే — ఇక్కడ ప్రత్యక్ష చెల్లింపులు, పన్ను దాఖలాలు లేదా ప్రొడక్షన్ డేటాబేస్ మార్పులు జరగవు.',
    tabs: {
      directory: 'బుకింగ్స్',
      command: 'కమాండ్ సెంటర్',
      marketplace: 'మార్కెట్‌ప్లేస్ ఆప్స్',
      trust: 'భద్రత & నమ్మకం',
      commercial: 'వాణిజ్య & జీఎస్టీ',
      governance: 'పాలన & DPDP',
      'ops-engine': 'ఆప్స్ ఇంజిన్',
      disputes: 'వివాదాలు & అప్పీళ్లు',
      'finance-reports': 'ఆర్థిక నివేదికలు',
      portals: 'పోర్టల్ వీక్షణలు',
      'ops-views': 'ఆప్స్ & గేట్లు',
      'readiness-views': 'సిద్ధత వీక్షణలు',
      'final-views': 'తుది వీక్షణలు',
      onboarding: 'ఆన్‌బోర్డింగ్',
      'core-ops': 'కోర్ ఆప్స్',
      'day-one': 'డే-వన్ ఆప్స్',
      'all-screens': 'అన్ని {total} స్క్రీన్లు',
      muster: 'మస్టర్',
      approvals: 'ఆమోదాలు',
      reports: 'నివేదికలు & పన్ను',
      cities: 'నగరాల సిద్ధత',
      csv: 'CSV దిగుమతి',
      mobile: 'వర్కర్ పాస్',
      myshift: 'నా షిఫ్ట్',
      kyc: 'వర్కర్ KYC',
      dpdp: 'DPDP సమ్మతి',
      composer: 'షిఫ్ట్ పోస్ట్',
      detail: 'షిఫ్ట్ వివరాలు',
    },
    directoryTitle: 'బుకింగ్స్ & షిఫ్ట్ డైరెక్టరీ',
    directorySubtitle: 'DataTablePage నమూనా · శోధన, స్థితి ఫిల్టర్లు, CSV ఎగుమతి మరియు ఖాళీ స్థితులు.',
    simulateEmpty: 'ఖాళీ స్థితి చూడండి',
    showSampleRows: 'నమూనా వరుసలు చూపండి',
    viewDetail: 'వివరాలు తెరవండి',
    approvalsTitle: 'ఏజెన్సీ KYC, నివేదిక & వివాద క్యూ',
    approvalsSubtitle: 'ApprovalQueuePage నమూనా · మేకర్-చెకర్ రక్షణ మరియు 44px సమీక్ష బటన్లు.',
    reportsTitle: 'నివేదికలు & చట్టబద్ధ స్నాప్‌షాట్',
    reportsSubtitle: 'KpiDashboardPage నమూనా · §393 ఆదాయపు పన్ను చట్టం 2025 & GST SAC కోడ్‌లు CA సమీక్షలో ఉన్నాయి.',
    statutoryHeading: 'చట్టబద్ధ వర్గీకరణ పట్టిక (CA ఆమోదం పెండింగ్)',
    mobileTitle: 'వర్కర్ ₹0 షిఫ్ట్ పాస్',
    mobileSubtitle: 'కార్మికులకు ఎప్పుడూ ఉచితం · ప్రివ్యూ మోడ్',
    toggleOffline: 'ఆఫ్‌లైన్ బ్యానర్ చూపండి',
    zeroFeeBadge: 'వర్కర్లకు ఎప్పుడూ ₹0 రుసుము',
    qrPreviewNote: 'QR చెక్-ఇన్ సిద్ధం (నమూనా టోకెన్ మాత్రమే — ప్రత్యక్ష గేట్ QR కాదు).',
    sosNotice: 'SOS 112 ప్రివ్యూ: నిజమైన అత్యవసరంలో వెంటనే 112కు డయల్ చేయండి.',
    composerTitle: 'షిఫ్ట్ పోస్ట్ & వేదిక పిన్ కంపోజర్',
    composerSubtitle: 'FormFlowPage నమూనా · స్పష్టమైన లేబుళ్లు, 44px బటన్లు, 401 డ్రాఫ్ట్ & 409 కాన్ఫ్లిక్ట్ బ్యానర్లు.',
    simulate401: '401 డ్రాఫ్ట్ బ్యానర్',
    simulate409: '409 కాన్ఫ్లిక్ట్ బ్యానర్',
    submitPreview: 'షిఫ్ట్ డ్రాఫ్ట్ తనిఖీ',
    detailSubtitle: 'DetailWorkspacePage నమూనా · షిఫ్ట్ దశలు & ఆడిట్ టైమ్‌లైన్.',
  },
  hi: {
    heading: 'एंटरप्राइज़ वर्कस्पेस हब',
    notice:
      'यह केवल सिंथेटिक प्रीव्यू डेटा है — यहाँ कोई लाइव वित्तीय निपटान, वैधानिक फाइलिंग या प्रोडक्शन डेटाबेस बदलाव नहीं होता।',
    tabs: {
      directory: 'बुकिंग्स',
      command: 'कमांड सेंटर',
      marketplace: 'मार्केटप्लेस ऑप्स',
      trust: 'सुरक्षा व भरोसा',
      commercial: 'वाणिज्य व जीएसटी',
      governance: 'शासन व DPDP',
      'ops-engine': 'ऑप्स इंजन',
      disputes: 'विवाद व अपील',
      'finance-reports': 'वित्तीय रिपोर्ट',
      portals: 'पोर्टल दृश्य',
      'ops-views': 'ऑप्स व गेट',
      'readiness-views': 'तत्परता दृश्य',
      'final-views': 'अंतिम दृश्य',
      onboarding: 'ऑनबोर्डिंग',
      'core-ops': 'कोर ऑप्स',
      'day-one': 'डे-वन ऑप्स',
      'all-screens': 'सभी {total} स्क्रीन',
      muster: 'मस्टर',
      approvals: 'अनुमोदन',
      reports: 'रिपोर्ट व कर',
      cities: 'शहर तत्परता',
      csv: 'CSV आयात',
      mobile: 'वर्कर पास',
      myshift: 'मेरी शिफ्ट',
      kyc: 'वर्कर KYC',
      dpdp: 'DPDP सहमति',
      composer: 'शिफ्ट पोस्ट',
      detail: 'शिफ्ट विवरण',
    },
    directoryTitle: 'बुकिंग्स एवं शिफ्ट डायरेक्टरी',
    directorySubtitle: 'DataTablePage मॉडल · खोज, स्थिति फ़िल्टर, CSV निर्यात और खाली स्थिति कार्ड।',
    simulateEmpty: 'खाली स्थिति देखें',
    showSampleRows: 'सैंपल पंक्तियाँ दिखाएँ',
    viewDetail: 'विवरण खोलें',
    approvalsTitle: 'एजेंसी KYC, रिपोर्ट व विवाद कतार',
    approvalsSubtitle: 'ApprovalQueuePage मॉडल · मेकर-चेकर सुरक्षा और 44px समीक्षा बटन।',
    reportsTitle: 'रिपोर्ट एवं वैधानिक स्नैपशॉट',
    reportsSubtitle: 'KpiDashboardPage मॉडल · §393 आयकर अधिनियम 2025 व GST SAC कोड CA समीक्षाधीन हैं।',
    statutoryHeading: 'वैधानिक वर्गीकरण तालिका (CA समीक्षा लंबित)',
    mobileTitle: 'वर्कर ₹0 शिफ्ट पास',
    mobileSubtitle: 'कर्मचारियों के लिए हमेशा निःशुल्क · प्रीव्यू मोड',
    toggleOffline: 'ऑफ़लाइन बैनर दिखाएँ',
    zeroFeeBadge: 'वर्कर शुल्क हमेशा ₹0',
    qrPreviewNote: 'QR चेक-इन तैयार (केवल प्रीव्यू टोकन — लाइव गेट क्रेडेंशियल नहीं)।',
    sosNotice: 'SOS 112 प्रीव्यू: वास्तविक आपात स्थिति में तुरंत 112 पर कॉल करें।',
    composerTitle: 'शिफ्ट पोस्ट व वेन्यू पिन कंपोज़र',
    composerSubtitle: 'FormFlowPage मॉडल · लेबल फ़ील्ड, 44px बटन, 401 ड्राफ्ट व 409 कॉन्फ़्लिक्ट बैनर।',
    simulate401: '401 ड्राफ्ट बैनर',
    simulate409: '409 कॉन्फ़्लिक्ट बैनर',
    submitPreview: 'शिफ्ट ड्राफ्ट जाँचें',
    detailSubtitle: 'DetailWorkspacePage मॉडल · शिफ्ट जीवनचक्र एवं ऑडिट टाइमलाइन।',
  },
};

function downloadStatutoryCsv(rows: typeof STATUTORY_ROWS): void {
  const escape = (v: string) => {
    const neutralized = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return `"${neutralized.replace(/"/g, '""')}"`;
  };
  const header = ['Code', 'Category', 'Applicability', 'RateNote', 'Status'].map(escape).join(',');
  const lines = rows.map((r) =>
    [r.code, r.category, r.applicability, r.rateLabel, r.status].map(escape).join(',')
  );
  const blob = new Blob([`${header}\n${lines.join('\n')}\n`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'atithiops-statutory-preview.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export interface EnterpriseHubViewProps {
  authToken?: string | null;
  currentUserId?: string | null;
  authUser?: ClientSessionUser | null;
  authoritativeShiftId?: string | null;
}

export function EnterpriseHubView({
  authToken,
  currentUserId,
  authUser = null,
  authoritativeShiftId = null,
}: EnterpriseHubViewProps = {}) {
  const { lang, t } = useI18n();
  const copy = HUB_COPY[lang];

  const [tab, setTab] = useState<HubTab>('directory');
  const [simulateEmpty, setSimulateEmpty] = useState(false);
  const [selectedBookingId, setSelectedBookingId] = useState<string>(PREVIEW_BOOKINGS[0].id);
  const [toast, setToast] = useState<string | null>(null);

  // Approvals state
  const [approvals, setApprovals] = useState<ApprovalQueueItem[]>([...INITIAL_APPROVALS]);
  const [showSignOffPad, setShowSignOffPad] = useState(false);

  // Dashboard state
  const [period, setPeriod] = useState<DashboardPeriod>('30d');
  const [syncedAt, setSyncedAt] = useState('just now (preview)');

  // Mobile pass state
  const [mobileOffline, setMobileOffline] = useState(false);
  const [mobileStatus, setMobileStatus] = useState<string | null>(null);

  // Form composer state
  const [shiftTitle, setShiftTitle] = useState('Corporate Gala Banquet Crew');
  const [shiftRole, setShiftRole] = useState('BANQUET_SERVER');
  const [shiftHeadcount, setShiftHeadcount] = useState('10');
  const [venuePin, setVenuePin] = useState('17.4399, 78.4483 (Jubilee Hills Gate 2)');
  const [shiftNotes, setShiftNotes] = useState('Black vest dress code; report 20 minutes early for briefing.');
  const [show401Draft, setShow401Draft] = useState(false);
  const [show409Conflict, setShow409Conflict] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const selectedBooking = useMemo(
    () => PREVIEW_BOOKINGS.find((b) => b.id === selectedBookingId) ?? PREVIEW_BOOKINGS[0],
    [selectedBookingId]
  );

  const bookingColumns = useMemo<ReadonlyArray<DataTableColumn<PreviewBookingRow>>>(
    () => [
      {
        key: 'id',
        header: 'ID',
        csvValue: (r) => r.id,
        render: (r) => <span className="font-mono text-xs text-[#475569]">{r.id}</span>,
      },
      {
        key: 'title',
        header: 'Shift / Venue',
        csvValue: (r) => `${r.title} (${r.venue})`,
        render: (r) => (
          <div>
            <div className="font-medium text-[#0F172A]">{r.title}</div>
            <div className="text-xs text-[#64748B]">{r.venue}</div>
          </div>
        ),
      },
      {
        key: 'role',
        header: 'Role',
        csvValue: (r) => r.roleCode,
        render: (r) => <span className="font-mono text-xs text-[#334155]">{r.roleCode}</span>,
      },
      {
        key: 'count',
        header: 'Seats',
        align: 'right',
        csvValue: (r) => `${r.verifiedCount}/${r.headcount}`,
        render: (r) => (
          <span className="font-mono text-xs text-[#0F172A]">
            {r.verifiedCount}/{r.headcount}
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        csvValue: (r) => r.status,
        render: (r) => (
          <span className={`inline-flex px-2 py-0.5 text-[11px] font-medium border rounded ${STATUS_BADGE_CLASSES[r.status]}`}>
            {r.status}
          </span>
        ),
      },
      {
        key: 'estimate',
        header: 'Est. Value',
        align: 'right',
        csvValue: (r) => r.estimateInr,
        render: (r) => <span className="font-medium text-xs text-[#0F172A]">{r.estimateInr}</span>,
      },
      {
        key: 'action',
        header: 'Action',
        align: 'right',
        render: (r) => (
          <button
            type="button"
            onClick={() => {
              setSelectedBookingId(r.id);
              setTab('detail');
            }}
            className="min-h-11 px-3 text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
          >
            {copy.viewDetail}
          </button>
        ),
      },
    ],
    [copy.viewDetail]
  );

  const dashboardKpis = useMemo<readonly DashboardKpiCard[]>(() => {
    const multiplier = period === '7d' ? 1 : period === '30d' ? 4 : 11;
    return [
      {
        id: 'shifts',
        label: `Preview Shifts (${period})`,
        value: String(6 * multiplier),
        delta: 'Synthetic sample data',
        tone: 'neutral',
      },
      {
        id: 'verified',
        label: 'Verified Check-In + Out',
        value: `${32 * multiplier} seats`,
        delta: 'Simulated QR gate completion',
        tone: 'positive',
      },
      {
        id: 'tax-code',
        label: 'Income-tax Act 2025',
        value: '§393',
        delta: '§393 (formerly 194-O) · Pending CA review',
        tone: 'warning',
      },
      {
        id: 'sac',
        label: 'GST SAC Codes Tracked',
        value: '5 codes',
        delta: '998513/14/19/96/315 · Pending CA',
        tone: 'warning',
      },
    ];
  }, [period]);

  const formFields: readonly FormFlowField[] = [
    {
      id: 'hub-shift-title',
      label: 'Shift Title',
      value: shiftTitle,
      onChange: setShiftTitle,
      required: true,
      placeholder: 'e.g., Grand Ballroom Wedding Reception',
    },
    {
      id: 'hub-shift-role',
      label: 'Hospitality Role Code',
      type: 'select',
      value: shiftRole,
      onChange: setShiftRole,
      required: true,
      options: [
        { value: 'BANQUET_SERVER', label: 'Banquet Server' },
        { value: 'BANQUET_CAPTAIN', label: 'Banquet Captain' },
        { value: 'BUFFET_RUNNER', label: 'Buffet Runner' },
        { value: 'BARTENDER', label: 'Bartender (licence check required)' },
        { value: 'HOUSEKEEPING', label: 'Housekeeping' },
      ],
    },
    {
      id: 'hub-shift-headcount',
      label: 'Required Headcount',
      type: 'number',
      value: shiftHeadcount,
      onChange: setShiftHeadcount,
      required: true,
      helperText: 'Valid range: 1 to 500 seats per booking.',
    },
    {
      id: 'hub-venue-pin',
      label: 'Venue Gate GPS Pin',
      value: venuePin,
      onChange: setVenuePin,
      required: true,
      helperText: 'Geofenced entry point shown to assigned workers on the mobile pass.',
    },
    {
      id: 'hub-shift-notes',
      label: 'Briefing & Dress Code Notes',
      type: 'textarea',
      value: shiftNotes,
      onChange: setShiftNotes,
    },
  ];

  const detailTimeline: readonly DetailTimelineItem[] = [
    {
      id: 'ev-1',
      timestamp: '2026-12-26 10:00 IST',
      actor: 'buyer@grandpalace.demo',
      summary: `Booking ${selectedBooking.id} created (OPEN · row_version 1).`,
    },
    {
      id: 'ev-2',
      timestamp: '2026-12-26 11:15 IST',
      actor: 'agency@deccancrew.demo',
      summary: `Roster assigned via ${selectedBooking.agencyName} (ALLOCATED · row_version 2).`,
    },
    {
      id: 'ev-3',
      timestamp: '2026-12-26 18:02 IST',
      actor: 'gate-qr-verifier',
      summary: 'Purpose-bound CHECK_IN recorded after assignment ACCEPTED (IN_PROGRESS).',
    },
    {
      id: 'ev-4',
      timestamp: '2026-12-27 00:05 IST',
      actor: 'agency@deccancrew.demo',
      summary: `Report snapshot submitted (${selectedBooking.verifiedCount}/${selectedBooking.headcount} completed shifts).`,
    },
  ];

  const handleApprovalAction = (id: string, actionLabel: string, note: string) => {
    setApprovals((prev) => prev.filter((item) => item.id !== id));
    setToast(
      `Preview action recorded: ${actionLabel} on ${id}${note.trim() ? ` — "${note.trim()}"` : ''}. No live state was modified.`
    );
  };

  const handleComposerSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const count = Number(shiftHeadcount);
    if (shiftTitle.trim().length < 3 || !Number.isSafeInteger(count) || count < 1 || count > 500) {
      setFormError('Enter a shift title (at least 3 characters) and an integer headcount between 1 and 500.');
      return;
    }
    setFormError(null);
    setShow401Draft(false);
    setShow409Conflict(false);
    setToast(
      `Preview validated: "${shiftTitle.trim()}" (${shiftRole}, ${count} seats, pin: ${venuePin.trim()}). Not submitted to live /api/v1/bookings.`
    );
  };

  const canViewReadinessAndFinal =
    !authUser || authUser.role === 'ADMIN' || authUser.role === 'AGENCY';

  const tabItems: Array<{ id: HubTab; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'directory', icon: LayoutList },
    { id: 'command', icon: Activity },
    { id: 'marketplace', icon: Layers },
    { id: 'trust', icon: ShieldCheck },
    { id: 'commercial', icon: FileSpreadsheet },
    { id: 'governance', icon: ClipboardCheck },
    { id: 'ops-engine', icon: Database },
    { id: 'disputes', icon: Scale },
    { id: 'finance-reports', icon: BarChart3 },
    { id: 'portals', icon: Users },
    { id: 'ops-views', icon: Activity },
    ...(canViewReadinessAndFinal
      ? ([
          { id: 'readiness-views', icon: ShieldCheck },
          { id: 'final-views', icon: ClipboardCheck },
        ] as Array<{ id: HubTab; icon: React.ComponentType<{ className?: string }> }>)
      : []),
    { id: 'onboarding', icon: IdCard },
    { id: 'core-ops', icon: ClipboardCheck },
    { id: 'day-one', icon: Activity },
    { id: 'all-screens', icon: Layers },
    { id: 'muster', icon: Users },
    { id: 'approvals', icon: ClipboardCheck },
    { id: 'reports', icon: FileSpreadsheet },
    { id: 'cities', icon: MapPin },
    { id: 'csv', icon: Upload },
    { id: 'mobile', icon: Smartphone },
    { id: 'myshift', icon: Clock },
    { id: 'kyc', icon: IdCard },
    { id: 'dpdp', icon: ShieldCheck },
    { id: 'composer', icon: PlusSquare },
    { id: 'detail', icon: GitBranch },
  ];

  const currentStageIdx = LIFECYCLE_STEPS.indexOf(selectedBooking.status);
  const screenSummary = useMemo(() => getScreenRegistrySummary(), []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">{copy.heading}</h1>
          <span
            data-testid="hub-registry-badge"
            className="inline-flex items-center px-2.5 py-1 text-xs font-mono bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded w-fit"
          >
            {screenSummary.lastWave} · {screenSummary.apiReady}/{screenSummary.operationalTotal}{' '}
            API_READY ({screenSummary.apiReadyOperationalPct}%)
          </span>
        </div>

        <div
          role="note"
          className="flex items-start gap-2.5 px-4 py-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg text-xs text-[#1E3A8A]"
        >
          <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{copy.notice}</span>
        </div>

        <div
          role="tablist"
          aria-label={copy.heading}
          className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-[#E2E8F0]"
        >
          {tabItems.map(({ id, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                data-testid={id === 'all-screens' ? 'hub-tab-all-screens' : `tab-${id}`}
                aria-selected={active}
                onClick={() => setTab(id)}
                className={`min-h-11 px-3.5 py-2 inline-flex items-center gap-2 text-xs font-medium rounded-t-md border-b-2 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                  active
                    ? 'border-[#1D4ED8] text-[#1D4ED8] bg-white'
                    : 'border-transparent text-[#475569] hover:text-[#0F172A] hover:bg-white/60'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {id === 'all-screens'
                    ? copy.tabs[id].replace('{total}', String(screenSummary.total))
                    : copy.tabs[id]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {toast && <SuccessToast message={toast} onDismiss={() => setToast(null)} />}

      {tab === 'directory' && (
        <DataTablePage
          title={copy.directoryTitle}
          subtitle={copy.directorySubtitle}
          rows={simulateEmpty ? [] : PREVIEW_BOOKINGS}
          columns={bookingColumns}
          getSearchText={(r) => `${r.id} ${r.title} ${r.venue} ${r.roleCode} ${r.agencyName}`}
          getFilterValue={(r) => r.status}
          filterOptions={[
            { value: 'OPEN', label: 'OPEN' },
            { value: 'ALLOCATED', label: 'ALLOCATED' },
            { value: 'IN_PROGRESS', label: 'IN_PROGRESS' },
            { value: 'RECONCILING', label: 'RECONCILING' },
            { value: 'CLOSED', label: 'CLOSED' },
            { value: 'CANCELLED', label: 'CANCELLED' },
          ]}
          csvFilename="atithiops-bookings-preview.csv"
          emptyActionLabel={copy.showSampleRows}
          onEmptyAction={() => setSimulateEmpty(false)}
          headerAction={
            <button
              type="button"
              onClick={() => setSimulateEmpty((v) => !v)}
              className="min-h-11 px-3 py-2 text-xs font-medium bg-[#F8FAFC] border border-[#CBD5E1] text-[#334155] rounded-md hover:bg-[#F1F5F9]"
            >
              {simulateEmpty ? copy.showSampleRows : copy.simulateEmpty}
            </button>
          }
        />
      )}

      {tab === 'approvals' && (
        <div className="space-y-4">
          <ApprovalQueuePage
            title={copy.approvalsTitle}
            subtitle={copy.approvalsSubtitle}
            items={approvals}
            currentActorId="ops-preview-actor"
            onApprove={(id, note) => handleApprovalAction(id, t('action.approve'), note)}
            onReject={(id, note) => handleApprovalAction(id, t('action.reject'), note)}
            onEscalate={(id, note) => handleApprovalAction(id, t('action.escalate'), note)}
          />
          {approvals.length < INITIAL_APPROVALS.length && (
            <button
              type="button"
              onClick={() => setApprovals([...INITIAL_APPROVALS])}
              className="min-h-11 px-4 py-2 text-xs font-medium bg-white border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#F1F5F9]"
            >
              Reset Preview Queue
            </button>
          )}
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">Supervisor Sign-Off Pad (Preview)</h3>
                <p className="text-xs text-[#64748B]">
                  Lazy-loaded drawn signature or typed attestation fallback (synthetic preview only — not persisted).
                </p>
              </div>
              <button
                type="button"
                aria-expanded={showSignOffPad}
                onClick={() => setShowSignOffPad((v) => !v)}
                className="min-h-11 px-3.5 py-2 text-xs font-medium bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#F1F5F9] w-fit shrink-0"
              >
                {showSignOffPad ? 'Hide Sign-Off Pad' : 'Open Sign-Off Pad'}
              </button>
            </div>
            {showSignOffPad && (
              <Suspense
                fallback={
                  <div
                    role="status"
                    className="p-4 text-center text-xs text-[#475569] border border-dashed border-[#CBD5E1] rounded-md"
                  >
                    Loading supervisor sign-off pad…
                  </div>
                }
              >
                <LazySupervisorSignOffPad
                  signerLabel="ops-preview-actor"
                  onCapture={(capture) => {
                    setToast(
                      capture.method === 'DRAWN_CANVAS'
                        ? `Preview signature captured (SHA-256 ${capture.sha256Hex.slice(0, 12)}…). Not submitted to a live server.`
                        : `Preview typed attestation captured for "${capture.typedFullName}". Not submitted to a live server.`
                    );
                  }}
                />
              </Suspense>
            )}
          </div>
        </div>
      )}

      {tab === 'reports' && (
        <KpiDashboardPage
          title={copy.reportsTitle}
          subtitle={copy.reportsSubtitle}
          period={period}
          onPeriodChange={setPeriod}
          lastSyncedLabel={syncedAt}
          onRefresh={() => setSyncedAt(new Date().toLocaleTimeString())}
          onExport={() => downloadStatutoryCsv(STATUTORY_ROWS)}
          kpis={dashboardKpis}
        >
          <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#0F172A]">{copy.statutoryHeading}</h3>
              <span className="text-xs font-mono text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] px-2 py-0.5 rounded w-fit">
                PENDING CA REVIEW
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-xs font-medium text-[#475569] uppercase tracking-wider bg-[#F8FAFC]">
                    <th className="py-2.5 px-4 whitespace-nowrap">Code</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Category</th>
                    <th className="py-2.5 px-4">Applicability</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Rate Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {STATUTORY_ROWS.map((row) => (
                    <tr key={row.code} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4 font-mono text-xs text-[#0F172A] whitespace-nowrap">{row.code}</td>
                      <td className="py-3 px-4 text-xs font-medium text-[#0F172A] whitespace-nowrap">{row.category}</td>
                      <td className="py-3 px-4 text-xs text-[#475569]">{row.applicability}</td>
                      <td className="py-3 px-4 text-xs text-[#92400E] whitespace-nowrap">{row.rateLabel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </KpiDashboardPage>
      )}

      {tab === 'cities' && <CityReadinessPanel />}

      {tab === 'csv' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading CSV onboarding preview…
            </div>
          }
        >
          <LazyAgencyCsvImportPanel />
        </Suspense>
      )}

      {tab === 'all-screens' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading all {screenSummary.total} canonical screens workbench…
            </div>
          }
        >
          <LazyScreenCatalogWorkbench authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'command' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading owner command centre…
            </div>
          }
        >
          <LazyOwnerCommandCentrePanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'marketplace' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading marketplace operations…
            </div>
          }
        >
          <LazyMarketplaceOpsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'trust' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading worker trust &amp; safety…
            </div>
          }
        >
          <LazyWorkerTrustPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'commercial' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading commercial &amp; GST ledger…
            </div>
          }
        >
          <LazyCommercialOpsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'governance' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading governance &amp; DPDP operations…
            </div>
          }
        >
          <LazyGovernanceOpsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'ops-engine' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading metadata-driven operations engine…
            </div>
          }
        >
          <LazyOpsEnginePanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'disputes' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading disputes, 55/45 split &amp; appeals…
            </div>
          }
        >
          <LazyDisputesOpsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'finance-reports' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading read-only finance reconciliation reports…
            </div>
          }
        >
          <LazyFinanceReportsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'portals' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading live portal read-views…
            </div>
          }
        >
          <LazyPortalReadViewsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'ops-views' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading read-only ops, quote &amp; pre-prod gate views…
            </div>
          }
        >
          <LazyOpsViewsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {canViewReadinessAndFinal && tab === 'readiness-views' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading read-only tenant, vault, bench &amp; marketplace readiness views…
            </div>
          }
        >
          <LazyReadinessViewsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {canViewReadinessAndFinal && tab === 'final-views' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading handover manifest, agency payout ledger, UTR recon &amp; 3-way match views…
            </div>
          }
        >
          <LazyFinalViewsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'onboarding' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading onboarding profiles, venue zones, specialist licences &amp; locale preferences…
            </div>
          }
        >
          <LazyOnboardingOpsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'core-ops' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading core operating workflows (bookings, overtime, corrections, roster CSV, delegations)…
            </div>
          }
        >
          <LazyCoreOpsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'day-one' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading day-one operations (shift swaps, notifications, ratings, Tally CSV export)…
            </div>
          }
        >
          <LazyDayOneOpsPanel authToken={authToken} authUser={authUser} />
        </Suspense>
      )}

      {tab === 'muster' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading supervisor muster mode…
            </div>
          }
        >
          <LazyBuyerMusterPanel
            authToken={authToken}
            bookingId={authoritativeShiftId}
            authUserRole={authUser?.role ?? null}
          />
        </Suspense>
      )}

      {tab === 'myshift' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading shift card…
            </div>
          }
        >
          <LazyWorkerMyShiftPanel
            authToken={authToken}
            shiftCode={authoritativeShiftId ?? 'BK-2601'}
          />
        </Suspense>
      )}

      {tab === 'kyc' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading worker KYC preview…
            </div>
          }
        >
          <LazyWorkerKycPanel authToken={authToken} />
        </Suspense>
      )}

      {tab === 'dpdp' && (
        <Suspense
          fallback={
            <div
              role="status"
              className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]"
            >
              Loading DPDP privacy & consent notice…
            </div>
          }
        >
          <LazyDpdpConsentPanel authToken={authToken} currentUserId={currentUserId} />
        </Suspense>
      )}

      {tab === 'mobile' && (
        <div className="space-y-4">
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => setMobileOffline((v) => !v)}
              className="min-h-11 px-4 py-2 text-xs font-medium bg-white border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#F1F5F9]"
            >
              {copy.toggleOffline}: {mobileOffline ? 'ON' : 'OFF'}
            </button>
          </div>
          <FieldMobileFlow
            title={copy.mobileTitle}
            subtitle={copy.mobileSubtitle}
            offline={mobileOffline}
            onQrAction={() => setMobileStatus(copy.qrPreviewNote)}
            onGpsAction={() => setMobileStatus('GPS preview: 17.4399, 78.4483 · Inside Jubilee Hills gate radius (sample).')}
            onSosAction={() => setMobileStatus(copy.sosNotice)}
          >
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#14532D] bg-[#F0FDF4] border border-[#BBF7D0] px-2 py-0.5 rounded">
                  {copy.zeroFeeBadge}
                </span>
                <span className="text-[11px] font-mono text-[#64748B]">BK-2601</span>
              </div>
              <div className="text-sm font-semibold text-[#0F172A]">Ravi Kumar · Banquet Captain</div>
              <div className="text-xs text-[#475569] flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-[#64748B]" aria-hidden="true" />
                <span>Grand Palace Convention · 18:00–00:00 IST</span>
              </div>
              <div className="flex items-center gap-2 p-2.5 bg-[#F8FAFC] border border-dashed border-[#CBD5E1] rounded text-xs text-[#334155]">
                <QrCode className="h-6 w-6 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
                <span>{copy.qrPreviewNote}</span>
              </div>
              {mobileStatus && (
                <div
                  role="status"
                  className="p-2.5 bg-[#EFF6FF] border border-[#BFDBFE] rounded text-xs text-[#1E3A8A] flex items-start gap-2"
                >
                  {mobileStatus === copy.sosNotice ? (
                    <PhoneCall className="h-4 w-4 shrink-0 text-[#B91C1C]" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
                  )}
                  <span>{mobileStatus}</span>
                </div>
              )}
            </div>
          </FieldMobileFlow>
        </div>
      )}

      {tab === 'composer' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShow401Draft((v) => !v)}
              className="min-h-11 px-3 py-2 text-xs font-medium bg-white border border-[#CBD5E1] text-[#334155] rounded-md hover:bg-[#F1F5F9]"
            >
              {copy.simulate401}
            </button>
            <button
              type="button"
              onClick={() => setShow409Conflict((v) => !v)}
              className="min-h-11 px-3 py-2 text-xs font-medium bg-white border border-[#CBD5E1] text-[#334155] rounded-md hover:bg-[#F1F5F9]"
            >
              {copy.simulate409}
            </button>
          </div>
          <FormFlowPage
            title={copy.composerTitle}
            subtitle={copy.composerSubtitle}
            fields={formFields}
            submitLabel={copy.submitPreview}
            onSubmit={handleComposerSubmit}
            onCancel={() => {
              setShiftTitle('');
              setShiftNotes('');
              setFormError(null);
            }}
            error={formError}
            onRetry={() => setFormError(null)}
            sessionExpiredDraft={
              show401Draft
                ? {
                    label: `unsaved shift draft (${shiftTitle || 'untitled'})`,
                    onReauth: () => {
                      setShow401Draft(false);
                      setToast('Draft retained in preview memory after simulated re-authentication.');
                    },
                    onDiscard: () => setShow401Draft(false),
                  }
                : null
            }
            conflict={
              show409Conflict
                ? {
                    message: 'Booking row_version changed from 2 to 3. Refresh before saving (409 STALE_VERSION preview).',
                    onRefresh: () => {
                      setShow409Conflict(false);
                      setToast('Preview state refreshed to latest row_version.');
                    },
                  }
                : null
            }
          />
        </div>
      )}

      {tab === 'detail' && (
        <DetailWorkspacePage
          title={selectedBooking.title}
          recordId={`${selectedBooking.id} · ${selectedBooking.venue}`}
          statusLabel={selectedBooking.status}
          statusTone={
            selectedBooking.status === 'CLOSED'
              ? 'success'
              : selectedBooking.status === 'CANCELLED'
                ? 'danger'
                : selectedBooking.status === 'IN_PROGRESS' || selectedBooking.status === 'RECONCILING'
                  ? 'warning'
                  : 'info'
          }
          onBack={() => setTab('directory')}
          kpis={[
            { label: 'Role', value: selectedBooking.roleCode },
            { label: 'Completed Shifts', value: `${selectedBooking.verifiedCount} / ${selectedBooking.headcount}` },
            { label: 'Agency', value: selectedBooking.agencyName },
            { label: 'Est. Preview Value', value: selectedBooking.estimateInr, hint: 'Synthetic estimate only' },
          ]}
          timeline={detailTimeline}
          actions={
            <button
              type="button"
              onClick={() => setTab('approvals')}
              className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B]"
            >
              {copy.tabs.approvals}
            </button>
          }
        >
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#0F172A]">Shift Lifecycle</h3>
            <p className="text-xs text-[#64748B]">{copy.detailSubtitle}</p>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              {LIFECYCLE_STEPS.map((step, idx) => {
                const done = currentStageIdx >= 0 && idx < currentStageIdx;
                const active = step === selectedBooking.status;
                return (
                  <div
                    key={step}
                    className={`px-2.5 py-2 rounded border text-center text-[11px] font-mono ${
                      active
                        ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] font-semibold'
                        : done
                          ? 'bg-[#F0FDF4] text-[#14532D] border-[#86EFAC]'
                          : 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]'
                    }`}
                  >
                    {step}
                  </div>
                );
              })}
            </div>
            {selectedBooking.status === 'CANCELLED' && (
              <div className="flex items-center gap-2 p-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded text-xs text-[#7F1D1D]">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Terminal state: CANCELLED bookings reject clock-in, clock-out, and roster edits (409 BOOKING_TERMINAL).</span>
              </div>
            )}
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-5 space-y-2 text-xs text-[#475569]">
            <h3 className="text-sm font-semibold text-[#0F172A]">Integrity & Settlement Guardrails</h3>
            <p>Shift Window: <strong className="text-[#0F172A]">{selectedBooking.shiftWindow}</strong></p>
            <p>Clocking requires <span className="font-mono">ACCEPTED</span> assignment + purpose-bound single-use QR.</p>
            <p>Closing requires latest report revision <span className="font-mono">APPROVED</span> matching live completed shifts.</p>
          </div>
        </DetailWorkspacePage>
      )}
    </div>
  );
}
