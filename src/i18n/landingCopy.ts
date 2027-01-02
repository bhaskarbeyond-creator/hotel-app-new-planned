/**
 * AtithiOps — Lazy-loaded Public Landing Copy (five locale UI; TA/KN pending native QA).
 *
 * Imported ONLY by the lazy `src/views/LandingPage.tsx` chunk so eager `index`
 * bundle bytes are unaffected.
 */
import type { UiLocale } from './index';

export const LANDING_COPY_EN = {
  'landing.heroKicker': 'Indian Banquet & Event Staffing Trust OS',
  'landing.heroHeadline': 'Run every banquet shift with verified crew and clean GST close.',
  'landing.heroBodyPrefix':
    'Coordinate hotel managers, staffing agencies, and hospitality crew from gate QR check-in to reconciled invoices — built for low-signal banquet basements with ',
  'landing.honestyStrip':
    '₹0 worker fee forever · No worker wallet · Direct bank DBT (planned — not yet live for real settlement)',
  'landing.openSignInBtn': 'Open Sign-In',
  'landing.exploreRolesBtn': 'Explore Roles',
  'landing.rolePathsAria': 'Role-specific sign-in paths',
  'landing.standardKicker': 'Operating Standard',
  'landing.standardTitle': 'Hospitality Intelligence',
  'landing.pillarWorkerFeeLabel': 'Worker fee deduction',
  'landing.pillarWorkerFeeValue': '₹0 forever',
  'landing.pillarWorkerWalletLabel': 'Worker wallet',
  'landing.pillarWorkerWalletValue': 'None · Planned direct bank DBT (sandbox only)',
  'landing.pillarLanguagesLabel': 'Languages',
  'landing.pillarLanguagesValue': 'EN · తె · हि · த · ಕ',
  'landing.pillarTimezoneLabel': 'Timezone & currency',
  'landing.pillarTimezoneValue': 'INR · Asia/Kolkata',
  'landing.trustShieldLabel': '₹0 Worker Fee · Planned Direct Bank DBT (Not Yet Live)',
  'landing.rolesHeading': 'Dedicated workspaces for every shift role',
  'landing.rolesSubtitle':
    'Sign in with your assigned role to open only the tools and records scoped to your tenant.',
  'landing.role.buyer.kicker': 'Hotels & Caterers',
  'landing.role.buyer.title': 'Hotel / Caterer',
  'landing.role.buyer.desc':
    'Post banquet staffing needs, verify arrival headcount with offline-resilient gate QR, approve overtime cleanly, and archive GST-ready invoices.',
  'landing.role.buyer.cta': 'Sign In as Hotel / Caterer',
  'landing.role.agency.kicker': 'Staffing Partners',
  'landing.role.agency.title': 'Staffing Agency',
  'landing.role.agency.desc':
    'Confirm venue bookings, assign masked crew rosters, handle standby replacements before service starts, and track repeat property performance.',
  'landing.role.agency.cta': 'Sign In as Staffing Agency',
  'landing.role.worker.kicker': '₹0 Worker Fee Forever',
  'landing.role.worker.title': 'Hospitality Crew',
  'landing.role.worker.desc':
    'View upcoming shifts, scan gate QR even in low-signal basements, and preview planned direct-bank DBT payouts with zero wallet (sandbox only — not yet live for real settlement).',
  'landing.role.worker.cta': 'Sign In as Hospitality Crew',
  'landing.sandboxStrong': 'Interactive Sandbox',
  'landing.sandboxBackend': 'Live PostgreSQL Forced-RLS Backend',
  'landing.sandboxSuffix':
    'INR · Asia/Kolkata (synthetic pilot data only; not yet live for real settlement)',
  'landing.sandboxCta': 'Sign in to sandbox',
  'landing.footerLeft': 'AtithiOps · Banquet & Event Staffing Trust OS · INR · Asia/Kolkata',
  'landing.footerRight':
    '₹0 worker fee forever · No worker wallet · Direct bank DBT (planned — not yet live)',
} as const;

export type LandingCopyKey = keyof typeof LANDING_COPY_EN;
export type LandingCopyDictionary = Record<LandingCopyKey, string>;

const LANDING_COPY_TE: LandingCopyDictionary = {
  'landing.heroKicker': 'భారతీయ బాంక్వెట్ మరియు ఈవెంట్ స్టాఫింగ్ ట్రస్ట్ OS',
  'landing.heroHeadline':
    'ధృవీకరించిన సిబ్బంది మరియు స్వచ్ఛమైన GST క్లోజ్‌తో ప్రతి బాంక్వెట్ షిఫ్ట్‌ను నడపండి.',
  'landing.heroBodyPrefix':
    'హోటల్ మేనేజర్లు, స్టాఫింగ్ ఏజెన్సీలు మరియు హాస్పిటాలిటీ సిబ్బందిని గేట్ QR చెక్-ఇన్ నుండి సరిపోల్చిన ఇన్‌వాయిస్‌ల వరకు సమన్వయం చేయండి — తక్కువ సిగ్నల్ బాంక్వెట్ బేస్‌మెంట్ల కోసం నిర్మించబడింది మరియు ',
  'landing.honestyStrip':
    'ఎప్పటికీ ₹0 వర్కర్ ఫీజు · వర్కర్ వాలెట్ లేదు · నేరుగా బ్యాంక్ DBT (ప్రణాళిక — నిజమైన చెల్లింపులు ఇంకా ప్రారంభం కాలేదు)',
  'landing.openSignInBtn': 'సైన్-ఇన్ తెరవండి',
  'landing.exploreRolesBtn': 'పాత్రలను చూడండి',
  'landing.rolePathsAria': 'పాత్రల వారీగా సైన్-ఇన్ మార్గాలు',
  'landing.standardKicker': 'నిర్వహణ ప్రమాణం',
  'landing.standardTitle': 'హాస్పిటాలిటీ ఇంటెలిజెన్స్',
  'landing.pillarWorkerFeeLabel': 'వర్కర్ ఫీజు తగ్గింపు',
  'landing.pillarWorkerFeeValue': 'ఎప్పటికీ ₹0',
  'landing.pillarWorkerWalletLabel': 'వర్కర్ వాలెట్',
  'landing.pillarWorkerWalletValue': 'లేదు · ప్రణాళిక చేసిన నేరుగా బ్యాంక్ DBT (శాండ్‌బాక్స్ మాత్రమే)',
  'landing.pillarLanguagesLabel': 'భాషలు',
  'landing.pillarLanguagesValue': 'EN · తె · हि · த · ಕ',
  'landing.pillarTimezoneLabel': 'సమయ మండలం & కరెన్సీ',
  'landing.pillarTimezoneValue': 'INR · Asia/Kolkata',
  'landing.trustShieldLabel': '₹0 వర్కర్ ఫీజు · ప్రణాళిక నేరుగా బ్యాంక్ DBT (ఇంకా లైవ్ కాదు)',
  'landing.rolesHeading': 'ప్రతి షిఫ్ట్ పాత్రకు ప్రత్యేక వర్క్‌స్పేస్‌లు',
  'landing.rolesSubtitle':
    'మీ టెనెంట్‌కు పరిమితమైన టూల్స్ మరియు రికార్డులను మాత్రమే తెరవడానికి మీ పాత్రతో సైన్ ఇన్ చేయండి.',
  'landing.role.buyer.kicker': 'హోటళ్లు & కేటరర్లు',
  'landing.role.buyer.title': 'హోటల్ / కేటరర్',
  'landing.role.buyer.desc':
    'బాంక్వెట్ సిబ్బంది అవసరాలను పోస్ట్ చేయండి, ఆఫ్‌లైన్-సురక్షిత గేట్ QR తో హాజరు సంఖ్యను నిర్ధారించండి, ఓవర్‌టైమ్‌ను స్పష్టంగా ఆమోదించండి మరియు GST-సిద్ధమైన ఇన్‌వాయిస్‌లను నిల్వ చేయండి.',
  'landing.role.buyer.cta': 'హోటల్ / కేటరర్‌గా సైన్ ఇన్ చేయండి',
  'landing.role.agency.kicker': 'స్టాఫింగ్ భాగస్వాములు',
  'landing.role.agency.title': 'స్టాఫింగ్ ఏజెన్సీ',
  'landing.role.agency.desc':
    'వేదిక బుకింగ్‌లను నిర్ధారించండి, మాస్క్ చేసిన సిబ్బంది జాబితాను కేటాయించండి, సేవ ప్రారంభానికి ముందే స్టాండ్‌బై మార్పులను నిర్వహించండి మరియు ప్రాపర్టీ పనితీరును ట్రాక్ చేయండి.',
  'landing.role.agency.cta': 'స్టాఫింగ్ ఏజెన్సీగా సైన్ ఇన్ చేయండి',
  'landing.role.worker.kicker': 'ఎప్పటికీ ₹0 వర్కర్ ఫీజు',
  'landing.role.worker.title': 'హాస్పిటాలిటీ సిబ్బంది',
  'landing.role.worker.desc':
    'రాబోయే షిఫ్ట్‌లను చూడండి, తక్కువ సిగ్నల్ బేస్‌మెంట్లలో కూడా గేట్ QR స్కాన్ చేయండి మరియు వాలెట్ లేకుండా ప్రణాళిక చేసిన నేరుగా-బ్యాంక్ DBT చెల్లింపులను ప్రివ్యూ చేయండి (శాండ్‌బాక్స్ మాత్రమే — నిజమైన చెల్లింపులు ఇంకా లైవ్ కాదు).',
  'landing.role.worker.cta': 'హాస్పిటాలిటీ సిబ్బందిగా సైన్ ఇన్ చేయండి',
  'landing.sandboxStrong': 'ఇంటరాక్టివ్ శాండ్‌బాక్స్',
  'landing.sandboxBackend': 'లైవ్ PostgreSQL Forced-RLS బ్యాకెండ్',
  'landing.sandboxSuffix': 'INR · Asia/Kolkata (నమూనా పైలట్ డేటా మాత్రమే; నిజమైన చెల్లింపులకు ఇంకా లైవ్ కాదు)',
  'landing.sandboxCta': 'శాండ్‌బాక్స్‌లో సైన్ ఇన్ చేయండి',
  'landing.footerLeft': 'AtithiOps · బాంక్వెట్ & ఈవెంట్ స్టాఫింగ్ ట్రస్ట్ OS · INR · Asia/Kolkata',
  'landing.footerRight':
    'ఎప్పటికీ ₹0 వర్కర్ ఫీజు · వర్కర్ వాలెట్ లేదు · నేరుగా బ్యాంక్ DBT (ప్రణాళిక — ఇంకా లైవ్ కాదు)',
};

const LANDING_COPY_HI: LandingCopyDictionary = {
  'landing.heroKicker': 'भारतीय बैंक्वेट और इवेंट स्टाफिंग ट्रस्ट OS',
  'landing.heroHeadline': 'सत्यापित क्रू और स्वच्छ GST क्लोज़ के साथ हर बैंक्वेट शिफ्ट चलाएं।',
  'landing.heroBodyPrefix':
    'होटल प्रबंधकों, स्टाफिंग एजेंसियों और हॉस्पिटैलिटी क्रू को गेट QR चेक-इन से लेकर मिलान किए गए चालानों तक समन्वित करें — कम-सिग्नल बैंक्वेट बेसमेंट के लिए निर्मित और ',
  'landing.honestyStrip':
    'हमेशा ₹0 वर्कर शुल्क · कोई वर्कर वॉलेट नहीं · सीधा बैंक DBT (प्रस्तावित — वास्तविक भुगतान अभी लाइव नहीं है)',
  'landing.openSignInBtn': 'साइन-इन खोलें',
  'landing.exploreRolesBtn': 'भूमिकाएं देखें',
  'landing.rolePathsAria': 'भूमिका-विशिष्ट साइन-इन पथ',
  'landing.standardKicker': 'संचालन मानक',
  'landing.standardTitle': 'हॉस्पिटैलिटी इंटेलिजेंस',
  'landing.pillarWorkerFeeLabel': 'वर्कर शुल्क कटौती',
  'landing.pillarWorkerFeeValue': 'हमेशा ₹0',
  'landing.pillarWorkerWalletLabel': 'वर्कर वॉलेट',
  'landing.pillarWorkerWalletValue': 'कोई नहीं · प्रस्तावित सीधा बैंक DBT (केवल सैंडबॉक्स)',
  'landing.pillarLanguagesLabel': 'भाषाएं',
  'landing.pillarLanguagesValue': 'EN · తె · हि · த · ಕ',
  'landing.pillarTimezoneLabel': 'समय क्षेत्र और मुद्रा',
  'landing.pillarTimezoneValue': 'INR · Asia/Kolkata',
  'landing.trustShieldLabel': '₹0 वर्कर शुल्क · प्रस्तावित सीधा बैंक DBT (अभी लाइव नहीं)',
  'landing.rolesHeading': 'हर शिफ्ट भूमिका के लिए समर्पित कार्यक्षेत्र',
  'landing.rolesSubtitle':
    'केवल अपने टेनेंट के लिए सीमित टूल और रिकॉर्ड खोलने के लिए अपनी भूमिका से साइन इन करें।',
  'landing.role.buyer.kicker': 'होटल और कैटरर्स',
  'landing.role.buyer.title': 'होटल / कैटरर',
  'landing.role.buyer.desc':
    'बैंक्वेट स्टाफिंग आवश्यकताएं पोस्ट करें, ऑफ़लाइन-सक्षम गेट QR से उपस्थिति सत्यापित करें, ओवरटाइम स्पष्ट रूप से स्वीकृत करें और GST-तैयार चालान सहेजें।',
  'landing.role.buyer.cta': 'होटल / कैटरर के रूप में साइन इन करें',
  'landing.role.agency.kicker': 'स्टाफिंग पार्टनर',
  'landing.role.agency.title': 'स्टाफिंग एजेंसी',
  'landing.role.agency.desc':
    'वेन्यू बुकिंग की पुष्टि करें, मास्क किए गए क्रू रोस्टर असाइन करें, सेवा शुरू होने से पहले स्टैंडबाय प्रतिस्थापन संभालें और प्रॉपर्टी प्रदर्शन ट्रैक करें।',
  'landing.role.agency.cta': 'स्टाफिंग एजेंसी के रूप में साइन इन करें',
  'landing.role.worker.kicker': 'हमेशा ₹0 वर्कर शुल्क',
  'landing.role.worker.title': 'हॉस्पिटैलिटी क्रू',
  'landing.role.worker.desc':
    'आगामी शिफ्ट देखें, कम-सिग्नल बेसमेंट में भी गेट QR स्कैन करें और बिना वॉलेट के प्रस्तावित सीधे बैंक DBT भुगतान का प्रीव्यू देखें (केवल सैंडबॉक्स — वास्तविक भुगतान अभी लाइव नहीं है)।',
  'landing.role.worker.cta': 'हॉस्पिटैलिटी क्रू के रूप में साइन इन करें',
  'landing.sandboxStrong': 'इंटरैक्टिव सैंडबॉक्स',
  'landing.sandboxBackend': 'लाइव PostgreSQL Forced-RLS बैकएंड',
  'landing.sandboxSuffix': 'INR · Asia/Kolkata (केवल सिंथेटिक पायलट डेटा; वास्तविक भुगतान अभी लाइव नहीं)',
  'landing.sandboxCta': 'सैंडबॉक्स में साइन इन करें',
  'landing.footerLeft': 'AtithiOps · बैंक्वेट और इवेंट स्टाफिंग ट्रस्ट OS · INR · Asia/Kolkata',
  'landing.footerRight':
    'हमेशा ₹0 वर्कर शुल्क · कोई वर्कर वॉलेट नहीं · सीधा बैंक DBT (प्रस्तावित — अभी लाइव नहीं)',
};

/** PENDING_NATIVE_QA — owner landing draft; settlement disclaimers retained. */
const LANDING_COPY_TA: LandingCopyDictionary = {
  "landing.heroKicker": "இந்திய விருந்து & நிகழ்வு பணியாளர் நம்பிக்கை OS",
  "landing.heroHeadline": "சரிபார்க்கப்பட்ட பணியாளர்கள் மற்றும் தெளிவான GST கணக்கு முடிவுடன் ஒவ்வொரு விருந்து ஷிப்டையும் நடத்துங்கள்.",
  "landing.heroBodyPrefix": "நுழைவு QR செக்-இன் முதல் சரிசெய்யப்பட்ட விலைப்பட்டியல்கள் வரை ஹோட்டல் மேலாளர்கள், ஏஜென்சிகள் மற்றும் விருந்தோம்பல் பணியாளர்களை ஒருங்கிணைக்கவும் — குறைந்த சிக்னல் உள்ள அடித்தள அரங்குகளுக்காக உருவாக்கப்பட்டது, ",
  "landing.honestyStrip": "தொழிலாளர் கட்டணம் எப்போதும் ₹0 · தொழிலாளர் வாலட் இல்லை · நேரடி வங்கி DBT (திட்டமிடப்பட்டது — உண்மையான பணப் பரிவர்த்தனைக்கு இன்னும் செயல்பாட்டில் இல்லை)",
  "landing.openSignInBtn": "உள்நுழைவைத் திறக்கவும்",
  "landing.exploreRolesBtn": "பணிப் பிரிவுகளைப் பாருங்கள்",
  "landing.rolePathsAria": "பணிப் பிரிவுக்கான உள்நுழைவு வழிகள்",
  "landing.standardKicker": "செயல்பாட்டுத் தரம்",
  "landing.standardTitle": "விருந்தோம்பல் நுண்ணறிவு",
  "landing.pillarWorkerFeeLabel": "தொழிலாளர் கட்டணப் பிடித்தம்",
  "landing.pillarWorkerFeeValue": "எப்போதும் ₹0",
  "landing.pillarWorkerWalletLabel": "தொழிலாளர் வாலட்",
  "landing.pillarWorkerWalletValue": "இல்லை · திட்டமிடப்பட்ட நேரடி வங்கி DBT (சோதனைச் சூழல் மட்டும்)",
  "landing.pillarLanguagesLabel": "மொழிகள்",
  "landing.pillarLanguagesValue": "EN · తె · हि · த · ಕ",
  "landing.pillarTimezoneLabel": "நேர மண்டலம் & நாணயம்",
  "landing.pillarTimezoneValue": "INR · Asia/Kolkata",
  "landing.trustShieldLabel": "₹0 தொழிலாளர் கட்டணம் · நேரடி வங்கி DBT (திட்டமிடப்பட்டது — உண்மையான பணப் பரிவர்த்தனைக்கு இன்னும் செயல்பாட்டில் இல்லை)",
  "landing.rolesHeading": "ஒவ்வொரு ஷிப்ட் பிரிவிற்கும் பிரத்யேக பணியிடங்கள்",
  "landing.rolesSubtitle": "உங்கள் நிறுவனத்திற்கு ஒதுக்கப்பட்ட கருவிகள் மற்றும் பதிவுகளை மட்டும் திறக்க உங்கள் பணிப் பிரிவில் உள்நுழையவும்.",
  "landing.sandboxStrong": "ஊடாடும் சோதனைக் களம் (Sandbox)",
  "landing.sandboxBackend": "நேரடி PostgreSQL Forced-RLS பின்னணி அமைப்பு",
  "landing.sandboxSuffix": "INR · Asia/Kolkata (மாதிரி பைலட் தரவு மட்டுமே; நேரடி பணத் தீர்விற்கு இன்னும் தொடங்கவில்லை)",
  "landing.sandboxCta": "சோதனைக் களத்தில் உள்நுழைக",
  "landing.footerLeft": "AtithiOps · விருந்து & நிகழ்வு பணியாளர் நம்பிக்கை OS · INR · Asia/Kolkata",
  "landing.footerRight": "தொழிலாளர் கட்டணம் எப்போதும் ₹0 · தொழிலாளர் வாலட் இல்லை · நேரடி வங்கி DBT (திட்டமிடப்பட்டது — உண்மையான பணப் பரிவர்த்தனைக்கு இன்னும் செயல்பாட்டில் இல்லை)",
  "landing.role.buyer.kicker": "ஹோட்டல்கள் & கேட்டரர்கள்",
  "landing.role.buyer.title": "ஹோட்டல் / கேட்டரர்",
  "landing.role.buyer.desc": "விருந்துப் பணியாளர் தேவைகளைப் பதிவிடுங்கள், ஆஃப்லைன் தாங்கும் நுழைவு QR மூலம் வருகையைச் சரிபாருங்கள், கூடுதல் நேரத்தைத் தெளிவாக அங்கீகரித்து GST விலைப்பட்டியல்களைச் சேமிக்கவும்.",
  "landing.role.buyer.cta": "ஹோட்டல் / கேட்டரராக உள்நுழைக",
  "landing.role.agency.kicker": "பணியாளர் கூட்டாளர்கள்",
  "landing.role.agency.title": "பணியாளர் ஏஜென்சி",
  "landing.role.agency.desc": "நிகழ்விட முன்பதிவுகளை உறுதிப்படுத்துங்கள், மறைக்கப்பட்ட பணியாளர் பட்டியலை ஒதுக்குங்கள், பணி தொடங்குவதற்கு முன் மாற்றுப் பணியாளர்களை அமைத்து செயல்பாட்டுத் திறனைக் கண்காணிக்கவும்.",
  "landing.role.agency.cta": "பணியாளர் ஏஜென்சியாக உள்நுழைக",
  "landing.role.worker.kicker": "தொழிலாளர் கட்டணம் எப்போதும் ₹0",
  "landing.role.worker.title": "விருந்தோம்பல் பணியாளர்",
  "landing.role.worker.desc": "வரவிருக்கும் பணி நேரங்களைப் பார்க்கவும்; குறைந்த சிக்னல் உள்ள இடங்களிலும் வாயில் QR-ஐ ஸ்கேன் செய்யவும். நேரடி வங்கி DBT ஊதியத்தின் முன்னோட்டத்தைக் காணவும் (சோதனைச் சூழல் மட்டும் — உண்மையான பணப் பரிவர்த்தனை இன்னும் செயல்பாட்டில் இல்லை).",
  "landing.role.worker.cta": "விருந்தோம்பல் பணியாளராக உள்நுழைக"
};

/** PENDING_NATIVE_QA — owner landing draft; settlement disclaimers retained. */
const LANDING_COPY_KN: LandingCopyDictionary = {
  "landing.heroKicker": "ಭಾರತೀಯ ಬ್ಯಾಂಕ್ವೆಟ್ ಮತ್ತು ಇವೆಂಟ್ ಸಿಬ್ಬಂದಿ ಟ್ರಸ್ಟ್ OS",
  "landing.heroHeadline": "ಪರಿಶೀಲಿಸಿದ ಸಿಬ್ಬಂದಿ ಮತ್ತು ಸ್ವಚ್ಛ GST ಮುಕ್ತಾಯದೊಂದಿಗೆ ಪ್ರತಿ ಬ್ಯಾಂಕ್ವೆಟ್ ಶಿಫ್ಟ್ ನಡೆಸಿ.",
  "landing.heroBodyPrefix": "ಗೇಟ್ QR ಚೆಕ್-ಇನ್‌ನಿಂದ ಸಮನ್ವಯಗೊಳಿಸಿದ ಇನ್‌ವಾಯ್ಸ್‌ಗಳವರೆಗೆ ಹೋಟೆಲ್ ವ್ಯವಸ್ಥಾಪಕರು, ಸ್ಟಾಫಿಂಗ್ ಏಜೆನ್ಸಿಗಳು ಮತ್ತು ಹಾಸ್ಪಿಟಾಲಿಟಿ ಸಿಬ್ಬಂದಿಯನ್ನು ಸಂಯೋಜಿಸಿ — ಕಡಿಮೆ ಸಿಗ್ನಲ್ ಇರುವ ಬ್ಯಾಂಕ್ವೆಟ್ ಬೇಸ್‌ಮೆಂಟ್‌ಗಳಿಗಾಗಿ ನಿರ್ಮಿಸಲಾಗಿದೆ, ",
  "landing.honestyStrip": "ಕಾರ್ಮಿಕರ ಶುಲ್ಕ ಶಾಶ್ವತವಾಗಿ ₹0 · ಕಾರ್ಮಿಕರ ವಾಲೆಟ್ ಇಲ್ಲ · ನೇರ ಬ್ಯಾಂಕ್ DBT (ಯೋಜಿಸಲಾಗಿದೆ — ನೈಜ ಪಾವತಿಗೆ ಇನ್ನೂ ಸಕ್ರಿಯವಾಗಿಲ್ಲ)",
  "landing.openSignInBtn": "ಸೈನ್-ಇನ್ ತೆರೆಯಿರಿ",
  "landing.exploreRolesBtn": "ಪಾತ್ರಗಳನ್ನು ಅನ್ವೇಷಿಸಿ",
  "landing.rolePathsAria": "ಪಾತ್ರ-ಆಧಾರಿತ ಸೈನ್-ಇನ್ ಮಾರ್ಗಗಳು",
  "landing.standardKicker": "ಕಾರ್ಯಾಚರಣೆ ಮಾನದಂಡ",
  "landing.standardTitle": "ಹಾಸ್ಪಿಟಾಲಿಟಿ ಇಂಟೆಲಿಜೆನ್ಸ್",
  "landing.pillarWorkerFeeLabel": "ಕಾರ್ಮಿಕ ಶುಲ್ಕ ಕಡಿತ",
  "landing.pillarWorkerFeeValue": "ಶಾಶ್ವತವಾಗಿ ₹0",
  "landing.pillarWorkerWalletLabel": "ಕಾರ್ಮಿಕರ ವಾಲೆಟ್",
  "landing.pillarWorkerWalletValue": "ಇಲ್ಲ · ಯೋಜಿತ ನೇರ ಬ್ಯಾಂಕ್ DBT (ಸ್ಯಾಂಡ್‌ಬಾಕ್ಸ್ ಮಾತ್ರ)",
  "landing.pillarLanguagesLabel": "ಭಾಷೆಗಳು",
  "landing.pillarLanguagesValue": "EN · తె · हि · த · ಕ",
  "landing.pillarTimezoneLabel": "ಸಮಯ ವಲಯ ಮತ್ತು ಕರೆನ್ಸಿ",
  "landing.pillarTimezoneValue": "INR · Asia/Kolkata",
  "landing.trustShieldLabel": "₹0 ಕಾರ್ಮಿಕ ಶುಲ್ಕ · ನೇರ ಬ್ಯಾಂಕ್ DBT (ಯೋಜಿಸಲಾಗಿದೆ — ನೈಜ ಪಾವತಿಗೆ ಇನ್ನೂ ಸಕ್ರಿಯವಾಗಿಲ್ಲ)",
  "landing.rolesHeading": "ಪ್ರತಿ ಶಿಫ್ಟ್ ಪಾತ್ರಕ್ಕೂ ಮೀಸಲಾದ ಕಾರ್ಯಕ್ಷೇತ್ರಗಳು",
  "landing.rolesSubtitle": "ನಿಮ್ಮ ಟೆನೆಂಟ್‌ಗೆ ಸೀಮಿತವಾದ ಪರಿಕರಗಳು ಮತ್ತು ದಾಖಲೆಗಳನ್ನು ಮಾತ್ರ ತೆರೆಯಲು ನಿಮ್ಮ ನಿಯೋಜಿತ ಪಾತ್ರದೊಂದಿಗೆ ಸೈನ್ ಇನ್ ಮಾಡಿ.",
  "landing.sandboxStrong": "ಇಂಟರಾಕ್ಟಿವ್ ಸ್ಯಾಂಡ್‌ಬಾಕ್ಸ್",
  "landing.sandboxBackend": "ಲೈವ್ PostgreSQL Forced-RLS ಬ್ಯಾಕೆಂಡ್",
  "landing.sandboxSuffix": "INR · Asia/Kolkata (ಪ್ರಾಯೋಗಿಕ ಮಾದರಿ ಡೇಟಾ ಮಾತ್ರ; ನೈಜ ಇತ್ಯರ್ಥಕ್ಕಾಗಿ ಇನ್ನೂ ಲೈವ್ ಆಗಿಲ್ಲ)",
  "landing.sandboxCta": "ಸ್ಯಾಂಡ್‌ಬಾಕ್ಸ್‌ಗೆ ಸೈನ್ ಇನ್ ಮಾಡಿ",
  "landing.footerLeft": "AtithiOps · ಬ್ಯಾಂಕ್ವೆಟ್ ಮತ್ತು ಇವೆಂಟ್ ಸಿಬ್ಬಂದಿ ಟ್ರಸ್ಟ್ OS · INR · Asia/Kolkata",
  "landing.footerRight": "ಕಾರ್ಮಿಕರ ಶುಲ್ಕ ಶಾಶ್ವತವಾಗಿ ₹0 · ಕಾರ್ಮಿಕರ ವಾಲೆಟ್ ಇಲ್ಲ · ನೇರ ಬ್ಯಾಂಕ್ DBT (ಯೋಜಿಸಲಾಗಿದೆ — ನೈಜ ಪಾವತಿಗೆ ಇನ್ನೂ ಸಕ್ರಿಯವಾಗಿಲ್ಲ)",
  "landing.role.buyer.kicker": "ಹೋಟೆಲ್‌ಗಳು ಮತ್ತು ಕ್ಯಾಟರರ್‌ಗಳು",
  "landing.role.buyer.title": "ಹೋಟೆಲ್ / ಕ್ಯಾಟರರ್",
  "landing.role.buyer.desc": "ಬ್ಯಾಂಕ್ವೆಟ್ ಸಿಬ್ಬಂದಿ ಅಗತ್ಯಗಳನ್ನು ಪೋಸ್ಟ್ ಮಾಡಿ, ಆಫ್‌ಲೈನ್-ಸಿದ್ಧ ಗೇಟ್ QR ಮೂಲಕ ಹಾಜರಾತಿ ಪರಿಶೀಲಿಸಿ, ಓವರ್‌ಟೈಮ್ ಅನ್ನು ಸ್ಪಷ್ಟವಾಗಿ ಅನುಮೋದಿಸಿ ಮತ್ತು GST-ಸಿದ್ಧ ಇನ್‌ವಾಯ್ಸ್‌ಗಳನ್ನು ಆರ್ಕೈವ್ ಮಾಡಿ.",
  "landing.role.buyer.cta": "ಹೋಟೆಲ್ / ಕ್ಯಾಟರರ್ ಆಗಿ ಸೈನ್ ಇನ್ ಮಾಡಿ",
  "landing.role.agency.kicker": "ಸ್ಟಾಫಿಂಗ್ ಪಾಲುದಾರರು",
  "landing.role.agency.title": "ಸ್ಟಾಫಿಂಗ್ ಏಜೆನ್ಸಿ",
  "landing.role.agency.desc": "ಸ್ಥಳ ಬುಕಿಂಗ್‌ಗಳನ್ನು ದೃಢೀಕರಿಸಿ, ಮಾಸ್ಕ್ ಮಾಡಿದ ಸಿಬ್ಬಂದಿ ರೋಸ್ಟರ್ ನಿಯೋಜಿಸಿ, ಸೇವೆ ಪ್ರಾರಂಭವಾಗುವ ಮೊದಲು ಬದಲಿ ಸಿಬ್ಬಂದಿಯನ್ನು ನಿರ್ವಹಿಸಿ ಮತ್ತು ಪ್ರಾಪರ್ಟಿ ಕಾರ್ಯಕ್ಷಮತೆಯನ್ನು ಟ್ರ್ಯಾಕ್ ಮಾಡಿ.",
  "landing.role.agency.cta": "ಸ್ಟಾಫಿಂಗ್ ಏಜೆನ್ಸಿಯಾಗಿ ಸೈನ್ ಇನ್ ಮಾಡಿ",
  "landing.role.worker.kicker": "ಕಾರ್ಮಿಕರ ಶುಲ್ಕ ಶಾಶ್ವತವಾಗಿ ₹0",
  "landing.role.worker.title": "ಹಾಸ್ಪಿಟಾಲಿಟಿ ಸಿಬ್ಬಂದಿ",
  "landing.role.worker.desc": "ಮುಂಬರುವ ಶಿಫ್ಟ್‌ಗಳನ್ನು ನೋಡಿ; ಕಡಿಮೆ ಸಿಗ್ನಲ್ ಇರುವ ಸ್ಥಳಗಳಲ್ಲಿಯೂ ಗೇಟ್ QR ಸ್ಕ್ಯಾನ್ ಮಾಡಿ. ಯೋಜಿತ ನೇರ ಬ್ಯಾಂಕ್ DBT ಪಾವತಿಗಳ ಪೂರ್ವವೀಕ್ಷಣೆ ಮಾಡಿ (ಸ್ಯಾಂಡ್‌ಬಾಕ್ಸ್ ಮಾತ್ರ — ನೈಜ ಪಾವತಿ ಇನ್ನೂ ಸಕ್ರಿಯವಾಗಿಲ್ಲ).",
  "landing.role.worker.cta": "ಹಾಸ್ಪಿಟಾಲಿಟಿ ಸಿಬ್ಬಂದಿಯಾಗಿ ಸೈನ್ ಇನ್ ಮಾಡಿ"
};

const LANDING_DICTIONARIES: Record<UiLocale, LandingCopyDictionary> = {
  en: LANDING_COPY_EN,
  te: LANDING_COPY_TE,
  hi: LANDING_COPY_HI,
  ta: LANDING_COPY_TA,
  kn: LANDING_COPY_KN,
};

export function translateLanding(lang: UiLocale, key: LandingCopyKey): string {
  const localized = LANDING_DICTIONARIES[lang]?.[key];
  if (typeof localized === 'string' && localized.trim().length > 0) {
    return localized;
  }
  return LANDING_COPY_EN[key];
}
