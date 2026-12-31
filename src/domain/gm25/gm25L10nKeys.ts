/**
 * AtithiOps V4 — GM25 Pan-India 5-Locale L10n Dictionary (EN / TE / HI / TA / KN)
 *
 * Pure, deterministic TypeScript module enforcing:
 *   - Complete key parity across ALL 5 locales (`en`, `te`, `hi`, `ta`, `kn`) for
 *     all 25 GM25 operational destinations + 10 Public portal destinations (35 total).
 *   - Zero missing keys and zero empty/blank strings.
 *   - Pan-India copy (zero single-city lock).
 *   - Zero hardcoded rupee float amounts (₹0 worker fee formatted cleanly; money via BigInt paise helpers).
 *   - Zero raw PII anywhere in localized strings.
 */

export const SUPPORTED_GM25_LOCALES = ['en', 'te', 'hi', 'ta', 'kn'] as const;
export type Gm25Locale = (typeof SUPPORTED_GM25_LOCALES)[number];

export const GM25_DESTINATION_IDS = [
  'buyer.home.today-shifts',
  'buyer.home.shift-feed',
  'agency.dispatch.board',
  'agency.dispatch.transport',
  'worker.schedule.offers',
  'buyer.gate.supervisor-pad',
  'buyer.approvals.pending-reports',
  'agency.dispatch.reports',
  'admin.approvals.inbox',
  'buyer.compliance.muster-archive',
  'buyer.home.quick-rebook',
  'buyer.bookings.quotes',
  'buyer.gate.detail',
  'buyer.gate.replacements',
  'buyer.agencies.scorecards',
  'buyer.invoices.overview',
  'agency.dispatch.detail',
  'agency.dispatch.no-show',
  'agency.crew.csv-import',
  'agency.vault.pf-esic',
  'agency.settlements.summary',
  'worker.shift.current',
  'worker.scan.gate',
  'worker.earnings.overview',
  'worker.appeals.submit',
] as const;

export const PUBLIC_DESTINATION_IDS = [
  'public.overview.home',
  'public.overview.how-it-works',
  'public.overview.cities',
  'public.overview.zero-fee',
  'public.hotels.overview',
  'public.agencies.overview',
  'public.workers.overview',
  'public.security.dpdp',
  'public.pricing.overview',
  'public.access.sign-in',
] as const;

export type Gm25DestinationId = (typeof GM25_DESTINATION_IDS)[number];
export type PublicDestinationId = (typeof PUBLIC_DESTINATION_IDS)[number];
export type PanIndiaDestinationId = Gm25DestinationId | PublicDestinationId;

export const ALL_PAN_INDIA_DESTINATION_IDS: readonly PanIndiaDestinationId[] = [
  ...GM25_DESTINATION_IDS,
  ...PUBLIC_DESTINATION_IDS,
];

export interface LocalizedDestinationCopy {
  readonly title: string;
  readonly summary: string;
  readonly ctaLabel: string;
  readonly landmarkAriaLabel: string;
}

export type PanIndiaDestinationDictionary = Readonly<
  Record<Gm25Locale, Readonly<Record<PanIndiaDestinationId, Readonly<LocalizedDestinationCopy>>>>
>;

export type Gm25SharedActionKey =
  | 'retryAction'
  | 'offlineQueueNotice'
  | 'zeroWorkerFeePledge'
  | 'languageSelectorLabel'
  | 'supervisedRecoveryNotice'
  | 'panIndiaCoverageBadge';

export const GM25_SHARED_ACTION_KEYS: Readonly<
  Record<Gm25Locale, Readonly<Record<Gm25SharedActionKey, string>>>
> = Object.freeze({
  en: Object.freeze({
    retryAction: 'Retry sync',
    offlineQueueNotice: 'Saved offline; queued for reconnect sync',
    zeroWorkerFeePledge: '₹0 worker fee forever · Direct bank transfer',
    languageSelectorLabel: 'Choose workspace language',
    supervisedRecoveryNotice: 'Outage exceeded 15 minutes; supervisor sign-off required',
    panIndiaCoverageBadge: 'Pan-India metropolitan hospitality network',
  }),
  te: Object.freeze({
    retryAction: 'మళ్లీ ప్రయత్నించండి',
    offlineQueueNotice: 'ఆఫ్‌లైన్‌లో సేవ్ చేయబడింది; నెట్‌వర్క్ రాగానే సింక్ అవుతుంది',
    zeroWorkerFeePledge: 'కార్మికులకు ఎల్లప్పుడూ ₹0 ఫీజు · నేరుగా బ్యాంక్ చెల్లింపు',
    languageSelectorLabel: 'భాషను ఎంచుకోండి',
    supervisedRecoveryNotice: '15 నిమిషాలు దాటినందున సూపర్‌వైజర్ ఆమోదం అవసరం',
    panIndiaCoverageBadge: 'భారతదేశవ్యాప్తంగా మెట్రోపాలిటన్ హాస్పిటాలిటీ నెట్‌వర్క్',
  }),
  hi: Object.freeze({
    retryAction: 'पुनः प्रयास करें',
    offlineQueueNotice: 'ऑफ़लाइन सहेजा गया; नेटवर्क जुड़ने पर सिंक के लिए कतारबद्ध',
    zeroWorkerFeePledge: 'श्रमिकों के लिए हमेशा ₹0 शुल्क · सीधा बैंक भुगतान',
    languageSelectorLabel: 'कार्यक्षेत्र की भाषा चुनें',
    supervisedRecoveryNotice: '15 मिनट से अधिक ऑफ़लाइन रहने पर सुपरवाइज़र स्वीकृति आवश्यक है',
    panIndiaCoverageBadge: 'अखिल भारतीय महानगर हॉस्पिटैलिटी नेटवर्क',
  }),
  ta: Object.freeze({
    retryAction: 'மீண்டும் முயற்சிக்கவும்',
    offlineQueueNotice: 'ஆஃப்லைனில் சேமிக்கப்பட்டது; இணைப்பு வந்ததும் ஒத்திசைக்கப்படும்',
    zeroWorkerFeePledge: 'பணியாளர்களுக்கு எப்போதும் ₹0 கட்டணம் · நேரடி வங்கிப் பரிமாற்றம்',
    languageSelectorLabel: 'பணியிட மொழியைத் தேர்ந்தெடுக்கவும்',
    supervisedRecoveryNotice: '15 நிமிடங்களுக்கு மேல் துண்டிக்கப்பட்டதால் மேற்பார்வையாளர் ஒப்புதல் தேவை',
    panIndiaCoverageBadge: 'இந்தியா முழுவதும் உள்ள பெருநகர விருந்தோம்பல் வலையமைப்பு',
  }),
  kn: Object.freeze({
    retryAction: 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ',
    offlineQueueNotice: 'ಆಫ್‌ಲೈನ್‌ನಲ್ಲಿ ಉಳಿಸಲಾಗಿದೆ; ಸಂಪರ್ಕ ಬಂದಾಗ ಸಿಂಕ್ ಆಗುತ್ತದೆ',
    zeroWorkerFeePledge: 'ಕಾರ್ಮಿಕರಿಗೆ ಶಾಶ್ವತವಾಗಿ ₹0 ಶುಲ್ಕ · ನೇರ ಬ್ಯಾಂಕ್ ಪಾವತಿ',
    languageSelectorLabel: 'ಕಾರ್ಯಸ್ಥಳದ ಭಾಷೆಯನ್ನು ಆಯ್ಕೆಮಾಡಿ',
    supervisedRecoveryNotice: '15 ನಿಮಿಷ ಮೀರಿದ ಆಫ್‌ಲೈನ್ ಸ್ಥಿತಿಗೆ ಮೇಲ್ವಿಚಾರಕರ ಅನುಮೋದನೆ ಅಗತ್ಯವಿದೆ',
    panIndiaCoverageBadge: 'ಭಾರತದಾದ್ಯಂತ ಪ್ರಮುಖ ಆತಿಥ್ಯ ಸೇವಾ ಜಾಲ',
  }),
});

type MultiLocaleSpec = Record<Gm25Locale, LocalizedDestinationCopy>;

const RAW_ENTRIES: Record<PanIndiaDestinationId, MultiLocaleSpec> = {
  'buyer.home.today-shifts': {
    en: {
      title: 'Today’s Shifts',
      summary: 'Live banquet and F&B shift roster across your active properties.',
      ctaLabel: 'Inspect today’s roster',
      landmarkAriaLabel: 'Buyer Today Shifts Workspace',
    },
    te: {
      title: 'నేటి షిఫ్ట్‌లు',
      summary: 'మీ హోటల్ ప్రాంగణాల్లోని నేటి బాంక్వెట్ మరియు ఎఫ్‌అండ్‌బీ సిబ్బంది జాబితా.',
      ctaLabel: 'నేటి రోస్టర్ చూడండి',
      landmarkAriaLabel: 'కొనుగోలుదారు నేటి షిఫ్ట్‌ల విభాగం',
    },
    hi: {
      title: 'आज की शिफ्टें',
      summary: 'आपके सक्रिय होटलों में बैंक्वेट और एफएंडबी शिफ्ट रोस्टर की लाइव स्थिति।',
      ctaLabel: 'आज का रोस्टर देखें',
      landmarkAriaLabel: 'खरीदार आज की शिफ्ट कार्यक्षेत्र',
    },
    ta: {
      title: 'இன்றைய ஷிப்டுகள்',
      summary: 'உங்கள் ஹோட்டல் அரங்குகளில் இன்றைய விருந்து மற்றும் சேவைப் பணிப் பட்டியல்.',
      ctaLabel: 'இன்றைய பட்டியலைப் பார்க்கவும்',
      landmarkAriaLabel: 'ஹோட்டல் இன்றைய ஷிப்டுகள் பகுதி',
    },
    kn: {
      title: 'ಇಂದಿನ ಶಿಫ್ಟ್‌ಗಳು',
      summary: 'ನಿಮ್ಮ ಸಕ್ರಿಯ ಹೋಟೆಲ್‌ಗಳಲ್ಲಿ ಇಂದಿನ ಬ್ಯಾಂಕ್ವೆಟ್ ಮತ್ತು ಆಹಾರ ಸೇವಾ ಸಿಬ್ಬಂದಿ ಪಟ್ಟಿ.',
      ctaLabel: 'ಇಂದಿನ ಪಟ್ಟಿಯನ್ನು ನೋಡಿ',
      landmarkAriaLabel: 'ಖರೀದಿದಾರರ ಇಂದಿನ ಶಿಫ್ಟ್ ವಿಭಾಗ',
    },
  },
  'buyer.home.shift-feed': {
    en: {
      title: 'Shift Activity Timeline',
      summary: 'Chronological check-ins, gate scans, and standby events across properties.',
      ctaLabel: 'View shift timeline',
      landmarkAriaLabel: 'Buyer Shift Activity Timeline',
    },
    te: {
      title: 'షిఫ్ట్ కార్యాచరణ టైమ్‌లైన్',
      summary: 'గేట్ స్కాన్లు, చెక్-ఇన్లు మరియు రీప్లేస్‌మెంట్ సంఘటనల కాలక్రమం.',
      ctaLabel: 'టైమ్‌లైన్ చూడండి',
      landmarkAriaLabel: 'కొనుగోలుదారు షిఫ్ట్ టైమ్‌లైన్ విభాగం',
    },
    hi: {
      title: 'शिफ्ट गतिविधि समयरेखा',
      summary: 'गेट स्कैन, चेक-इन और स्टैंडबाय घटनाओं का क्रमबद्ध विवरण।',
      ctaLabel: 'समयरेखा देखें',
      landmarkAriaLabel: 'खरीदार शिफ्ट समयरेखा क्षेत्र',
    },
    ta: {
      title: 'ஷிப்ட் செயல்பாட்டு காலவரிசை',
      summary: 'நுழைவாயில் ஸ்கேன்கள், வருகை பதிவுகள் மற்றும் மாற்றுப் பணி நிகழ்வுகளின் வரிசை.',
      ctaLabel: 'காலவரிசையைப் பார்க்கவும்',
      landmarkAriaLabel: 'ஹோட்டல் ஷிப்ட் காலவரிசைப் பகுதி',
    },
    kn: {
      title: 'ಶಿಫ್ಟ್ ಚಟುವಟಿಕೆ ಕಾಲಾನುಕ್ರಮ',
      summary: 'ಗೇಟ್ ಸ್ಕ್ಯಾನ್‌ಗಳು, ಹಾಜರಾತಿ ದಾಖಲೆಗಳು ಮತ್ತು ಬದಲಿ ಸಿಬ್ಬಂದಿ ಘಟನೆಗಳ ಕ್ರಮ.',
      ctaLabel: 'ಕಾಲಾನುಕ್ರಮ ನೋಡಿ',
      landmarkAriaLabel: 'ಖರೀದಿದಾರರ ಶಿಫ್ಟ್ ಕಾಲಾನುಕ್ರಮ ವಿಭಾಗ',
    },
  },
  'agency.dispatch.board': {
    en: {
      title: 'Agency Dispatch Board',
      summary: 'Seat-by-seat hospitality crew allocation with live confirmation status.',
      ctaLabel: 'Manage dispatch board',
      landmarkAriaLabel: 'Agency Dispatch Allocation Board',
    },
    te: {
      title: 'ఏజెన్సీ డిస్పాచ్ బోర్డ్',
      summary: 'ప్రతి సీటుకు సిబ్బంది కేటాయింపు మరియు నిర్ధారణ స్థితిని పర్యవేక్షించండి.',
      ctaLabel: 'డిస్పాచ్ బోర్డ్ తెరవండి',
      landmarkAriaLabel: 'ఏజెన్సీ డిస్పాచ్ బోర్డు విభాగం',
    },
    hi: {
      title: 'एजेंसी डिस्पैच बोर्ड',
      summary: 'प्रत्येक सीट के लिए क्रू आवंटन और पुष्टि स्थिति की लाइव निगरानी करें।',
      ctaLabel: 'डिस्पैच बोर्ड खोलें',
      landmarkAriaLabel: 'एजेंसी डिस्पैच आवंटन बोर्ड',
    },
    ta: {
      title: 'ஏஜென்சி அனுப்புதல் பலகை',
      summary: 'ஒவ்வொரு பணி இடத்திற்கும் பணியாளர் ஒதுக்கீடு மற்றும் உறுதிப்படுத்தல் நிலை.',
      ctaLabel: 'பலகையைத் திறக்கவும்',
      landmarkAriaLabel: 'ஏஜென்சி அனுப்புதல் பலகைப் பகுதி',
    },
    kn: {
      title: 'ಏಜೆನ್ಸಿ ರವಾನೆ ಫಲಕ',
      summary: 'ಪ್ರತಿ ಹುದ್ದೆಗೆ ಸಿಬ್ಬಂದಿ ಹಂಚಿಕೆ ಮತ್ತು ದೃಢೀಕರಣ ಸ್ಥಿತಿಯ ನೇರ ವಿವರ.',
      ctaLabel: 'ರವಾನೆ ಫಲಕ ತೆರೆಯಿರಿ',
      landmarkAriaLabel: 'ಏಜೆನ್ಸಿ ರವಾನೆ ಫಲಕ ವಿಭಾಗ',
    },
  },
  'agency.dispatch.transport': {
    en: {
      title: 'Reporting & Gate Logistics',
      summary: 'Gate coordinates, reporting schedules, and uniform instructions for teams.',
      ctaLabel: 'Review reporting logistics',
      landmarkAriaLabel: 'Agency Reporting Logistics Panel',
    },
    te: {
      title: 'రిపోర్టింగ్ మరియు గేట్ లాజిస్టిక్స్',
      summary: 'బృందాల కోసం రిపోర్టింగ్ సమయం, గేట్ వివరాలు మరియు యూనిఫాం సూచనలు.',
      ctaLabel: 'లాజిస్టిక్స్ చూడండి',
      landmarkAriaLabel: 'ఏజెన్సీ రిపోర్టింగ్ లాజిస్టిక్స్ విభాగం',
    },
    hi: {
      title: 'रिपोर्टिंग और गेट व्यवस्था',
      summary: 'टीमों के लिए रिपोर्टिंग समय, गेट विवरण और यूनिफ़ॉर्म दिशानिर्देश।',
      ctaLabel: 'व्यवस्था विवरण देखें',
      landmarkAriaLabel: 'एजेंसी रिपोर्टिंग व्यवस्था पैनल',
    },
    ta: {
      title: 'வருகை மற்றும் நுழைவாயில் ஏற்பாடுகள்',
      summary: 'அணிகளுக்கான வருகை நேரம், நுழைவாயில் விவரம் மற்றும் சீருடை வழிகாட்டுதல்.',
      ctaLabel: 'ஏற்பாடுகளைப் பார்க்கவும்',
      landmarkAriaLabel: 'ஏஜென்சி வருகை ஏற்பாடுகள் பகுதி',
    },
    kn: {
      title: 'ವರದಿ ಮತ್ತು ಗೇಟ್ ವ್ಯವಸ್ಥೆ',
      summary: 'ತಂಡಗಳಿಗಾಗಿ ವರದಿ ಸಮಯ, ಪ್ರವೇಶ ದ್ವಾರದ ವಿವರ ಮತ್ತು ಸಮವಸ್ತ್ರ ಮಾರ್ಗದರ್ಶಿ.',
      ctaLabel: 'ವ್ಯವಸ್ಥೆ ವಿವರ ನೋಡಿ',
      landmarkAriaLabel: 'ಏಜೆನ್ಸಿ ವರದಿ ವ್ಯವಸ್ಥೆ ವಿಭಾಗ',
    },
  },
  'worker.schedule.offers': {
    en: {
      title: 'Shift Offers',
      summary: 'Accept or decline verified hospitality shifts with ₹0 worker fee.',
      ctaLabel: 'Review shift offers',
      landmarkAriaLabel: 'Worker Shift Offers Inbox',
    },
    te: {
      title: 'షిఫ్ట్ ఆఫర్లు',
      summary: '₹0 కార్మిక ఫీజుతో ధృవీకరించబడిన హాస్పిటాలిటీ షిఫ్ట్ ఆఫర్లను ఆమోదించండి.',
      ctaLabel: 'ఆఫర్లను చూడండి',
      landmarkAriaLabel: 'కార్మిక షిఫ్ట్ ఆఫర్ల విభాగం',
    },
    hi: {
      title: 'शिफ्ट ऑफ़र',
      summary: '₹0 श्रमिक शुल्क के साथ सत्यापित हॉस्पिटैलिटी शिफ्ट निमंत्रण स्वीकार या अस्वीकार करें।',
      ctaLabel: 'शिफ्ट ऑफ़र देखें',
      landmarkAriaLabel: 'श्रमिक शिफ्ट ऑफ़र इनबॉक्स',
    },
    ta: {
      title: 'ஷிப்ட் வாய்ப்புகள்',
      summary: '₹0 பணியாளர் கட்டணத்துடன் சரிபார்க்கப்பட்ட பணி அழைப்புகளை ஏற்கவும்.',
      ctaLabel: 'வாய்ப்புகளைப் பார்க்கவும்',
      landmarkAriaLabel: 'பணியாளர் ஷிப்ட் வாய்ப்புகள் பகுதி',
    },
    kn: {
      title: 'ಶಿಫ್ಟ್ ಅವಕಾಶಗಳು',
      summary: '₹0 ಕಾರ್ಮಿಕ ಶುಲ್ಕದೊಂದಿಗೆ ದೃಢೀಕೃತ ಆತಿಥ್ಯ ಶಿಫ್ಟ್ ಆಹ್ವಾನಗಳನ್ನು ಸ್ವೀಕರಿಸಿ.',
      ctaLabel: 'ಅವಕಾಶಗಳನ್ನು ನೋಡಿ',
      landmarkAriaLabel: 'ಕಾರ್ಮಿಕ ಶಿಫ್ಟ್ ಅವಕಾಶಗಳ ವಿಭಾಗ',
    },
  },
  'buyer.gate.supervisor-pad': {
    en: {
      title: 'Supervisor Sign-Off Pad',
      summary: 'Digital muster verification with maker-checker dual control before close.',
      ctaLabel: 'Open supervisor pad',
      landmarkAriaLabel: 'Buyer Gate Supervisor Sign-Off Pad',
    },
    te: {
      title: 'సూపర్‌వైజర్ సైన్-ఆఫ్ ప్యాడ్',
      summary: 'ద్వంద్వ తనిఖీతో డిజిటల్ మస్టర్ హాజరు ఆమోదం నమోదు చేయండి.',
      ctaLabel: 'సైన్-ఆఫ్ ప్యాడ్ తెరవండి',
      landmarkAriaLabel: 'కొనుగోలుదారు సూపర్‌వైజర్ సైన్-ఆఫ్ ప్యాడ్',
    },
    hi: {
      title: 'सुपरवाइज़र हस्ताक्षर पैड',
      summary: 'मेकर-चेकर दोहरे नियंत्रण के साथ डिजिटल मस्टर सत्यापन दर्ज करें।',
      ctaLabel: 'हस्ताक्षर पैड खोलें',
      landmarkAriaLabel: 'खरीदार गेट सुपरवाइज़र पैड',
    },
    ta: {
      title: 'மேற்பார்வையாளர் ஒப்புதல் பலகம்',
      summary: 'இரு-நிலை சரிபார்ப்புடன் டிஜிட்டல் வருகைப் பதிவேட்டை உறுதிப்படுத்தவும்.',
      ctaLabel: 'ஒப்புதல் பலகையைத் திறக்கவும்',
      landmarkAriaLabel: 'ஹோட்டல் மேற்பார்வையாளர் ஒப்புதல் பகுதி',
    },
    kn: {
      title: 'ಮೇಲ್ವಿಚಾರಕರ ಸಹಿ ಫಲಕ',
      summary: 'ದ್ವಿ-ನಿಯಂತ್ರಣ ಪರಿಶೀಲನೆಯೊಂದಿಗೆ ಡಿಜಿಟಲ್ ಹಾಜರಾತಿ ದೃಢೀಕರಣ ದಾಖಲಿಸಿ.',
      ctaLabel: 'ಸಹಿ ಫಲಕ ತೆರೆಯಿರಿ',
      landmarkAriaLabel: 'ಖರೀದಿದಾರರ ಮೇಲ್ವಿಚಾರಕ ಸಹಿ ವಿಭಾಗ',
    },
  },
  'buyer.approvals.pending-reports': {
    en: {
      title: 'Pending Shift Reports',
      summary: 'Approve or inspect agency-submitted muster reports and headcount adjustments.',
      ctaLabel: 'Review pending reports',
      landmarkAriaLabel: 'Buyer Pending Shift Reports Queue',
    },
    te: {
      title: 'పెండింగ్ షిఫ్ట్ నివేదికలు',
      summary: 'ఏజెన్సీ సమర్పించిన మస్టర్ నివేదికలు మరియు హాజరు మార్పులను సమీక్షించండి.',
      ctaLabel: 'నివేదికలను సమీక్షించండి',
      landmarkAriaLabel: 'కొనుగోలుదారు పెండింగ్ నివేదికల విభాగం',
    },
    hi: {
      title: 'लंबित शिफ्ट रिपोर्ट',
      summary: 'एजेंसी द्वारा भेजी गई मस्टर रिपोर्ट और संख्या संशोधनों की समीक्षा करें।',
      ctaLabel: 'लंबित रिपोर्ट देखें',
      landmarkAriaLabel: 'खरीदार लंबित रिपोर्ट कतार',
    },
    ta: {
      title: 'நிலுவையில் உள்ள ஷிப்ட் அறிக்கைகள்',
      summary: 'ஏஜென்சி சமர்ப்பித்த வருகை அறிக்கைகள் மற்றும் எண்ணிக்கை மாற்றங்களை ஆய்வு செய்யவும்.',
      ctaLabel: 'அறிக்கைகளைப் பார்க்கவும்',
      landmarkAriaLabel: 'ஹோட்டல் நிலுவை அறிக்கைகள் பகுதி',
    },
    kn: {
      title: 'ಬಾಕಿ ಇರುವ ಶಿಫ್ಟ್ ವರದಿಗಳು',
      summary: 'ಏಜೆನ್ಸಿ ಸಲ್ಲಿಸಿದ ಹಾಜರಾತಿ ವರದಿಗಳು ಮತ್ತು ಸಂಖ್ಯೆ ತಿದ್ದುಪಡಿಗಳನ್ನು ಪರಿಶೀಲಿಸಿ.',
      ctaLabel: 'ವರದಿಗಳನ್ನು ಪರಿಶೀಲಿಸಿ',
      landmarkAriaLabel: 'ಖರೀದಿದಾರರ ಬಾಕಿ ವರದಿಗಳ ವಿಭಾಗ',
    },
  },
  'agency.dispatch.reports': {
    en: {
      title: 'Submit Digital Muster Report',
      summary: 'Compile verified shift attendance counts and dispatch notes for buyer review.',
      ctaLabel: 'Submit muster report',
      landmarkAriaLabel: 'Agency Digital Muster Submission Panel',
    },
    te: {
      title: 'డిజిటల్ మస్టర్ నివేదిక సమర్పణ',
      summary: 'ధృవీకరించబడిన షిఫ్ట్ హాజరు గణాంకాలను హోటల్ ఆమోదానికి పంపండి.',
      ctaLabel: 'నివేదిక సమర్పించండి',
      landmarkAriaLabel: 'ఏజెన్సీ డిజిటల్ మస్టర్ నివేదిక విభాగం',
    },
    hi: {
      title: 'डिजिटल मस्टर रिपोर्ट जमा करें',
      summary: 'सत्यापित शिफ्ट उपस्थिति विवरण होटल अनुमोदन के लिए प्रस्तुत करें।',
      ctaLabel: 'मस्टर रिपोर्ट भेजें',
      landmarkAriaLabel: 'एजेंसी मस्टर रिपोर्ट सबमिशन पैनल',
    },
    ta: {
      title: 'டிஜிட்டல் வருகை அறிக்கை சமர்ப்பிப்பு',
      summary: 'சரிபார்க்கப்பட்ட ஷிப்ட் வருகை எண்ணிக்கையை ஹோட்டல் ஒப்புதலுக்கு அனுப்பவும்.',
      ctaLabel: 'அறிக்கையைச் சமர்ப்பிக்கவும்',
      landmarkAriaLabel: 'ஏஜென்சி வருகை அறிக்கை சமர்ப்பிப்புப் பகுதி',
    },
    kn: {
      title: 'ಡಿಜಿಟಲ್ ಹಾಜರಾತಿ ವರದಿ ಸಲ್ಲಿಕೆ',
      summary: 'ದೃಢೀಕೃತ ಶಿಫ್ಟ್ ಹಾಜರಾತಿ ವಿವರಗಳನ್ನು ಹೋಟೆಲ್ ಅನುಮೋದನೆಗೆ ಸಲ್ಲಿಸಿ.',
      ctaLabel: 'ವರದಿ ಸಲ್ಲಿಸಿ',
      landmarkAriaLabel: 'ಏಜೆನ್ಸಿ ಡಿಜಿಟಲ್ ಹಾಜರಾತಿ ಸಲ್ಲಿಕೆ ವಿಭಾಗ',
    },
  },
  'admin.approvals.inbox': {
    en: {
      title: 'Operations Approvals Inbox',
      summary: 'Maker-checker queue for escalation exceptions and compliance lock approvals.',
      ctaLabel: 'Open approvals inbox',
      landmarkAriaLabel: 'Admin Operations Approvals Inbox',
    },
    te: {
      title: 'నిర్వహణ ఆమోదాల ఇన్‌బాక్స్',
      summary: 'మినహాయింపులు మరియు తుది మస్టర్ లాక్ ఆమోదాల కోసం ద్వంద్వ నియంత్రణ జాబితా.',
      ctaLabel: 'ఆమోదాల ఇన్‌బాక్స్ తెరవండి',
      landmarkAriaLabel: 'అడ్మిన్ ఆమోదాల ఇన్‌బాక్స్ విభాగం',
    },
    hi: {
      title: 'संचालन अनुमोदन इनबॉक्स',
      summary: 'अपवाद स्वीकृति और अंतिम मस्टर लॉक के लिए मेकर-चेकर कतार।',
      ctaLabel: 'अनुमोदन इनबॉक्स खोलें',
      landmarkAriaLabel: 'एडमिन अनुमोदन इनबॉक्स क्षेत्र',
    },
    ta: {
      title: 'செயல்பாட்டு ஒப்புதல் இன்பாக்ஸ்',
      summary: 'விதிவிலக்குகள் மற்றும் இறுதிப் பதிவேடு பூட்டு ஒப்புதல்களுக்கான சரிபார்ப்புப் பட்டியல்.',
      ctaLabel: 'ஒப்புதல் இன்பாக்ஸைத் திறக்கவும்',
      landmarkAriaLabel: 'நிர்வாக ஒப்புதல் இன்பாக்ஸ் பகுதி',
    },
    kn: {
      title: 'ಕಾರ್ಯಾಚರಣೆ ಅನುಮೋದನೆ ಇನ್‌ಬಾಕ್ಸ್',
      summary: 'ವಿನಾಯಿತಿಗಳು ಮತ್ತು ಅಂತಿಮ ಹಾಜರಾತಿ ಲಾಕ್ ಅನುಮೋದನೆಗಳ ಪರಿಶೀಲನಾ ಪಟ್ಟಿ.',
      ctaLabel: 'ಅನುಮೋದನೆ ಇನ್‌ಬಾಕ್ಸ್ ತೆರೆಯಿರಿ',
      landmarkAriaLabel: 'ಆಡಳಿತ ಅನುಮೋದನೆ ಇನ್‌ಬಾಕ್ಸ್ ವಿಭಾಗ',
    },
  },
  'buyer.compliance.muster-archive': {
    en: {
      title: 'Immutable Muster Archive',
      summary: 'Tamper-evident locked attendance and sign-off records for statutory audit.',
      ctaLabel: 'Inspect muster archive',
      landmarkAriaLabel: 'Buyer Immutable Muster Archive',
    },
    te: {
      title: 'మార్పులేని మస్టర్ ఆర్కైవ్',
      summary: 'చట్టబద్ధమైన ఆడిట్ కోసం లాక్ చేయబడిన హాజరు మరియు ఆమోద రికార్డులు.',
      ctaLabel: 'ఆర్కైవ్ చూడండి',
      landmarkAriaLabel: 'కొనుగోలుదారు మస్టర్ ఆర్కైవ్ విభాగం',
    },
    hi: {
      title: 'अपरिवर्तनीय मस्टर अभिलेखागार',
      summary: 'वैधानिक ऑडिट के लिए लॉक किए गए उपस्थिति और हस्ताक्षर रिकॉर्ड।',
      ctaLabel: 'अभिलेखागार देखें',
      landmarkAriaLabel: 'खरीदार मस्टर अभिलेखागार क्षेत्र',
    },
    ta: {
      title: 'மாற்ற முடியாத வருகைப் பதிவேடு காப்பகம்',
      summary: 'சட்டரீதியான தணிக்கைக்கான பூட்டப்பட்ட வருகை மற்றும் ஒப்புதல் பதிவுகள்.',
      ctaLabel: 'காப்பகத்தைப் பார்க்கவும்',
      landmarkAriaLabel: 'ஹோட்டல் வருகைப் பதிவேடு காப்பகப் பகுதி',
    },
    kn: {
      title: 'ಬದಲಾಯಿಸಲಾಗದ ಹಾಜರಾತಿ ಸಂಗ್ರಹ',
      summary: 'ಶಾಸನಬದ್ಧ ಲೆಕ್ಕಪರಿಶೋಧನೆಗಾಗಿ ಲಾಕ್ ಮಾಡಲಾದ ಹಾಜರಾತಿ ಮತ್ತು ಸಹಿ ದಾಖಲೆಗಳು.',
      ctaLabel: 'ಸಂಗ್ರಹವನ್ನು ನೋಡಿ',
      landmarkAriaLabel: 'ಖರೀದಿದಾರರ ಹಾಜರಾತಿ ಸಂಗ್ರಹ ವಿಭಾಗ',
    },
  },
  'buyer.home.quick-rebook': {
    en: {
      title: 'Quick Rebook',
      summary: 'Clone past pan-India banquet staffing requests with verified seat counts.',
      ctaLabel: 'Quick-rebook crew',
      landmarkAriaLabel: 'Buyer Quick Rebook Workspace',
    },
    te: {
      title: 'త్వరిత రీబుక్',
      summary: 'మునుపటి బాంక్వెట్ సిబ్బంది అవసరాలను దేశవ్యాప్తంగా తక్షణమే మళ్లీ బుక్ చేయండి.',
      ctaLabel: 'త్వరిత రీబుక్ చేయండి',
      landmarkAriaLabel: 'కొనుగోలుదారు త్వరిత రీబుక్ విభాగం',
    },
    hi: {
      title: 'त्वरित रीबुक',
      summary: 'सत्यापित सीट संख्या के साथ पिछले बैंक्वेट स्टाफ अनुरोध को तुरंत दोहराएं।',
      ctaLabel: 'त्वरित रीबुक करें',
      landmarkAriaLabel: 'खरीदार त्वरित रीबुक कार्यक्षेत्र',
    },
    ta: {
      title: 'விரைவு மறுபதிவு',
      summary: 'முந்தைய விருந்துப் பணியாளர் தேவைகளைச் சரிபார்க்கப்பட்ட எண்ணிக்கையுடன் மீண்டும் பதிவு செய்யவும்.',
      ctaLabel: 'விரைவு மறுபதிவு செய்க',
      landmarkAriaLabel: 'ஹோட்டல் விரைவு மறுபதிவுப் பகுதி',
    },
    kn: {
      title: 'ತ್ವರಿತ ಮರು-ಬುಕಿಂಗ್',
      summary: 'ಹಿಂದಿನ ಬ್ಯಾಂಕ್ವೆಟ್ ಸಿಬ್ಬಂದಿ ವಿನಂತಿಯನ್ನು ದೃಢೀಕೃತ ಸಂಖ್ಯೆಯೊಂದಿಗೆ ತಕ್ಷಣ ಮರುಬುಕ್ ಮಾಡಿ.',
      ctaLabel: 'ತ್ವರಿತ ಮರು-ಬುಕ್ ಮಾಡಿ',
      landmarkAriaLabel: 'ಖರೀದಿದಾರರ ತ್ವರಿತ ಮರುಬುಕಿಂಗ್ ವಿಭಾಗ',
    },
  },
  'buyer.bookings.quotes': {
    en: {
      title: 'Multi-City Quote Comparison',
      summary: 'Compare agency quotes with exact paise totals and ₹0 worker fee transparency.',
      ctaLabel: 'Compare quotes',
      landmarkAriaLabel: 'Buyer Multi-City Quote Comparison',
    },
    te: {
      title: 'బహుళ-నగర కొటేషన్ పోలిక',
      summary: 'ఖచ్చితమైన పైసల గణన మరియు ₹0 కార్మిక ఫీజుతో ఏజెన్సీ కొటేషన్లను పోల్చండి.',
      ctaLabel: 'కొటేషన్లను పోల్చండి',
      landmarkAriaLabel: 'కొనుగోలుదారు కొటేషన్ పోలిక విభాగం',
    },
    hi: {
      title: 'बहु-शहर कोटेशन तुलना',
      summary: 'सटीक कुल राशि और ₹0 श्रमिक शुल्क पारदर्शिता के साथ एजेंसी दरों की तुलना करें।',
      ctaLabel: 'दरों की तुलना करें',
      landmarkAriaLabel: 'खरीदार कोटेशन तुलना क्षेत्र',
    },
    ta: {
      title: 'பல-நகர கட்டண ஒப்பீடு',
      summary: 'துல்லியமான மொத்தத் தொகை மற்றும் ₹0 பணியாளர் கட்டணத்துடன் ஏஜென்சி விலைகளை ஒப்பிடவும்.',
      ctaLabel: 'விலைகளை ஒப்பிடவும்',
      landmarkAriaLabel: 'ஹோட்டல் கட்டண ஒப்பீட்டுப் பகுதி',
    },
    kn: {
      title: 'ಬಹು-ನಗರ ದರ ಹೋಲಿಕೆ',
      summary: 'ನಿಖರ ಮೊತ್ತ ಮತ್ತು ₹0 ಕಾರ್ಮಿಕ ಶುಲ್ಕದೊಂದಿಗೆ ಏಜೆನ್ಸಿ ದರಪಟ್ಟಿಗಳನ್ನು ಹೋಲಿಸಿ.',
      ctaLabel: 'ದರಗಳನ್ನು ಹೋಲಿಸಿ',
      landmarkAriaLabel: 'ಖರೀದಿದಾರರ ದರ ಹೋಲಿಕೆ ವಿಭಾಗ',
    },
  },
  'buyer.gate.detail': {
    en: {
      title: 'Gate QR Verification',
      summary: 'Issue single-use 15-minute gate QR tokens anchored to venue geofences.',
      ctaLabel: 'Manage gate QR',
      landmarkAriaLabel: 'Buyer Gate QR Verification Panel',
    },
    te: {
      title: 'గేట్ క్యూఆర్ నిర్ధారణ',
      summary: 'వేదిక జియోఫెన్స్‌కు అనుసంధానమైన 15 నిమిషాల సింగిల్-యూజ్ గేట్ క్యూఆర్ జారీ చేయండి.',
      ctaLabel: 'గేట్ క్యూఆర్ చూడండి',
      landmarkAriaLabel: 'కొనుగోలుదారు గేట్ క్యూఆర్ విభాగం',
    },
    hi: {
      title: 'गेट क्यूआर सत्यापन',
      summary: 'स्थल जियोफेंस से जुड़े एकल-उपयोग 15-मिनट गेट क्यूआर कोड जारी करें।',
      ctaLabel: 'गेट क्यूआर देखें',
      landmarkAriaLabel: 'खरीदार गेट क्यूआर पैनल',
    },
    ta: {
      title: 'நுழைவாயில் கியூஆர் சரிபார்ப்பு',
      summary: 'அரங்க எல்லைக்கு உட்பட்ட 15-நிமிட ஒருமுறை பயன்படுத்தும் கியூஆர் குறியீடுகளை வழங்கவும்.',
      ctaLabel: 'கியூஆர் பார்க்கவும்',
      landmarkAriaLabel: 'ஹோட்டல் நுழைவாயில் கியூஆர் பகுதி',
    },
    kn: {
      title: 'ಗೇಟ್ ಕ್ಯೂಆರ್ ಪರಿಶೀಲನೆ',
      summary: 'ಸ್ಥಳದ ವ್ಯಾಪ್ತಿಗೆ ಒಳಪಟ್ಟ 15-ನಿಮಿಷದ ಏಕ-ಬಳಕೆ ಗೇಟ್ ಕ್ಯೂಆರ್ ಟೋಕನ್ ನೀಡಿ.',
      ctaLabel: 'ಗೇಟ್ ಕ್ಯೂಆರ್ ನೋಡಿ',
      landmarkAriaLabel: 'ಖರೀದಿದಾರರ ಗೇಟ್ ಕ್ಯೂಆರ್ ವಿಭಾಗ',
    },
  },
  'buyer.gate.replacements': {
    en: {
      title: 'Standby Replacement Log',
      summary: 'Non-destructive mid-shift seat swaps preserving complete occupancy history.',
      ctaLabel: 'Inspect replacements',
      landmarkAriaLabel: 'Buyer Standby Replacement Log',
    },
    te: {
      title: 'స్టాండ్‌బై రీప్లేస్‌మెంట్ లాగ్',
      summary: 'పూర్తి హాజరు చరిత్రను కాపాడుతూ మధ్య-షిఫ్ట్ సీటు మార్పులను ట్రాక్ చేయండి.',
      ctaLabel: 'మార్పుల జాబితా చూడండి',
      landmarkAriaLabel: 'కొనుగోలుదారు రీప్లేస్‌మెంట్ లాగ్ విభాగం',
    },
    hi: {
      title: 'स्टैंडबाय प्रतिस्थापन लॉग',
      summary: 'पूर्ण इतिहास सुरक्षित रखते हुए शिफ्ट के बीच सीट बदलाव की निगरानी करें।',
      ctaLabel: 'प्रतिस्थापन देखें',
      landmarkAriaLabel: 'खरीदार स्टैंडबाय प्रतिस्थापन लॉग',
    },
    ta: {
      title: 'மாற்றுப் பணியாளர் பதிவு',
      summary: 'முழு வரலாற்றையும் பாதுகாத்து ஷிப்ட் இடையேயான இருக்கை மாற்றங்களைக் கண்காணிக்கவும்.',
      ctaLabel: 'மாற்றங்களைப் பார்க்கவும்',
      landmarkAriaLabel: 'ஹோட்டல் மாற்றுப் பணியாளர் பகுதி',
    },
    kn: {
      title: 'ಬದಲಿ ಸಿಬ್ಬಂದಿ ದಾಖಲೆ',
      summary: 'ಪೂರ್ಣ ಇತಿಹಾಸವನ್ನು ಕಾಪಾಡಿಕೊಂಡು ಶಿಫ್ಟ್ ಮಧ್ಯದ ಬದಲಾವಣೆಗಳನ್ನು ಟ್ರ್ಯಾಕ್ ಮಾಡಿ.',
      ctaLabel: 'ಬದಲಾವಣೆಗಳನ್ನು ನೋಡಿ',
      landmarkAriaLabel: 'ಖರೀದಿದಾರರ ಬದಲಿ ಸಿಬ್ಬಂದಿ ವಿಭಾಗ',
    },
  },
  'buyer.agencies.scorecards': {
    en: {
      title: 'Partner Agency Scorecards',
      summary: 'Privacy-preserving SLA benchmarks enforced at k>=5 cohort thresholds.',
      ctaLabel: 'View partner scorecards',
      landmarkAriaLabel: 'Buyer Partner Agency Scorecards',
    },
    te: {
      title: 'భాగస్వామ్య ఏజెన్సీ స్కోర్‌కార్డ్‌లు',
      summary: 'కనీసం 5 మంది కార్మికుల సమూహ గోప్యతతో ఏజెన్సీ ఎస్‌ఎల్‌ఏ ప్రమాణాలను చూడండి.',
      ctaLabel: 'స్కోర్‌కార్డ్ చూడండి',
      landmarkAriaLabel: 'కొనుగోలుదారు ఏజెన్సీ స్కోర్‌కార్డ్‌ల విభాగం',
    },
    hi: {
      title: 'भागीदार एजेंसी स्कोरकार्ड',
      summary: 'k>=5 गोपनीयता मानक के साथ एजेंसी एसएलए और समयबद्धता प्रदर्शन देखें।',
      ctaLabel: 'स्कोरकार्ड देखें',
      landmarkAriaLabel: 'खरीदार एजेंसी स्कोरकार्ड क्षेत्र',
    },
    ta: {
      title: 'கூட்டாளர் ஏஜென்சி மதிப்பெண் அட்டைகள்',
      summary: 'குறைந்தபட்சம் 5 பணியாளர்கள் என்ற தனியுரிமை வரம்புடன் சேவைத் தரத்தை அளவிடவும்.',
      ctaLabel: 'மதிப்பெண் அட்டையைப் பார்க்கவும்',
      landmarkAriaLabel: 'ஹோட்டல் ஏஜென்சி மதிப்பெண் பகுதி',
    },
    kn: {
      title: 'ಪಾಲುದಾರ ಏಜೆನ್ಸಿ ಸ್ಕೋರ್‌ಕಾರ್ಡ್‌ಗಳು',
      summary: 'ಕನಿಷ್ಠ 5 ಸಿಬ್ಬಂದಿ ಗೌಪ್ಯತಾ ಮಿತಿಯೊಂದಿಗೆ ಏಜೆನ್ಸಿ ಸೇವಾ ಗುಣಮಟ್ಟವನ್ನು ಪರಿಶೀಲಿಸಿ.',
      ctaLabel: 'ಸ್ಕೋರ್‌ಕಾರ್ಡ್ ನೋಡಿ',
      landmarkAriaLabel: 'ಖರೀದಿದಾರರ ಏಜೆನ್ಸಿ ಸ್ಕೋರ್‌ಕಾರ್ಡ್ ವಿಭಾಗ',
    },
  },
  'buyer.invoices.overview': {
    en: {
      title: 'GST Invoices & Reconciliation',
      summary: 'CA-verified intra/interstate GST breakdowns tied to locked muster totals.',
      ctaLabel: 'Inspect GST invoices',
      landmarkAriaLabel: 'Buyer GST Invoices Overview',
    },
    te: {
      title: 'జీఎస్టీ ఇన్‌వాయిస్‌లు మరియు సమన్వయం',
      summary: 'లాక్ చేయబడిన మస్టర్ గణాంకాలకు అనుసంధానమైన రాష్ట్ర/అంతర్రాష్ట్ర జీఎస్టీ వివరాలు.',
      ctaLabel: 'జీఎస్టీ ఇన్‌వాయిస్‌లు చూడండి',
      landmarkAriaLabel: 'కొనుగోలుదారు జీఎస్టీ ఇన్‌వాయిస్ విభాగం',
    },
    hi: {
      title: 'जीएसटी चालान और मिलान',
      summary: 'लॉक किए गए मस्टर से जुड़े अंतर-राज्यीय और राज्य जीएसटी चालान विवरण।',
      ctaLabel: 'जीएसटी चालान देखें',
      landmarkAriaLabel: 'खरीदार जीएसटी चालान क्षेत्र',
    },
    ta: {
      title: 'ஜிஎஸ்டி ரசீதுகள் மற்றும் கணக்கு ஒப்பீடு',
      summary: 'பூட்டப்பட்ட வருகைப் பதிவேட்டுடன் இணைக்கப்பட்ட ஜிஎஸ்டி வரி விவரங்கள்.',
      ctaLabel: 'ஜிஎஸ்டி ரசீதுகளைப் பார்க்கவும்',
      landmarkAriaLabel: 'ஹோட்டல் ஜிஎஸ்டி ரசீதுகள் பகுதி',
    },
    kn: {
      title: 'ಜಿಎಸ್‌ಟಿ ಇನ್‌ವಾಯ್ಸ್‌ಗಳು ಮತ್ತು ಹೊಂದಾಣಿಕೆ',
      summary: 'ಲಾಕ್ ಮಾಡಲಾದ ಹಾಜರಾತಿಗೆ ಜೋಡಿಸಲಾದ ಜಿಎಸ್‌ಟಿ ತೆರಿಗೆ ವಿವರಗಳು.',
      ctaLabel: 'ಇನ್‌ವಾಯ್ಸ್‌ಗಳನ್ನು ನೋಡಿ',
      landmarkAriaLabel: 'ಖರೀದಿದಾರರ ಜಿಎಸ್‌ಟಿ ಇನ್‌ವಾಯ್ಸ್ ವಿಭಾಗ',
    },
  },
  'agency.dispatch.detail': {
    en: {
      title: 'Roster & Gate QR Control',
      summary: 'Assign masked crew seats, track gate scans, and enforce shift readiness.',
      ctaLabel: 'Open roster control',
      landmarkAriaLabel: 'Agency Roster and Gate QR Control',
    },
    te: {
      title: 'రోస్టర్ మరియు గేట్ క్యూఆర్ నియంత్రణ',
      summary: 'మాస్క్ చేయబడిన సిబ్బందిని కేటాయించి గేట్ స్కాన్‌లను పర్యవేక్షించండి.',
      ctaLabel: 'రోస్టర్ నియంత్రణ తెరవండి',
      landmarkAriaLabel: 'ఏజెన్సీ రోస్టర్ మరియు క్యూఆర్ విభాగం',
    },
    hi: {
      title: 'रोस्टर और गेट क्यूआर नियंत्रण',
      summary: 'मास्क किए गए क्रू आवंटित करें और गेट स्कैन स्थिति की निगरानी करें।',
      ctaLabel: 'रोस्टर नियंत्रण खोलें',
      landmarkAriaLabel: 'एजेंसी रोस्टर और गेट क्यूआर क्षेत्र',
    },
    ta: {
      title: 'பணிப் பட்டியல் மற்றும் நுழைவு கியூஆர் கட்டுப்பாடு',
      summary: 'மறைக்கப்பட்ட அடையாளப் பணியாளர்களை ஒதுக்கி நுழைவு ஸ்கேன்களைக் கண்காணிக்கவும்.',
      ctaLabel: 'கட்டுப்பாட்டைத் திறக்கவும்',
      landmarkAriaLabel: 'ஏஜென்சி பணிப் பட்டியல் கட்டுப்பாட்டுப் பகுதி',
    },
    kn: {
      title: 'ರೋಸ್ಟರ್ ಮತ್ತು ಗೇಟ್ ಕ್ಯೂಆರ್ ನಿಯಂತ್ರಣ',
      summary: 'ಮರೆಮಾಡಿದ ಗುರುತಿನ ಸಿಬ್ಬಂದಿಯನ್ನು ನಿಯೋಜಿಸಿ ಗೇಟ್ ಸ್ಕ್ಯಾನ್‌ಗಳನ್ನು ಮೇಲ್ವಿಚಾರಣೆ ಮಾಡಿ.',
      ctaLabel: 'ರೋಸ್ಟರ್ ನಿಯಂತ್ರಣ ತೆರೆಯಿರಿ',
      landmarkAriaLabel: 'ಏಜೆನ್ಸಿ ರೋಸ್ಟರ್ ಮತ್ತು ಕ್ಯೂಆರ್ ವಿಭಾಗ',
    },
  },
  'agency.dispatch.no-show': {
    en: {
      title: 'Late Arrival & No-Show Desk',
      summary: 'Flag missing reporting slots and trigger fast standby dispatch replacements.',
      ctaLabel: 'Handle no-show alerts',
      landmarkAriaLabel: 'Agency Late and No-Show Desk',
    },
    te: {
      title: 'ఆలస్య రాక మరియు నో-షో డెస్క్',
      summary: 'హాజరు కాని స్థానాలను గుర్తించి తక్షణ స్టాండ్‌బై సిబ్బందిని పంపండి.',
      ctaLabel: 'నో-షో నిర్వహించండి',
      landmarkAriaLabel: 'ఏజెన్సీ నో-షో డెస్క్ విభాగం',
    },
    hi: {
      title: 'विलंब और अनुपस्थिति डेस्क',
      summary: 'अनुपस्थित सीटों को चिह्नित करें और त्वरित स्टैंडबाय प्रतिस्थापन भेजें।',
      ctaLabel: 'अनुपस्थिति प्रबंधन देखें',
      landmarkAriaLabel: 'एजेंसी अनुपस्थिति प्रबंधन डेस्क',
    },
    ta: {
      title: 'தாமதம் மற்றும் வராதோர் மேலாண்மை',
      summary: 'வராத பணியிடங்களைக் குறித்து உடனடி மாற்றுப் பணியாளர்களை அனுப்பவும்.',
      ctaLabel: 'மாற்று ஏற்பாட்டைச் செய்யவும்',
      landmarkAriaLabel: 'ஏஜென்சி வராதோர் மேலாண்மைப் பகுதி',
    },
    kn: {
      title: 'ತಡ ಆಗಮನ ಮತ್ತು ಗೈರುಹಾಜರಿ ವಿಭಾಗ',
      summary: 'ಗೈರಾದ ಸ್ಥಾನಗಳನ್ನು ಗುರುತಿಸಿ ತ್ವರಿತ ಬದಲಿ ಸಿಬ್ಬಂದಿಯನ್ನು ಕಳುಹಿಸಿ.',
      ctaLabel: 'ಗೈರುಹಾಜರಿ ನಿರ್ವಹಿಸಿ',
      landmarkAriaLabel: 'ಏಜೆನ್ಸಿ ಗೈರುಹಾಜರಿ ನಿರ್ವಹಣಾ ವಿಭಾಗ',
    },
  },
  'agency.crew.csv-import': {
    en: {
      title: 'Multilingual Bulk Crew CSV Import',
      summary: 'Validate rosters cleanly with formula-injection protection and strict ID masking.',
      ctaLabel: 'Upload crew CSV',
      landmarkAriaLabel: 'Agency Bulk Crew CSV Onboarding',
    },
    te: {
      title: 'బహుభాషా బల్క్ సిబ్బంది సీఎస్‌వీ దిగుమతి',
      summary: 'ఫార్ములా భద్రత మరియు కఠినమైన ఐడీ మాస్కింగ్‌తో సిబ్బంది జాబితాను నిర్ధారించండి.',
      ctaLabel: 'సీఎస్‌వీ అప్‌లోడ్ చేయండి',
      landmarkAriaLabel: 'ఏజెన్సీ సీఎస్‌వీ దిగుమతి విభాగం',
    },
    hi: {
      title: 'बहुभाषी बल्क क्रू सीएसवी आयात',
      summary: 'फ़ॉर्मूला सुरक्षा और सख्त पहचान मास्किंग के साथ क्रू रोस्टर सत्यापित करें।',
      ctaLabel: 'सीएसवी अपलोड करें',
      landmarkAriaLabel: 'एजेंसी बल्क सीएसवी आयात क्षेत्र',
    },
    ta: {
      title: 'பன்மொழி மொத்தப் பணியாளர் சிஎஸ்வி இறக்குமதி',
      summary: 'சூத்திரப் பாதுகாப்பு மற்றும் கடுமையான அடையாள மறைப்புடன் பட்டியலைச் சரிபார்க்கவும்.',
      ctaLabel: 'சிஎஸ்வி பதிவேற்றவும்',
      landmarkAriaLabel: 'ஏஜென்சி சிஎஸ்வி பதிவேற்றப் பகுதி',
    },
    kn: {
      title: 'ಬಹುಭಾಷಾ ಬೃಹತ್ ಸಿಬ್ಬಂದಿ ಸಿಎಸ್‌ವಿ ಆಮದು',
      summary: 'ಸೂತ್ರ ಸುರಕ್ಷತೆ ಮತ್ತು ಕಟ್ಟುನಿಟ್ಟಿನ ಗುರುತು ಮರೆಮಾಚುವಿಕೆಯೊಂದಿಗೆ ಪಟ್ಟಿಯನ್ನು ಪರಿಶೀಲಿಸಿ.',
      ctaLabel: 'ಸಿಎಸ್‌ವಿ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ',
      landmarkAriaLabel: 'ಏಜೆನ್ಸಿ ಸಿಎಸ್‌ವಿ ಆಮದು ವಿಭಾಗ',
    },
  },
  'agency.vault.pf-esic': {
    en: {
      title: 'EPFO TRRN & ESIC Compliance Gate',
      summary: 'Verify paid PF/ESIC challans and masked worker statutory coverage before settlement.',
      ctaLabel: 'Verify statutory challans',
      landmarkAriaLabel: 'Agency Statutory PF and ESIC Compliance Gate',
    },
    te: {
      title: 'ఈపీఎఫ్‌ఓ మరియు ఈఎస్‌ఐసీ చలాన్ గేట్',
      summary: 'చెల్లించిన పీఎఫ్, ఈఎస్‌ఐసీ చలాన్లు మరియు మాస్క్ చేసిన కార్మిక కవరేజీని తనిఖీ చేయండి.',
      ctaLabel: 'చలాన్లను తనిఖీ చేయండి',
      landmarkAriaLabel: 'ఏజెన్సీ పీఎఫ్ మరియు ఈఎస్‌ఐసీ విభాగం',
    },
    hi: {
      title: 'ईपीएफओ और ईएसआईसी अनुपालन गेट',
      summary: 'निपटान से पहले भुगतान किए गए पीएफ/ईएसआईसी चालान और मास्क किए गए कवरेज सत्यापित करें।',
      ctaLabel: 'चालान सत्यापित करें',
      landmarkAriaLabel: 'एजेंसी पीएफ ईएसआईसी अनुपालन क्षेत्र',
    },
    ta: {
      title: 'இபிஎப்ஓ மற்றும் இஎஸ்ஐசி இணக்க வாயில்',
      summary: 'கட்டணத் தீர்வுக்கு முன் செலுத்தப்பட்ட பிஎப்/இஎஸ்ஐசி சலான்களைச் சரிபார்க்கவும்.',
      ctaLabel: 'சலான்களைச் சரிபார்க்கவும்',
      landmarkAriaLabel: 'ஏஜென்சி பிஎப் இஎஸ்ஐசி இணக்கப் பகுதி',
    },
    kn: {
      title: 'ಇಪಿಎಫ್‌ಒ ಮತ್ತು ಇಎಸ್‌ಐಸಿ ಅನುಸರಣೆ ದ್ವಾರ',
      summary: 'ಪಾವತಿಗೂ ಮುನ್ನ ಪಾವತಿಸಿದ ಪಿಎಫ್/ಇಎಸ್‌ಐಸಿ ಚಲನ್‌ಗಳು ಮತ್ತು ಕಾರ್ಮಿಕ ವ್ಯಾಪ್ತಿ ಪರಿಶೀಲಿಸಿ.',
      ctaLabel: 'ಚಲನ್ ಪರಿಶೀಲಿಸಿ',
      landmarkAriaLabel: 'ಏಜೆನ್ಸಿ ಪಿಎಫ್ ಮತ್ತು ಇಎಸ್‌ಐಸಿ ವಿಭಾಗ',
    },
  },
  'agency.settlements.summary': {
    en: {
      title: 'Agency Settlement Ledger',
      summary: 'Track reconciled payout batches, TDS summaries, and idempotent settlement status.',
      ctaLabel: 'Inspect settlements',
      landmarkAriaLabel: 'Agency Settlement Ledger Summary',
    },
    te: {
      title: 'ఏజెన్సీ సెటిల్‌మెంట్ లెడ్జర్',
      summary: 'సమన్వయమైన చెల్లింపు బ్యాచ్‌లు, టీడీఎస్ సారాంశాలు మరియు బట్వాడా స్థితిని చూడండి.',
      ctaLabel: 'సెటిల్‌మెంట్లు చూడండి',
      landmarkAriaLabel: 'ఏజెన్సీ సెటిల్‌మెంట్ లెడ్జర్ విభాగం',
    },
    hi: {
      title: 'एजेंसी निपटान खाता बही',
      summary: 'मिलान किए गए भुगतान बैच, टीडीएस सारांश और निपटान स्थिति ट्रैक करें।',
      ctaLabel: 'निपटान विवरण देखें',
      landmarkAriaLabel: 'एजेंसी निपटान खाता बही क्षेत्र',
    },
    ta: {
      title: 'ஏஜென்சி தீர்வுப் பேரேடு',
      summary: 'சரிபார்க்கப்பட்ட கட்டணத் தொகுப்புகள் மற்றும் டிடிஎஸ் விவரங்களைப் பார்க்கவும்.',
      ctaLabel: 'தீர்வுகளைப் பார்க்கவும்',
      landmarkAriaLabel: 'ஏஜென்சி தீர்வுப் பேரேட்டுப் பகுதி',
    },
    kn: {
      title: 'ಏಜೆನ್ಸಿ ಪಾವತಿ ಲೆಡ್ಜರ್',
      summary: 'ಹೊಂದಾಣಿಕೆಯಾದ ಪಾವತಿ ಬ್ಯಾಚ್‌ಗಳು, ಟಿಡಿಎಸ್ ಸಾರಾಂಶ ಮತ್ತು ಪಾವತಿ ಸ್ಥಿತಿಯನ್ನು ಗಮನಿಸಿ.',
      ctaLabel: 'ಪಾವತಿಗಳನ್ನು ನೋಡಿ',
      landmarkAriaLabel: 'ಏಜೆನ್ಸಿ ಪಾವತಿ ಲೆಡ್ಜರ್ ವಿಭಾಗ',
    },
  },
  'worker.shift.current': {
    en: {
      title: 'My Current Shift',
      summary: 'Reporting gate instructions, offline sync queue status, and direct SOS support.',
      ctaLabel: 'Open current shift',
      landmarkAriaLabel: 'Worker Active Shift Workspace',
    },
    te: {
      title: 'నా ప్రస్తుత షిఫ్ట్',
      summary: 'గేట్ సూచనలు, ఆఫ్‌లైన్ సింక్ స్థితి మరియు అత్యవసర ఎస్‌ఓఎస్ సహాయం.',
      ctaLabel: 'ప్రస్తుత షిఫ్ట్ చూడండి',
      landmarkAriaLabel: 'కార్మిక ప్రస్తుత షిఫ్ట్ విభాగం',
    },
    hi: {
      title: 'मेरी वर्तमान शिफ्ट',
      summary: 'रिपोर्टिंग गेट निर्देश, ऑफ़लाइन सिंक स्थिति और त्वरित एसओएस सहायता।',
      ctaLabel: 'वर्तमान शिफ्ट खोलें',
      landmarkAriaLabel: 'श्रमिक वर्तमान शिफ्ट कार्यक्षेत्र',
    },
    ta: {
      title: 'என் தற்போதைய ஷிப்ட்',
      summary: 'நுழைவாயில் வழிகாட்டி, ஆஃப்லைன் ஒத்திசைவு நிலை மற்றும் அவசர உதவி.',
      ctaLabel: 'தற்போதைய ஷிப்டைத் திறக்கவும்',
      landmarkAriaLabel: 'பணியாளர் தற்போதைய ஷிப்ட் பகுதி',
    },
    kn: {
      title: 'ನನ್ನ ಪ್ರಸ್ತುತ ಶಿಫ್ಟ್',
      summary: 'ಪ್ರವೇಶ ದ್ವಾರದ ಸೂಚನೆಗಳು, ಆಫ್‌ಲೈನ್ ಸಿಂಕ್ ಸ್ಥಿತಿ ಮತ್ತು ತುರ್ತು ಎಸ್‌ಒಎಸ್ ನೆರವು.',
      ctaLabel: 'ಪ್ರಸ್ತುತ ಶಿಫ್ಟ್ ತೆರೆಯಿರಿ',
      landmarkAriaLabel: 'ಕಾರ್ಮಿಕ ಪ್ರಸ್ತುತ ಶಿಫ್ಟ್ ವಿಭಾಗ',
    },
  },
  'worker.scan.gate': {
    en: {
      title: 'Single-Use Gate QR Scanner',
      summary: 'Scan 15-minute venue gate QR codes with automatic offline retry queuing.',
      ctaLabel: 'Scan gate QR',
      landmarkAriaLabel: 'Worker Gate QR Scanner Panel',
    },
    te: {
      title: 'సింగిల్-యూజ్ గేట్ క్యూఆర్ స్కానర్',
      summary: 'ఆఫ్‌లైన్ రీట్రై మద్దతుతో 15 నిమిషాల వేదిక క్యూఆర్ కోడ్‌ను స్కాన్ చేయండి.',
      ctaLabel: 'క్యూఆర్ స్కాన్ చేయండి',
      landmarkAriaLabel: 'కార్మిక గేట్ క్యూఆర్ స్కానర్ విభాగం',
    },
    hi: {
      title: 'एकल-उपयोग गेट क्यूआर स्कैनर',
      summary: 'ऑफ़लाइन पुनः प्रयास कतार के साथ 15-मिनट गेट क्यूआर कोड स्कैन करें।',
      ctaLabel: 'क्यूआर स्कैन करें',
      landmarkAriaLabel: 'श्रमिक गेट क्यूआर स्कैनर पैनल',
    },
    ta: {
      title: 'ஒருமுறைப் பயன்பாட்டு நுழைவு கியூஆர் ஸ்கேனர்',
      summary: 'ஆஃப்லைன் சேமிப்புடன் 15-நிமிட நுழைவாயில் கியூஆர் குறியீட்டை ஸ்கேன் செய்யவும்.',
      ctaLabel: 'கியூஆர் ஸ்கேன் செய்யவும்',
      landmarkAriaLabel: 'பணியாளர் கியூஆர் ஸ்கேனர் பகுதி',
    },
    kn: {
      title: 'ಏಕ-ಬಳಕೆ ಗೇಟ್ ಕ್ಯೂಆರ್ ಸ್ಕ್ಯಾನರ್',
      summary: 'ಆಫ್‌ಲೈನ್ ಮರುಪ್ರಯತ್ನ ಬೆಂಬಲದೊಂದಿಗೆ 15-ನಿಮಿಷದ ಗೇಟ್ ಕ್ಯೂಆರ್ ಸ್ಕ್ಯಾನ್ ಮಾಡಿ.',
      ctaLabel: 'ಕ್ಯೂಆರ್ ಸ್ಕ್ಯಾನ್ ಮಾಡಿ',
      landmarkAriaLabel: 'ಕಾರ್ಮಿಕ ಗೇಟ್ ಕ್ಯೂಆರ್ ಸ್ಕ್ಯಾನರ್ ವಿಭಾಗ',
    },
  },
  'worker.earnings.overview': {
    en: {
      title: 'Shift Pay Mirror (₹0 Fee)',
      summary: 'Read-only completed shift pay breakdown with ₹0 worker fee forever.',
      ctaLabel: 'View pay mirror',
      landmarkAriaLabel: 'Worker Earnings Pay Mirror',
    },
    te: {
      title: 'షిఫ్ట్ వేతన వివరాలు (₹0 ఫీజు)',
      summary: 'ఎల్లప్పుడూ ₹0 కార్మిక ఫీజుతో పూర్తయిన షిఫ్ట్ చెల్లింపుల వివరణ.',
      ctaLabel: 'వేతన వివరాలు చూడండి',
      landmarkAriaLabel: 'కార్మిక వేతన వివరాల విభాగం',
    },
    hi: {
      title: 'शिफ्ट वेतन विवरण (₹0 शुल्क)',
      summary: 'हमेशा ₹0 श्रमिक शुल्क के साथ पूर्ण हुई शिफ्ट के भुगतान का पारदर्शी विवरण।',
      ctaLabel: 'वेतन विवरण देखें',
      landmarkAriaLabel: 'श्रमिक वेतन विवरण क्षेत्र',
    },
    ta: {
      title: 'ஷிப்ட் ஊதிய விவரம் (₹0 கட்டணம்)',
      summary: 'எப்போதும் ₹0 பணியாளர் கட்டணத்துடன் முடிந்த பணிகளின் ஊதியப் பட்டியல்.',
      ctaLabel: 'ஊதியத்தைப் பார்க்கவும்',
      landmarkAriaLabel: 'பணியாளர் ஊதிய விவரப் பகுதி',
    },
    kn: {
      title: 'ಶಿಫ್ಟ್ ವೇತನ ವಿವರ (₹0 ಶುಲ್ಕ)',
      summary: 'ಶಾಶ್ವತ ₹0 ಕಾರ್ಮಿಕ ಶುಲ್ಕದೊಂದಿಗೆ ಪೂರ್ಣಗೊಂಡ ಶಿಫ್ಟ್ ವೇತನದ ಪಾರದರ್ಶಕ ವಿವರ.',
      ctaLabel: 'ವೇತನ ವಿವರ ನೋಡಿ',
      landmarkAriaLabel: 'ಕಾರ್ಮಿಕ ವೇತನ ವಿವರ ವಿಭಾಗ',
    },
  },
  'worker.appeals.submit': {
    en: {
      title: 'Zero-Fee Fairness Appeals',
      summary: 'Submit attendance or rating review appeals freely without any deductions.',
      ctaLabel: 'Raise fairness appeal',
      landmarkAriaLabel: 'Worker Fairness Appeals Form',
    },
    te: {
      title: 'ఉచిత న్యాయమైన అప్పీళ్లు',
      summary: 'ఎలాంటి కోతలు లేకుండా హాజరు లేదా రేటింగ్ సమీక్ష అప్పీల్‌ను దాఖలు చేయండి.',
      ctaLabel: 'అప్పీల్ దాఖలు చేయండి',
      landmarkAriaLabel: 'కార్మిక న్యాయ అప్పీళ్ల విభాగం',
    },
    hi: {
      title: 'निःशुल्क निष्पक्ष अपील',
      summary: 'बिना किसी कटौती के उपस्थिति या रेटिंग समीक्षा के लिए स्वतंत्र रूप से अपील दर्ज करें।',
      ctaLabel: 'अपील दर्ज करें',
      landmarkAriaLabel: 'श्रमिक निष्पक्ष अपील फ़ॉर्म',
    },
    ta: {
      title: 'கட்டணமில்லா நியாய மேல்முறையீடு',
      summary: 'எந்தப் பிடித்தமும் இன்றி வருகை அல்லது மதிப்பீடு குறித்த மேல்முறையீட்டைச் சமர்ப்பிக்கவும்.',
      ctaLabel: 'மேல்முறையீடு செய்யவும்',
      landmarkAriaLabel: 'பணியாளர் நியாய மேல்முறையீட்டுப் பகுதி',
    },
    kn: {
      title: 'ಶುಲ್ಕ-ರಹಿತ ನ್ಯಾಯಯುತ ಮೇಲ್ಮನವಿ',
      summary: 'ಯಾವುದೇ ಕಡಿತವಿಲ್ಲದೆ ಹಾಜರಾತಿ ಅಥವಾ ರೇಟಿಂಗ್ ಪರಿಶೀಲನೆಗೆ ಮೇಲ್ಮನವಿ ಸಲ್ಲಿಸಿ.',
      ctaLabel: 'ಮೇಲ್ಮನವಿ ಸಲ್ಲಿಸಿ',
      landmarkAriaLabel: 'ಕಾರ್ಮಿಕ ನ್ಯಾಯಯುತ ಮೇಲ್ಮನವಿ ವಿಭಾಗ',
    },
  },

  // ── 10 PUBLIC DESTINATIONS ──
  'public.overview.home': {
    en: {
      title: 'AtithiOps Pan-India Hospitality Operations',
      summary: 'Verified banquet shifts, single-use gate QR checks, and zero-fee worker dignity across India.',
      ctaLabel: 'Explore platform',
      landmarkAriaLabel: 'Public Platform Overview Home',
    },
    te: {
      title: 'అతిథిఆప్స్ పాన్-ఇండియా హాస్పిటాలిటీ ఆపరేషన్స్',
      summary: 'భారతదేశవ్యాప్తంగా ధృవీకరించబడిన బాంక్వెట్ షిఫ్ట్‌లు మరియు సింగిల్-యూజ్ గేట్ క్యూఆర్ హాజరు.',
      ctaLabel: 'వేదికను చూడండి',
      landmarkAriaLabel: 'పబ్లిక్ ప్లాట్‌ఫారమ్ హోమ్ విభాగం',
    },
    hi: {
      title: 'अतिथिऑप्स अखिल भारतीय हॉस्पिटैलिटी संचालन',
      summary: 'पूरे भारत में सत्यापित बैंक्वेट शिफ्ट, एकल-उपयोग गेट क्यूआर उपस्थिति और शून्य श्रमिक शुल्क।',
      ctaLabel: 'प्लेटफ़ॉर्म देखें',
      landmarkAriaLabel: 'सार्वजनिक प्लेटफ़ॉर्म मुख्य पृष्ठ',
    },
    ta: {
      title: 'அதிதிஆப்ஸ் அகில இந்திய விருந்தோம்பல் தளம்',
      summary: 'இந்தியா முழுவதும் சரிபார்க்கப்பட்ட விருந்துப் பணிகள் மற்றும் ஒருமுறை கியூஆர் வருகை.',
      ctaLabel: 'தளத்தை ஆராயுங்கள்',
      landmarkAriaLabel: 'பொதுத் தள முகப்புப் பகுதி',
    },
    kn: {
      title: 'ಅತಿಥಿಆಪ್ಸ್ ಅಖಿಲ ಭಾರತ ಆತಿಥ್ಯ ಕಾರ್ಯಾಚರಣೆ',
      summary: 'ಭಾರತದಾದ್ಯಂತ ದೃಢೀಕೃತ ಬ್ಯಾಂಕ್ವೆಟ್ ಶಿಫ್ಟ್‌ಗಳು ಮತ್ತು ಏಕ-ಬಳಕೆ ಗೇಟ್ ಕ್ಯೂಆರ್ ಹಾಜರಾತಿ.',
      ctaLabel: 'ವೇದಿಕೆಯನ್ನು ನೋಡಿ',
      landmarkAriaLabel: 'ಸಾರ್ವಜನಿಕ ವೇದಿಕೆ ಮುಖಪುಟ ವಿಭಾಗ',
    },
  },
  'public.overview.how-it-works': {
    en: {
      title: 'How Verified Shifts Work',
      summary: 'From hotel request and agency dispatch to gate QR check-in and audited GST close.',
      ctaLabel: 'See workflow steps',
      landmarkAriaLabel: 'Public How Platform Works Section',
    },
    te: {
      title: 'ధృవీకరించబడిన షిఫ్ట్‌ల విధానం',
      summary: 'హోటల్ బుకింగ్ నుండి గేట్ క్యూఆర్ చెక్-ఇన్ మరియు ఆడిట్ చేసిన జీఎస్టీ క్లోజ్ వరకు.',
      ctaLabel: 'విధానం చూడండి',
      landmarkAriaLabel: 'పబ్లిక్ పనితీరు వివరణ విభాగం',
    },
    hi: {
      title: 'सत्यापित शिफ्ट कैसे काम करती है',
      summary: 'होटल बुकिंग और एजेंसी डिस्पैच से गेट क्यूआर चेक-इन और ऑडिट जीएसटी समापन तक।',
      ctaLabel: 'प्रक्रिया देखें',
      landmarkAriaLabel: 'सार्वजनिक कार्यप्रणाली अनुभाग',
    },
    ta: {
      title: 'சரிபார்க்கப்பட்ட பணிகள் இயங்கும் விதம்',
      summary: 'ஹோட்டல் கோரிக்கை முதல் நுழைவாயில் கியூஆர் பதிவு மற்றும் ஜிஎஸ்டி கணக்கு முடிவு வரை.',
      ctaLabel: 'செயல்முறையைப் பார்க்கவும்',
      landmarkAriaLabel: 'பொதுச் செயல்முறை விளக்கப் பகுதி',
    },
    kn: {
      title: 'ದೃಢೀಕೃತ ಶಿಫ್ಟ್‌ಗಳು ಹೇಗೆ ಕಾರ್ಯನಿರ್ವಹಿಸುತ್ತವೆ',
      summary: 'ಹೋಟೆಲ್ ವಿನಂತಿಯಿಂದ ಗೇಟ್ ಕ್ಯೂಆರ್ ಹಾಜರಾತಿ ಮತ್ತು ಲೆಕ್ಕಪರಿಶೋಧಿತ ಜಿಎಸ್‌ಟಿ ಮುಕ್ತಾಯದವರೆಗೆ.',
      ctaLabel: 'ಕಾರ್ಯವಿಧಾನ ನೋಡಿ',
      landmarkAriaLabel: 'ಸಾರ್ವಜನಿಕ ಕಾರ್ಯವಿಧಾನ ವಿಭಾಗ',
    },
  },
  'public.overview.cities': {
    en: {
      title: 'Pan-India Operating Hubs',
      summary: 'Supporting metropolitan hotel corridors nationwide with localized EN/TE/HI/TA/KN support.',
      ctaLabel: 'View operating hubs',
      landmarkAriaLabel: 'Public Pan-India Operating Cities',
    },
    te: {
      title: 'పాన్-ఇండియా నిర్వహణ నగరాలు',
      summary: 'దేశవ్యాప్తంగా ప్రధాన మెట్రోపాలిటన్ హోటల్ కేంద్రాలకు బహుభాషా మద్దతుతో సేవలు.',
      ctaLabel: 'నగరాలను చూడండి',
      landmarkAriaLabel: 'పబ్లిక్ నగరాల విస్తరణ విభాగం',
    },
    hi: {
      title: 'अखिल भारतीय संचालन केंद्र',
      summary: 'बहुभाषी सहायता के साथ देश भर के प्रमुख महानगर हॉस्पिटैलिटी केंद्रों में सेवाएं।',
      ctaLabel: 'संचालन केंद्र देखें',
      landmarkAriaLabel: 'सार्वजनिक संचालन शहर अनुभाग',
    },
    ta: {
      title: 'அகில இந்திய செயல்பாட்டு மையங்கள்',
      summary: 'பன்மொழி ஆதரவுடன் நாடு முழுவதும் உள்ள முக்கிய பெருநகர ஹோட்டல் மையங்களில் சேவை.',
      ctaLabel: 'மையங்களைப் பார்க்கவும்',
      landmarkAriaLabel: 'பொது செயல்பாட்டு நகரங்கள் பகுதி',
    },
    kn: {
      title: 'ಅಖಿಲ ಭಾರತ ಕಾರ್ಯಾಚರಣೆ ಕೇಂದ್ರಗಳು',
      summary: 'ಬಹುಭಾಷಾ ಬೆಂಬಲದೊಂದಿಗೆ ದೇಶದಾದ್ಯಂತ ಪ್ರಮುಖ ಮಹಾನಗರ ಆತಿಥ್ಯ ಕೇಂದ್ರಗಳಲ್ಲಿ ಸೇವೆ.',
      ctaLabel: 'ಕೇಂದ್ರಗಳನ್ನು ನೋಡಿ',
      landmarkAriaLabel: 'ಸಾರ್ವಜನಿಕ ನಗರ ಕೇಂದ್ರಗಳ ವಿಭಾಗ',
    },
  },
  'public.overview.zero-fee': {
    en: {
      title: '₹0 Worker Fee Pledge',
      summary: 'Permanent contractual protection ensuring workers never pay software or dispatch fees.',
      ctaLabel: 'Read worker pledge',
      landmarkAriaLabel: 'Public Zero Worker Fee Pledge',
    },
    te: {
      title: '₹0 కార్మిక ఫీజు ప్రతిజ్ఞ',
      summary: 'కార్మికుల నుండి ఎప్పటికీ సాఫ్ట్‌వేర్ లేదా డిస్పాచ్ ఫీజు వసూలు చేయని శాశ్వత రక్షణ.',
      ctaLabel: 'ప్రతిజ్ఞ చదవండి',
      landmarkAriaLabel: 'పబ్లిక్ సున్నా ఫీజు ప్రతిజ్ఞ విభాగం',
    },
    hi: {
      title: '₹0 श्रमिक शुल्क प्रतिज्ञा',
      summary: 'स्थायी नियम जो सुनिश्चित करता है कि श्रमिकों से कभी कोई प्लेटफ़ॉर्म या डिस्पैच शुल्क न लिया जाए।',
      ctaLabel: 'प्रतिज्ञा पढ़ें',
      landmarkAriaLabel: 'सार्वजनिक शून्य श्रमिक शुल्क प्रतिज्ञा',
    },
    ta: {
      title: '₹0 பணியாளர் கட்டண உறுதிமொழி',
      summary: 'பணியாளர்களிடம் எந்த மென்பொருள் அல்லது பணி ஒதுக்கீட்டுக் கட்டணமும் வசூலிக்கப்படாத நிரந்தரப் பாதுகாப்பு.',
      ctaLabel: 'உறுதிமொழியைப் படிக்கவும்',
      landmarkAriaLabel: 'பொது ₹0 கட்டண உறுதிமொழிப் பகுதி',
    },
    kn: {
      title: '₹0 ಕಾರ್ಮಿಕ ಶುಲ್ಕ ಪ್ರತಿಜ್ಞೆ',
      summary: 'ಕಾರ್ಮಿಕರಿಂದ ಯಾವುದೇ ಸಾಫ್ಟ್‌ವೇರ್ ಅಥವಾ ನಿಯೋಜನೆ ಶುಲ್ಕ ಪಡೆಯದ ಶಾಶ್ವತ ಬದ್ಧತೆ.',
      ctaLabel: 'ಪ್ರತಿಜ್ಞೆಯನ್ನು ಓದಿ',
      landmarkAriaLabel: 'ಸಾರ್ವಜನಿಕ ಶೂನ್ಯ ಶುಲ್ಕ ಪ್ರತಿಜ್ಞಾ ವಿಭಾಗ',
    },
  },
  'public.hotels.overview': {
    en: {
      title: 'For Hotels & Banquet Venues',
      summary: 'Eliminate paper muster disputes with verified gate attendance and clean GST billing.',
      ctaLabel: 'Explore hotel suite',
      landmarkAriaLabel: 'Public For Hotels Overview',
    },
    te: {
      title: 'హోటళ్లు మరియు బాంక్వెట్ వేదికల కోసం',
      summary: 'ధృవీకరించిన గేట్ హాజరు మరియు ఖచ్చితమైన జీఎస్టీ బిల్లింగ్‌తో మస్టర్ వివాదాలను నివారించండి.',
      ctaLabel: 'హోటల్ సేవలు చూడండి',
      landmarkAriaLabel: 'పబ్లిక్ హోటల్ పరిష్కారాల విభాగం',
    },
    hi: {
      title: 'होटल और बैंक्वेट स्थलों के लिए',
      summary: 'सत्यापित गेट उपस्थिति और पारदर्शी जीएसटी बिलिंग के साथ कागज़ी मस्टर विवाद समाप्त करें।',
      ctaLabel: 'होटल समाधान देखें',
      landmarkAriaLabel: 'सार्वजनिक होटल समाधान क्षेत्र',
    },
    ta: {
      title: 'ஹோட்டல்கள் மற்றும் விருந்து அரங்குகளுக்காக',
      summary: 'சரிபார்க்கப்பட்ட நுழைவாயில் வருகை மற்றும் தெளிவான ஜிஎஸ்டி கணக்குடன் காகிதப் பதிவேடு சிக்கல்களை நீக்குங்கள்.',
      ctaLabel: 'ஹோட்டல் தீர்வுகளைப் பார்க்கவும்',
      landmarkAriaLabel: 'பொது ஹோட்டல் தீர்வுகள் பகுதி',
    },
    kn: {
      title: 'ಹೋಟೆಲ್‌ಗಳು ಮತ್ತು ಬ್ಯಾಂಕ್ವೆಟ್ ಸಭಾಂಗಣಗಳಿಗಾಗಿ',
      summary: 'ದೃಢೀಕೃತ ಗೇಟ್ ಹಾಜರಾತಿ ಮತ್ತು ನಿಖರ ಜಿಎಸ್‌ಟಿ ಬಿಲ್ಲಿಂಗ್‌ನೊಂದಿಗೆ ಕಾಗದದ ಗೊಂದಲ ನಿವಾರಿಸಿ.',
      ctaLabel: 'ಹೋಟೆಲ್ ಸೌಲಭ್ಯ ನೋಡಿ',
      landmarkAriaLabel: 'ಸಾರ್ವಜನಿಕ ಹೋಟೆಲ್ ಪರಿಹಾರ ವಿಭಾಗ',
    },
  },
  'public.agencies.overview': {
    en: {
      title: 'For Staffing Agencies',
      summary: 'Fill hospitality shifts cleanly with fast roster onboarding, swaps, and clear payouts.',
      ctaLabel: 'Explore agency tools',
      landmarkAriaLabel: 'Public For Agencies Overview',
    },
    te: {
      title: 'స్టాఫింగ్ ఏజెన్సీల కోసం',
      summary: 'వేగవంతమైన రోస్టర్ ఆన్‌బోర్డింగ్ మరియు స్పష్టమైన సెటిల్‌మెంట్లతో హోటల్ షిఫ్ట్‌లను భర్తీ చేయండి.',
      ctaLabel: 'ఏజెన్సీ సాధనాలు చూడండి',
      landmarkAriaLabel: 'పబ్లిక్ ఏజెన్సీ పరిష్కారాల విభాగం',
    },
    hi: {
      title: 'स्टाफिंग एजेंसियों के लिए',
      summary: 'त्वरित रोस्टर ऑनबोर्डिंग, सुरक्षित बदलाव और स्पष्ट भुगतान के साथ शिफ्ट पूरी करें।',
      ctaLabel: 'एजेंसी उपकरण देखें',
      landmarkAriaLabel: 'सार्वजनिक एजेंसी समाधान क्षेत्र',
    },
    ta: {
      title: 'பணியாளர் நிறுவனங்களுக்காக',
      summary: 'விரைவான பட்டியல் சேர்க்கை மற்றும் தெளிவான கட்டணத் தீர்வுகளுடன் பணிகளை நிரப்புங்கள்.',
      ctaLabel: 'ஏஜென்சி கருவிகளைப் பார்க்கவும்',
      landmarkAriaLabel: 'பொது ஏஜென்சி தீர்வுகள் பகுதி',
    },
    kn: {
      title: 'ಸಿಬ್ಬಂದಿ ಪೂರೈಕೆ ಏಜೆನ್ಸಿಗಳಿಗಾಗಿ',
      summary: 'ತ್ವರಿತ ಪಟ್ಟಿ ಸೇರ್ಪಡೆ, ಬದಲಾವಣೆ ಮತ್ತು ಪಾರದರ್ಶಕ ಪಾವತಿಗಳೊಂದಿಗೆ ಶಿಫ್ಟ್ ಪೂರೈಸಿ.',
      ctaLabel: 'ಏಜೆನ್ಸಿ ಸಾಧನ ನೋಡಿ',
      landmarkAriaLabel: 'ಸಾರ್ವಜನಿಕ ಏಜೆನ್ಸಿ ಪರಿಹಾರ ವಿಭಾಗ',
    },
  },
  'public.workers.overview': {
    en: {
      title: 'For Hospitality Crew',
      summary: 'Clear shift instructions, safe-work reporting, and zero-fee fairness appeals.',
      ctaLabel: 'Explore worker charter',
      landmarkAriaLabel: 'Public For Hospitality Crew Overview',
    },
    te: {
      title: 'హాస్పిటాలిటీ సిబ్బంది కోసం',
      summary: 'స్పష్టమైన షిఫ్ట్ వివరాలు, భద్రతా నివేదికలు మరియు ₹0 ఫీజు న్యాయ అప్పీళ్లు.',
      ctaLabel: 'కార్మిక హక్కులు చూడండి',
      landmarkAriaLabel: 'పబ్లిక్ కార్మిక సంక్షేమ విభాగం',
    },
    hi: {
      title: 'हॉस्पिटैलिटी क्रू के लिए',
      summary: 'स्पष्ट शिफ्ट विवरण, सुरक्षित कार्य सुरक्षा और शून्य-शुल्क निष्पक्ष अपील सुविधा।',
      ctaLabel: 'श्रमिक अधिकार देखें',
      landmarkAriaLabel: 'सार्वजनिक श्रमिक कल्याण अनुभाग',
    },
    ta: {
      title: 'விருந்தோம்பல் பணியாளர்களுக்காக',
      summary: 'தெளிவான பணி வழிகாட்டுதல், பாதுகாப்பான பணிச்சூழல் மற்றும் கட்டணமில்லா மேல்முறையீடு.',
      ctaLabel: 'பணியாளர் உரிமைகளைப் பார்க்கவும்',
      landmarkAriaLabel: 'பொது பணியாளர் நலன் பகுதி',
    },
    kn: {
      title: 'ಆತಿಥ್ಯ ಸಿಬ್ಬಂದಿಗಾಗಿ',
      summary: 'ಸ್ಪಷ್ಟ ಶಿಫ್ಟ್ ಮಾರ್ಗದರ್ಶಿ, ಸುರಕ್ಷಿತ ಕೆಲಸದ ವರದಿ ಮತ್ತು ಶುಲ್ಕ-ರಹಿತ ನ್ಯಾಯಯುತ ಮೇಲ್ಮನವಿ.',
      ctaLabel: 'ಕಾರ್ಮಿಕ ಹಕ್ಕುಗಳನ್ನು ನೋಡಿ',
      landmarkAriaLabel: 'ಸಾರ್ವಜನಿಕ ಕಾರ್ಮಿಕ ಕಲ್ಯಾಣ ವಿಭಾಗ',
    },
  },
  'public.security.dpdp': {
    en: {
      title: 'DPDP Privacy & Security Charter',
      summary: 'Masked public identifiers, purpose-bound consent logs, and strict tenant isolation.',
      ctaLabel: 'Review privacy notice',
      landmarkAriaLabel: 'Public DPDP Privacy Charter',
    },
    te: {
      title: 'డీపీడీపీ గోప్యత మరియు భద్రతా నియమావళి',
      summary: 'మాస్క్ చేసిన గుర్తింపులు, సమ్మతి రికార్డులు మరియు కఠినమైన డేటా రక్షణ.',
      ctaLabel: 'గోప్యతా నియమాలు చూడండి',
      landmarkAriaLabel: 'పబ్లిక్ డీపీడీపీ గోప్యతా విభాగం',
    },
    hi: {
      title: 'डीपीडीपी गोपनीयता और सुरक्षा चार्टर',
      summary: 'मास्क किए गए पहचानकर्ता, सहमति अभिलेख और सख्त टैनेंट डेटा पृथक्करण।',
      ctaLabel: 'गोपनीयता सूचना देखें',
      landmarkAriaLabel: 'सार्वजनिक डीपीडीपी गोपनीयता क्षेत्र',
    },
    ta: {
      title: 'டிபிடிபி தனியுரிமை மற்றும் பாதுகாப்பு சாசனம்',
      summary: 'மறைக்கப்பட்ட அடையாளங்கள், ஒப்புதல் பதிவுகள் மற்றும் கடுமையான தரவுப் பாதுகாப்பு.',
      ctaLabel: 'தனியுரிமை அறிக்கையைப் பார்க்கவும்',
      landmarkAriaLabel: 'பொது டிபிடிபி தனியுரிமைப் பகுதி',
    },
    kn: {
      title: 'ಡಿಪಿಡಿಪಿ ಗೌಪ್ಯತೆ ಮತ್ತು ಭದ್ರತಾ ನಿಯಮಾವಳಿ',
      summary: 'ಮರೆಮಾಡಿದ ಗುರುತುಗಳು, ಒಪ್ಪಿಗೆ ದಾಖಲೆಗಳು ಮತ್ತು ಕಟ್ಟುನಿಟ್ಟಿನ ದತ್ತಾಂಶ ಪ್ರತ್ಯೇಕತೆ.',
      ctaLabel: 'ಗೌಪ್ಯತಾ ಸೂಚನೆ ನೋಡಿ',
      landmarkAriaLabel: 'ಸಾರ್ವಜನಿಕ ಡಿಪಿಡಿಪಿ ಗೌಪ್ಯತಾ ವಿಭಾಗ',
    },
  },
  'public.pricing.overview': {
    en: {
      title: 'Transparent Commercial Model',
      summary: 'B2B hospitality pricing calculated in exact integer paise with zero worker charges.',
      ctaLabel: 'View fee model',
      landmarkAriaLabel: 'Public Transparent Pricing Overview',
    },
    te: {
      title: 'పారదర్శక వాణిజ్య నమూనా',
      summary: 'కార్మికులకు ఎటువంటి ఛార్జీ లేకుండా ఖచ్చితమైన బీ2బీ హాస్పిటాలిటీ ధరల విధానం.',
      ctaLabel: 'ధరల విధానం చూడండి',
      landmarkAriaLabel: 'పబ్లిక్ ధరల పారదర్శకత విభాగం',
    },
    hi: {
      title: 'पारदर्शी व्यावसायिक मॉडल',
      summary: 'शून्य श्रमिक शुल्क के साथ सटीक पूर्णांक पैसे गणना पर आधारित बी2बी मूल्य निर्धारण।',
      ctaLabel: 'शुल्क मॉडल देखें',
      landmarkAriaLabel: 'सार्वजनिक मूल्य निर्धारण अनुभाग',
    },
    ta: {
      title: 'வெளிப்படையான வணிகக் கட்டண முறை',
      summary: 'பணியாளர்களுக்குக் கட்டணமின்றித் துல்லியமான பி2பி விருந்தோம்பல் விலை நிர்ணயம்.',
      ctaLabel: 'கட்டண முறையைப் பார்க்கவும்',
      landmarkAriaLabel: 'பொது விலை வெளிப்படைத்தன்மைப் பகுதி',
    },
    kn: {
      title: 'ಪಾರದರ್ಶಕ ವಾಣಿಜ್ಯ ಮಾದರಿ',
      summary: 'ಕಾರ್ಮಿಕರಿಗೆ ಯಾವುದೇ ಶುಲ್ಕವಿಲ್ಲದೆ ನಿಖರ ಬಿ2ಬಿ ಆತಿಥ್ಯ ದರ ವಿನ್ಯಾಸ.',
      ctaLabel: 'ಶುಲ್ಕ ಮಾದರಿ ನೋಡಿ',
      landmarkAriaLabel: 'ಸಾರ್ವಜನಿಕ ದರ ಪಾರದರ್ಶಕ ವಿಭಾಗ',
    },
  },
  'public.access.sign-in': {
    en: {
      title: 'Partner & Crew Sign In',
      summary: 'Dedicated role-scoped sign-in for Hotels, Agencies, and Hospitality Workers.',
      ctaLabel: 'Sign in to workspace',
      landmarkAriaLabel: 'Public Role-Scoped Sign In Portal',
    },
    te: {
      title: 'భాగస్వామి మరియు సిబ్బంది సైన్-ఇన్',
      summary: 'హోటళ్లు, ఏజెన్సీలు మరియు కార్మికుల కోసం పాత్ర-ఆధారిత సురక్షిత ప్రవేశం.',
      ctaLabel: 'సైన్ ఇన్ చేయండి',
      landmarkAriaLabel: 'పబ్లిక్ సురక్షిత సైన్-ఇన్ విభాగం',
    },
    hi: {
      title: 'पार्टनर और क्रू साइन इन',
      summary: 'होटल, एजेंसी और हॉस्पिटैलिटी श्रमिकों के लिए सुरक्षित भूमिका-आधारित लॉगिन।',
      ctaLabel: 'कार्यक्षेत्र में साइन इन करें',
      landmarkAriaLabel: 'सार्वजनिक सुरक्षित साइन इन पोर्टल',
    },
    ta: {
      title: 'கூட்டாளர் மற்றும் பணியாளர் உள்நுழைவு',
      summary: 'ஹோட்டல்கள், ஏஜென்சிகள் மற்றும் பணியாளர்களுக்கான பாதுகாப்பான பங்கு-அடிப்படையிலான உள்நுழைவு.',
      ctaLabel: 'உள்நுழையவும்',
      landmarkAriaLabel: 'பொதுப் பாதுகாப்பான உள்நுழைவுப் பகுதி',
    },
    kn: {
      title: 'ಪಾಲುದಾರ ಮತ್ತು ಸಿಬ್ಬಂದಿ ಸೈನ್ ಇನ್',
      summary: 'ಹೋಟೆಲ್‌ಗಳು, ಏಜೆನ್ಸಿಗಳು ಮತ್ತು ಸಿಬ್ಬಂದಿಗಾಗಿ ಸುರಕ್ಷಿತ ಪಾತ್ರ-ಆಧಾರಿತ ಪ್ರವೇಶ.',
      ctaLabel: 'ಕಾರ್ಯಸ್ಥಳಕ್ಕೆ ಸೈನ್ ಇನ್ ಮಾಡಿ',
      landmarkAriaLabel: 'ಸಾರ್ವಜನಿಕ ಸುರಕ್ಷಿತ ಸೈನ್ ಇನ್ ವಿಭಾಗ',
    },
  },
};

function buildFrozenDictionary(): PanIndiaDestinationDictionary {
  const result = {} as Record<Gm25Locale, Record<PanIndiaDestinationId, Readonly<LocalizedDestinationCopy>>>;
  for (const locale of SUPPORTED_GM25_LOCALES) {
    const localeEntries = {} as Record<PanIndiaDestinationId, Readonly<LocalizedDestinationCopy>>;
    for (const destId of ALL_PAN_INDIA_DESTINATION_IDS) {
      localeEntries[destId] = Object.freeze({ ...RAW_ENTRIES[destId][locale] });
    }
    result[locale] = Object.freeze(localeEntries);
  }
  return Object.freeze(result);
}

export const GM25_PAN_INDIA_L10N_DICTIONARY: PanIndiaDestinationDictionary = buildFrozenDictionary();

export function getLocalizedDestinationCopy(
  locale: Gm25Locale,
  destinationId: PanIndiaDestinationId
): Readonly<LocalizedDestinationCopy> {
  return GM25_PAN_INDIA_L10N_DICTIONARY[locale][destinationId];
}

export interface L10nParityReport {
  readonly ok: boolean;
  readonly gm25Count: number;
  readonly publicCount: number;
  readonly localesChecked: readonly Gm25Locale[];
  readonly errors: readonly string[];
}

const SINGLE_CITY_LOCK_REGEX =
  /\b(?:only in hyderabad|hyderabad only|bengaluru only|chennai only|mumbai only|delhi only)\b/i;
const FLOAT_RUPEE_REGEX = /(?:₹|Rs\.?|INR)\s*\d+\.\d+/i;
const RAW_PII_REGEX =
  /(?:\+91[-\s]?)?[6-9]\d{9}\b|\b\d{4}[-\s]?\d{4}[-\s]?\d{4}\b|\b[A-Z]{5}\d{4}[A-Z]\b|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;

/**
 * Validates complete 5-locale key parity, non-empty strings, unique landmark labels,
 * pan-India neutrality, zero rupee floats, and zero raw PII.
 */
export function validateGm25L10nParity(
  dict: PanIndiaDestinationDictionary = GM25_PAN_INDIA_L10N_DICTIONARY
): L10nParityReport {
  const errors: string[] = [];

  for (const locale of SUPPORTED_GM25_LOCALES) {
    const localeBucket = dict[locale];
    if (!localeBucket) {
      errors.push(`Missing locale bucket: ${locale}`);
      continue;
    }

    const seenLandmarks = new Set<string>();
    for (const destId of ALL_PAN_INDIA_DESTINATION_IDS) {
      const entry = localeBucket[destId];
      if (!entry) {
        errors.push(`Missing destination key "${destId}" in locale "${locale}"`);
        continue;
      }
      for (const field of ['title', 'summary', 'ctaLabel', 'landmarkAriaLabel'] as const) {
        const val = entry[field];
        if (typeof val !== 'string' || val.trim().length === 0) {
          errors.push(`Empty ${field} for "${destId}" in locale "${locale}"`);
          continue;
        }
        if (SINGLE_CITY_LOCK_REGEX.test(val)) {
          errors.push(`Single-city lock phrase detected in ${locale}.${destId}.${field}`);
        }
        if (FLOAT_RUPEE_REGEX.test(val)) {
          errors.push(`Hardcoded float rupee literal detected in ${locale}.${destId}.${field}`);
        }
        if (RAW_PII_REGEX.test(val)) {
          errors.push(`Raw PII pattern detected in ${locale}.${destId}.${field}`);
        }
      }

      const normLandmark = entry.landmarkAriaLabel.trim().toLowerCase();
      if (seenLandmarks.has(normLandmark)) {
        errors.push(`Duplicate landmarkAriaLabel "${entry.landmarkAriaLabel}" in locale "${locale}"`);
      }
      seenLandmarks.add(normLandmark);
    }

    const shared = GM25_SHARED_ACTION_KEYS[locale];
    for (const k of Object.keys(shared) as Gm25SharedActionKey[]) {
      const val = shared[k];
      if (typeof val !== 'string' || val.trim().length === 0) {
        errors.push(`Empty shared key "${k}" in locale "${locale}"`);
      } else if (FLOAT_RUPEE_REGEX.test(val) || RAW_PII_REGEX.test(val)) {
        errors.push(`Invalid rupee float or PII in shared key ${locale}.${k}`);
      }
    }
  }

  return Object.freeze({
    ok: errors.length === 0,
    gm25Count: GM25_DESTINATION_IDS.length,
    publicCount: PUBLIC_DESTINATION_IDS.length,
    localesChecked: SUPPORTED_GM25_LOCALES,
    errors: Object.freeze(errors),
  });
}
