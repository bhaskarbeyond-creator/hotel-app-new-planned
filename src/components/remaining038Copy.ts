/**
 * AtithiOps V15.08 — Wave V4-09-EXT-038-ISOLATED: Typed EN / TE / HI Copy Dictionary
 *
 * Strictly zero dummy metrics, zero raw PII, explicit Rs.0 Worker Fee + Direct Bank DBT wording.
 */

import type { SupportedLang } from '../i18n';
import type { Ext038DomainKey } from '../navigation/remaining038Bindings';

export interface Ext038CommonCopy {
  zeroFeeBanner: string;
  zeroWalletNote: string;
  authRequiredTitle: string;
  authRequiredBody: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  emptyRecords: string;
  emptyProposals: string;
  recordFormTitle: string;
  targetRefLabel: string;
  maskedTaxRefLabel: string;
  statusCodeLabel: string;
  summaryLabel: string;
  logRecordBtn: string;
  savingLabel: string;
  recordSavedOk: string;
  proposalsTitle: string;
  proposalActionLabel: string;
  proposalAmountLabel: string;
  proposalReasonLabel: string;
  submitProposalBtn: string;
  proposalSavedOk: string;
  approveBtn: string;
  rejectBtn: string;
  makerCheckerHint: string;
  checkerDecisionReasonLabel: string;
  mfaStepUpLabel: string;
  exportCsvBtn: string;
  exportPdfBtn: string;
  exportReadyLabel: string;
  providerCheckBtn: string;
  providerNoticeLabel: string;
  recordsHeading: string;
}

const COMMON_COPY: Record<SupportedLang, Ext038CommonCopy> = {
  en: {
    zeroFeeBanner: '₹0 Worker Fee · Direct Bank DBT · Zero Wallet',
    zeroWalletNote: 'All shift earnings route 100% by direct bank DBT; no platform fee or C2B wallet deduction.',
    authRequiredTitle: 'Authorized Role Session Required',
    authRequiredBody: 'Sign in with a verified tenant account authorized for this surface to view live PG16 records.',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading verified ledger state…',
    emptyRecords: 'No live operational records logged for this destination yet.',
    emptyProposals: 'No dual-control proposals pending or decided in this domain.',
    recordFormTitle: 'Log Append-Only Operational Record',
    targetRefLabel: 'Target Reference (Zero PII)',
    maskedTaxRefLabel: 'Masked Tax / Reg Ref (Optional)',
    statusCodeLabel: 'Status Classification',
    summaryLabel: 'Factual Summary (Zero phone/Aadhaar/PAN/GPS/secrets)',
    logRecordBtn: 'Record to Ledger',
    savingLabel: 'Saving…',
    recordSavedOk: 'Entry committed to append-only ledger.',
    proposalsTitle: 'Dual-Control Maker-Checker Queue',
    proposalActionLabel: 'Governance Action',
    proposalAmountLabel: 'Amount (Paise, Integer)',
    proposalReasonLabel: 'Audit Justification (5–240 chars)',
    submitProposalBtn: 'Submit Maker Proposal',
    proposalSavedOk: 'Maker proposal recorded pending distinct Checker review.',
    approveBtn: 'Approve',
    rejectBtn: 'Reject',
    makerCheckerHint: 'Maker cannot approve or reject own proposal; ADMIN decisions enforce ≤300s MFA step-up.',
    checkerDecisionReasonLabel: 'Checker Sign-Off Reason',
    mfaStepUpLabel: 'Action-Bound MFA Step-Up Token (Required for ADMIN Checker)',
    exportCsvBtn: 'Formula-Safe CSV',
    exportPdfBtn: 'Draft Watermarked PDF',
    exportReadyLabel: 'Generated verifiable extract SHA-256:',
    providerCheckBtn: 'Check Live Provider Gate',
    providerNoticeLabel: 'Live external execution stays fail-closed until verified credentials are provisioned.',
    recordsHeading: 'Append-Only Operational Ledger',
  },
  te: {
    zeroFeeBanner: '₹0 కార్మిక రుసుము · నేరుగా బ్యాంక్ DBT · వాలెట్ లేదు',
    zeroWalletNote: 'అన్ని చెల్లింపులు నేరుగా బ్యాంక్ DBT ద్వారా వెళ్తాయి; కార్మిక రుసుము లేదా వాలెట్ కోతలు లేవు.',
    authRequiredTitle: 'అధికారిక పాత్ర సెషన్ అవసరం',
    authRequiredBody: 'లైవ్ PG16 రికార్డులను చూడటానికి దయచేసి సంబంధిత ధృవీకరించిన ఖాతాతో సైన్ ఇన్ చేయండి.',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'ధృవీకరించిన లెడ్జర్ డేటా లోడ్ అవుతోంది…',
    emptyRecords: 'ఈ విభాగానికి ఇంకా లైవ్ రికార్డులు నమోదు కాలేదు.',
    emptyProposals: 'ఈ విభాగంలో మేకర్-చెకర్ ప్రతిపాదనలు ఏవీ లేవు.',
    recordFormTitle: 'అపెండ్-ఓన్లీ ఆపరేషనల్ రికార్డు నమోదు',
    targetRefLabel: 'లక్ష్య రిఫరెన్స్ (PII లేకుండా)',
    maskedTaxRefLabel: 'మాస్క్ చేసిన పన్ను / రిజిస్ట్రేషన్ కోడ్',
    statusCodeLabel: 'స్థితి వర్గీకరణ',
    summaryLabel: 'వాస్తవ సారాంశం (ఫోన్/ఆధార్/పాన్/GPS నిషేధం)',
    logRecordBtn: 'లెడ్జర్‌లో నమోదు చేయండి',
    savingLabel: 'భద్రపరుస్తోంది…',
    recordSavedOk: 'నమోదు అపెండ్-ఓన్లీ లెడ్జర్‌లో భద్రపరచబడింది.',
    proposalsTitle: 'ద్వంద్వ-నియంత్రణ మేకర్-చెకర్ వరుస',
    proposalActionLabel: 'పాలనా చర్య',
    proposalAmountLabel: 'మొత్తం (పైసలలో, పూర్ణాంకం)',
    proposalReasonLabel: 'ఆడిట్ కారణం (5–240 అక్షరాలు)',
    submitProposalBtn: 'మేకర్ ప్రతిపాదన సమర్పించండి',
    proposalSavedOk: 'వేరే చెకర్ సమీక్ష కోసం ప్రతిపాదన నమోదైంది.',
    approveBtn: 'ఆమోదించు',
    rejectBtn: 'తిరస్కరించు',
    makerCheckerHint: 'మేకర్ స్వయంగా ఆమోదించలేరు; ADMIN నిర్ణయాలకు ≤300సె MFA స్టెప్-అప్ తప్పనిసరి.',
    checkerDecisionReasonLabel: 'చెకర్ నిర్ణయ కారణం',
    mfaStepUpLabel: 'MFA స్టెప్-అప్ టోకెన్ (ADMIN చెకర్ కోసం)',
    exportCsvBtn: 'సురక్షిత CSV',
    exportPdfBtn: 'వాటర్‌మార్క్ డ్రాఫ్ట్ PDF',
    exportReadyLabel: 'ధృవీకరించిన SHA-256 ఎక్స్‌ట్రాక్ట్:',
    providerCheckBtn: 'ప్రొవైడర్ గేట్ తనిఖీ',
    providerNoticeLabel: 'నిజమైన క్రెడెన్షియల్స్ లేకుండా బాహ్య ప్రొవైడర్ అమలు మూసివేయబడుతుంది.',
    recordsHeading: 'అపెండ్-ఓన్లీ కార్యాచరణ లెడ్జర్',
  },
  hi: {
    zeroFeeBanner: '₹0 वर्कर शुल्क · डायरेक्ट बैंक DBT · शून्य वॉलेट',
    zeroWalletNote: 'सभी भुगतान सीधे बैंक DBT द्वारा जाते हैं; कोई प्लेटफॉर्म शुल्क या C2B वॉलेट कटौती नहीं है।',
    authRequiredTitle: 'अधिकृत भूमिका सत्र आवश्यक',
    authRequiredBody: 'लाइव PG16 रिकॉर्ड देखने के लिए कृपया इस भूमिका हेतु सत्यापित खाते से साइन इन करें।',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'सत्यापित लेज़र डेटा लोड हो रहा है…',
    emptyRecords: 'इस अनुभाग के लिए अभी कोई लाइव परिचालन रिकॉर्ड दर्ज नहीं है।',
    emptyProposals: 'इस डोमेन में कोई मेकर-चेकर प्रस्ताव नहीं है।',
    recordFormTitle: 'अपेंड-ओनली परिचालन रिकॉर्ड दर्ज करें',
    targetRefLabel: 'लक्ष्य संदर्भ (शून्य PII)',
    maskedTaxRefLabel: 'मास्क किया गया कर / पंजीकरण संदर्भ',
    statusCodeLabel: 'स्थिति श्रेणी',
    summaryLabel: 'तथ्यात्मक सारांश (फोन/आधार/पैन/GPS वर्जित)',
    logRecordBtn: 'लेज़र में दर्ज करें',
    savingLabel: 'सहेजा जा रहा है…',
    recordSavedOk: 'प्रविष्टि अपेंड-ओनली लेज़र में सहेजी गई।',
    proposalsTitle: 'दोहरे-नियंत्रण मेकर-चेकर कतार',
    proposalActionLabel: 'शासन कार्रवाई',
    proposalAmountLabel: 'राशि (पैसे में, पूर्णांक)',
    proposalReasonLabel: 'ऑडिट कारण (5–240 अक्षर)',
    submitProposalBtn: 'मेकर प्रस्ताव सबमिट करें',
    proposalSavedOk: 'अन्य चेकर की समीक्षा हेतु प्रस्ताव सहेजा गया।',
    approveBtn: 'स्वीकृत करें',
    rejectBtn: 'अस्वीकार करें',
    makerCheckerHint: 'मेकर स्वयं स्वीकृति नहीं दे सकता; ADMIN निर्णयों हेतु ≤300से MFA स्टेप-अप अनिवार्य है।',
    checkerDecisionReasonLabel: 'चेकर निर्णय कारण',
    mfaStepUpLabel: 'MFA स्टेप-अप टोकन (ADMIN चेकर के लिए अनिवार्य)',
    exportCsvBtn: 'फॉर्मूला-सुरक्षित CSV',
    exportPdfBtn: 'वॉटरमार्क ड्राफ्ट PDF',
    exportReadyLabel: 'सत्यापित SHA-256 एक्सट्रैक्ट:',
    providerCheckBtn: 'प्रोवाइडर गेट जांचें',
    providerNoticeLabel: 'सत्यापित क्रेडेंशियल के बिना बाहरी प्रोवाइडर निष्पादन विफल-बंद रहता है।',
    recordsHeading: 'अपेंड-ओनली परिचालन लेज़र',
  },
};

export interface Ext038DomainMetaCopy {
  title: string;
  subtitle: string;
}

const DOMAIN_META: Record<Ext038DomainKey, Record<SupportedLang, Ext038DomainMetaCopy>> = {
  ADMIN_APPROVALS: {
    en: {
      title: 'Commercial & Release Approvals Governance',
      subtitle: 'Maker-Checker review for role rate cards, hotel credit limits, payout hold releases, and commercial waivers.',
    },
    te: {
      title: 'వాణిజ్య & విడుదల ఆమోదాల పాలన',
      subtitle: 'రేట్ కార్డులు, క్రెడిట్ పరిమితులు, పేఅవుట్ హోల్డ్ విడుదలకు మేకర్-చెకర్ సమీక్ష.',
    },
    hi: {
      title: 'वाणिज्यिक एवं रिलीज़ अनुमोदन शासन',
      subtitle: 'रेट कार्ड, क्रेडिट सीमा, पेआउट होल्ड रिलीज़ और छूट हेतु मेकर-चेकर समीक्षा।',
    },
  },
  ADMIN_FINANCE: {
    en: {
      title: 'Payout Batch Monitor & Dead-Letter Review',
      subtitle: 'Direct bank DBT pipeline audit log, dead-letter reconciliation, and fail-closed RazorpayX gate inspection.',
    },
    te: {
      title: 'పేఅవుట్ బ్యాచ్ మానిటర్ & డెడ్-లెటర్ సమీక్ష',
      subtitle: 'నేరుగా బ్యాంక్ DBT పైప్‌లైన్ ఆడిట్, డెడ్-లెటర్ సమన్వయం మరియు ప్రొవైడర్ గేట్ తనిఖీ.',
    },
    hi: {
      title: 'पेआउट बैच मॉनिटर एवं डेड-लेटर समीक्षा',
      subtitle: 'डायरेक्ट बैंक DBT पाइपलाइन ऑडिट, डेड-लेटर मिलान और प्रोवाइडर गेट जांच।',
    },
  },
  ADMIN_WORKFORCE: {
    en: {
      title: 'Team-Lead Briefings & Field Escalations',
      subtitle: 'Pre-shift uniform/safety readiness acknowledgments and verified captain field escalation tracking.',
    },
    te: {
      title: 'టీమ్-లీడ్ బ్రీఫింగ్‌లు & ఫీల్డ్ ఎస్కలేషన్లు',
      subtitle: 'షిఫ్ట్ ముందు సురక్ష బ్రీఫింగ్‌లు మరియు కెప్టెన్ ఫీల్డ్ ఎస్కలేషన్ల నమోదు.',
    },
    hi: {
      title: 'टीम-लीड ब्रीफिंग एवं फील्ड एस्केलेशन',
      subtitle: 'प्री-शिफ्ट सुरक्षा जांच और कैप्टन द्वारा उठाए गए फील्ड एस्केलेशन की निगरानी।',
    },
  },
  ADMIN_COMPLIANCE: {
    en: {
      title: 'Statutory Retention, Vendor Docs & Grievance SLA',
      subtitle: 'DPDP retention rules, agency PF/ESIC/licence tracking, grievance SLA register, and audit certifications.',
    },
    te: {
      title: 'చట్టబద్ధ నిలుపుదల, వెండర్ పత్రాలు & ఫిర్యాదు SLA',
      subtitle: 'డేటా నిలుపుదల నియమాలు, ఏజెన్సీ లైసెన్సులు, ఫిర్యాదు SLA మరియు ఆడిట్ సంసిద్ధత.',
    },
    hi: {
      title: 'वैधानिक प्रतिधारण, विक्रेता दस्तावेज़ एवं शिकायत SLA',
      subtitle: 'DPDP प्रतिधारण नियम, एजेंसी लाइसेंस जांच, शिकायत SLA रजिस्टर और ऑडिट पैक।',
    },
  },
  ADMIN_PLATFORM: {
    en: {
      title: 'Tenant Provisioning, Staged Rollouts & Rate Quotas',
      subtitle: 'Dual-controlled workspace onboarding, staged rollout allowlists, and API/export safety quotas.',
    },
    te: {
      title: 'టెనెంట్ ప్రొవిజనింగ్, రోలౌట్‌లు & కోటాలు',
      subtitle: 'కొత్త టెనెంట్ ఆన్‌బోర్డింగ్, దశలవారీ ఫీచర్ రోలౌట్‌లు మరియు API కోటా నియంత్రణలు.',
    },
    hi: {
      title: 'टेनेंट प्रोविज़निंग, रोलआउट नियम एवं कोटा',
      subtitle: 'नए टेनेंट कार्यक्षेत्र, चरणबद्ध फीचर रोलआउट और API/निर्यात सुरक्षा कोटा नियंत्रण।',
    },
  },
  BUYER_GATE: {
    en: {
      title: 'Property Gate Checkouts, Sign-Off & Grooming',
      subtitle: 'Verify end-of-shift gate sign-outs, supervisor muster sign-off pad, and pre-event uniform readiness.',
    },
    te: {
      title: 'ప్రాపర్టీ గేట్ చెకౌట్లు, సంతకం & యూనిఫాం తనిఖీ',
      subtitle: 'షిఫ్ట్ ముగింపు చెకౌట్ క్యూ, సూపర్‌వైజర్ మస్టర్ సంతకం మరియు గ్రీమింగ్ తనిఖీ.',
    },
    hi: {
      title: 'प्रॉपर्टी गेट चेकआउट, साइन-ऑफ एवं ग्रूमिंग जांच',
      subtitle: 'शिफ्ट अंत चेकआउट कतार, पर्यवेक्षक मस्टर साइन-ऑफ और प्री-इवेंट वर्दी जांच।',
    },
  },
  BUYER_APPROVALS: {
    en: {
      title: 'Property Shift Approvals & Amendment Decisions',
      subtitle: 'Maker-Checker decisions for shift reports, early releases, meal break exceptions, and headcount edits.',
    },
    te: {
      title: 'ప్రాపర్టీ షిఫ్ట్ ఆమోదాలు & సవరణ నిర్ణయాలు',
      subtitle: 'షిఫ్ట్ నివేదికలు, ముందుగానే విడుదల, భోజన విరామం మరియు హెడ్‌కౌంట్ మార్పుల ఆమోదాలు.',
    },
    hi: {
      title: 'प्रॉपर्टी शिफ्ट अनुमोदन एवं संशोधन निर्णय',
      subtitle: 'शिफ्ट रिपोर्ट, अर्ली रिलीज़, ब्रेक अपवाद और हेडकाउंट संशोधन हेतु मेकर-चेकर निर्णय।',
    },
  },
  BUYER_RELATIONS: {
    en: {
      title: 'Captain Briefings & Staffing Partner Controls',
      subtitle: 'Event briefing notes, partner routing preferences, active rate agreements, and quality holds.',
    },
    te: {
      title: 'కెప్టెన్ బ్రీఫింగ్‌లు & ఏజెన్సీ భాగస్వామి నియంత్రణలు',
      subtitle: 'ఈవెంట్ బ్రీఫింగ్ నోట్స్, భాగస్వామి ప్రాధాన్యతలు, రేట్ ఒప్పందాలు మరియు హోల్డ్‌లు.',
    },
    hi: {
      title: 'कैप्टन ब्रीफिंग एवं एजेंसी भागीदार नियंत्रण',
      subtitle: 'इवेंट ब्रीफिंग नोट्स, रूटिंग प्राथमिकताएं, दर समझौते और गुणवत्ता होल्ड प्रबंधन।',
    },
  },
  AGENCY_COMPLIANCE: {
    en: {
      title: 'Agency GST Vault, KYB & Settlement Bank Verification',
      subtitle: 'Own-scope GST alignment checks, business KYB signatory status, and direct DBT bank change workflow.',
    },
    te: {
      title: 'ఏజెన్సీ GST వాల్ట్, KYB & బ్యాంక్ ఖాతా ధృవీకరణ',
      subtitle: 'మీ పరిధిలోని GST తనిఖీలు, KYB నమోదు స్థితి మరియు సెటిల్‌మెంట్ బ్యాంక్ మార్పు అభ్యర్థనలు.',
    },
    hi: {
      title: 'एजेंसी GST वॉल्ट, KYB एवं बैंक खाता सत्यापन',
      subtitle: 'अपने दायरे के GST मिलान, व्यवसाय KYB स्थिति और डायरेक्ट DBT बैंक बदलाव कार्यप्रवाह।',
    },
  },
  AGENCY_RELIABILITY: {
    en: {
      title: 'Appeals Response, Settlements Summary & Standby Pool',
      subtitle: 'Track worker appeal responses, cleared direct-DBT settlement batches, and standby backup crew pool.',
    },
    te: {
      title: 'అప్పీల్ స్పందనలు, సెటిల్‌మెంట్ సారాంశం & స్టాండ్‌బై పూల్',
      subtitle: 'కార్మిక అప్పీల్ స్పందనలు, DBT సెటిల్‌మెంట్ బ్యాచ్‌లు మరియు స్టాండ్‌బై సిబ్బంది సమీక్ష.',
    },
    hi: {
      title: 'अपील प्रतिक्रिया, निपटान सारांश एवं स्टैंडबाय पूल',
      subtitle: 'जीरो-फी वर्कर अपील प्रतिक्रियाएं, क्लियर DBT बैच सारांश और स्टैंडबाय क्रू पूल।',
    },
  },
  WORKER_RIGHTS: {
    en: {
      title: 'Worker Fairness Appeals, Evidence & Safe-Work Rights',
      subtitle: 'Closed appeal outcomes, zero-PII evidence notes, SLA milestones, fairness policy, and Rs.0-fee conduct.',
    },
    te: {
      title: 'కార్మిక న్యాయ అప్పీళ్లు, ఆధారాలు & సురక్షిత పని హక్కులు',
      subtitle: 'పరిష్కరించబడిన అప్పీల్ ఫలితాలు, సురక్షిత ఆధార నోట్స్, SLA గడువులు మరియు హక్కుల మార్గదర్శి.',
    },
    hi: {
      title: 'वर्कर निष्पक्षता अपील, साक्ष्य एवं सुरक्षित कार्य अधिकार',
      subtitle: 'निपटान किए गए अपील परिणाम, सुरक्षित साक्ष्य नोट, SLA समयरेखा और शून्य-शुल्क अधिकार।',
    },
  },
};

export function getExt038CommonCopy(lang: SupportedLang): Ext038CommonCopy {
  return COMMON_COPY[lang] ?? COMMON_COPY.en;
}

export function getExt038DomainMeta(domainKey: Ext038DomainKey, lang: SupportedLang): Ext038DomainMetaCopy {
  const entry = DOMAIN_META[domainKey];
  return entry[lang] ?? entry.en;
}
