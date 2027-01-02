/**
 * AtithiOps V15.10 — Wave V4-09C/D-BATCH3: Worker Account, Language & Help Panel (EN / తె / हि)
 * Covers 4 destinations:
 *   - worker.account.language       (Language Choice — EN / TE / HI)
 *   - worker.account.profile        (Work Profile — preferred city/role, zero raw PII/bank account)
 *   - worker.account.notifications  (Alert Settings)
 *   - worker.account.help           (FAQ & Help)
 */
import React, { useCallback, useEffect, useId, useState } from 'react';
import { Bell, Globe, HelpCircle, RefreshCw, UserCheck } from 'lucide-react';
import { SUPPORTED_LANGUAGES, isLegacyLocale, useI18n, type SupportedLang, type UiLocale } from '../i18n';
import { buildCookieRequestHeaders, type ClientSessionUser } from '../domain/productApiClient';
import {
  assertZeroWorkerFeePayload,
  buildSafeAuthHeaders,
  classifyAgencyWorkerApiFailure,
  deriveDeterministicTicketRef,
  deriveStableMutationKey,
  normalizePanIndiaCityCode,
  validateSafeWorkerFreeText,
} from '../domain/v4AgencyWorkerGuards';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';

export type WorkerAccountOpsSection =
  | 'language'
  | 'profile'
  | 'notifications'
  | 'help';

export interface V4WorkerAccountOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialSection?: WorkerAccountOpsSection;
}

interface PrefVersionItem {
  id: string;
  versionNo: number;
  locale: SupportedLang;
  preferredCity: string;
  preferredRole: string;
  notifyOffers: boolean;
  notifyReminders: boolean;
  notifyPayouts: boolean;
  notifySafety: boolean;
  createdAt: string;
}

const SECTIONS: readonly WorkerAccountOpsSection[] = [
  'language',
  'profile',
  'notifications',
  'help',
];

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    zeroFeeBadge: string;
    unauthMsg: string;
    dbUnavailable: string;
    refreshBtn: string;
    tabs: Record<WorkerAccountOpsSection, string>;
    langTitle: string;
    langDesc: string;
    profileTitle: string;
    profileDesc: string;
    cityLabel: string;
    roleLabel: string;
    savePrefsBtn: string;
    notifTitle: string;
    notifOffers: string;
    notifReminders: string;
    notifPayouts: string;
    notifSafety: string;
    helpTitle: string;
    helpFaqs: readonly { q: string; a: string }[];
    helpQuestionLabel: string;
    helpSubmitBtn: string;
  }
> = {
  en: {
    title: 'Language, Work Profile & FAQ',
    subtitle: 'Trilingual EN/TE/HI selector, operating city & role preferences, alert toggles, and worker FAQ desk.',
    zeroFeeBadge: '₹0 Worker Fee · No Wallet · Direct Bank DBT',
    unauthMsg: 'Sign in with a verified WORKER session to persist account preferences.',
    dbUnavailable: 'PostgreSQL persistence unavailable (503 DB_UNAVAILABLE). UI language remains active locally.',
    refreshBtn: 'Refresh',
    tabs: {
      language: 'Language Choice',
      profile: 'Work Profile',
      notifications: 'Alert Settings',
      help: 'FAQ & Help',
    },
    langTitle: 'App Language Selection',
    langDesc: 'Switch immediately between English, తెలుగు, and हिन्दी and persist your preference when PG16 is connected.',
    profileTitle: 'Masked Work Profile & Direct Bank DBT Policy',
    profileDesc: 'Configure your preferred hospitality city and primary role. Bank account updates never expose raw numbers in browser logs.',
    cityLabel: 'Preferred City Code',
    roleLabel: 'Preferred Role',
    savePrefsBtn: 'Save Profile & Alert Preferences',
    notifTitle: 'Notification Preferences',
    notifOffers: 'New Shift Offers',
    notifReminders: 'Pre-Shift Reporting Reminders',
    notifPayouts: 'Direct Bank DBT Status Alerts',
    notifSafety: 'Urgent Venue Safety Advisories',
    helpTitle: 'Frequently Asked Questions & Support',
    helpFaqs: [
      {
        q: 'Do workers pay any booking or platform fee?',
        a: 'No. AtithiOps enforces ₹0 worker fee forever and direct bank DBT settlement without any worker wallet.',
      },
      {
        q: 'What if the gate QR scanner camera fails?',
        a: 'Open Scan QR -> Manual Help Desk to send a free captain verification ticket.',
      },
    ],
    helpQuestionLabel: 'Ask Support Desk (safe text, zero PII)',
    helpSubmitBtn: 'Send Help Question (₹0 Fee)',
  },
  te: {
    title: 'భాష, వర్క్ ప్రొఫైల్ & సహాయం',
    subtitle: 'EN/తెలుగు/हिन्दी భాషా ఎంపిక, నగరం & పాత్ర వివరాలు, నోటిఫికేషన్‌లు మరియు FAQ.',
    zeroFeeBadge: '₹0 కార్మిక రుసుము · వాలెట్ లేదు · నేరుగా బ్యాంక్ DBT',
    unauthMsg: 'మీ ప్రాధాన్యతలను సేవ్ చేయడానికి WORKER ఖాతాతో సైన్ ఇన్ చేయండి.',
    dbUnavailable: 'PostgreSQL డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    refreshBtn: 'రిఫ్రెష్',
    tabs: {
      language: 'భాష ఎంపిక',
      profile: 'వర్క్ ప్రొఫైల్',
      notifications: 'నోటిఫికేషన్లు',
      help: 'FAQ & సహాయం',
    },
    langTitle: 'భాషను ఎంచుకోండి',
    langDesc: 'English, తెలుగు మరియు हिन्दी మధ్య వెంటనే మారండి.',
    profileTitle: 'పని ప్రొఫైల్ & డైరెక్ట్ బ్యాంక్ DBT నియమం',
    profileDesc: 'మీకు నచ్చిన నగరం మరియు పని పాత్రను ఎంచుకోండి.',
    cityLabel: 'నగరం కోడ్',
    roleLabel: 'ప్రాధాన్యత పాత్ర',
    savePrefsBtn: 'ప్రొఫైల్ & నోటిఫికేషన్లు సేవ్ చేయండి',
    notifTitle: 'అలర్ట్ ప్రాధాన్యతలు',
    notifOffers: 'కొత్త షిఫ్ట్ ఆఫర్లు',
    notifReminders: 'రిపోర్టింగ్ రిమైండర్లు',
    notifPayouts: 'డైరెక్ట్ బ్యాంక్ DBT అప్డేట్లు',
    notifSafety: 'అత్యవసర భద్రతా సూచనలు',
    helpTitle: 'తరచుగా అడిగే ప్రశ్నలు & సహాయం',
    helpFaqs: [
      {
        q: 'కార్మికులు ఏదైనా ప్లాట్‌ఫారమ్ రుసుము చెల్లించాలా?',
        a: 'లేదు. ₹0 కార్మిక రుసుము మరియు వాలెట్ లేకుండా నేరుగా బ్యాంక్ DBT చెల్లింపు మాత్రమే.',
      },
      {
        q: 'గేట్ QR కెమెరా పనిచేయకపోతే ఏమి చేయాలి?',
        a: 'Scan QR -> Manual Help Desk ద్వారా ₹0 రుసుముతో కెప్టెన్ సహాయం అభ్యర్థించండి.',
      },
    ],
    helpQuestionLabel: 'సహాయ డెస్క్‌కు ప్రశ్న పంపండి (PII వద్దు)',
    helpSubmitBtn: 'సహాయ ప్రశ్న పంపండి (₹0)',
  },
  hi: {
    title: 'भाषा, कार्य प्रोफ़ाइल और FAQ',
    subtitle: 'EN/తె/हिन्दी भाषा चयन, पसंदीदा शहर और भूमिका, अलर्ट सेटिंग्स और सहायता।',
    zeroFeeBadge: '₹0 वर्कर शुल्क · कोई वॉलेट नहीं · सीधा बैंक DBT',
    unauthMsg: 'प्रोफ़ाइल प्राथमिकताएं सहेजने के लिए WORKER खाते से साइन इन करें।',
    dbUnavailable: 'PostgreSQL डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    refreshBtn: 'रीफ्रेश',
    tabs: {
      language: 'भाषा चयन',
      profile: 'कार्य प्रोफ़ाइल',
      notifications: 'अलर्ट सेटिंग्स',
      help: 'FAQ और सहायता',
    },
    langTitle: 'ऐप भाषा चुनें',
    langDesc: 'English, తెలుగు और हिन्दी के बीच तुरंत बदलें।',
    profileTitle: 'कार्य प्रोफ़ाइल और सीधा बैंक DBT नियम',
    profileDesc: 'अपना पसंदीदा शहर और मुख्य भूमिका चुनें।',
    cityLabel: 'पसंदीदा शहर कोड',
    roleLabel: 'पसंदीदा भूमिका',
    savePrefsBtn: 'प्रोफ़ाइल और अलर्ट सहेजें',
    notifTitle: 'अलर्ट प्राथमिकताएं',
    notifOffers: 'नए शिफ्ट ऑफर',
    notifReminders: 'शिफ्ट-पूर्व रिमाइंडर',
    notifPayouts: 'सीधा बैंक DBT स्थिति अलर्ट',
    notifSafety: 'आपातकालीन सुरक्षा सूचनाएं',
    helpTitle: 'सामान्य प्रश्न और सहायता',
    helpFaqs: [
      {
        q: 'क्या वर्कर से कोई बुकिंग या प्लेटफॉर्म शुल्क लिया जाता है?',
        a: 'नहीं। हमेशा ₹0 वर्कर शुल्क और बिना वॉलेट सीधा बैंक DBT भुगतान होता है।',
      },
      {
        q: 'गेट QR कैमरा काम न करे तो क्या करें?',
        a: 'Scan QR -> Manual Help Desk खोलकर नि:शुल्क कैप्टन सत्यापन टिकट भेजें।',
      },
    ],
    helpQuestionLabel: 'सहायता डेस्क प्रश्न (बिना PII)',
    helpSubmitBtn: 'सहायता प्रश्न भेजें (₹0 शुल्क)',
  },
};

export function V4WorkerAccountOpsPanel({
  authToken,
  authUser,
  initialSection = 'language',
}: V4WorkerAccountOpsPanelProps) {
  const { lang, locale, setLang } = useI18n();
  const copy = COPY[lang];
  const uid = useId();
  const [section, setSection] = useState<WorkerAccountOpsSection>(initialSection);
  const [latestPref, setLatestPref] = useState<PrefVersionItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prefAttempt, setPrefAttempt] = useState(1);
  const [ticketAttempt, setTicketAttempt] = useState(1);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [preferredCity, setPreferredCity] = useState('HYD');
  const [preferredRole, setPreferredRole] = useState<
    'BANQUET_SERVER' | 'STEWARD' | 'KITCHEN_HELPER' | 'HOUSEKEEPING' | 'CAPTAIN' | 'ALL'
  >('BANQUET_SERVER');
  const [notifyOffers, setNotifyOffers] = useState(true);
  const [notifyReminders, setNotifyReminders] = useState(true);
  const [notifyPayouts, setNotifyPayouts] = useState(true);
  const [notifySafety, setNotifySafety] = useState(true);
  const [helpQuestion, setHelpQuestion] = useState('Need shift reporting gate clarification for upcoming event.');

  const isAuthorized = Boolean(authUser && (authUser.role === 'WORKER' || authUser.role === 'ADMIN'));

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const buildHeaders = useCallback(
    (method: 'GET' | 'POST') => buildSafeAuthHeaders(method, authToken, buildCookieRequestHeaders),
    [authToken]
  );

  const loadPrefs = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/final-ops/worker/preferences?limit=1', {
        method: 'GET',
        credentials: 'include',
        headers: buildHeaders('GET'),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; items?: PrefVersionItem[]; code?: string; error?: string }
        | null;
      if (!res.ok || !data?.ok) {
        setErrorMsg(
          classifyAgencyWorkerApiFailure(res.status, data, copy.dbUnavailable, 'Failed to load preferences')
        );
        return;
      }
      if (Array.isArray(data.items) && data.items[0]) {
        const latest = data.items[0];
        setLatestPref(latest);
        setPreferredCity(latest.preferredCity);
        setPreferredRole(latest.preferredRole as typeof preferredRole);
        setNotifyOffers(latest.notifyOffers);
        setNotifyReminders(latest.notifyReminders);
        setNotifyPayouts(latest.notifyPayouts);
        setNotifySafety(latest.notifySafety);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error && err.message ? err.message : copy.dbUnavailable);
    } finally {
      setLoading(false);
    }
  }, [buildHeaders, copy.dbUnavailable, isAuthorized]);

  useEffect(() => {
    void loadPrefs();
  }, [loadPrefs]);

  const persistPreferences = async (requested: UiLocale = locale) => {
    if (!isAuthorized || busy) return;
    // The current server only accepts EN/TE/HI. Never silently overwrite a saved
    // language with English when the user is previewing Tamil or Kannada.
    const nextLocale = isLegacyLocale(requested) ? requested : latestPref?.locale;
    if (!nextLocale) {
      setErrorMsg('Select English, Telugu or Hindi to save a server language preference first.');
      return;
    }
    const cityRes = normalizePanIndiaCityCode(preferredCity, 'HYD');
    if (!cityRes.ok) {
      setErrorMsg(cityRes.error);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const bodyPayload = {
        locale: nextLocale,
        preferredCity: cityRes.cityCode,
        preferredRole,
        notifyOffers,
        notifyReminders,
        notifyPayouts,
        notifySafety,
        idempotencyKey: deriveStableMutationKey(
          'pref',
          [nextLocale, cityRes.cityCode, preferredRole, notifyOffers, notifyReminders, notifyPayouts, notifySafety],
          prefAttempt
        ),
      };
      assertZeroWorkerFeePayload(bodyPayload, authUser?.role);
      const res = await fetch('/api/v1/final-ops/worker/preferences', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders('POST'),
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; item?: PrefVersionItem; code?: string; error?: string }
        | null;
      if (!res.ok || !data?.ok || !data.item) {
        setErrorMsg(
          classifyAgencyWorkerApiFailure(res.status, data, copy.dbUnavailable, 'Save failed')
        );
        return;
      }
      setPrefAttempt((prev) => prev + 1);
      setLatestPref(data.item);
      setNoticeMsg(`Saved preferences v${data.item.versionNo} (${data.item.locale})`);
    } catch (err) {
      setErrorMsg(err instanceof Error && err.message ? err.message : 'Network error saving preferences.');
    } finally {
      setBusy(false);
    }
  };

  const submitHelpTicket = async () => {
    if (!isAuthorized || busy) return;
    const safeCheck = validateSafeWorkerFreeText(helpQuestion, { minLen: 3, maxLen: 280 });
    if (!safeCheck.ok) {
      setErrorMsg(safeCheck.message);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const bodyPayload = {
        ticketRef: deriveDeterministicTicketRef('FAQ', safeCheck.text, ticketAttempt),
        category: 'FAQ_ESCALATION',
        eventKind: 'OPENED',
        safeSummary: safeCheck.text,
        feePaise: 0,
        idempotencyKey: deriveStableMutationKey('faq', [safeCheck.text], ticketAttempt),
      };
      assertZeroWorkerFeePayload(bodyPayload, authUser?.role);
      const res = await fetch('/api/v1/final-ops/worker/support-tickets', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders('POST'),
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; item?: { ticketRef: string }; code?: string; error?: string } | null;
      if (!res.ok || !data?.ok || !data.item) {
        setErrorMsg(
          classifyAgencyWorkerApiFailure(res.status, data, copy.dbUnavailable, 'Submit failed')
        );
        return;
      }
      setTicketAttempt((prev) => prev + 1);
      setNoticeMsg(`Help ticket opened: ${data.item.ticketRef}`);
    } catch (err) {
      setErrorMsg(err instanceof Error && err.message ? err.message : 'Network error submitting help ticket.');
    } finally {
      setBusy(false);
    }
  };

  if (!isAuthorized) {
    return (
      <SurfaceCard elevation={1} padding="md" data-testid="v4-worker-account-ops-unauth">
        <p className="text-sm text-[var(--ao-muted)]">{copy.unauthMsg}</p>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-4 min-w-0" data-testid="v4-worker-account-ops-panel">
      <SurfaceCard elevation={1} padding="md" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <UserCheck className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">{copy.title}</h2>
              {latestPref && <StatusPill tone="neutral" label={`v${latestPref.versionNo}`} mono showDot={false} />}
            </div>
            <p className="text-xs text-[var(--ao-muted)]">{copy.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ZeroFeeTrustShield compact label={copy.zeroFeeBadge} />
            <Button
              type="button"
              variant="secondary"
              disabled={loading}
              onClick={() => void loadPrefs()}
              leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />}
              className="min-h-11 text-xs"
            >
              {copy.refreshBtn}
            </Button>
          </div>
        </div>

        <div role="tablist" aria-label={copy.title} className="flex flex-wrap gap-2 border-t border-[var(--ao-border)] pt-3">
          {SECTIONS.map((sec) => {
            const active = section === sec;
            return (
              <button
                key={sec}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`account-ops-tab-${sec}`}
                onClick={() => setSection(sec)}
                className={`ao-focus min-h-11 px-3 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border ${
                  active
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)]'
                }`}
              >
                {copy.tabs[sec]}
              </button>
            );
          })}
        </div>
      </SurfaceCard>

      {errorMsg && (
        <div role="alert" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-4 py-3 text-xs text-[var(--ao-danger-fg)]">
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div role="status" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-4 py-3 text-xs text-[var(--ao-success-fg)]">
          {noticeMsg}
        </div>
      )}

      {section === 'language' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="account-section-language">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.langTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.langDesc}</p>
          <p lang="en" className="text-xs leading-relaxed text-[var(--ao-ink-soft)]">Tamil and Kannada are local previews; they do not change the server language preference.</p>
          <div className="flex flex-wrap gap-2">
            {SUPPORTED_LANGUAGES.map((l) => {
              const selected = locale === l.code;
              return (
                <button
                  key={l.code}
                  type="button"
                  aria-pressed={selected}
                  disabled={busy}
                  onClick={async () => {
                    const activated = await setLang(l.code);
                    if (activated && isLegacyLocale(l.code)) void persistPreferences(l.code);
                  }}
                  className={`ao-focus min-h-11 px-4 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border ${
                    selected
                      ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                      : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)]'
                  }`}
                >
                  {l.nativeLabel} · {l.ariaLabel}
                </button>
              );
            })}
          </div>
        </SurfaceCard>
      )}

      {section === 'profile' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="account-section-profile">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.profileTitle}</h3>
          <p className="text-xs text-[var(--ao-muted)]">{copy.profileDesc}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor={`${uid}-city`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                {copy.cityLabel}
              </label>
              <input
                id={`${uid}-city`}
                type="text"
                value={preferredCity}
                onChange={(e) => setPreferredCity(e.target.value.toUpperCase())}
                className="ao-focus w-full min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor={`${uid}-role`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                {copy.roleLabel}
              </label>
              <select
                id={`${uid}-role`}
                value={preferredRole}
                onChange={(e) => setPreferredRole(e.target.value as typeof preferredRole)}
                className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              >
                <option value="BANQUET_SERVER">BANQUET_SERVER</option>
                <option value="STEWARD">STEWARD</option>
                <option value="KITCHEN_HELPER">KITCHEN_HELPER</option>
                <option value="HOUSEKEEPING">HOUSEKEEPING</option>
                <option value="CAPTAIN">CAPTAIN</option>
                <option value="ALL">ALL</option>
              </select>
            </div>
          </div>
          <Button type="button" variant="primary" disabled={busy} onClick={() => void persistPreferences(locale)} className="min-h-11 text-xs">
            {copy.savePrefsBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'notifications' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="account-section-notifications">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.notifTitle}</h3>
          </div>
          <div className="space-y-2 text-xs text-[var(--ao-ink-soft)]">
            {[
              { id: 'offers', label: copy.notifOffers, checked: notifyOffers, set: setNotifyOffers },
              { id: 'rem', label: copy.notifReminders, checked: notifyReminders, set: setNotifyReminders },
              { id: 'pay', label: copy.notifPayouts, checked: notifyPayouts, set: setNotifyPayouts },
              { id: 'safe', label: copy.notifSafety, checked: notifySafety, set: setNotifySafety },
            ].map((opt) => (
              <label key={opt.id} className="flex items-center gap-2 min-h-11 px-2 border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)]">
                <input
                  type="checkbox"
                  checked={opt.checked}
                  onChange={(e) => opt.set(e.target.checked)}
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>
          <Button type="button" variant="primary" disabled={busy} onClick={() => void persistPreferences(locale)} className="min-h-11 text-xs">
            {copy.savePrefsBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'help' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="account-section-help">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.helpTitle}</h3>
          </div>
          <dl className="space-y-2">
            {copy.helpFaqs.map((faq) => (
              <div key={faq.q} className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3 text-xs">
                <dt className="font-semibold text-[var(--ao-ink)]">{faq.q}</dt>
                <dd className="mt-1 text-[var(--ao-muted)]">{faq.a}</dd>
              </div>
            ))}
          </dl>
          <div className="space-y-1">
            <label htmlFor={`${uid}-help`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {copy.helpQuestionLabel}
            </label>
            <input
              id={`${uid}-help`}
              type="text"
              value={helpQuestion}
              onChange={(e) => setHelpQuestion(e.target.value)}
              className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
            />
          </div>
          <Button type="button" variant="primary" disabled={busy} onClick={() => void submitHelpTicket()} className="min-h-11 text-xs">
            {copy.helpSubmitBtn}
          </Button>
        </SurfaceCard>
      )}
    </div>
  );
}

export default V4WorkerAccountOpsPanel;
