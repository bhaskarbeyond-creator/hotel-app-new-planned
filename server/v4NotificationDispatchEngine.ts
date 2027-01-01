/** AtithiOps V4 — Pan-India 5-Locale Notification Dispatch Engine (IST quiet hours, PII masking, BigInt INR) */

import crypto from 'node:crypto';

export const NOTIFICATION_LOCALES = ['en', 'te', 'hi', 'ta', 'kn'] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];

export const NOTIFICATION_CHANNELS = ['WHATSAPP', 'SMS', 'PUSH'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type NotificationRole = (typeof NOTIFICATION_ROLES)[number];

export type NotificationUrgency = 'STANDARD' | 'HIGH' | 'CRITICAL_SOS';

export type NotificationTemplateCode =
  | 'SHIFT_OFFER_ALERT'
  | 'PAYOUT_DBT_CREDITED'
  | 'SOS_SAFETY_ESCALATION'
  | 'COMPLIANCE_DOC_EXPIRY';

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 24 * 3_600_000;
const QUIET_START_MIN = 22 * 60; // 22:00 IST
const QUIET_END_MIN = 7 * 60; // 07:00 IST
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAISE_RE = /^(?:0|[1-9]\d*)$/;

const FORBIDDEN_PARAM_KEYS = new Set([
  'aadhaar',
  'aadhar',
  'pan',
  'pan_number',
  'otp',
  'bank_account_no',
  'bankaccountno',
  'upi_id',
  'upiid',
  'password',
  'passwordhash',
  'secret',
]);

const RAW_AADHAAR_RE = /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/;
const RAW_PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/;
const RAW_UPI_RE = /\b[a-zA-Z0-9._-]{2,}@(?:okicici|okhdfcbank|okaxis|oksbi|ybl|ibl|axl|paytm|upi)\b/i;
const RAW_BANK_ACCT_RE = /\b\d{9,18}\b/;

export const NOTIFICATION_TEMPLATES: Record<
  NotificationTemplateCode,
  Record<NotificationLocale, string>
> = {
  SHIFT_OFFER_ALERT: {
    en: 'Shift invite for {roleName} at {venueCode} ({windowLabel}). Pay {amountFormatted}, zero worker fee.',
    te: '{venueCode} ({windowLabel}) వద్ద {roleName} షిఫ్ట్ ఆహ్వానం. వేతనం {amountFormatted}, కార్మికుల ఫీజు ₹0.',
    hi: '{venueCode} ({windowLabel}) पर {roleName} शिफ्ट आमंत्रण। भुगतान {amountFormatted}, शून्य शुल्क।',
    ta: '{venueCode} ({windowLabel}) இடத்தில் {roleName} பணி அழைப்பு. ஊதியம் {amountFormatted}, கட்டணம் ₹0.',
    kn: '{venueCode} ({windowLabel}) ನಲ್ಲಿ {roleName} ಶಿಫ್ಟ್ ಆಹ್ವಾನ. ವೇತನ {amountFormatted}, ಶುಲ್ಕ ₹0.',
  },
  PAYOUT_DBT_CREDITED: {
    en: 'Direct Bank DBT of {amountFormatted} processed for shift {shiftRef}. Worker platform fee: ₹0.',
    te: 'షిఫ్ట్ {shiftRef} కోసం {amountFormatted} డైరెక్ట్ బ్యాంక్ DBT పంపబడింది. ప్లాట్‌ఫారమ్ ఫీజు: ₹0.',
    hi: 'शिफ्ट {shiftRef} के लिए {amountFormatted} डायरेक्ट बैंक DBT भेजा गया। प्लेटफ़ॉर्म शुल्क: ₹0।',
    ta: 'பணி {shiftRef} க்கான {amountFormatted} நேரடி வங்கி DBT அனுப்பப்பட்டது. கட்டணம்: ₹0.',
    kn: 'ಶಿಫ್ಟ್ {shiftRef} ಗಾಗಿ {amountFormatted} ನೇರ ಬ್ಯಾಂಕ್ DBT ಕಳುಹಿಸಲಾಗಿದೆ. ಶುಲ್ಕ: ₹0.',
  },
  SOS_SAFETY_ESCALATION: {
    en: 'CRITICAL SOS alert at {venueCode} for shift {shiftRef}. Immediate duty response required.',
    te: '{venueCode} వద్ద షిఫ్ట్ {shiftRef} కోసం అత్యవసర SOS హెచ్చరిక. తక్షణ స్పందన అవసరం.',
    hi: '{venueCode} पर शिफ्ट {shiftRef} के लिए गंभीर SOS अलर्ट। तत्काल प्रतिक्रिया आवश्यक।',
    ta: '{venueCode} பணி {shiftRef} அவசர SOS எச்சரிக்கை. உடனடி நடவடிக்கை தேவை.',
    kn: '{venueCode} ಶಿಫ್ಟ್ {shiftRef} ಗಾಗಿ ತುರ್ತು SOS ಎಚ್ಚರಿಕೆ. ತಕ್ಷಣದ ಪ್ರತಿಕ್ರಿಯೆ ಅಗತ್ಯ.',
  },
  COMPLIANCE_DOC_EXPIRY: {
    en: 'Compliance document {docType} for {agencyCode} expires on {expiryDate}. Renew to keep dispatch active.',
    te: '{agencyCode} యొక్క {docType} పత్రం {expiryDate}న ముగుస్తుంది. డిస్పాచ్ కొనసాగించడానికి పునరుద్ధరించండి.',
    hi: '{agencyCode} का {docType} दस्तावेज़ {expiryDate} को समाप्त हो रहा है। कृपया नवीनीकरण करें।',
    ta: '{agencyCode} இன் {docType} ஆவணம் {expiryDate} அன்று காலாவதியாகிறது. புதுப்பிக்கவும்.',
    kn: '{agencyCode} ನ {docType} ದಾಖಲೆ {expiryDate} ರಂದು ಮುಕ್ತಾಯಗೊಳ್ಳುತ್ತದೆ. ದಯವಿಟ್ಟು ನವೀಕರಿಸಿ.',
  },
};

export interface NotificationDispatchRequest {
  readonly tenantId: string;
  readonly recipientId: string;
  readonly recipientRole: string;
  readonly recipientContactMasked?: string;
  readonly channel: NotificationChannel;
  readonly locale: string;
  readonly templateCode: NotificationTemplateCode;
  readonly eventId: string;
  readonly urgency: NotificationUrgency;
  readonly nowMs: number;
  readonly params: Readonly<Record<string, string | bigint>>;
}

export interface NotificationDispatchPlan {
  readonly ok: boolean;
  readonly decision: 'DISPATCH_NOW' | 'DEFER_QUIET_HOURS' | 'DUPLICATE_SUPPRESSED';
  readonly quietHoursActive: boolean;
  readonly quietHoursBypassed: boolean;
  readonly scheduledAtIso: string;
  readonly idempotencyKey: string;
  readonly locale: NotificationLocale;
  readonly channel: NotificationChannel;
  readonly recipientRole: NotificationRole;
  readonly renderedMessage: string;
  readonly previewLog: {
    readonly tenantId: string;
    readonly recipientId: string;
    readonly recipientRole: NotificationRole;
    readonly channel: NotificationChannel;
    readonly locale: NotificationLocale;
    readonly templateCode: NotificationTemplateCode;
    readonly urgency: NotificationUrgency;
    readonly idempotencyKey: string;
    readonly recipientContactMasked: string;
    readonly snippet: string;
  };
}

export class NotificationDispatchError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'NotificationDispatchError';
    this.code = code;
  }
}

export function formatPaiseAsInr(raw: string | bigint): string {
  let paise: bigint;
  if (typeof raw === 'bigint') {
    if (raw < 0n) throw new NotificationDispatchError('INVALID_MONEY', 'Negative paise rejected');
    paise = raw;
  } else if (typeof raw === 'string' && PAISE_RE.test(raw.trim())) {
    paise = BigInt(raw.trim());
  } else {
    throw new NotificationDispatchError('INVALID_MONEY', 'Money parameter must be unsigned integer string or bigint');
  }
  const rupees = paise / 100n;
  const rem = paise % 100n;
  if (rem === 0n) return `₹${rupees.toString(10)}`;
  const remStr = rem < 10n ? `0${rem.toString(10)}` : rem.toString(10);
  return `₹${rupees.toString(10)}.${remStr}`;
}

export function isIstQuietHours(nowMs: number): boolean {
  if (!Number.isFinite(nowMs)) {
    throw new NotificationDispatchError('INVALID_TIMESTAMP', 'nowMs must be finite epoch ms');
  }
  const istMs = nowMs + IST_OFFSET_MS;
  const msInDay = ((istMs % DAY_MS) + DAY_MS) % DAY_MS;
  const minutes = Math.floor(msInDay / 60_000);
  return minutes >= QUIET_START_MIN || minutes < QUIET_END_MIN;
}

export function nextIstMorningIso(nowMs: number): string {
  if (!Number.isFinite(nowMs)) {
    throw new NotificationDispatchError('INVALID_TIMESTAMP', 'nowMs must be finite epoch ms');
  }
  const istMs = nowMs + IST_OFFSET_MS;
  const istDayStartMs = Math.floor(istMs / DAY_MS) * DAY_MS;
  const msInDay = istMs - istDayStartMs;
  const targetIstMs =
    msInDay < QUIET_END_MIN * 60_000
      ? istDayStartMs + QUIET_END_MIN * 60_000
      : istDayStartMs + DAY_MS + QUIET_END_MIN * 60_000;
  const targetUtcMs = targetIstMs - IST_OFFSET_MS;
  const d = new Date(targetUtcMs + IST_OFFSET_MS);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T07:00:00+05:30`;
}

export function maskPiiForPreviewLog(text: string): string {
  return text
    .replace(RAW_AADHAAR_RE, '[REDACTED_AADHAAR]')
    .replace(RAW_PAN_RE, '[REDACTED_PAN]')
    .replace(RAW_UPI_RE, '[REDACTED_UPI]')
    .replace(/\+91[\s-]?[6-9]\d{5}(\d{4})\b/g, '+91******$1')
    .replace(RAW_BANK_ACCT_RE, (m) => `******${m.slice(-4)}`)
    .replace(/\b\d{4,6}\b(?=\s*(?:is|otp|code))/gi, '[REDACTED_OTP]');
}

export function buildNotificationIdempotencyKey(parts: {
  tenantId: string;
  recipientId: string;
  templateCode: NotificationTemplateCode;
  eventId: string;
}): string {
  const canonical = `${parts.tenantId.toLowerCase()}|${parts.recipientId.toLowerCase()}|${parts.templateCode}|${parts.eventId.trim()}`;
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export class NotificationDedupeStore {
  private readonly entries = new Map<string, number>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(options?: { maxEntries?: number; ttlMs?: number }) {
    this.maxEntries = options?.maxEntries ?? 10_000;
    this.ttlMs = options?.ttlMs ?? 24 * 3_600_000;
    if (!Number.isSafeInteger(this.maxEntries) || this.maxEntries < 1) {
      throw new NotificationDispatchError('INVALID_STORE_CONFIG', 'maxEntries must be >= 1');
    }
    if (!Number.isFinite(this.ttlMs) || this.ttlMs < 1_000) {
      throw new NotificationDispatchError('INVALID_STORE_CONFIG', 'ttlMs must be >= 1000');
    }
  }

  checkAndRecord(idempotencyKey: string, nowMs: number): boolean {
    for (const [k, exp] of this.entries) {
      if (exp <= nowMs) this.entries.delete(k);
    }
    const existing = this.entries.get(idempotencyKey);
    if (existing !== undefined && existing > nowMs) {
      return false; // Duplicate
    }
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    this.entries.set(idempotencyKey, nowMs + this.ttlMs);
    return true;
  }

  size(): number {
    return this.entries.size;
  }
}

function assertCleanParams(
  params: Readonly<Record<string, string | bigint>>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(params)) {
    const lowerKey = key.toLowerCase();
    if (FORBIDDEN_PARAM_KEYS.has(lowerKey)) {
      throw new NotificationDispatchError(
        'PII_PARAM_FORBIDDEN',
        `Sensitive PII parameter "${key}" is forbidden in notification payloads`
      );
    }
    if (key === 'amountPaise' || lowerKey.endsWith('paise')) {
      out.amountFormatted = formatPaiseAsInr(val);
      out[key] = typeof val === 'bigint' ? val.toString(10) : String(val).trim();
      continue;
    }
    if (typeof val !== 'string') {
      throw new NotificationDispatchError('INVALID_PARAM_TYPE', `Parameter "${key}" must be a string`);
    }
    const clean = val.trim();
    if (
      RAW_AADHAAR_RE.test(clean) ||
      RAW_PAN_RE.test(clean) ||
      RAW_UPI_RE.test(clean) ||
      RAW_BANK_ACCT_RE.test(clean)
    ) {
      throw new NotificationDispatchError(
        'RAW_PII_DETECTED',
        `Parameter "${key}" contains unmasked Aadhaar/PAN/UPI/bank account PII`
      );
    }
    out[key] = clean;
  }
  return out;
}

export function planNotificationDispatch(
  req: NotificationDispatchRequest,
  dedupeStore?: NotificationDedupeStore
): NotificationDispatchPlan {
  if (!UUID_RE.test(req.tenantId?.trim() ?? '') || !UUID_RE.test(req.recipientId?.trim() ?? '')) {
    throw new NotificationDispatchError('INVALID_UUID', 'tenantId and recipientId must be valid UUIDs');
  }
  if (
    req.recipientRole !== 'ADMIN' &&
    req.recipientRole !== 'BUYER' &&
    req.recipientRole !== 'AGENCY' &&
    req.recipientRole !== 'WORKER'
  ) {
    throw new NotificationDispatchError(
      'INVALID_ROLE',
      `recipientRole must be ADMIN|BUYER|AGENCY|WORKER (got "${req.recipientRole}")`
    );
  }
  if (!(NOTIFICATION_LOCALES as readonly string[]).includes(req.locale)) {
    throw new NotificationDispatchError(
      'INVALID_LOCALE',
      `locale must be one of en|te|hi|ta|kn (got "${req.locale}")`
    );
  }
  if (!(NOTIFICATION_CHANNELS as readonly string[]).includes(req.channel)) {
    throw new NotificationDispatchError('INVALID_CHANNEL', `Unsupported channel "${req.channel}"`);
  }
  if (!req.eventId || !req.eventId.trim()) {
    throw new NotificationDispatchError('INVALID_EVENT_ID', 'eventId is required');
  }
  if (!Number.isFinite(req.nowMs)) {
    throw new NotificationDispatchError('INVALID_TIMESTAMP', 'nowMs must be finite');
  }
  if (!req.params || typeof req.params !== 'object' || Array.isArray(req.params)) {
    throw new NotificationDispatchError('INVALID_PARAMS', 'params must be a JSON object');
  }
  if (
    req.recipientContactMasked !== undefined &&
    typeof req.recipientContactMasked !== 'string'
  ) {
    throw new NotificationDispatchError(
      'INVALID_RECIPIENT_CONTACT',
      'recipientContactMasked must be a string when provided'
    );
  }
  if (
    req.urgency !== 'STANDARD' &&
    req.urgency !== 'HIGH' &&
    req.urgency !== 'CRITICAL_SOS'
  ) {
    throw new NotificationDispatchError(
      'INVALID_URGENCY',
      `urgency must be STANDARD|HIGH|CRITICAL_SOS (got "${String(req.urgency)}")`
    );
  }

  const locale = req.locale as NotificationLocale;
  const recipientRole = req.recipientRole as NotificationRole;
  const templateMap = NOTIFICATION_TEMPLATES[req.templateCode];
  if (!templateMap) {
    throw new NotificationDispatchError('UNKNOWN_TEMPLATE', `Unknown template "${req.templateCode}"`);
  }

  const cleanParams = assertCleanParams(req.params);
  let rendered = templateMap[locale];
  rendered = rendered.replace(/\{([A-Za-z0-9_]+)\}/g, (_m, k: string) => {
    if (!(k in cleanParams)) {
      throw new NotificationDispatchError(
        'MISSING_TEMPLATE_PARAM',
        `Missing required template parameter "${k}" for ${req.templateCode}`
      );
    }
    return cleanParams[k];
  });

  const idempotencyKey = buildNotificationIdempotencyKey({
    tenantId: req.tenantId,
    recipientId: req.recipientId,
    templateCode: req.templateCode,
    eventId: req.eventId,
  });

  const quietHoursActive = isIstQuietHours(req.nowMs);
  const quietHoursBypassed = quietHoursActive && req.urgency === 'CRITICAL_SOS';

  let decision: NotificationDispatchPlan['decision'] =
    quietHoursActive && !quietHoursBypassed ? 'DEFER_QUIET_HOURS' : 'DISPATCH_NOW';

  if (dedupeStore && !dedupeStore.checkAndRecord(idempotencyKey, req.nowMs)) {
    decision = 'DUPLICATE_SUPPRESSED';
  }

  const scheduledAtIso =
    decision === 'DEFER_QUIET_HOURS'
      ? nextIstMorningIso(req.nowMs)
      : new Date(req.nowMs).toISOString();

  const maskedContact = maskPiiForPreviewLog(req.recipientContactMasked ?? '[UNSPECIFIED]');
  const snippet = maskPiiForPreviewLog(rendered).slice(0, 140);

  return {
    ok: true,
    decision,
    quietHoursActive,
    quietHoursBypassed,
    scheduledAtIso,
    idempotencyKey,
    locale,
    channel: req.channel,
    recipientRole,
    renderedMessage: rendered,
    previewLog: {
      tenantId: req.tenantId.toLowerCase(),
      recipientId: req.recipientId.toLowerCase(),
      recipientRole,
      channel: req.channel,
      locale,
      templateCode: req.templateCode,
      urgency: req.urgency,
      idempotencyKey,
      recipientContactMasked: maskedContact,
      snippet,
    },
  };
}

export function planNotificationBatch(
  requests: readonly NotificationDispatchRequest[],
  dedupeStore: NotificationDedupeStore = new NotificationDedupeStore()
): NotificationDispatchPlan[] {
  return requests.map((r) => planNotificationDispatch(r, dedupeStore));
}
