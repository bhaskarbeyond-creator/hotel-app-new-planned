/**
 * AtithiOps — Localized Public Copy Catalog (EN / TE / HI)
 *
 * Covers ALL 33 `PUBLIC` destinations in `src/navigation/manifest.ts`.
 * Pure TypeScript (zero React / DOM imports).
 *
 * Copy & Honesty Commitments:
 *   - Light Mode editorial posture; zero `/dev` or `/admin` links or dev jargon.
 *   - Zero raw SQL / schema / migration / internal wave identifiers.
 *   - Consistent ₹0 worker fee parity (`₹0 worker fee · No worker wallet`).
 *   - Honest settlement disclosure across EN / TE / HI (Zero DBT overclaim contradiction):
 *     direct bank transfers are structured as the settlement architecture, and this environment
 *     explicitly discloses that it is "not yet live for real settlement".
 *   - Operational moat spelled consistently:
 *     attendance -> replacement -> reconciliation -> immutable evidence.
 */

export type PublicLang = 'en' | 'te' | 'hi';

export type PublicModuleId =
  | 'public-overview'
  | 'public-hotels'
  | 'public-agencies'
  | 'public-workers'
  | 'public-security'
  | 'public-pricing'
  | 'public-access';

export type PublicDestinationId =
  | 'public.overview.home'
  | 'public.overview.how-it-works'
  | 'public.overview.cities'
  | 'public.overview.roles'
  | 'public.overview.zero-fee'
  | 'public.hotels.overview'
  | 'public.hotels.qr-gate'
  | 'public.hotels.reconciliation'
  | 'public.hotels.chains'
  | 'public.hotels.demo'
  | 'public.agencies.overview'
  | 'public.agencies.csv'
  | 'public.agencies.replacements'
  | 'public.agencies.settlements'
  | 'public.agencies.apply'
  | 'public.workers.overview'
  | 'public.workers.safety'
  | 'public.workers.appeals'
  | 'public.workers.privacy'
  | 'public.workers.guides'
  | 'public.security.architecture'
  | 'public.security.dpdp'
  | 'public.security.audit'
  | 'public.security.disclosures'
  | 'public.security.terms'
  | 'public.pricing.overview'
  | 'public.pricing.gst'
  | 'public.pricing.enterprise'
  | 'public.pricing.faq'
  | 'public.access.sign-in'
  | 'public.access.invite'
  | 'public.access.support'
  | 'public.access.status';

export interface PublicLocalizedArticle {
  readonly title: string;
  readonly summary: string;
  readonly mechanism: string;
  readonly proofNote: string;
  readonly ctaLabel: string;
}

export interface PublicDestinationSpec {
  readonly id: PublicDestinationId;
  readonly moduleId: PublicModuleId;
  readonly slug: string;
  readonly ctaPath: '/buyer' | '/agency' | '/worker' | '/login';
  readonly copy: Readonly<Record<PublicLang, PublicLocalizedArticle>>;
}

export interface PublicChromeCopy {
  readonly brandName: string;
  readonly languageLabel: string;
  readonly signInCta: string;
  readonly homeLinkLabel: string;
  readonly overviewEyebrow: string;
  readonly heroHeadline: string;
  readonly heroBody: string;
  readonly zeroFeePledge: string;
  readonly settlementDisclosure: string;
  readonly moatTitle: string;
  readonly moatChainLabel: string;
  readonly moatSteps: ReadonlyArray<{ readonly step: string; readonly title: string; readonly detail: string }>;
  readonly directoryTitle: string;
  readonly directorySubtitle: string;
  readonly exploreTopicLabel: string;
  readonly backHomeLabel: string;
  readonly mechanismHeading: string;
  readonly honestyHeading: string;
  readonly relatedHeading: string;
  readonly roleSignInHeading: string;
  readonly roleLinks: ReadonlyArray<{
    readonly path: '/buyer' | '/agency' | '/worker';
    readonly title: string;
    readonly subtitle: string;
  }>;
  readonly moduleLabels: Readonly<Record<PublicModuleId, string>>;
  readonly footerLeft: string;
  readonly footerRight: string;
}

export const PUBLIC_CHROME_COPY: Readonly<Record<PublicLang, PublicChromeCopy>> = {
  en: {
    brandName: 'AtithiOps',
    languageLabel: 'Select language',
    signInCta: 'Sign In',
    homeLinkLabel: 'Platform Home',
    overviewEyebrow: 'Banquet & Event Staffing Operations',
    heroHeadline: 'Verified shift attendance, clean replacements, and audit-ready GST close.',
    heroBody:
      'AtithiOps coordinates hotels, staffing agencies, and hospitality crew from single-use gate QR scans to reconciled invoices — with ₹0 worker fee and no worker wallet.',
    zeroFeePledge: '₹0 worker fee · No worker wallet · Direct bank transfer model (not yet live for real settlement)',
    settlementDisclosure:
      'Honest pre-production notice: Direct bank transfer rails are represented in workflow summaries only; this workspace is not yet live for real settlement or bank money movement.',
    moatTitle: 'Core Operational Proof Chain',
    moatChainLabel: 'attendance → replacement → reconciliation → immutable evidence',
    moatSteps: [
      {
        step: '01',
        title: 'Attendance',
        detail: 'Single-use gate QR check-in and check-out logs confirm physical arrival.',
      },
      {
        step: '02',
        title: 'Replacement',
        detail: 'Late or missing seats swap non-destructively while keeping shift history intact.',
      },
      {
        step: '03',
        title: 'Reconciliation',
        detail: 'Verified hours and overtime lock cleanly before GST invoice totals are prepared.',
      },
      {
        step: '04',
        title: 'Immutable Evidence',
        detail: 'Every approval, swap, and appeal step stays preserved in an append-only audit trail.',
      },
    ],
    directoryTitle: 'Explore All 33 Public Guides',
    directorySubtitle:
      'Browse transparent documentation for hotels, staffing partners, crew members, security, pricing, and workspace access.',
    exploreTopicLabel: 'Read guide',
    backHomeLabel: 'Back to Platform Home',
    mechanismHeading: 'How this works in daily banquet operations',
    honestyHeading: 'Settlement & Worker Fee Disclosure',
    relatedHeading: 'More in this section',
    roleSignInHeading: 'Role-Scoped Sign-In Portals',
    roleLinks: [
      {
        path: '/buyer',
        title: 'Hotel / Caterer',
        subtitle: 'Bookings, live muster sheet, gate QR verification, and GST invoices.',
      },
      {
        path: '/agency',
        title: 'Staffing Agency',
        subtitle: 'Crew roster assignment, non-destructive swaps, and reliability scorecards.',
      },
      {
        path: '/worker',
        title: 'Hospitality Crew',
        subtitle: 'Shift guide, offline gate scan queue, fairness appeals, and ₹0 worker fee.',
      },
    ],
    moduleLabels: {
      'public-overview': 'Overview',
      'public-hotels': 'For Hotels',
      'public-agencies': 'For Agencies',
      'public-workers': 'For Workers',
      'public-security': 'Trust & Security',
      'public-pricing': 'Pricing Model',
      'public-access': 'Sign In & Support',
    },
    footerLeft: 'AtithiOps · INR · Asia/Kolkata · Light Mode Public Portal',
    footerRight: '₹0 worker fee model · Not yet live for real settlement',
  },
  te: {
    brandName: 'AtithiOps',
    languageLabel: 'భాష ఎంచుకోండి',
    signInCta: 'సైన్ ఇన్',
    homeLinkLabel: 'ప్లాట్‌ఫామ్ హోమ్',
    overviewEyebrow: 'బాంక్వెట్ & ఈవెంట్ స్టాఫింగ్ ఆపరేషన్స్',
    heroHeadline: 'ధృవీకరించిన షిఫ్ట్ హాజరు, స్పష్టమైన మార్పులు మరియు పారదర్శక GST ముగింపు.',
    heroBody:
      'గేట్ QR స్కాన్‌ల నుండి ఇన్‌వాయిస్ సమన్వయం వరకు హోటళ్లు, ఏజెన్సీలు మరియు హాస్పిటాలిటీ సిబ్బందిని AtithiOps కలుపుతుంది — ₹0 కార్మిక రుసుము మరియు కార్మిక వాలెట్ లేని విధానంతో.',
    zeroFeePledge: '₹0 కార్మిక రుసుము · వాలెట్ లేదు · ప్రత్యక్ష బ్యాంక్ DBT నమూనా (నిజమైన సెటిల్‌మెంట్ ఇంకా లైవ్ కాదు)',
    settlementDisclosure:
      'పారదర్శక ప్రకటన: ప్రత్యక్ష బ్యాంక్ బదిలీ (DBT) విధానాన్ని వర్క్‌ఫ్లో నమూనాలో మాత్రమే చూపిస్తున్నాము; ఈ పర్యావరణం నిజమైన నగదు సెటిల్‌మెంట్ కోసం ఇంకా లైవ్ కాలేదు.',
    moatTitle: 'ప్రధాన ఆపరేషనల్ ఆధార గొలుసు',
    moatChainLabel: 'హాజరు (attendance) → ప్రత్యామ్నాయ మార్పు (replacement) → సమన్వయం (reconciliation) → మార్చలేని ఆధారం (immutable evidence)',
    moatSteps: [
      {
        step: '01',
        title: 'హాజరు (Attendance)',
        detail: 'సింగిల్-యూజ్ గేట్ QR స్కాన్ ద్వారా ఖచ్చితమైన రాక మరియు నిష్క్రమణ నమోదు అవుతుంది.',
      },
      {
        step: '02',
        title: 'ప్రత్యామ్నాయ మార్పు (Replacement)',
        detail: 'ఆలస్యం అయినప్పుడు అసలు రికార్డు తొలగించకుండా కొత్త సిబ్బందిని మార్చవచ్చు.',
      },
      {
        step: '03',
        title: 'సమన్వయం (Reconciliation)',
        detail: 'ధృవీకరించిన గంటలు మరియు ఓవర్‌టైమ్ GST బిల్లింగ్‌కు ముందు స్థిరపడతాయి.',
      },
      {
        step: '04',
        title: 'మార్చలేని ఆధారం (Immutable Evidence)',
        detail: 'ప్రతి ఆమోదం, మార్పు మరియు అప్పీల్ అపెండ్-ఓన్లీ లాగ్‌లో భద్రంగా ఉంటుంది.',
      },
    ],
    directoryTitle: 'మొత్తం 33 పబ్లిక్ మార్గదర్శకాలు',
    directorySubtitle:
      'హోటళ్లు, ఏజెన్సీలు, కార్మికులు, భద్రత, ధరల విధానం మరియు యాక్సెస్ వివరాలను తెలుగులో చదవండి.',
    exploreTopicLabel: 'వివరాలు చూడండి',
    backHomeLabel: 'హోమ్‌కు తిరిగి వెళ్ళండి',
    mechanismHeading: 'రోజువారీ బాంక్వెట్ పనుల్లో ఇది ఎలా పనిచేస్తుంది',
    honestyHeading: 'సెటిల్‌మెంట్ మరియు ₹0 రుసుము ప్రకటన',
    relatedHeading: 'ఈ విభాగంలో మరిన్ని అంశాలు',
    roleSignInHeading: 'పాత్ర ఆధారిత సైన్-ఇన్ పోర్టల్స్',
    roleLinks: [
      {
        path: '/buyer',
        title: 'హోటల్ / కేటరర్',
        subtitle: 'బుకింగ్స్, లైవ్ మస్టర్ షీట్, గేట్ QR మరియు GST ఇన్‌వాయిస్‌లు.',
      },
      {
        path: '/agency',
        title: 'స్టాఫింగ్ ఏజెన్సీ',
        subtitle: 'సిబ్బంది రోస్టర్ కేటాయింపు, మార్పులు మరియు SLA స్కోర్‌కార్డ్‌లు.',
      },
      {
        path: '/worker',
        title: 'హాస్పిటాలిటీ సిబ్బంది',
        subtitle: 'షిఫ్ట్ వివరాలు, ఆఫ్‌లైన్ గేట్ స్కాన్, అప్పీళ్లు మరియు ₹0 కార్మిక రుసుము.',
      },
    ],
    moduleLabels: {
      'public-overview': 'సమీక్ష',
      'public-hotels': 'హోటళ్ల కోసం',
      'public-agencies': 'ఏజెన్సీల కోసం',
      'public-workers': 'కార్మికుల కోసం',
      'public-security': 'భద్రత & నమ్మకం',
      'public-pricing': 'ధరల విధానం',
      'public-access': 'సైన్ ఇన్ & సహాయం',
    },
    footerLeft: 'AtithiOps · INR · Asia/Kolkata · లైట్ మోడ్ పబ్లిక్ పోర్టల్',
    footerRight: '₹0 కార్మిక రుసుము నమూనా · నిజమైన సెటిల్‌మెంట్ ఇంకా లైవ్ కాదు',
  },
  hi: {
    brandName: 'AtithiOps',
    languageLabel: 'भाषा चुनें',
    signInCta: 'साइन इन',
    homeLinkLabel: 'प्लेटफ़ॉर्म होम',
    overviewEyebrow: 'बैंक्वेट और इवेंट स्टाफिंग संचालन',
    heroHeadline: 'सत्यापित शिफ्ट उपस्थिति, स्पष्ट प्रतिस्थापन और ऑडिट-तैयार GST मिलान।',
    heroBody:
      'AtithiOps गेट QR स्कैन से लेकर इनवॉइस मिलान तक होटल, एजेंसी और हॉस्पिटैलिटी क्रू को जोड़ता है — ₹0 श्रमिक शुल्क और बिना किसी वर्कर वॉलेट के।',
    zeroFeePledge: '₹0 श्रमिक शुल्क · कोई वॉलेट नहीं · प्रत्यक्ष बैंक DBT मॉडल (वास्तविक निपटान अभी लाइव नहीं)',
    settlementDisclosure:
      'स्पष्ट पूर्व-उत्पादन सूचना: प्रत्यक्ष बैंक ट्रांसफ़र (DBT) केवल कार्यप्रवाह मॉडल में दिखाया गया है; यह परिवेश अभी वास्तविक धन निपटान के लिए लाइव नहीं है।',
    moatTitle: 'मुख्य परिचालन प्रमाण श्रृंखला',
    moatChainLabel: 'उपस्थिति (attendance) → प्रतिस्थापन (replacement) → मिलान (reconciliation) → अपरिवर्तनीय साक्ष्य (immutable evidence)',
    moatSteps: [
      {
        step: '01',
        title: 'उपस्थिति (Attendance)',
        detail: 'सिंगल-यूज़ गेट QR चेक-इन और चेक-आउट से वास्तविक उपस्थिति दर्ज होती है।',
      },
      {
        step: '02',
        title: 'प्रतिस्थापन (Replacement)',
        detail: 'देरी या अनुपस्थिति में मूल रिकॉर्ड मिटाए बिना वैकल्पिक क्रू बदला जाता है।',
      },
      {
        step: '03',
        title: 'मिलान (Reconciliation)',
        detail: 'GST इनवॉइस बंद होने से पहले सत्यापित घंटे और ओवरटाइम लॉक होते हैं।',
      },
      {
        step: '04',
        title: 'अपरिवर्तनीय साक्ष्य (Immutable Evidence)',
        detail: 'हर स्वीकृति, बदलाव और अपील अपेंड-ओनली ऑडिट ट्रेल में सुरक्षित रहती है।',
      },
    ],
    directoryTitle: 'सभी 33 सार्वजनिक मार्गदर्शिकाएँ',
    directorySubtitle:
      'होटल, स्टाफिंग एजेंसी, श्रमिक, सुरक्षा, मूल्य निर्धारण और साइन-इन पथ की पूरी जानकारी हिंदी में देखें।',
    exploreTopicLabel: 'विवरण पढ़ें',
    backHomeLabel: 'मुख्य पृष्ठ पर लौटें',
    mechanismHeading: 'दैनिक बैंक्वेट संचालन में यह कैसे काम करता है',
    honestyHeading: 'निपटान और ₹0 श्रमिक शुल्क प्रकटीकरण',
    relatedHeading: 'इस अनुभाग में और देखें',
    roleSignInHeading: 'भूमिका-आधारित साइन-इन पोर्टल',
    roleLinks: [
      {
        path: '/buyer',
        title: 'होटल / केटरर',
        subtitle: 'बुकिंग, लाइव मस्टर शीट, गेट QR सत्यापन और GST बिलिंग।',
      },
      {
        path: '/agency',
        title: 'स्टाफिंग एजेंसी',
        subtitle: 'क्रू रोस्टर असाइनमेंट, सुरक्षित बदलाव और SLA स्कोरकार्ड।',
      },
      {
        path: '/worker',
        title: 'हॉस्पिटैलिटी क्रू',
        subtitle: 'शिफ्ट गाइड, ऑफ़लाइन QR कतार, निष्पक्ष अपील और ₹0 श्रमिक शुल्क।',
      },
    ],
    moduleLabels: {
      'public-overview': 'परिचय',
      'public-hotels': 'होटलों के लिए',
      'public-agencies': 'एजेंसियों के लिए',
      'public-workers': 'श्रमिकों के लिए',
      'public-security': 'सुरक्षा और विश्वास',
      'public-pricing': 'मूल्य मॉडल',
      'public-access': 'साइन इन और सहायता',
    },
    footerLeft: 'AtithiOps · INR · Asia/Kolkata · लाइट मोड सार्वजनिक पोर्टल',
    footerRight: '₹0 श्रमिक शुल्क मॉडल · वास्तविक निपटान अभी लाइव नहीं',
  },
};

function topic(
  id: PublicDestinationId,
  moduleId: PublicModuleId,
  slug: string,
  ctaPath: '/buyer' | '/agency' | '/worker' | '/login',
  enTitle: string,
  enSummary: string,
  enMechanism: string,
  teTitle: string,
  teSummary: string,
  teMechanism: string,
  hiTitle: string,
  hiSummary: string,
  hiMechanism: string
): PublicDestinationSpec {
  return {
    id,
    moduleId,
    slug,
    ctaPath,
    copy: {
      en: {
        title: enTitle,
        summary: enSummary,
        mechanism: enMechanism,
        proofNote:
          'Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox.',
        ctaLabel: 'Open Role Sign-In',
      },
      te: {
        title: teTitle,
        summary: teSummary,
        mechanism: teMechanism,
        proofNote:
          'AtithiOps ఆధార క్రమం: హాజరు (attendance) → ప్రత్యామ్నాయ మార్పు (replacement) → సమన్వయం (reconciliation) → మార్చలేని ఆధారం (immutable evidence). కార్మికులకు ₹0 రుసుము; నిజమైన బ్యాంక్ సెటిల్‌మెంట్ ఈ శాండ్‌బాక్స్‌లో ఇంకా లైవ్ కాదు.',
        ctaLabel: 'పాత్ర పోర్టల్ తెరవండి',
      },
      hi: {
        title: hiTitle,
        summary: hiSummary,
        mechanism: hiMechanism,
        proofNote:
          'AtithiOps प्रमाण क्रम: उपस्थिति (attendance) → प्रतिस्थापन (replacement) → मिलान (reconciliation) → अपरिवर्तनीय साक्ष्य (immutable evidence)। श्रमिक शुल्क ₹0 रखा गया है और वास्तविक बैंक निपटान इस सैंडबॉक्स में अभी लाइव नहीं है।',
        ctaLabel: 'भूमिका साइन-इन खोलें',
      },
    },
  };
}

export const V4_PUBLIC_DESTINATIONS: readonly PublicDestinationSpec[] = [
  // 1. Overview (5)
  topic(
    'public.overview.home',
    'public-overview',
    '/',
    '/login',
    'Platform Home',
    'Hospitality staffing operations built for verified banquet shifts.',
    'Connects hotel banquet managers, verified agencies, and crew through deterministic attendance capture, clean swaps, and locked reconciliation summaries.',
    'ప్లాట్‌ఫామ్ హోమ్',
    'ధృవీకరించిన బాంక్వెట్ షిఫ్ట్‌ల కోసం హాస్పిటాలిటీ స్టాఫింగ్ ఆపరేషన్స్.',
    'ఖచ్చితమైన హాజరు, స్పష్టమైన మార్పులు మరియు ఆడిట్-రెడీ సమన్వయం ద్వారా హోటళ్లు, ఏజెన్సీలు మరియు సిబ్బందిని కలుపుతుంది.',
    'प्लेटफ़ॉर्म होम',
    'सत्यापित बैंक्वेट शिफ्ट के लिए हॉस्पिटैलिटी स्टाफिंग संचालन।',
    'गेट QR उपस्थिति, सुरक्षित प्रतिस्थापन और लॉक किए गए मिलान सारांश के साथ होटल, एजेंसी और क्रू को जोड़ता है।'
  ),
  topic(
    'public.overview.how-it-works',
    'public-overview',
    '/how-it-works',
    '/buyer',
    'How It Works',
    'From event staffing request to single-use QR attendance and GST close.',
    'Every shift follows four linked records: attendance check-in/out, standby replacement tracking, supervisor reconciliation, and immutable evidence.',
    'ఇది ఎలా పనిచేస్తుంది',
    'ఈవెంట్ రిక్వెస్ట్ నుండి QR హాజరు మరియు GST ముగింపు వరకు పూర్తి ప్రవాహం.',
    'ప్రతి షిఫ్ట్ నాలుగు దశల్లో నడుస్తుంది: గేట్ QR హాజరు, ప్రత్యామ్నాయ మార్పు, సూపర్‌వైజర్ సమన్వయం మరియు మార్చలేని ఆధారం.',
    'यह कैसे काम करता है',
    'इवेंट मांग से लेकर सिंगल-यूज़ QR उपस्थिति और GST क्लोज़ तक।',
    'हर शिफ्ट चार चरणों में चलती है: गेट QR उपस्थिति, वैकल्पिक प्रतिस्थापन, पर्यवेक्षक मिलान और अपरिवर्तनीय साक्ष्य।'
  ),
  topic(
    'public.overview.cities',
    'public-overview',
    '/cities',
    '/buyer',
    'Operating Cities',
    'Metropolitan hospitality clusters structured around banquet hubs.',
    'Configured city clusters use Asia/Kolkata timezones and INR billing rules with venue-level isolation across hotel chains and partner agencies.',
    'నగరాల విస్తరణ',
    'ప్రధాన మెట్రో బాంక్వెట్ హబ్‌ల కోసం నగర-స్థాయి స్టాఫింగ్ కవరేజ్.',
    'ప్రతి నగర క్లస్టర్ Asia/Kolkata సమయ క్షేత్రం మరియు INR నిబంధనలతో పనిచేస్తుంది.',
    'संचालन शहर',
    'प्रमुख महानगरों के बैंक्वेट हब के लिए शहर-वार कवरेज।',
    'सभी शहर क्लस्टर Asia/Kolkata समय क्षेत्र और INR नियमों के साथ वेन्यू-आधारित पृथक्करण का पालन करते हैं।'
  ),
  topic(
    'public.overview.roles',
    'public-overview',
    '/roles',
    '/login',
    'Role Catalog',
    'Dedicated portals for Hotels, Staffing Agencies, and Hospitality Crew.',
    'Each role opens strictly tenant-scoped screens: properties book crew, agencies fill rosters, crew confirm attendance, and zero raw PII leaks cross-portal.',
    'పాత్రల కేటలాగ్',
    'హోటళ్లు, ఏజెన్సీలు మరియు సిబ్బంది కోసం ప్రత్యేకమైన పాత్ర పోర్టల్స్.',
    'ప్రతి పాత్రకు దానికి చెందిన పరిమిత యాక్సెస్ మాత్రమే ఉంటుంది.',
    'भूमिका सूची',
    'होटल, स्टाफिंग एजेंसी और हॉस्पिटैलिटी क्रू के लिए अलग कार्यक्षेत्र।',
    'प्रत्येक भूमिका को केवल अपने कार्यक्षेत्र के सुरक्षित टूल और रिकॉर्ड दिखाई देते हैं।'
  ),
  topic(
    'public.overview.zero-fee',
    'public-overview',
    '/zero-fee',
    '/worker',
    '₹0 Worker Fee Pledge',
    'Zero-fee policy for crew across shifts, support requests, and appeals.',
    'Workers never pay booking, onboarding, appeal, or support commissions. Platform revenue stays strictly B2B; real payout rails are not yet live in this sandbox.',
    '₹0 కార్మిక రుసుము ప్రతిజ్ఞ',
    'ప్రతి షిఫ్ట్ మరియు అప్పీల్‌లో కార్మికులకు ₹0 రుసుము విధానం.',
    'కార్మికుల నుండి ఎలాంటి కమిషన్ లేదా వాలెట్ కోతలు ఉండవు; నిజమైన బ్యాంక్ సెటిల్‌మెంట్ ఈ శాండ్‌బాక్స్‌లో ఇంకా లైవ్ కాదు.',
    '₹0 श्रमिक शुल्क प्रतिज्ञा',
    'हर शिफ्ट, सहायता टिकट और अपील पर श्रमिकों के लिए ₹0 शुल्क नीति।',
    'श्रमिकों से कोई कमीशन या वॉलेट कटौती नहीं ली जाती; वास्तविक बैंक निपटान इस सैंडबॉक्स में अभी लाइव नहीं है।'
  ),

  // 2. For Hotels (5)
  topic(
    'public.hotels.overview',
    'public-hotels',
    '/hotels',
    '/buyer',
    'Hotel Operations',
    'Eliminate disputed paper muster sheets and end-of-event billing surprises.',
    'Banquet managers track booked seats, live check-ins, and verified shift completion on one Light Mode screen.',
    'హోటల్ ఆపరేషన్స్',
    'పేపర్ మస్టర్ షీట్ వివాదాలు మరియు బిల్లింగ్ ఆశ్చర్యాలను తొలగించండి.',
    'బుక్ చేసిన సీట్లు, గేట్ చెక్-ఇన్‌లు మరియు ధృవీకరించిన షిఫ్ట్ వివరాలను ఒకే చోట చూడవచ్చు.',
    'होटल संचालन',
    'कागज़ी मस्टर शीट विवाद और बिलिंग त्रुटियों को समाप्त करें।',
    'बैंक्वेट प्रबंधक बुक की गई सीटें, लाइव चेक-इन और सत्यापित शिफ्ट पूर्णता एक ही स्थान पर ट्रैक करते हैं।'
  ),
  topic(
    'public.hotels.qr-gate',
    'public-hotels',
    '/hotels/qr-gate',
    '/buyer',
    'QR Gate Verification',
    'Single-use rotating check-in and check-out tokens anchored to venue gates.',
    'Guards against screenshot replay and works smoothly alongside manual fallback verification in low-signal basement halls.',
    'QR గేట్ ధృవీకరణ',
    'హోటల్ గేట్ల వద్ద సింగిల్-యూజ్ QR చెక్-ఇన్ మరియు చెక్-అవుట్.',
    'తక్కువ సిగ్నల్ ఉన్న బేస్‌మెంట్ హాళ్లలో కూడా ఆఫ్‌లైన్ క్యూతో సురక్షితంగా పనిచేస్తుంది.',
    'QR गेट सत्यापन',
    'वेन्यू गेट पर सिंगल-यूज़ रोटेटिंग चेक-इन और चेक-आउट टोकन।',
    'स्क्रीनशॉट दुरुपयोग को रोकता है और कम नेटवर्क वाले बेसमेंट हॉल में भी ऑफ़लाइन सहायता देता है।'
  ),
  topic(
    'public.hotels.reconciliation',
    'public-hotels',
    '/hotels/reconciliation',
    '/buyer',
    'Shift Reconciliation',
    'Verify headcount, breaks, and overtime hours before invoice close.',
    'Maker-checker sign-off locks attended seat counts before GST schedules or export reports are generated.',
    'షిఫ్ట్ సమన్వయం',
    'ఇన్‌వాయిస్ క్లోజ్‌కు ముందు హాజరు మరియు ఓవర్‌టైమ్ సమన్వయం.',
    'GST బిల్లింగ్‌కు ముందు సూపర్‌వైజర్ ఆమోదంతో హాజరు గణన ఖరారవుతుంది.',
    'शिफ्ट मिलान',
    'इनवॉइस बंद होने से पहले उपस्थिति और ओवरटाइम घंटों का सत्यापन।',
    'GST विवरण और निर्यात रिपोर्ट से पहले पर्यवेक्षक अनुमोदन द्वारा उपस्थिति लॉक की जाती है।'
  ),
  topic(
    'public.hotels.chains',
    'public-hotels',
    '/hotels/chains',
    '/buyer',
    'Multi-Property Groups',
    'Strict tenant isolation across sister hotels and regional banquet clusters.',
    'Each legal property keeps isolated rosters, gate records, and GST cost centers while central oversight reviews rolled-up bands.',
    'మల్టీ-ప్రాపర్టీ గ్రూపులు',
    'సహోదర హోటళ్ల మధ్య కఠినమైన డేటా వేర్పాటు మరియు నియంత్రణ.',
    'ప్రతి హోటల్ ఆస్తి తన స్వంత రోస్టర్లు మరియు GST రికార్డులను విడిగా నిర్వహిస్తుంది.',
    'मल्टी-प्रॉपर्टी समूह',
    'एक ही समूह के विभिन्न होटलों के बीच कड़ा डेटा पृथक्करण।',
    'प्रत्येक संपत्ति के रोस्टर और GST रिकॉर्ड अलग-अलग सुरक्षित रहते हैं।'
  ),
  topic(
    'public.hotels.demo',
    'public-hotels',
    '/hotels/demo',
    '/buyer',
    'Request Walkthrough',
    'Explore the interactive sandbox walkthrough for hotel banquet teams.',
    'Review the end-to-end attendance → replacement → reconciliation → immutable evidence workflow before live pilot onboarding.',
    'వాక్‌త్రూ అభ్యర్థన',
    'హోటల్ బృందాల కోసం ఇంటరాక్టివ్ శాండ్‌బాక్స్ డెమోను పరిశీలించండి.',
    'లైవ్ పైలట్‌కు ముందు హాజరు నుండి ఆడిట్ ఆధారాల వరకు పూర్తి ప్రక్రియను చూడవచ్చు.',
    'डेमो अनुरोध',
    'होटल बैंक्वेट टीमों के लिए इंटरैक्टिव सैंडबॉक्स वॉकथ्रू देखें।',
    'लाइव पायलट से पहले उपस्थिति, प्रतिस्थापन, मिलान और अपरिवर्तनीय साक्ष्य प्रवाह की समीक्षा करें।'
  ),

  // 3. For Agencies (5)
  topic(
    'public.agencies.overview',
    'public-agencies',
    '/agencies',
    '/agency',
    'Agency Dispatch',
    'Fill hotel banquet shifts quickly with transparent fill-rate expectations.',
    'Agencies see confirmed demands, assign verified seats cleanly, and build defensible punctuality scorecards.',
    'ఏజెన్సీ డిస్పాచ్',
    'స్పష్టమైన SLA ప్రమాణాలతో హోటల్ బాంక్వెట్ షిఫ్ట్‌లను వేగంగా పూర్తి చేయండి.',
    'ఏజెన్సీలు నిర్ధారించిన డిమాండ్లను చూసి సిబ్బందిని కేటాయించవచ్చు.',
    'एजेंसी डिस्पैच',
    'स्पष्ट SLA मानकों के साथ होटल बैंक्वेट शिफ्ट तेज़ी से भरें।',
    'एजेंसियां मांग देखती हैं, क्रू सीटें असाइन करती हैं और समयपालन स्कोरकार्ड बनाती हैं।'
  ),
  topic(
    'public.agencies.csv',
    'public-agencies',
    '/agencies/csv',
    '/agency',
    'Bulk Roster Onboarding',
    'Validate crew manifests quickly with masked identifiers and formula safety.',
    'CSV imports check formatting cleanly and suppress raw formula injections without exposing raw government IDs across portals.',
    'బల్క్ రోస్టర్ ఆన్‌బోర్డింగ్',
    'సురక్షితమైన CSV అప్‌లోడ్‌తో సిబ్బంది జాబితాను వేగంగా నమోదు చేయండి.',
    'అప్‌లోడ్ సమయంలోనే తప్పులను గుర్తించి సురక్షితమైన మాస్క్డ్ రిఫరెన్స్‌లు ఇస్తుంది.',
    'बल्क रोस्टर ऑनबोर्डिंग',
    'मास्क किए गए पहचानकर्ताओं के साथ क्रू रोस्टर शीघ्र सत्यापित करें।',
    'CSV आयात फ़ॉर्मूला इंजेक्शन और अनधिकृत डेटा को रोककर सुरक्षित ऑनबोर्डिंग सुनिश्चित करता है।'
  ),
  topic(
    'public.agencies.replacements',
    'public-agencies',
    '/agencies/replacements',
    '/agency',
    'Non-Destructive Swaps',
    'Substitute delayed crew members without erasing original shift lineage.',
    'Standby replacements preserve who stepped in, when gates verified them, and why the swap occurred.',
    'నాన్-డిస్ట్రక్టివ్ మార్పులు',
    'అసలు రికార్డు తొలగించకుండా ఆలస్యమైన సిబ్బంది స్థానంలో స్టాండ్‌బై మార్పు.',
    'ప్రతి మార్పు కారణం మరియు సమయంతో స్పష్టంగా నమోదవుతుంది.',
    'सुरक्षित प्रतिस्थापन',
    'मूल शिफ्ट इतिहास मिटाए बिना देरी वाले क्रू का प्रतिस्थापन करें।',
    'स्टैंडबाय प्रतिस्थापन से पूरा बदलाव और गेट सत्यापन समय सुरक्षित रहता है।'
  ),
  topic(
    'public.agencies.settlements',
    'public-agencies',
    '/agencies/settlements',
    '/agency',
    'Clear Settlements',
    'Reconciled commercial payout schedules backed by verified gate scans.',
    'Track hold reasons, GST summaries, and reconciled totals transparently — real bank payout settlement is not yet live in this sandbox.',
    'స్పష్టమైన సెటిల్‌మెంట్లు',
    'ధృవీకరించిన గేట్ స్కాన్‌ల ఆధారంగా వాణిజ్య సెటిల్‌మెంట్ షెడ్యూల్స్.',
    'GST మరియు హోల్డ్ వివరాలను స్పష్టంగా చూడవచ్చు; నిజమైన బ్యాంక్ సెటిల్‌మెంట్ ఇంకా లైవ్ కాలేదు.',
    'स्पष्ट निपटान',
    'सत्यापित गेट स्कैन पर आधारित पारदर्शी वाणिज्यिक निपटान अनुसूची।',
    'GST और होल्ड विवरण स्पष्ट दिखते हैं; वास्तविक बैंक निपटान इस सैंडबॉक्स में अभी लाइव नहीं है।'
  ),
  topic(
    'public.agencies.apply',
    'public-agencies',
    '/agencies/apply',
    '/agency',
    'Partner Application',
    'Submit staffing partner credentials for tenant compliance verification.',
    'Requires clean statutory compliance records and explicit acceptance of the ₹0 worker fee charter before bidding.',
    'భాగస్వామి దరఖాస్తు',
    'సిబ్బంది భాగస్వామి ధృవీకరణ కోసం వివరాలు సమర్పించండి.',
    '₹0 కార్మిక రుసుము నిబంధనకు అంగీకారం తప్పనిసరి.',
    'पार्टनर आवेदन',
    'किरायेदार अनुपालन सत्यापन के लिए एजेंसी विवरण जमा करें।',
    'सक्रियण से पहले ₹0 श्रमिक शुल्क चार्टर की स्वीकृति और वैधानिक दस्तावेज़ जांच आवश्यक है।'
  ),

  // 4. For Workers (5)
  topic(
    'public.workers.overview',
    'public-workers',
    '/workers',
    '/worker',
    'Worker First',
    'Clear shift reporting instructions, localized in English, Telugu, and Hindi.',
    'Crew members have ₹0 platform deductions, no trapped wallet balance, and clear attendance proof from gate check-in onward (real bank payout rails are not yet live).',
    'కార్మికులకు ప్రాధాన్యత',
    'ఇంగ్లీష్, తెలుగు మరియు హిందీలో స్పష్టమైన షిఫ్ట్ మరియు గేట్ వివరాలు.',
    '₹0 రుసుము మరియు వాలెట్ లేని పారదర్శక విధానం (నిజమైన బ్యాంక్ సెటిల్‌మెంట్ ఇంకా లైవ్ కాదు).',
    'श्रमिक प्राथमिकता',
    'अंग्रेज़ी, तेलुगु और हिंदी में स्पष्ट शिफ्ट और गेट निर्देश।',
    '₹0 कटौती, कोई लॉक वॉलेट नहीं और हर गेट स्कैन का स्पष्ट प्रमाण (वास्तविक बैंक निपटान अभी लाइव नहीं)।'
  ),
  topic(
    'public.workers.safety',
    'public-workers',
    '/workers/safety',
    '/worker',
    'Safe Work Charter',
    'Zero-tolerance dignity rules, rest break logs, and rapid floor escalation.',
    'Every shift includes access to masked team lead escalation, safety reporting, and safe-return confirmation without exposing phone numbers.',
    'సురక్షిత పని నియమావళి',
    'గౌరవం, విశ్రాంతి విరామాలు మరియు తక్షణ భద్రతా సహాయం.',
    'వ్యక్తిగత ఫోన్ నంబర్లు బహిర్గతం కాకుండా భద్రతా నివేదికలు పంపవచ్చు.',
    'सुरक्षित कार्य चार्टर',
    'गरिमा नियम, निर्धारित विश्राम और त्वरित सुरक्षा सहायता।',
    'व्यक्तिगत फोन नंबर साझा किए बिना सुरक्षा घटना की रिपोर्ट और सहायता संभव है।'
  ),
  topic(
    'public.workers.appeals',
    'public-workers',
    '/workers/appeals',
    '/worker',
    'Fairness Appeals',
    'Raise attendance or rating appeals cleanly at ₹0 cost.',
    'Appeals preserve shift scan receipts and receive neutral reviewer SLA timelines without retaliatory fees.',
    'న్యాయమైన అప్పీళ్లు',
    'హాజరు లేదా రేటింగ్ వివాదాల కోసం ₹0 ఖర్చుతో అప్పీల్ అవకాశం.',
    'ప్రతి అప్పీల్ గడువు తేదీ మరియు లిఖితపూర్వక ఫలితంతో ట్రాక్ అవుతుంది.',
    'निष्पक्ष अपील',
    'उपस्थिति या रेटिंग विवाद के लिए ₹0 शुल्क पर निष्पक्ष अपील।',
    'हर अपील को समय-सीमा और लिखित निर्णय सारांश के साथ ट्रैक किया जाता है।'
  ),
  topic(
    'public.workers.privacy',
    'public-workers',
    '/workers/privacy',
    '/worker',
    'Privacy Promise',
    'Minimal personal data exposure across hotel and agency screens.',
    'Raw phone numbers, government ID numbers, and exact home coordinates are excluded from shared shift sheets and aggregate exports.',
    'గోప్యతా హామీ',
    'హోటల్ మరియు ఏజెన్సీ స్క్రీన్‌లపై వ్యక్తిగత డేటాకు పూర్తి రక్షణ.',
    'ఫోన్ నంబర్లు, గుర్తింపు పత్రాలు మరియు GPS వివరాలు బహిర్గతం కావు.',
    'गोपनीयता वादा',
    'होटल और एजेंसी स्क्रीन पर व्यक्तिगत डेटा का न्यूनतम प्रकटीकरण।',
    'कच्चे फोन नंबर, सरकारी आईडी और सटीक GPS निर्देशांक कभी साझा नहीं किए जाते।'
  ),
  topic(
    'public.workers.guides',
    'public-workers',
    '/workers/guides',
    '/worker',
    'Mobile Shift Guide',
    'Step-by-step gate QR scan instructions including offline retry queues.',
    'Shows how pending scans queue cleanly in low-signal basements and synchronize once connectivity returns.',
    'మొబైల్ షిఫ్ట్ గైడ్',
    'ఆఫ్‌లైన్ రీట్రై క్యూతో సహా సులభమైన గేట్ QR స్కాన్ విధానం.',
    'సిగ్నల్ లేని బేస్‌మెంట్లలో స్కాన్‌లు సురక్షితంగా క్యూ అవుతాయి.',
    'मोबाइल शिफ्ट गाइड',
    'ऑफ़लाइन रीट्राई कतार सहित चरण-दर-चरण गेट QR स्कैन गाइड।',
    'कम नेटवर्क वाले स्थानों में स्कैन सुरक्षित रूप से कतार में रहते हैं और नेटवर्क आने पर सिंक होते हैं।'
  ),

  // 5. Trust & Security (5)
  topic(
    'public.security.architecture',
    'public-security',
    '/security/architecture',
    '/login',
    'Security Architecture',
    'Tenant-isolated data boundaries, cookie sessions, and fail-closed controls.',
    'Enforces session validation, origin verification on state mutations, and small-cohort privacy suppression across commercial exports.',
    'భద్రతా నిర్మాణం',
    'టెనెంట్ వేర్పాటు, సురక్షిత సెషన్లు మరియు ఫెయిల్-క్లోజ్డ్ నియంత్రణలు.',
    'ప్రతి API అభ్యర్థన పాత్ర మరియు టెనెంట్ సరిహద్దులను ఖచ్చితంగా తనిఖీ చేస్తుంది.',
    'सुरक्षा संरचना',
    'किरायेदार पृथक्करण, सुरक्षित सत्र और फेल-क्लोज़्ड नियंत्रण।',
    'प्रत्येक अनुरोध पर सख्त भूमिका जांच और निर्यात में छोटे-समूह गोपनीयता सुरक्षा लागू होती है।'
  ),
  topic(
    'public.security.dpdp',
    'public-security',
    '/security/dpdp',
    '/worker',
    'DPDP Privacy Notice',
    'Purpose-bound consent logs, data summary access, and retention discipline.',
    'Workers and properties can inspect consent states and trigger structured summary or erasure requests without exposing peer records.',
    'DPDP గోప్యతా నోటీసు',
    'ప్రయోజన-పరిమిత సమ్మతి లాగ్‌లు మరియు డేటా నియంత్రణ.',
    'సమ్మతి స్థితిని ఎప్పుడైనా వీక్షించవచ్చు లేదా ఉపసంహరించవచ్చు.',
    'DPDP गोपनीयता सूचना',
    'उद्देश्य-सीमित सहमति लॉग और डेटा प्रतिधारण अनुशासन।',
    'उपयोगकर्ता किसी भी समय अपनी सहमति देख सकते हैं या सुरक्षित डेटा सारांश अनुरोध कर सकते हैं।'
  ),
  topic(
    'public.security.audit',
    'public-security',
    '/security/audit',
    '/login',
    'Auditability',
    'Append-only records for shift closeouts, replacements, and fairness decisions.',
    'Immutable logs ensure critical attendance and financial revisions cannot be silently overwritten after event close.',
    'ఆడిట్ పారదర్శకత',
    'షిఫ్ట్ ముగింపులు మరియు మార్పుల కోసం మార్చలేని అపెండ్-ఓన్లీ లాగ్‌లు.',
    'అన్ని ముఖ్యమైన ఆమోదాల చరిత్ర అపెండ్-ఓన్లీగా సురక్షితంగా భద్రపరచబడుతుంది.',
    'ऑडिट योग्यता',
    'शिफ्ट क्लोज़, बदलाव और अपीलों के लिए अपरिवर्तनीय अपेंड-ओनली रिकॉर्ड।',
    'महत्वपूर्ण उपस्थिति और वित्तीय संशोधनों को कभी चुपचाप बदला नहीं जा सकता।'
  ),
  topic(
    'public.security.disclosures',
    'public-security',
    '/security/disclosures',
    '/login',
    'Vulnerability Disclosure',
    'Responsible reporting pathway for security researchers and partners.',
    'Provides an isolated review channel to triage security findings without disclosing active customer or tenant metadata.',
    'భద్రతా నివేదన విధానం',
    'భద్రతా పరిశోధకులు మరియు భాగస్వాముల కోసం బాధ్యతాయుత నివేదన మార్గం.',
    'ఎలాంటి టెనెంట్ డేటాను బహిర్గతం చేయకుండా భద్రతా లోపాలను నివేదించవచ్చు.',
    'सुरक्षा प्रकटीकरण',
    'सुरक्षा शोधकर्ताओं और भागीदारों के लिए जिम्मेदार रिपोर्टिंग मार्ग।',
    'ग्राहक डेटा उजागर किए बिना सुरक्षा निष्कर्षों की समीक्षा और समाधान प्रक्रिया।'
  ),
  topic(
    'public.security.terms',
    'public-security',
    '/security/terms',
    '/login',
    'Terms of Service',
    'Operational platform commitments, SLA scope, and pre-production terms.',
    'Clarifies buyer/agency service expectations, zero worker fee obligations, and the current sandbox settlement notice.',
    'సేవా నిబంధనలు',
    'ప్లాట్‌ఫామ్ SLA పరిధి మరియు ప్రీ-ప్రొడక్షన్ వినియోగ నిబంధనలు.',
    '₹0 కార్మిక రుసుము మరియు శాండ్‌బాక్స్ పరిస్థితులను స్పష్టంగా వివరిస్తుంది.',
    'सेवा की शर्तें',
    'प्लेटफ़ॉर्म प्रतिबद्धताएँ, SLA दायरा और पूर्व-उत्पादन शर्तें।',
    'होटल/एजेंसी जिम्मेदारियां, ₹0 श्रमिक शुल्क और सैंडबॉक्स निपटान सीमाएं स्पष्ट की गई हैं।'
  ),

  // 6. Pricing Model (4)
  topic(
    'public.pricing.overview',
    'public-pricing',
    '/pricing',
    '/buyer',
    'Fee Transparency',
    'B2B hospitality operations pricing paired with ₹0 worker fees.',
    'Hotels and agencies settle transparent shift fees under GST invoices; hospitality crew never pay a platform deduction.',
    'రుసుముల పారదర్శకత',
    '₹0 కార్మిక రుసుముతో స్పష్టమైన B2B ధరల నమూనా.',
    'హోటళ్లు మరియు ఏజెన్సీల కోసం మాత్రమే వాణిజ్య రుసుములు వర్తిస్తాయి.',
    'शुल्क पारदर्शिता',
    '₹0 श्रमिक शुल्क के साथ पारदर्शी B2B मूल्य मॉडल।',
    'होटल और एजेंसियां स्पष्ट GST इनवॉइस पर भुगतान करती हैं; श्रमिकों पर कोई शुल्क नहीं लगता।'
  ),
  topic(
    'public.pricing.gst',
    'public-pricing',
    '/pricing/gst',
    '/buyer',
    'GST Invoicing',
    'Clear rate-neutral tax breakdowns anchored to reconciled shift attendance.',
    'CGST, SGST, and IGST splits calculate from locked muster totals and include verified adjustment references.',
    'GST ఇన్‌వాయిసింగ్',
    'ధృవీకరించిన షిఫ్ట్ హాజరు ఆధారంగా స్పష్టమైన GST పన్ను వివరాలు.',
    'లాక్ అయిన మస్టర్ సంఖ్యల ఆధారంగా పన్ను విభజన రూపొందించబడుతుంది.',
    'GST चालान',
    'सत्यापित शिफ्ट उपस्थिति पर आधारित स्पष्ट कर विभाजन।',
    'लॉक किए गए मस्टर डेटा से कर और समायोजन संदर्भ पारदर्शी रूप से बनते हैं।'
  ),
  topic(
    'public.pricing.enterprise',
    'public-pricing',
    '/pricing/enterprise',
    '/buyer',
    'Enterprise Volumes',
    'Multi-property banquet volume governance and export cadence controls.',
    'Designed for regional hotel groups coordinating high-concurrency wedding seasons with grouped privacy-safe executive exports.',
    'ఎంటర్‌ప్రైజ్ వాల్యూమ్‌లు',
    'బహుళ హోటళ్ల సమూహాల కోసం ప్రత్యేక SLA మరియు రిపోర్టింగ్ నియంత్రణలు.',
    'పెద్ద స్థాయి ఈవెంట్ సీజన్లలో సమూహ గోప్యతతో సురక్షిత నివేదికలు అందిస్తుంది.',
    'एंटरप्राइज वॉल्यूम',
    'मल्टी-प्रॉपर्टी होटल समूहों के लिए विशेष SLA और रिपोर्टिंग नियंत्रण।',
    'उच्च मांग वाले सीजन में समेकित गोपनीयता के साथ कार्यकारी निर्यात समर्थित हैं।'
  ),
  topic(
    'public.pricing.faq',
    'public-pricing',
    '/pricing/faq',
    '/buyer',
    'Billing FAQ',
    'Common answers on GST adjustments, dispute splits, and payout timing.',
    'Confirms that this workspace demonstrates billing calculation structures only and is not yet live for real money settlement.',
    'బిల్లింగ్ FAQ',
    'GST సర్దుబాట్లు, వివాద పరిష్కారాలు మరియు సెటిల్‌మెంట్ సమయాలపై ప్రశ్నలు.',
    'ఈ శాండ్‌బాక్స్ నిజమైన నగదు సెటిల్‌మెంట్ కోసం ఇంకా లైవ్ కాలేదని స్పష్టం చేస్తుంది.',
    'बिलिंग प्रश्नोत्तर',
    'GST समायोजन, विवाद विभाजन और निपटान समय से जुड़े सामान्य उत्तर।',
    'यह सैंडबॉक्स केवल बिलिंग संरचना प्रदर्शित करता है और वास्तविक धन निपटान के लिए अभी लाइव नहीं है।'
  ),

  // 7. Sign In & Support (4)
  topic(
    'public.access.sign-in',
    'public-access',
    '/login',
    '/login',
    'Sign In',
    'Role-specific portals for Hotel / Caterer, Staffing Agency, and Crew — with zero public admin or developer entry links.',
    'Choose your operational role on the public surface to authenticate securely inside your isolated workspace.',
    'సైన్ ఇన్',
    'హోటల్, ఏజెన్సీ మరియు సిబ్బంది కోసం సురక్షితమైన పాత్ర-ఆధారిత లాగిన్.',
    'పబ్లిక్ పేజీలో ఎలాంటి అడ్మిన్ లేదా డెవలపర్ లింకులు ప్రదర్శించబడవు.',
    'साइन इन',
    'होटल, एजेंसी और क्रू के लिए सुरक्षित भूमिका-आधारित लॉगिन — बिना किसी सार्वजनिक एडमिन लिंक के।',
    'अपने पृथक कार्यक्षेत्र में प्रवेश करने के लिए अपनी भूमिका का पोर्टल चुनें।'
  ),
  topic(
    'public.access.invite',
    'public-access',
    '/invite',
    '/login',
    'Accept Invitation',
    'Redeem a single-use workspace invitation issued by an organization lead.',
    'Invite onboarding ties each user strictly to one tenant role and verifies session state before granting access.',
    'ఆహ్వానాన్ని అంగీకరించండి',
    'సంస్థ జారీ చేసిన సింగిల్-యూజ్ ఆహ్వానంతో ఖాతాను ప్రారంభించండి.',
    'ప్రతి ఆహ్వానం నిర్దిష్ట టెనెంట్ పాత్రకు సురక్షితంగా కట్టుబడి ఉంటుంది.',
    'निमंत्रण स्वीकार करें',
    'संगठन द्वारा जारी सिंगल-यूज़ कार्यक्षेत्र निमंत्रण के साथ ऑनबोर्ड करें।',
    'प्रत्येक निमंत्रण उपयोगकर्ता को एकल भूमिका और किरायेदार सीमा से सुरक्षित जोड़ता है।'
  ),
  topic(
    'public.access.support',
    'public-access',
    '/support',
    '/worker',
    'Support Desk',
    'Operations help pathways for gate QR issues, shift swaps, and worker appeals.',
    'Crew members access zero-fee support tickets directly in their portal without third-party intermediaries.',
    'సహాయ కేంద్రం',
    'గేట్ QR సమస్యలు మరియు షిఫ్ట్ మార్పుల కోసం ఆపరేషన్స్ సహాయం.',
    'కార్మికులు ఎలాంటి రుసుము లేకుండా నేరుగా సహాయ టికెట్ నమోదు చేయవచ్చు.',
    'सहायता डेस्क',
    'गेट QR, शिफ्ट बदलाव और श्रमिक अपीलों के लिए संचालन सहायता।',
    'श्रमिक बिना किसी शुल्क के सीधे अपने पोर्टल से सहायता टिकट दर्ज कर सकते हैं।'
  ),
  topic(
    'public.access.status',
    'public-access',
    '/status',
    '/login',
    'Service Availability',
    'Operational notice on pre-production sandbox scope and maintenance windows.',
    'States honestly when database persistence or real settlement rails are offline so operators never confuse preview flows with live funds.',
    'సేవా లభ్యత',
    'ప్రీ-ప్రొడక్షన్ శాండ్‌బాక్స్ స్థితి మరియు నిర్వహణ సమయ సమాచారం.',
    'డేటాబేస్ లేదా రియల్ సెటిల్‌మెంట్ అందుబాటులో లేని స్థితిని స్పష్టంగా చూపుతుంది.',
    'सेवा उपलब्धता',
    'पूर्व-उत्पादन सैंडबॉक्स दायरे और रखरखाव विंडो की पारदर्शी स्थिति।',
    'डेटाबेस या वास्तविक निपटान ऑफ़लाइन होने पर स्पष्ट सूचना प्रदान की जाती है।'
  ),
] as const;

export const V4_PUBLIC_BY_ID: Readonly<Record<PublicDestinationId, PublicDestinationSpec>> =
  Object.fromEntries(V4_PUBLIC_DESTINATIONS.map((item) => [item.id, item])) as Readonly<
    Record<PublicDestinationId, PublicDestinationSpec>
  >;

export const V4_PUBLIC_BY_SLUG: Readonly<Record<string, PublicDestinationSpec>> =
  Object.fromEntries(V4_PUBLIC_DESTINATIONS.map((item) => [item.slug, item]));

export function getPublicDestinationCount(): number {
  return V4_PUBLIC_DESTINATIONS.length;
}
