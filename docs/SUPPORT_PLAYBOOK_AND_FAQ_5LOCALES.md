> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. External sign-offs and `ta/kn` native QA remain `PENDING_PROVISION` / `PENDING_NATIVE_QA`.

# AtithiOps V4 — Pilot Support Playbook & FAQ (en/te/hi/ta/kn)

```json
{
  "name": "support-playbook-and-faq-5locales",
  "caveat": "BRANCH CAVEAT: Generated from a READ-ONLY static audit of stale origin/main (commit 5e29188), NOT audit/v4-isolated-slices. Zero application source files were modified. Tamil (ta) and Kannada (kn) copy is explicitly marked PENDING_NATIVE_QA pending native hospitality linguist review and live wiring in src/i18n/index.tsx (which currently serves en, te, and hi).",
  "auditMode": "READ_ONLY_STATIC_AUDIT",
  "snapshotRef": "origin/main (5e29188)",
  "localeStatus": {
    "en": {
      "status": "ACTIVE_BASELINE",
      "liveUiSupported": true,
      "sourceRef": "src/i18n/en.ts"
    },
    "te": {
      "status": "ACTIVE_BASELINE",
      "liveUiSupported": true,
      "sourceRef": "src/i18n/te.ts"
    },
    "hi": {
      "status": "ACTIVE_BASELINE",
      "liveUiSupported": true,
      "sourceRef": "src/i18n/hi.ts"
    },
    "ta": {
      "status": "PENDING_NATIVE_QA",
      "liveUiSupported": false,
      "sourceRef": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "kn": {
      "status": "PENDING_NATIVE_QA",
      "liveUiSupported": false,
      "sourceRef": "src/domain/gm25/gm25L10nKeys.ts"
    }
  },
  "coreSupportRules": {
    "zeroWorkerFeeGuarantee": "₹0 worker fee forever; workers receive 100% of earned shift pay via direct bank DBT with zero worker wallet.",
    "emergencySosFastPath": "Worker SOS triggers immediately with zero MFA delay; call India emergency helpline 112 for physical danger.",
    "qrAndOfflineBoundary": "Gate QR tokens expire at 15 minutes; scans offline >15 minutes escalate cleanly to Supervisor Sign-Off Pad (supervisor != worker).",
    "piiRedactionRule": "Never type or attach raw 12-digit Aadhaar, PAN, OTP, UPI PIN, or full 10-digit phone numbers in tickets or escalations—use masked IDs only (for example ****1234, UAN-XXXX-9012, booking_id).",
    "settlementHonestyRule": "Until live RazorpayX & EPFO/ESIC credentials pass sign-off, payout states remain transparently labeled PENDING PROVIDER CONFIRMATION."
  },
  "faqByAudience": {
    "BUYER": [
      {
        "id": "BUYER-FAQ-01",
        "topicTag": "NO_SHOW_STANDBY",
        "repoRefs": [
          "server/standbyReplacementApi.ts",
          "src/components/StandbyReplacementsPanel.tsx",
          "server/v4SlaEscalationStateMachine.ts"
        ],
        "locales": {
          "en": {
            "q": "What if some banquet staff do not arrive at the gate by shift start?",
            "a": "Open Gate Replacements to request cleared standby crew. Only one coordinator can claim a seat swap at a time (conflict returns a safe retry notice), and every replacement worker confirms consent at ₹0 worker fee."
          },
          "te": {
            "q": "షిఫ్ట్ ప్రారంభ సమయానికి కొందరు సిబ్బంది గేట్ వద్దకు రాకపోతే ఏమి చేయాలి?",
            "a": "గేట్ రీప్లేస్‌మెంట్స్ విభాగాన్ని తెరిచి స్టాండ్‌బై సిబ్బందిని అభ్యర్థించండి. ఒకే సీటును ఇద్దరు ఒకేసారి క్లెయిమ్ చేయలేరు మరియు ప్రతి ప్రత్యామ్నాయ కార్మికుడు ₹0 ఫీజుతో సమ్మతి ఇస్తారు."
          },
          "hi": {
            "q": "यदि शिफ्ट शुरू होने तक कुछ बैंक्वेट स्टाफ गेट पर नहीं पहुंचते हैं तो क्या करें?",
            "a": "गेट रिप्लेसमेंट खोलकर स्वीकृत स्टैंडबाय स्टाफ का अनुरोध करें। एक सीट पर एक समय में एक ही बदलाव मान्य होता है और हर प्रतिस्थापन कर्मी ₹0 शुल्क पर अपनी सहमति दर्ज करता है।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ஷிப்ட் தொடங்கும் நேரத்தில் சில பணியாளர்கள் வாயிலுக்கு வரவில்லை என்றால் என்ன செய்வது?",
            "a": "கேட் மாற்றுப் பணியாளர் பகுதியைத் திறந்து தயார்நிலை பணியாளர்களைக் கோரவும். ஒரே நேரத்தில் ஒருவர் மட்டுமே இருக்கை மாற்றத்தை உறுதிப்படுத்த முடியும்; ஒவ்வொரு மாற்றுப் பணியாளரும் ₹0 கட்டணத்தில் சம்மதம் வழங்குவார்."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ಶಿಫ್ಟ್ ಆರಂಭದ ವೇಳೆಗೆ ಕೆಲವು ಸಿಬ್ಬಂದಿ ಗೇಟ್‌ಗೆ ಬರದಿದ್ದರೆ ಏನು ಮಾಡಬೇಕು?",
            "a": "ಗೇಟ್ ಬದಲಿ ವಿಭಾಗವನ್ನು ತೆರೆದು ಸಿದ್ಧ ಸಿಬ್ಬಂದಿಯನ್ನು ವಿನಂತಿಸಿ. ಒಂದೇ ಸಮಯದಲ್ಲಿ ಒಬ್ಬರು ಮಾತ್ರ ಸೀಟು ಬದಲಾವಣೆಯನ್ನು ದೃಢಪಡಿಸಬಹುದು ಮತ್ತು ಪ್ರತಿ ಬದಲಿ ಕಾರ್ಮಿಕರು ₹0 ಶುಲ್ಕದೊಂದಿಗೆ ಒಪ್ಪಿಗೆ ನೀಡುತ್ತಾರೆ."
          }
        }
      },
      {
        "id": "BUYER-FAQ-02",
        "topicTag": "BASEMENT_OFFLINE_RECOVERY",
        "repoRefs": [
          "src/components/SupervisorSignOffPad.tsx",
          "docs/GM25_PILOT_RUNBOOK.md"
        ],
        "locales": {
          "en": {
            "q": "Ballroom or basement Wi-Fi dropped for over 15 minutes during check-in. What should the supervisor do?",
            "a": "Worker scans stay queued offline without losing data. Once an outage exceeds 15 minutes, approve attendance on the Supervisor Sign-Off Pad—a different hotel supervisor must sign off (self-approval is blocked)."
          },
          "te": {
            "q": "బాల్‌రూమ్ లేదా బేస్‌మెంట్‌లో నెట్‌వర్క్ 15 నిమిషాలకు పైగా నిలిచిపోతే సూపర్‌వైజర్ ఏమి చేయాలి?",
            "a": "కార్మికుల స్కాన్లు ఆఫ్‌లైన్‌లో భద్రంగా క్యూలో ఉంటాయి. 15 నిమిషాలు దాటితే, సూపర్‌వైజర్ సైన్-ఆఫ్ ప్యాడ్‌లో మరో హోటల్ సూపర్‌వైజర్ ఆమోదించాలి (స్వీయ ఆమోదం అనుమతించబడదు)."
          },
          "hi": {
            "q": "चेक-इन के दौरान बॉलरूम या बेसमेंट नेटवर्क 15 मिनट से अधिक बंद रहे तो सुपरवाइज़र क्या करें?",
            "a": "कर्मियों के स्कैन ऑफ़लाइन सुरक्षित कतार में रहते हैं। 15 मिनट से अधिक आउटेज होने पर सुपरवाइज़र साइन-ऑफ़ पैड पर दूसरे होटल सुपरवाइज़र से स्वीकृति दर्ज कराएं (स्व-स्वीकृति वर्जित है)।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "பால்ரூம் அல்லது பேஸ்மெண்டில் 15 நிமிடங்களுக்கு மேல் நெட்வொர்க் இல்லாதபோது மேற்பார்வையாளர் என்ன செய்ய வேண்டும்?",
            "a": "பணியாளர் ஸ்கேன்கள் ஆஃப்லைனில் பாதுகாப்பாகச் சேமிக்கப்படும். 15 நிமிடங்களுக்கு மேல் சென்றால், மேற்பார்வையாளர் கையொப்பப் பலகையில் வேறொரு ஹோட்டல் மேற்பார்வையாளர் ஒப்புதல் அளிக்க வேண்டும் (சுய ஒப்புதல் தடைசெய்யப்பட்டுள்ளது)."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ಚೆಕ್-ಇನ್ ಸಮಯದಲ್ಲಿ ಬಾಲ್‌ರೂಮ್ ಅಥವಾ ಬೇಸ್‌ಮೆಂಟ್ ನೆಟ್‌ವರ್ಕ್ 15 ನಿಮಿಷಕ್ಕಿಂತ ಹೆಚ್ಚು ಕಡಿತಗೊಂಡರೆ ಏನು ಮಾಡಬೇಕು?",
            "a": "ಕಾರ್ಮಿಕರ ಸ್ಕ್ಯಾನ್‌ಗಳು ಆಫ್‌ಲೈನ್‌ನಲ್ಲಿ ಸುರಕ್ಷಿತವಾಗಿ ಉಳಿಯುತ್ತವೆ. 15 ನಿಮಿಷ ಮೀರಿದಾಗ ಮೇಲ್ವಿಚಾರಕರ ಸೈನ್-ಆಫ್ ಪ್ಯಾಡ್‌ನಲ್ಲಿ ಬೇರೊಬ್ಬ ಹೋಟೆಲ್ ಮೇಲ್ವಿಚಾರಕರು ಅನುಮೋದಿಸಬೇಕು (ಸ್ವಯಂ ಅನುಮೋದನೆಗೆ ಅವಕಾಶವಿಲ್ಲ)."
          }
        }
      },
      {
        "id": "BUYER-FAQ-03",
        "topicTag": "DUAL_CONTROL_MUSTER_CLOSE",
        "repoRefs": [
          "src/components/BuyerMusterPanel.tsx",
          "server/waveBApi.ts"
        ],
        "locales": {
          "en": {
            "q": "Why can’t the person who submitted the shift muster also finalize the shift close?",
            "a": "Dual-control governance requires Maker and Checker to be different people. Total accounted staff (verified worked + approved unfilled + replaced) must equal booked headcount before the muster locks."
          },
          "te": {
            "q": "షిఫ్ట్ మస్టర్‌ను సమర్పించిన వ్యక్తే షిఫ్ట్ క్లోజ్‌ను ఎందుకు పూర్తి చేయలేరు?",
            "a": "డ్యుయల్-కంట్రోల్ నియమం ప్రకారం మేకర్ మరియు చెకర్ వేర్వేరు వ్యక్తులై ఉండాలి. మస్టర్ లాక్ కావడానికి ముందు హాజరైనవారు, ఆమోదించిన ఖాళీలు మరియు ప్రత్యామ్నాయాల మొత్తం బుక్ చేసిన సంఖ్యతో సరిపోలాలి."
          },
          "hi": {
            "q": "शिफ्ट मस्टर सबमिट करने वाला व्यक्ति ही शिफ्ट क्लोज़ को अंतिम रूप क्यों नहीं दे सकता?",
            "a": "दोहरे नियंत्रण के तहत सबमिट करने वाला (मेकर) और स्वीकृति देने वाला (चेकर) अलग होने चाहिए। मस्टर लॉक होने से पहले सत्यापित, स्वीकृत रिक्त और प्रतिस्थापित संख्या बुक हेडकाउंट के बराबर होनी चाहिए।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ஷிப்ட் வருகைப் பதிவைச் சமர்ப்பித்தவரே ஏன் ஷிப்ட் முடிவையும் இறுதி செய்ய முடியாது?",
            "a": "இரட்டைக் கட்டுப்பாடு விதிப்படி சமர்ப்பிப்பவரும் ஒப்புதல் அளிப்பவரும் வெவ்வேறு நபர்களாக இருக்க வேண்டும். பதிவு பூட்டப்படுவதற்கு முன் மொத்த கணக்கு எண்ணிக்கை முன்பதிவு எண்ணிக்கையுடன் பொருந்த வேண்டும்."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ಶಿಫ್ಟ್ ಮಸ್ಟರ್ ಸಲ್ಲಿಸಿದವರೇ ಶಿಫ್ಟ್ ಮುಕ್ತಾಯವನ್ನು ಏಕೆ ಅಂತಿಮಗೊಳಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ?",
            "a": "ದ್ವಿ-ನಿಯಂತ್ರಣ ನಿಯಮದಂತೆ ಸಲ್ಲಿಸುವವರು ಮತ್ತು ಅನುಮೋದಿಸುವವರು ಬೇರೆ ಬೇರೆಯವರಾಗಿರಬೇಕು. ಮಸ್ಟರ್ ಲಾಕ್ ಆಗುವ ಮೊದಲು ಒಟ್ಟು ಲೆಕ್ಕವು ಬುಕ್ ಮಾಡಿದ ಸಂಖ್ಯೆಗೆ ಸಮನಾಗಿರಬೇಕು."
          }
        }
      },
      {
        "id": "BUYER-FAQ-04",
        "topicTag": "GST_INVOICING_AND_REBOOK",
        "repoRefs": [
          "server/waveEApi.ts",
          "server/invoicePdf.ts",
          "src/domain/v4BuyerRebookContract.ts"
        ],
        "locales": {
          "en": {
            "q": "How are GST tax invoices and worker wages handled on the hotel bill?",
            "a": "B2B invoices apply 18% GST (9% CGST + 9% SGST intra-state, or 18% IGST inter-state) using exact integer accounting, and issued invoices are never altered—any adjustment uses a credit or debit note. Workers pay ₹0 fee."
          },
          "te": {
            "q": "హోటల్ బిల్లులో GST పన్ను ఇన్‌వాయిస్‌లు మరియు కార్మికుల వేతనాలు ఎలా నిర్వహించబడతాయి?",
            "a": "B2B ఇన్‌వాయిస్‌లకు 18% GST (రాష్ట్రంలో 9% CGST + 9% SGST లేదా అంతర్రాష్ట్ర 18% IGST) వర్తిస్తుంది. జారీ చేసిన ఇన్‌వాయిస్‌ను మార్చకుండా క్రెడిట్/డెబిట్ నోట్ ఉపయోగిస్తారు. కార్మికుల ఫీజు ₹0."
          },
          "hi": {
            "q": "होटल बिल में GST टैक्स इनवॉइस और कर्मियों के वेतन का हिसाब कैसे होता है?",
            "a": "B2B इनवॉइस पर 18% GST (अंतर-राज्य 18% IGST या राज्य के भीतर 9% CGST + 9% SGST) लागू होता है। जारी इनवॉइस में बदलाव नहीं होता; किसी सुधार के लिए क्रेडिट या डेबिट नोट जारी होता है। कर्मियों का शुल्क ₹0 है।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ஹோட்டல் பில்லில் GST வரி பில்களும் பணியாளர் ஊதியமும் எவ்வாறு கையாளப்படுகின்றன?",
            "a": "B2B பில்களில் 18% GST (மாநிலத்திற்குள் 9% CGST + 9% SGST அல்லது வெளி மாநிலம் 18% IGST) துல்லியமாகக் கணக்கிடப்படுகிறது. வெளியிட்ட பில் மாற்றப்படாது; திருத்தங்களுக்கு கிரெடிட் அல்லது டெபிட் நோட் பயன்படும். பணியாளர் கட்டணம் ₹0."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ಹೋಟೆಲ್ ಬಿಲ್‌ನಲ್ಲಿ GST ತೆರಿಗೆ ಇನ್‌ವಾಯ್ಸ್ ಮತ್ತು ಕಾರ್ಮಿಕರ ವೇತನವನ್ನು ಹೇಗೆ ನಿರ್ವಹಿಸಲಾಗುತ್ತದೆ?",
            "a": "B2B ಇನ್‌ವಾಯ್ಸ್‌ಗಳಿಗೆ 18% GST (ರಾಜ್ಯದೊಳಗೆ 9% CGST + 9% SGST ಅಥವಾ ಅಂತರರಾಜ್ಯ 18% IGST) ಅನ್ವಯವಾಗುತ್ತದೆ. ನೀಡಿದ ಇನ್‌ವಾಯ್ಸ್ ಬದಲಾಗುವುದಿಲ್ಲ; ತಿದ್ದುಪಡಿಗೆ ಕ್ರೆಡಿಟ್ ಅಥವಾ ಡೆಬಿಟ್ ನೋಟ್ ಬಳಸಲಾಗುತ್ತದೆ. ಕಾರ್ಮಿಕರ ಶುಲ್ಕ ₹0."
          }
        }
      }
    ],
    "AGENCY": [
      {
        "id": "AGENCY-FAQ-01",
        "topicTag": "STATUTORY_COMPLIANCE_HOLD",
        "repoRefs": [
          "server/gm25/gm25EpfoEsicAdapter.ts",
          "server/v4AgencyComplianceExpiryEngine.ts",
          "docs/GM25_PILOT_RUNBOOK.md"
        ],
        "locales": {
          "en": {
            "q": "Why is our dispatch or settlement held when an EPFO TRRN, ESIC challan, or PSARA licence expires?",
            "a": "Expired statutory licences or unverified EPFO/ESIC periods fail closed to protect workers and hotel clients. Upload renewed masked documents (for example UAN-XXXX-9012, ESIC-XXXX-4410) for admin review; never upload raw Aadhaar or PAN numbers."
          },
          "te": {
            "q": "EPFO TRRN, ESIC చలాన్ లేదా PSARA లైసెన్స్ గడువు ముగిసినప్పుడు మా డిస్పాచ్ లేదా సెటిల్మెంట్ ఎందుకు ఆగుతుంది?",
            "a": "కార్మికులు మరియు హోటళ్ల భద్రత కోసం గడువు ముగిసిన పత్రాలపై సిస్టమ్ ఆటోమేటిక్‌గా ఆపుతుంది. దయచేసి మాస్క్ చేసిన కొత్త పత్రాలను (ఉదా. UAN-XXXX-9012) అప్‌లోడ్ చేయండి; పూర్తి ఆధార్ లేదా PAN నంబర్లు ఇవ్వకండి."
          },
          "hi": {
            "q": "EPFO TRRN, ESIC चालान या PSARA लाइसेंस समाप्त होने पर हमारा डिस्पैच या सेटलमेंट क्यों रुक जाता है?",
            "a": "कर्मियों और होटल सुरक्षा के लिए अवधि समाप्त दस्तावेज़ों पर स्वतः रोक लगती है। कृपया मास्क्ड नवीनीकृत दस्तावेज़ (जैसे UAN-XXXX-9012, ESIC-XXXX-4410) अपलोड करें; कभी भी पूरा आधार या PAN नंबर न लिखें।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "EPFO TRRN, ESIC சலான் அல்லது PSARA உரிமம் காலாவதியானால் எங்கள் பணியாளர் அனுப்புதல் அல்லது தீர்வு ஏன் நிறுத்தப்படுகிறது?",
            "a": "பணியாளர் மற்றும் ஹோட்டல் பாதுகாப்பிற்காக காலாவதியான ஆவணங்களில் கணினி தானாக நிறுத்தும். புதுப்பிக்கப்பட்ட மறைக்கப்பட்ட குறிப்புகளை (எ.கா. UAN-XXXX-9012) பதிவேற்றவும்; முழு ஆதார் அல்லது PAN எண்களை இடாதீர்கள்."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "EPFO TRRN, ESIC ಚಲನ್ ಅಥವಾ PSARA ಪರವಾನಗಿ ಅವಧಿ ಮುಗಿದಾಗ ನಮ್ಮ ರವಾನೆ ಅಥವಾ ಪಾವತಿ ಏಕೆ ತಡೆಹಿಡಿಯಲ್ಪಡುತ್ತದೆ?",
            "a": "ಕಾರ್ಮಿಕರು ಮತ್ತು ಹೋಟೆಲ್ ಸುರಕ್ಷತೆಗಾಗಿ ಅವಧಿ ಮೀರಿದ ದಾಖಲೆಗಳ ಮೇಲೆ ತಡೆ ವಿಧಿಸಲಾಗುತ್ತದೆ. ನವೀಕರಿಸಿದ ಮಾಸ್ಕ್ ಮಾಡಿದ ದಾಖಲೆಗಳನ್ನು (ಉದಾ. UAN-XXXX-9012) ಅಪ್‌ಲೋಡ್ ಮಾಡಿ; ಪೂರ್ಣ ಆಧಾರ್ ಅಥವಾ PAN ಸಂಖ್ಯೆಗಳನ್ನು ನಮೂದಿಸಬೇಡಿ."
          }
        }
      },
      {
        "id": "AGENCY-FAQ-02",
        "topicTag": "CSV_ROSTER_IMPORT",
        "repoRefs": [
          "src/components/AgencyCsvImportPanel.tsx",
          "server/wavePApi.ts"
        ],
        "locales": {
          "en": {
            "q": "Our agency CSV upload rejected some worker rows—why?",
            "a": "The importer validates Indian phone formatting, detects duplicate numbers, blocks spreadsheet formula characters (`=`, `+`, `-`, `@`), and rejects raw 12-digit Aadhaar or PAN entries. Fix flagged rows in preview before importing."
          },
          "te": {
            "q": "మా ఏజెన్సీ CSV అప్‌లోడ్‌లో కొన్ని కార్మికుల వరుసలు ఎందుకు తిరస్కరించబడ్డాయి?",
            "a": "ఇంపోర్టర్ భారతీయ ఫోన్ నంబర్ ఫార్మాట్, డూప్లికేట్ నంబర్లు, ఫార్ములా అక్షరాలు మరియు పూర్తి ఆధార్/PAN ఉన్న వరుసలను తనిఖీ చేసి ఆపుతుంది. దిగుమతికి ముందు ప్రివ్యూలో తప్పులను సరిదిద్దండి."
          },
          "hi": {
            "q": "हमारी एजेंसी CSV अपलोड में कुछ कर्मियों की पंक्तियाँ अस्वीकार क्यों हुईं?",
            "a": "इम्पोर्टर भारतीय फ़ोन प्रारूप, डुप्लिकेट नंबर, स्प्रेडशीट फ़ॉर्मूला चिह्नों और पूरे आधार/PAN वाली प्रविष्टियों को रोकता है। सबमिट करने से पहले प्रीव्यू में चिह्नित पंक्तियाँ सुधारें।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "எங்கள் ஏஜென்சி CSV பதிவேற்றத்தில் சில பணியாளர் வரிசைகள் ஏன் நிராகரிக்கப்பட்டன?",
            "a": "பயன்பாடு இந்திய தொலைபேசி வடிவம், நகல் எண்கள், சூத்திரக் குறியீடுகள் மற்றும் முழு ஆதார்/PAN உள்ள வரிசைகளைத் தடுக்கிறது. இறக்குமதிக்கு முன் முன்னோட்டத்தில் அவற்றைத் திருத்தவும்."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ನಮ್ಮ ಏಜೆನ್ಸಿ CSV ಅಪ್‌ಲೋಡ್‌ನಲ್ಲಿ ಕೆಲವು ಕಾರ್ಮಿಕರ ಸಾಲುಗಳು ಏಕೆ ತಿರಸ್ಕೃತಗೊಂಡವು?",
            "a": "ಇಂಪೋರ್ಟರ್ ಭಾರತೀಯ ಫೋನ್ ಸ್ವರೂಪ, ನಕಲಿ ಸಂಖ್ಯೆಗಳು, ಫಾರ್ಮುಲಾ ಚಿಹ್ನೆಗಳು ಮತ್ತು ಪೂರ್ಣ ಆಧಾರ್/PAN ನಮೂದುಗಳನ್ನು ತಡೆಯುತ್ತದೆ. ಆಮದು ಮಾಡುವ ಮೊದಲು ಮುನ್ನೋಟದಲ್ಲಿ ಸರಿಪಡಿಸಿ."
          }
        }
      },
      {
        "id": "AGENCY-FAQ-03",
        "topicTag": "RECOVERY_SPLIT_AND_ZERO_WORKER_FEE",
        "repoRefs": [
          "src/domain/commercial.ts",
          "server/waveIApi.ts",
          "docs/GM25_PILOT_RUNBOOK.md"
        ],
        "locales": {
          "en": {
            "q": "Can any no-show recovery fee or GST deduction ever be charged to a worker?",
            "a": "Never. Worker fee is permanently ₹0 by code and database constraint. Commercial GST, TDS, and any verified 55%/45% recovery split settle strictly between Buyer and Agency—never deducted from worker wages."
          },
          "te": {
            "q": "నో-షో రికవరీ లేదా GST కోతను కార్మికుని వేతనం నుండి తగ్గించవచ్చా?",
            "a": "ఎప్పటికీ లేదు. కార్మికుల ఫీజు కోడ్ మరియు డేటాబేస్ నియమాల ప్రకారం ఎల్లప్పుడూ ₹0. GST, TDS మరియు 55%/45% రికవరీ విభజన హోటల్ మరియు ఏజెన్సీ మధ్య మాత్రమే ఉంటాయి—కార్మికుల జీతం నుండి కాదు."
          },
          "hi": {
            "q": "क्या किसी नो-शो रिकवरी या GST कटौती का भार कर्मी के वेतन पर डाला जा सकता है?",
            "a": "कदापि नहीं। सिस्टम और डेटाबेस स्तर पर कर्मी शुल्क स्थायी रूप से ₹0 है। GST, TDS और 55%/45% रिकवरी केवल होटल और एजेंसी के बीच तय होती है—कर्मी के वेतन से कोई कटौती नहीं होती।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "பணிக்கு வராததற்கான இழப்பீடு அல்லது GST பிடித்தம் பணியாளர் ஊதியத்தில் பிடிக்கப்படுமா?",
            "a": "ஒருபோதும் இல்லை. பணியாளர் கட்டணம் நிரந்தரமாக ₹0 ஆகும். GST, TDS மற்றும் 55%/45% பகிர்வு ஹோட்டல் மற்றும் ஏஜென்சிக்கு இடையே மட்டுமே—பணியாளர் சம்பளத்திலிருந்து அல்ல."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ನೋ-ಶೋ ವಸೂಲಾತಿ ಅಥವಾ GST ಕಡಿತವನ್ನು ಕಾರ್ಮಿಕರ ವೇತನದಿಂದ ಕಡಿತಗೊಳಿಸಬಹುದೇ?",
            "a": "ಎಂದಿಗೂ ಇಲ್ಲ. ಕಾರ್ಮಿಕರ ಶುಲ್ಕ ಶಾಶ್ವತವಾಗಿ ₹0 ಆಗಿದೆ. GST, TDS ಮತ್ತು 55%/45% ಹಂಚಿಕೆ ಹೋಟೆಲ್ ಮತ್ತು ಏಜೆನ್ಸಿ ನಡುವೆ ಮಾತ್ರ ಇರುತ್ತದೆ—ಕಾರ್ಮಿಕರ ವೇತನದಿಂದಲ್ಲ."
          }
        }
      },
      {
        "id": "AGENCY-FAQ-04",
        "topicTag": "PENDING_PROVIDER_SETTLEMENT_STATUS",
        "repoRefs": [
          "docs/GM25_PILOT_RUNBOOK.md",
          "docs/STAGING_READINESS_CHECKLIST.md"
        ],
        "locales": {
          "en": {
            "q": "Why does a settlement batch show ‘Pending Provider Confirmation’?",
            "a": "Bank UTR settlement marks as complete only after live banking credentials and webhook confirmation reconcile cleanly. During early pilot cycles, approved payouts display this honest status until live bank confirmation arrives."
          },
          "te": {
            "q": "సెటిల్మెంట్ బ్యాచ్ ‘ప్రొవైడర్ నిర్ధారణ పెండింగ్‌లో ఉంది’ అని ఎందుకు చూపుతోంది?",
            "a": "లైవ్ బ్యాంకింగ్ ఆధారాలు మరియు UTR నిర్ధారణ పూర్తయిన తర్వాతే సెటిల్మెంట్ పూర్తయినట్లు చూపబడుతుంది. లైవ్ బ్యాంక్ నిర్ధారణ వచ్చే వరకు ఈ స్థితి స్పష్టంగా కనిపిస్తుంది."
          },
          "hi": {
            "q": "सेटलमेंट बैच में ‘प्रदाता पुष्टि लंबित’ (Pending Provider Confirmation) क्यों दिख रहा है?",
            "a": "लाइव बैंकिंग क्रेडेंशियल और बैंक UTR पुष्टि मिलने के बाद ही सेटलमेंट पूर्ण माना जाता है। तब तक पारदर्शिता के लिए यही स्थिति दिखाई जाती है।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "தீர்வு தொகுப்பில் ‘வழங்குநர் உறுதிப்படுத்தல் நிலுவையில்’ என்று ஏன் காட்டுகிறது?",
            "a": "நேரடி வங்கி சான்றுகள் மற்றும் UTR உறுதிப்படுத்தல் முடிந்த பிறகே தீர்வு முடிந்ததாகக் காட்டப்படும். அதுவரை வெளிப்படையாக இந்த நிலை காண்பிக்கப்படும்."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ಪಾವತಿ ಬ್ಯಾಚ್‌ನಲ್ಲಿ ‘ಪೂರೈಕೆದಾರರ ದೃಢೀಕರಣ ಬಾಕಿ ಇದೆ’ ಎಂದು ಏಕೆ ತೋರಿಸುತ್ತದೆ?",
            "a": "ನೇರ ಬ್ಯಾಂಕ್ ದೃಢೀಕರಣ ಮತ್ತು UTR ಹೊಂದಾಣಿಕೆ ಪೂರ್ಣಗೊಂಡ ನಂತರವೇ ಪಾವತಿ ಪೂರ್ಣಗೊಂಡಿದೆ ಎಂದು ತೋರಿಸಲಾಗುತ್ತದೆ. ಅಲ್ಲಿಯವರೆಗೆ ಈ ಸ್ಥಿತಿಯನ್ನು ಪಾರದರ್ಶಕವಾಗಿ ತೋರಿಸಲಾಗುತ್ತದೆ."
          }
        }
      }
    ],
    "WORKER": [
      {
        "id": "WORKER-FAQ-01",
        "topicTag": "ZERO_FEE_DIRECT_BANK_DBT",
        "repoRefs": [
          "src/views/ProductShellView.tsx",
          "server/v4BankUpiValidationGuard.ts"
        ],
        "locales": {
          "en": {
            "q": "How much fee is cut from my shift pay, and is there an app wallet?",
            "a": "₹0 fee is cut—always. There is NO app wallet; your full pay goes straight to your verified bank account via direct bank transfer (DBT)."
          },
          "te": {
            "q": "నా షిఫ్ట్ జీతంలో ఎంత ఫీజు కట్ అవుతుంది? యాప్ వాలెట్ ఉందా?",
            "a": "ఎల్లప్పుడూ ₹0 ఫీజు—రూపాయి కూడా కట్ కాదు. యాప్ వాలెట్ లేదు; మీ పూర్తి జీతం నేరుగా మీ బ్యాంక్ ఖాతాకు (DBT) వస్తుంది."
          },
          "hi": {
            "q": "मेरी शिफ्ट कमाई से कितना शुल्क काटा जाता है, और क्या इसमें कोई ऐप वॉलेट है?",
            "a": "हमेशा ₹0 शुल्क कटता है—कोई कटौती नहीं। कोई ऐप वॉलेट नहीं है; आपका पूरा वेतन सीधे आपके सत्यापित बैंक खाते (DBT) में आता है।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "என் ஷிப்ட் ஊதியத்தில் எவ்வளவு கட்டணம் பிடிக்கப்படும்? ஆப் வாலட் உள்ளதா?",
            "a": "எப்போதும் ₹0 கட்டணம்—எதுவும் பிடிக்கப்படாது. ஆப் வாலட் இல்லை; உங்கள் முழு ஊதியமும் நேரடியாக உங்கள் வங்கிக் கணக்கிற்கு (DBT) வரும்."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ನನ್ನ ಶಿಫ್ಟ್ ವೇತನದಿಂದ ಎಷ್ಟು ಶುಲ್ಕ ಕಡಿತವಾಗುತ್ತದೆ ಮತ್ತು ಆ್ಯಪ್ ವ್ಯಾಲೆಟ್ ಇದೆಯೇ?",
            "a": "ಯಾವಾಗಲೂ ₹0 ಶುಲ್ಕ—ಯಾವುದೇ ಕಡಿತವಿಲ್ಲ. ಆ್ಯಪ್ ವ್ಯಾಲೆಟ್ ಇಲ್ಲ; ನಿಮ್ಮ ಪೂರ್ಣ ವೇತನವು ನೇರವಾಗಿ ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ (DBT) ಬರುತ್ತದೆ."
          }
        }
      },
      {
        "id": "WORKER-FAQ-02",
        "topicTag": "QR_SCAN_AND_BASEMENT_OFFLINE",
        "repoRefs": [
          "src/components/QrCameraScannerPanel.tsx",
          "src/domain/offlineActionQueue.ts",
          "docs/ANDROID_FIELD_QA_AND_OFFLINE_SYNC_PLAYBOOK.md"
        ],
        "locales": {
          "en": {
            "q": "What if there is no mobile signal in the hotel basement when I scan the gate QR?",
            "a": "Scan normally inside the 15-minute gate window—your check-in saves safely offline and syncs once signal returns. If the outage lasts over 15 minutes, ask the hotel gate supervisor to sign off on their Supervisor Pad."
          },
          "te": {
            "q": "హోటల్ బేస్‌మెంట్‌లో గేట్ QR స్కాన్ చేసేటప్పుడు సిగ్నల్ లేకపోతే ఏమి చేయాలి?",
            "a": "15 నిమిషాల గేట్ సమయంలో సాధారణంగా స్కాన్ చేయండి—మీ హాజరు ఆఫ్‌లైన్‌లో భద్రంగా సేవ్ అవుతుంది. 15 నిమిషాలకు పైగా సిగ్నల్ లేకపోతే, హోటల్ గేట్ సూపర్‌వైజర్ ప్యాడ్‌పై సంతకం చేయించుకోండి."
          },
          "hi": {
            "q": "होटल बेसमेंट में गेट QR स्कैन करते समय मोबाइल नेटवर्क न हो तो क्या करें?",
            "a": "15 मिनट के भीतर सामान्य रूप से स्कैन करें—आपकी हाजिरी ऑफ़लाइन सुरक्षित हो जाती है और नेटवर्क आते ही सिंक होगी। 15 मिनट से अधिक देर होने पर गेट सुपरवाइज़र से पैड पर स्वीकृति लें।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ஹோட்டல் பேஸ்மெண்டில் கேட் QR ஸ்கேன் செய்யும்போது சிக்னல் இல்லாவிட்டால் என்ன செய்வது?",
            "a": "15 நிமிட நேரத்திற்குள் சாதாரணமாக ஸ்கேன் செய்யுங்கள்—உங்கள் வருகை ஆஃப்லைனில் பாதுகாப்பாகச் சேமிக்கப்படும். 15 நிமிடங்களுக்கு மேல் சிக்னல் இல்லையெனில் ஹோட்டல் கேட் மேற்பார்வையாளரிடம் ஒப்புதல் பெறவும்."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ಹೋಟೆಲ್ ಬೇಸ್‌ಮೆಂಟ್‌ನಲ್ಲಿ ಗೇಟ್ QR ಸ್ಕ್ಯಾನ್ ಮಾಡುವಾಗ ನೆಟ್‌ವರ್ಕ್ ಇಲ್ಲದಿದ್ದರೆ ಏನು ಮಾಡಬೇಕು?",
            "a": "15 ನಿಮಿಷಗಳ ಒಳಗೆ ಸಾಮಾನ್ಯವಾಗಿ ಸ್ಕ್ಯಾನ್ ಮಾಡಿ—ನಿಮ್ಮ ಹಾಜರಾತಿ ಆಫ್‌ಲೈನ್‌ನಲ್ಲಿ ಸುರಕ್ಷಿತವಾಗಿ ಉಳಿಯುತ್ತದೆ. 15 ನಿಮಿಷಕ್ಕಿಂತ ಹೆಚ್ಚು ನೆಟ್‌ವರ್ಕ್ ಇಲ್ಲದಿದ್ದರೆ ಗೇಟ್ ಮೇಲ್ವಿಚಾರಕರ ಪ್ಯಾಡ್‌ನಲ್ಲಿ ಅನುಮೋದನೆ ಪಡೆಯಿರಿ."
          }
        }
      },
      {
        "id": "WORKER-FAQ-03",
        "topicTag": "EMERGENCY_SOS_AND_112",
        "repoRefs": [
          "src/components/SafetySosIncidentsPanel.tsx",
          "server/safetySosApi.ts"
        ],
        "locales": {
          "en": {
            "q": "I feel unsafe or need urgent help during a shift. What happens when I press SOS?",
            "a": "Your SOS alert sends immediately with zero extra verification steps so safety staff respond right away. If you are in immediate physical danger, tap Call 112 or dial 112."
          },
          "te": {
            "q": "షిఫ్ట్‌లో అసౌకర్యంగా లేదా ప్రమాదంగా అనిపించి SOS నొక్కితే ఏమవుతుంది?",
            "a": "ఎలాంటి ఆలస్యం లేకుండా మీ SOS అలర్ట్ వెంటనే వెళ్తుంది. తక్షణ శారీరక ప్రమాదం ఉంటే 112 కు కాల్ చేయండి."
          },
          "hi": {
            "q": "शिफ्ट के दौरान असुरक्षित महसूस होने पर SOS दबाने से क्या होता है?",
            "a": "बिना किसी अतिरिक्त देरी के आपका SOS अलर्ट तुरंत सुरक्षा टीम तक पहुँचता है। तत्काल शारीरिक खतरे में सीधे 112 पर कॉल करें।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ஷிப்டின்போது பாதுகாப்பற்றதாக உணர்ந்து SOS அழுத்தினால் என்ன நடக்கும்?",
            "a": "கூடுதல் தாமதமின்றி உங்கள் SOS எச்சரிக்கை உடனடியாகச் செல்லும். உடனடி ஆபத்து ஏற்பட்டால் 112 என்ற எண்ணை அழைக்கவும்."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ಶಿಫ್ಟ್ ಸಮಯದಲ್ಲಿ ಅಸುರಕ್ಷಿತವೆನಿಸಿ SOS ಒತ್ತಿದರೆ ಏನಾಗುತ್ತದೆ?",
            "a": "ಯಾವುದೇ ಹೆಚ್ಚುವರಿ ವಿಳಂಬವಿಲ್ಲದೆ ನಿಮ್ಮ SOS ಎಚ್ಚರಿಕೆ ತಕ್ಷಣ ತಲುಪುತ್ತದೆ. ತುರ್ತು ಅಪಾಯವಿದ್ದಲ್ಲಿ 112 ಕ್ಕೆ ಕರೆ ಮಾಡಿ."
          }
        }
      },
      {
        "id": "WORKER-FAQ-04",
        "topicTag": "FAIRNESS_APPEAL_AND_PRIVACY",
        "repoRefs": [
          "src/components/SafetySosIncidentsPanel.tsx",
          "server/waveIApi.ts",
          "server/v4DisputeEvidencePackVerifier.ts"
        ],
        "locales": {
          "en": {
            "q": "How do I challenge an unfair absence or short pay, and should I write my Aadhaar/OTP?",
            "a": "Open Fairness Appeals and submit your concern at ₹0 fee—neutral review happens without self-approval by the original reporter. Never write your Aadhaar, PAN, OTP, UPI PIN, or full phone number in the appeal box."
          },
          "te": {
            "q": "అన్యాయమైన గైర్హాజరు లేదా తక్కువ జీతంపై అప్పీల్ ఎలా చేయాలి? ఆధార్/OTP రాయాలా?",
            "a": "ఫెయిర్‌నెస్ అప్పీల్స్‌లోకి వెళ్లి ₹0 ఫీజుతో ఫిర్యాదు చేయండి. బాక్స్‌లో ఎప్పుడూ ఆధార్, PAN, OTP లేదా పూర్తి ఫోన్ నంబర్ రాయకండి."
          },
          "hi": {
            "q": "गलत अनुपस्थिति या कम भुगतान के खिलाफ अपील कैसे करें, और क्या आधार/OTP लिखना है?",
            "a": "फ़ेयरनेस अपील्स खोलकर ₹0 शुल्क में अपनी अपील दर्ज करें—इसकी निष्पक्ष जांच होती है। बॉक्स में कभी भी आधार, PAN, OTP या पूरा फ़ोन नंबर न लिखें।"
          },
          "ta": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "தவறான ஆப்சென்ட் அல்லது குறைந்த சம்பளத்திற்கு மேல்முறையீடு செய்வது எப்படி? ஆதார்/OTP எழுத வேண்டுமா?",
            "a": "நியாய மேல்முறையீடு பகுதியைத் திறந்து ₹0 கட்டணத்தில் சமர்ப்பிக்கவும். பெட்டியில் ஒருபோதும் ஆதார், PAN, OTP அல்லது முழு தொலைபேசி எண்ணை எழுதாதீர்கள்."
          },
          "kn": {
            "reviewStatus": "PENDING_NATIVE_QA",
            "q": "ತಪ್ಪಾದ ಗೈರುಹಾಜರಿ ಅಥವಾ ಕಡಿಮೆ ವೇತನದ ವಿರುದ್ಧ ಮೇಲ್ಮನವಿ ಸಲ್ಲಿಸುವುದು ಹೇಗೆ? ಆಧಾರ್/OTP ಬರೆಯಬೇಕೇ?",
            "a": "ನ್ಯಾಯಯುತ ಮೇಲ್ಮನವಿ ತೆರೆದು ₹0 ಶುಲ್ಕದಲ್ಲಿ ಸಲ್ಲಿಸಿ. ಬಾಕ್ಸ್‌ನಲ್ಲಿ ಎಂದಿಗೂ ಆಧಾರ್, PAN, OTP ಅಥವಾ ಪೂರ್ಣ ಫೋನ್ ಸಂಖ್ಯೆ ಬರೆಯಬೇಡಿ."
          }
        }
      }
    ]
  },
  "escalationTemplates": [
    {
      "templateId": "ESC-01-SOS-URGENT",
      "severity": "SEV_1_IMMEDIATE",
      "slaMinutes": 2,
      "routeChain": "Worker -> Venue Security Lead & Tenant Admin (immediate, zero MFA delay; call 112 if physical danger)",
      "piiSafetyRule": "Do NOT include raw Aadhaar, PAN, OTP, UPI, or unmasked phone numbers; use assignment_id and zone label only.",
      "locales": {
        "en": {
          "subject": "[URGENT SOS] Shift {{booking_id}} · Zone {{zone_code}}",
          "body": "Immediate safety alert raised for assignment {{assignment_id}} at {{venue_label}}. Safety Lead & Ops HQ notified immediately. Confirm worker safety status, call 112 if emergency, and log resolution code."
        },
        "te": {
          "subject": "[తక్షణ SOS] షిఫ్ట్ {{booking_id}} · జోన్ {{zone_code}}",
          "body": "{{venue_label}} వద్ద అసైన్‌మెంట్ {{assignment_id}} కోసం తక్షణ భద్రతా హెచ్చరిక వచ్చింది. భద్రతా బృందానికి వెంటనే సమాచారం వెళ్లింది. కార్మికుని క్షేమాన్ని నిర్ధారించి అవసరమైతే 112 కు కాల్ చేయండి."
        },
        "hi": {
          "subject": "[तत्काल SOS] शिफ्ट {{booking_id}} · ज़ोन {{zone_code}}",
          "body": "{{venue_label}} पर असाइनमेंट {{assignment_id}} के लिए तत्काल सुरक्षा अलर्ट जारी हुआ है। सुरक्षा प्रमुख व ऑप्स मुख्यालय को तुरंत सूचित किया गया है। कर्मी की सुरक्षा जांचें और आपात स्थिति में 112 पर कॉल करें।"
        },
        "ta": {
          "reviewStatus": "PENDING_NATIVE_QA",
          "subject": "[அவசர SOS] ஷிப்ட் {{booking_id}} · மண்டலம் {{zone_code}}",
          "body": "{{venue_label}} இடத்தில் {{assignment_id}} பணிக்காக உடனடி பாதுகாப்பு எச்சரிக்கை அனுப்பப்பட்டுள்ளது. பாதுகாப்புக் குழுவுக்கு உடனடியாகத் தெரிவிக்கப்பட்டது; அவசரமானால் 112 அழைக்கவும்."
        },
        "kn": {
          "reviewStatus": "PENDING_NATIVE_QA",
          "subject": "[ತುರ್ತು SOS] ಶಿಫ್ಟ್ {{booking_id}} · ವಲಯ {{zone_code}}",
          "body": "{{venue_label}} ಸ್ಥಳದಲ್ಲಿ {{assignment_id}} ಕಾರ್ಯಕ್ಕಾಗಿ ತಕ್ಷಣದ ಸುರಕ್ಷತಾ ಎಚ್ಚರಿಕೆ ಬಂದಿದೆ. ಸುರಕ್ಷತಾ ತಂಡಕ್ಕೆ ತಕ್ಷಣ ತಿಳಿಸಲಾಗಿದೆ; ತುರ್ತು ಸಂದರ್ಭದಲ್ಲಿ 112 ಕ್ಕೆ ಕರೆ ಮಾಡಿ."
        }
      }
    },
    {
      "templateId": "ESC-02-OFFLINE-SUPERVISOR-RECOVERY",
      "severity": "SEV_2_URGENT",
      "slaMinutes": 15,
      "routeChain": "Gate / Worker (>15m outage) -> Buyer Floor Supervisor (distinct checker != worker)",
      "piiSafetyRule": "Use masked worker ref (e.g. WK-****12) and queue item ID; zero raw phone/Aadhaar.",
      "locales": {
        "en": {
          "subject": "[>15m Offline Recovery] Booking {{booking_id}} · Queued Item {{client_action_id}}",
          "body": "Connectivity outage exceeded the 15-minute QR window for masked worker {{worker_ref}} at {{venue_label}}. Please verify physical presence and approve on Supervisor Sign-Off Pad (distinct supervisor required)."
        },
        "te": {
          "subject": "[15ని+ ఆఫ్‌లైన్ రికవరీ] బుకింగ్ {{booking_id}} · ఐటెమ్ {{client_action_id}}",
          "body": "{{venue_label}} వద్ద {{worker_ref}} కార్మికునికి QR 15 నిమిషాల సమయం దాటింది. ప్రత్యక్ష హాజరును పరిశీలించి సూపర్‌వైజర్ సైన్-ఆఫ్ ప్యాడ్‌పై ఆమోదించండి (వేరే సూపర్‌వైజర్ అవసరం)."
        },
        "hi": {
          "subject": "[15मि+ ऑफ़लाइन रिकवरी] बुकिंग {{booking_id}} · आईडी {{client_action_id}}",
          "body": "{{venue_label}} पर मास्क्ड कर्मी {{worker_ref}} के लिए 15 मिनट की QR सीमा पार हो गई है। कृपया भौतिक उपस्थिति सत्यापित कर सुपरवाइज़र साइन-ऑफ़ पैड पर अलग सुपरवाइज़र से स्वीकृति दें।"
        },
        "ta": {
          "reviewStatus": "PENDING_NATIVE_QA",
          "subject": "[15நிமி+ ஆஃப்லைன் மீட்பு] முன்பதிவு {{booking_id}} · {{client_action_id}}",
          "body": "{{venue_label}} இடத்தில் {{worker_ref}} பணியாளருக்கு 15 நிமிட QR நேரம் முடிந்துவிட்டது. நேரடி வருகையைச் சரிபார்த்து மேற்பார்வையாளர் கையொப்பப் பலகையில் வேறொரு மேற்பார்வையாளர் ஒப்புதல் அளிக்கவும்."
        },
        "kn": {
          "reviewStatus": "PENDING_NATIVE_QA",
          "subject": "[15ನಿ+ ಆಫ್‌ಲೈನ್ ಮರುಪಡೆಯುವಿಕೆ] ಬುಕಿಂಗ್ {{booking_id}} · {{client_action_id}}",
          "body": "{{venue_label}} ನಲ್ಲಿ {{worker_ref}} ಕಾರ್ಮಿಕರಿಗೆ 15 ನಿಮಿಷಗಳ QR ಅವಧಿ ಮೀರಿದೆ. ನೇರ ಹಾಜರಾತಿ ಪರಿಶೀಲಿಸಿ ಬೇರೊಬ್ಬ ಮೇಲ್ವಿಚಾರಕರಿಂದ ಸೈನ್-ಆಫ್ ಪ್ಯಾಡ್‌ನಲ್ಲಿ ಅನುಮೋದಿಸಿ."
        }
      }
    },
    {
      "templateId": "ESC-03-STANDBY-NOSHOW-SLA",
      "severity": "SEV_2_URGENT",
      "slaMinutes": 15,
      "routeChain": "SlaEscalationStateMachine (WARN_15M -> ESCALATED_L1 -> ESCALATED_L2 +15m -> BREACHED +30m) -> Agency Coordinator & Ops HQ",
      "piiSafetyRule": "Specify booking_id, shortfall_count, and swap_id only; no raw worker PII.",
      "locales": {
        "en": {
          "subject": "[SLA {{sla_state}}] Gate Shortfall {{shortfall_count}} · Booking {{booking_id}}",
          "body": "Gate shortfall of {{shortfall_count}} crew on booking {{booking_id}} at {{venue_label}} has entered {{sla_state}}. Dispatch consented standby crew now at ₹0 worker fee; concurrent seat swaps use single-winner CAS protection."
        },
        "te": {
          "subject": "[SLA {{sla_state}}] గేట్ కొరత {{shortfall_count}} · బుకింగ్ {{booking_id}}",
          "body": "{{venue_label}} బుకింగ్ {{booking_id}} లో {{shortfall_count}} మంది సిబ్బంది కొరత {{sla_state}} దశకు చేరింది. ₹0 కార్మిక ఫీజుతో సమ్మతి ఉన్న స్టాండ్‌బై సిబ్బందిని వెంటనే పంపండి."
        },
        "hi": {
          "subject": "[SLA {{sla_state}}] गेट कमी {{shortfall_count}} · बुकिंग {{booking_id}}",
          "body": "{{venue_label}} की बुकिंग {{booking_id}} में {{shortfall_count}} कर्मियों की कमी {{sla_state}} स्तर पर है। कृपया ₹0 कर्मी शुल्क पर सहमति प्राप्त स्टैंडबाय स्टाफ तुरंत भेजें।"
        },
        "ta": {
          "reviewStatus": "PENDING_NATIVE_QA",
          "subject": "[SLA {{sla_state}}] வாயில் பற்றாக்குறை {{shortfall_count}} · {{booking_id}}",
          "body": "{{venue_label}} முன்பதிவு {{booking_id}} இல் {{shortfall_count}} பணியாளர் பற்றாக்குறை {{sla_state}} நிலையை அடைந்துள்ளது. ₹0 கட்டணத்தில் சம்மதம் பெற்ற தயார்நிலை பணியாளர்களை உடனடியாக அனுப்பவும்."
        },
        "kn": {
          "reviewStatus": "PENDING_NATIVE_QA",
          "subject": "[SLA {{sla_state}}] ಗೇಟ್ ಕೊರತೆ {{shortfall_count}} · ಬುಕಿಂಗ್ {{booking_id}}",
          "body": "{{venue_label}} ಬುಕಿಂಗ್ {{booking_id}} ನಲ್ಲಿ {{shortfall_count}} ಸಿಬ್ಬಂದಿ ಕೊರತೆ {{sla_state}} ಹಂತ ತಲುಪಿದೆ. ₹0 ಶುಲ್ಕದಲ್ಲಿ ಒಪ್ಪಿಗೆ ಪಡೆದ ಸಿದ್ಧ ಸಿಬ್ಬಂದಿಯನ್ನು ತಕ್ಷಣ ಕಳುಹಿಸಿ."
        }
      }
    },
    {
      "templateId": "ESC-04-PAYOUT-HOLD-RECONCILE",
      "severity": "SEV_1_FINANCE_HOLD",
      "slaMinutes": 30,
      "routeChain": "Ops HQ -> Finance Ops & Tenant Admin (quarantine; never blind-retry)",
      "piiSafetyRule": "Include payout_id, masked bank last-4 (****1234), and error code (409/503) only; zero raw account/IFSC/PAN.",
      "locales": {
        "en": {
          "subject": "[FINANCE HOLD {{error_code}}] Payout {{payout_id}} · Status PENDING PROVIDER CONFIRMATION",
          "body": "Payout {{payout_id}} for tenant {{tenant_id}} (masked acct {{bank_masked}}, ₹0 worker fee) is held with code {{error_code}}. Do NOT blind-retry; reconcile UTR and webhook signature digest before ADMIN MFA release."
        },
        "te": {
          "subject": "[ఆర్థిక నిలుపుదల {{error_code}}] చెల్లింపు {{payout_id}} · ప్రొవైడర్ నిర్ధారణ పెండింగ్",
          "body": "చెల్లింపు {{payout_id}} (మాస్క్ చేసిన ఖాతా {{bank_masked}}, ₹0 కార్మిక ఫీజు) కోడ్ {{error_code}} తో ఆపబడింది. దయచేసి రీట్రై చేయకండి; ADMIN MFA విడుదల ముందు UTR ను సరిపోల్చండి."
        },
        "hi": {
          "subject": "[वित्त रोक {{error_code}}] भुगतान {{payout_id}} · प्रदाता पुष्टि लंबित",
          "body": "भुगतान {{payout_id}} (मास्क्ड खाता {{bank_masked}}, ₹0 कर्मी शुल्क) कोड {{error_code}} पर रोका गया है। कृपया ब्लाइंड रीट्राई न करें; ADMIN MFA रिलीज़ से पहले UTR और वेबहुक का मिलान करें।"
        },
        "ta": {
          "reviewStatus": "PENDING_NATIVE_QA",
          "subject": "[நிதி நிறுத்தம் {{error_code}}] பணம் {{payout_id}} · வழங்குநர் உறுதிப்படுத்தல் நிலுவையில்",
          "body": "பணம் {{payout_id}} (மறைக்கப்பட்ட கணக்கு {{bank_masked}}, ₹0 கட்டணம்) குறியீடு {{error_code}} உடன் நிறுத்தப்பட்டுள்ளது. மீண்டும் முயற்சிக்காமல் ADMIN MFA விடுவிப்பிற்கு முன் UTR ஐச் சரிபார்க்கவும்."
        },
        "kn": {
          "reviewStatus": "PENDING_NATIVE_QA",
          "subject": "[ಹಣಕಾಸು ತಡೆ {{error_code}}] ಪಾವತಿ {{payout_id}} · ಪೂರೈಕೆದಾರರ ದೃಢೀಕರಣ ಬಾಕಿ",
          "body": "ಪಾವತಿ {{payout_id}} (ಮಾಸ್ಕ್ ಮಾಡಿದ ಖಾತೆ {{bank_masked}}, ₹0 ಶುಲ್ಕ) ಕೋಡ್ {{error_code}} ನೊಂದಿಗೆ ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ಮರುಪ್ರಯತ್ನಿಸದೆ ADMIN MFA ಬಿಡುಗಡೆಗೆ ಮೊದಲು UTR ಪರಿಶೀಲಿಸಿ."
        }
      }
    },
    {
      "templateId": "ESC-05-FAIRNESS-APPEAL-REVIEW",
      "severity": "SEV_3_STANDARD",
      "slaMinutes": 1440,
      "routeChain": "Worker -> Neutral Buyer/Admin Checker (Maker != Checker enforced)",
      "piiSafetyRule": "Never paste raw Aadhaar, PAN, OTP, UPI, or mobile numbers in review notes.",
      "locales": {
        "en": {
          "subject": "[Appeal Review] Appeal {{appeal_id}} · Booking {{booking_id}}",
          "body": "Worker fairness appeal {{appeal_id}} submitted at ₹0 fee for booking {{booking_id}}. Neutral reviewer (different from original reporter) must verify evidence SHA-256 and record decision within 24 hours."
        },
        "te": {
          "subject": "[అప్పీల్ సమీక్ష] అప్పీల్ {{appeal_id}} · బుకింగ్ {{booking_id}}",
          "body": "బుకింగ్ {{booking_id}} కోసం ₹0 ఫీజుతో కార్మికుని అప్పీల్ {{appeal_id}} నమోదైంది. అసలు నివేదిక ఇచ్చిన వ్యక్తి కాకుండా తటస్థ సమీక్షకుడు 24 గంటల్లో నిర్ణయం నమోదు చేయాలి."
        },
        "hi": {
          "subject": "[अपील समीक्षा] अपील {{appeal_id}} · बुकिंग {{booking_id}}",
          "body": "बुकिंग {{booking_id}} के लिए ₹0 शुल्क पर कर्मी अपील {{appeal_id}} दर्ज हुई है। मूल रिपोर्टकर्ता से भिन्न निष्पक्ष समीक्षक 24 घंटे के भीतर साक्ष्य जांच कर निर्णय दर्ज करें।"
        },
        "ta": {
          "reviewStatus": "PENDING_NATIVE_QA",
          "subject": "[மேல்முறையீட்டு ஆய்வு] {{appeal_id}} · முன்பதிவு {{booking_id}}",
          "body": "முன்பதிவு {{booking_id}} க்காக ₹0 கட்டணத்தில் பணியாளர் மேல்முறையீடு {{appeal_id}} சமர்ப்பிக்கப்பட்டுள்ளது. நடுநிலை ஆய்வாளர் 24 மணி நேரத்திற்குள் முடிவைப் பதிவு செய்ய வேண்டும்."
        },
        "kn": {
          "reviewStatus": "PENDING_NATIVE_QA",
          "subject": "[ಮೇಲ್ಮನವಿ ಪರಿಶೀಲನೆ] {{appeal_id}} · ಬುಕಿಂಗ್ {{booking_id}}",
          "body": "ಬುಕಿಂಗ್ {{booking_id}} ಗಾಗಿ ₹0 ಶುಲ್ಕದಲ್ಲಿ ಕಾರ್ಮಿಕರ ಮೇಲ್ಮನವಿ {{appeal_id}} ಸಲ್ಲಿಕೆಯಾಗಿದೆ. ತಟಸ್ಥ ಪರಿಶೀಲಕರು 24 ಗಂಟೆಗಳ ಒಳಗೆ ನಿರ್ಧಾರ ದಾಖಲಿಸಬೇಕು."
        }
      }
    }
  ]
}
```
