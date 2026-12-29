/**
 * AtithiOps — Lazy-loaded Public Landing Copy (EN / TE / HI parity).
 *
 * Imported ONLY by the lazy `src/views/LandingPage.tsx` chunk so eager `index`
 * bundle bytes are unaffected.
 */
import type { SupportedLang } from './index';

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
  'landing.pillarLanguagesValue': 'EN · తె · हि',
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
    'View upcoming shifts in English, Telugu, or Hindi, scan gate QR even in low-signal basements, and preview planned direct-bank DBT payouts with zero wallet (sandbox only — not yet live for real settlement).',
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
  'landing.pillarLanguagesValue': 'EN · తె · हि',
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
    'రాబోయే షిఫ్ట్‌లను ఇంగ్లీష్, తెలుగు లేదా హిందీలో చూడండి, తక్కువ సిగ్నల్ బేస్‌మెంట్లలో కూడా గేట్ QR స్కాన్ చేయండి మరియు వాలెట్ లేకుండా ప్రణాళిక చేసిన నేరుగా-బ్యాంక్ DBT చెల్లింపులను ప్రివ్యూ చేయండి (శాండ్‌బాక్స్ మాత్రమే — నిజమైన చెల్లింపులు ఇంకా లైవ్ కాదు).',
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
  'landing.pillarLanguagesValue': 'EN · తె · हि',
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
    'आगामी शिफ्ट अंग्रेज़ी, तेलुगु या हिंदी में देखें, कम-सिग्नल बेसमेंट में भी गेट QR स्कैन करें और बिना वॉलेट के प्रस्तावित सीधे बैंक DBT भुगतान का प्रीव्यू देखें (केवल सैंडबॉक्स — वास्तविक भुगतान अभी लाइव नहीं है)।',
  'landing.role.worker.cta': 'हॉस्पिटैलिटी क्रू के रूप में साइन इन करें',
  'landing.sandboxStrong': 'इंटरैक्टिव सैंडबॉक्स',
  'landing.sandboxBackend': 'लाइव PostgreSQL Forced-RLS बैकएंड',
  'landing.sandboxSuffix': 'INR · Asia/Kolkata (केवल सिंथेटिक पायलट डेटा; वास्तविक भुगतान अभी लाइव नहीं)',
  'landing.sandboxCta': 'सैंडबॉक्स में साइन इन करें',
  'landing.footerLeft': 'AtithiOps · बैंक्वेट और इवेंट स्टाफिंग ट्रस्ट OS · INR · Asia/Kolkata',
  'landing.footerRight':
    'हमेशा ₹0 वर्कर शुल्क · कोई वर्कर वॉलेट नहीं · सीधा बैंक DBT (प्रस्तावित — अभी लाइव नहीं)',
};

const LANDING_DICTIONARIES: Record<SupportedLang, LandingCopyDictionary> = {
  en: LANDING_COPY_EN,
  te: LANDING_COPY_TE,
  hi: LANDING_COPY_HI,
};

export function translateLanding(lang: SupportedLang, key: LandingCopyKey): string {
  const localized = LANDING_DICTIONARIES[lang]?.[key];
  if (typeof localized === 'string' && localized.trim().length > 0) {
    return localized;
  }
  return LANDING_COPY_EN[key];
}
