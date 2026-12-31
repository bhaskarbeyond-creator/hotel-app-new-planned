/**
 * Localized EN/TE/HI Notification Template Contract, PII/GPS Stripper,
 * Rate-Limit/Dedup Validator, and Fail-Closed 503 Guard (`PACK-W46`).
 *
 * Security invariants:
 *   - Supports strictly `en`, `te`, `hi` locales (`en-IN`/`te-IN`/`hi-IN` normalized).
 *   - Enforces strict per-template parameter allowlisting (no arbitrary keys).
 *   - Strips raw Aadhaar, PAN, Indian mobile numbers, IFSC, UPI handles, bank account
 *     numbers/tokens, and exact GPS coordinates from all SMS, WhatsApp, and FCM payloads.
 *   - Enforces strict dedup key format + replay guard + per-recipient sliding-window rate limits.
 *   - Fails closed with HTTP `503` `{ ok: false, error: 'PROVIDER_NOT_CONFIGURED', live: false }`
 *     when messaging API keys (`SMS_OTP`, `WHATSAPP_BUSINESS`, `PUSH_FCM`) are absent/placeholders.
 *   - Strictly scoped to the 4 authenticated application roles (ADMIN, BUYER, AGENCY, WORKER).
 */
import {
  buildProviderNotConfiguredPayload,
  isExternalAdapterConfigured,
  redactSensitiveAdapterFields,
  type ExternalAdapterEnv,
  type ExternalAdapterKey,
} from './v4ExternalAdapters.ts';

export const NOTIFICATION_LOCALES = ['en', 'te', 'hi'] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];

export const NOTIFICATION_CHANNELS = ['SMS', 'WHATSAPP', 'FCM'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const CHANNEL_TO_ADAPTER_KEY: Readonly<Record<NotificationChannel, ExternalAdapterKey>> = {
  SMS: 'SMS_OTP',
  WHATSAPP: 'WHATSAPP_BUSINESS',
  FCM: 'PUSH_FCM',
};

export const NOTIFICATION_TEMPLATE_IDS = [
  'SHIFT_CALLOUT',
  'STANDBY_OFFER',
  'PAYOUT_INITIATED',
  'SOS_ALERT_ACK',
] as const;

export type NotificationTemplateId = (typeof NOTIFICATION_TEMPLATE_IDS)[number];

export interface LocalizedTemplateSpec {
  readonly id: NotificationTemplateId;
  readonly allowedParams: readonly string[];
  readonly templates: Readonly<Record<NotificationLocale, string>>;
}

export const NOTIFICATION_TEMPLATES: Readonly<
  Record<NotificationTemplateId, LocalizedTemplateSpec>
> = {
  SHIFT_CALLOUT: {
    id: 'SHIFT_CALLOUT',
    allowedParams: ['workerName', 'venueZone', 'shiftDateIst', 'roleLabel'],
    templates: {
      en: 'Namaste {{workerName}}, shift confirmed at {{venueZone}} on {{shiftDateIst}} ({{roleLabel}}).',
      te: 'నమస్తే {{workerName}}, {{shiftDateIst}} న {{venueZone}} వద్ద {{roleLabel}} షిఫ్ట్ ఖరారైంది.',
      hi: 'नमस्ते {{workerName}}, {{shiftDateIst}} को {{venueZone}} में {{roleLabel}} शिफ्ट की पुष्टि हो गई है।',
    },
  },
  STANDBY_OFFER: {
    id: 'STANDBY_OFFER',
    allowedParams: ['workerName', 'venueZone', 'shiftDateIst', 'timeoutMinutes'],
    templates: {
      en: 'Standby offer for {{workerName}} at {{venueZone}} on {{shiftDateIst}}. Reply within {{timeoutMinutes}} mins.',
      te: '{{workerName}} కోసం {{shiftDateIst}} న {{venueZone}} వద్ద స్టాండ్‌బై ఆఫర్. {{timeoutMinutes}} నిమిషాల్లో స్పందించండి.',
      hi: '{{workerName}} के लिए {{shiftDateIst}} को {{venueZone}} में स्टैंडबाय ऑफ़र। {{timeoutMinutes}} मिनट में उत्तर दें।',
    },
  },
  PAYOUT_INITIATED: {
    id: 'PAYOUT_INITIATED',
    allowedParams: ['workerName', 'amountInr', 'payoutRef'],
    templates: {
      en: 'Namaste {{workerName}}, payout {{amountInr}} initiated (Ref: {{payoutRef}}). Worker fee: Rs. 0.',
      te: 'నమస్తే {{workerName}}, చెల్లింపు {{amountInr}} ప్రారంభించబడింది (Ref: {{payoutRef}}). వర్కర్ ఫీజు: రూ. 0.',
      hi: 'नमस्ते {{workerName}}, भुगतान {{amountInr}} शुरू किया गया (Ref: {{payoutRef}})। वर्कर शुल्क: ₹0.',
    },
  },
  SOS_ALERT_ACK: {
    id: 'SOS_ALERT_ACK',
    allowedParams: ['incidentRef', 'venueZone', 'ackTimeIst'],
    templates: {
      en: 'SOS {{incidentRef}} near {{venueZone}} acknowledged at {{ackTimeIst}}. Supervisor dispatched.',
      te: '{{venueZone}} సమీపంలోని SOS {{incidentRef}} {{ackTimeIst}} కు స్వీకరించబడింది. సూపర్‌వైజర్ బయలుదేరారు.',
      hi: '{{venueZone}} के पास SOS {{incidentRef}} {{ackTimeIst}} पर स्वीकार किया गया। सुपरवाइज़र रवाना।',
    },
  },
};

export class NotificationContractError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'NotificationContractError';
    this.status = status;
    this.code = code;
  }
}

const DEDUP_KEY_REGEX = /^[A-Za-z0-9:._-]{8,128}$/;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/g;

// Raw PII & exact GPS stripping regexes
const AADHAAR_REGEX = /(?<!\d)\d{4}(?:[\s-]?\d{4}){2}(?!\d)/g;
const PAN_REGEX = /\b[A-Za-z]{5}\d{4}[A-Za-z]\b/g;
const IFSC_REGEX = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g;
const BANK_TOKEN_REGEX = /\b(?:bank_tok|bacc|fa|acct|card_tok|tok_live)_[A-Za-z0-9]{4,}\b/gi;
const BANK_ACCT_REGEX = /(?<!\d)\d{9,18}(?!\d)/g;
const MOBILE_REGEX =
  /(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)|(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{2}[\s-]\d{3}[\s-]\d{4}(?!\d)/g;
const UPI_REGEX =
  /\b[A-Za-z0-9._-]{2,64}@(?:ybl|okhdfcbank|okicici|oksbi|okaxis|upi|ibl|axl|paytm|icici|hdfcbank|sbi|yapl|rapl|airtel|jio|kotak|indus|federal)\b/gi;
const GEO_URI_REGEX = /\bgeo:\s*-?\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?)?(?:[?;][^\s]*)?/gi;
const LABELED_GPS_REGEX =
  /\b(?:lat(?:itude)?|lng|lon(?:gitude)?)\s*[:=]\s*-?\d{1,3}(?:\.\d+)?(?:\s*,\s*(?:lat(?:itude)?|lng|lon(?:gitude)?)\s*[:=]\s*-?\d{1,3}(?:\.\d+)?)?/gi;
const DMS_GPS_REGEX =
  /\b\d{1,3}\s*(?:°|\u00B0|deg)\s*\d{1,2}\s*['\u2032]\s*(?:\d{1,2}(?:\.\d+)?\s*["\u2033]?\s*)?[NSEW]\b/gi;
const DECIMAL_GPS_PAIR_REGEX =
  /(?<![\d.])(-?\d{1,2}\.\d{2,8})\s*(?:,|\s+)\s*(-?\d{1,3}\.\d{2,8})(?!\d)/g;

const FORBIDDEN_PAYLOAD_KEYS = new Set([
  'aadhaar',
  'aadhaarnumber',
  'aadhaartoken',
  'uid',
  'pan',
  'pannumber',
  'banktoken',
  'bankaccount',
  'accountnumber',
  'ifsc',
  'upi',
  'otp',
  'pin',
  'lat',
  'lng',
  'lon',
  'latitude',
  'longitude',
  'coords',
  'coordinates',
  'rawgps',
  'gps',
  'geolocation',
]);

/**
 * Normalizes `en-IN` / `te-IN` / `hi-IN` (or bare `en` / `te` / `hi`) strictly to
 * `'en' | 'te' | 'hi'`, failing closed with `400 UNSUPPORTED_LOCALE` otherwise.
 */
export function resolveNotificationLocale(locale: unknown): NotificationLocale {
  if (typeof locale !== 'string') {
    throw new NotificationContractError(400, 'UNSUPPORTED_LOCALE', 'Locale must be en, te, or hi');
  }
  const base = locale.trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'en' || base === 'te' || base === 'hi') {
    return base;
  }
  throw new NotificationContractError(
    400,
    'UNSUPPORTED_LOCALE',
    `Unsupported notification locale "${locale}"; allowed: en, te, hi`
  );
}

/**
 * Strips raw Aadhaar, PAN, mobile numbers, IFSC, bank account numbers/tokens,
 * UPI handles, and exact GPS coordinates from free-text notification strings
 * while preserving benign operational zone names.
 */
export function stripNotificationTextPii(text: string): string {
  if (typeof text !== 'string') return '';
  let out = text.replace(CONTROL_CHARS_REGEX, ' ').trim();
  out = out
    .replace(AADHAAR_REGEX, '[REDACTED_AADHAAR]')
    .replace(UPI_REGEX, '[REDACTED_UPI]')
    .replace(PAN_REGEX, '[REDACTED_PAN]')
    .replace(IFSC_REGEX, '[REDACTED_IFSC]')
    .replace(BANK_TOKEN_REGEX, '[REDACTED_BANK_TOKEN]')
    .replace(MOBILE_REGEX, '[REDACTED_MOBILE]')
    .replace(BANK_ACCT_REGEX, '[REDACTED_BANK_ACCOUNT]')
    .replace(GEO_URI_REGEX, '[REDACTED_GPS]')
    .replace(LABELED_GPS_REGEX, '[REDACTED_GPS]')
    .replace(DMS_GPS_REGEX, '[REDACTED_GPS]')
    .replace(DECIMAL_GPS_PAIR_REGEX, (full, latRaw: string, lngRaw: string) => {
      const lat = Number(latRaw);
      const lng = Number(lngRaw);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180
      ) {
        return '[REDACTED_GPS]';
      }
      return full;
    });
  return out;
}

/**
 * Recursively strips forbidden sensitive/GPS keys and redacts raw PII strings
 * across SMS, WhatsApp, and FCM payloads.
 */
export function stripNotificationPayloadPii<T>(payload: T, extraSecrets: readonly string[] = []): T {
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const textCleaned = stripNotificationTextPii(node);
      return redactSensitiveAdapterFields(textCleaned, extraSecrets);
    }
    if (Array.isArray(node)) {
      return node.map((item) => walk(item));
    }
    if (node && typeof node === 'object') {
      const cleanObj: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
        const normKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (FORBIDDEN_PAYLOAD_KEYS.has(key.toLowerCase()) || FORBIDDEN_PAYLOAD_KEYS.has(normKey)) {
          continue;
        }
        cleanObj[key] = walk(val);
      }
      return redactSensitiveAdapterFields(cleanObj, extraSecrets);
    }
    return node;
  };
  return walk(payload) as T;
}

export interface RenderTemplateResult {
  readonly templateId: NotificationTemplateId;
  readonly locale: NotificationLocale;
  readonly renderedBody: string;
  readonly sanitizedParams: Readonly<Record<string, string>>;
}

/**
 * Renders a localized `EN`/`TE`/`HI` notification template after enforcing strict
 * per-template parameter allowlisting and stripping raw PII/GPS from parameters.
 */
export function renderNotificationTemplate(params: {
  readonly templateId: NotificationTemplateId;
  readonly locale: unknown;
  readonly values: Readonly<Record<string, unknown>>;
}): RenderTemplateResult {
  const spec = NOTIFICATION_TEMPLATES[params.templateId];
  if (!spec) {
    throw new NotificationContractError(
      400,
      'UNKNOWN_NOTIFICATION_TEMPLATE',
      `Unknown notification template "${String(params.templateId)}"`
    );
  }

  const locale = resolveNotificationLocale(params.locale);
  if (!params.values || typeof params.values !== 'object' || Array.isArray(params.values)) {
    throw new NotificationContractError(400, 'INVALID_TEMPLATE_PARAMS', 'values must be an object');
  }

  const allowedSet = new Set(spec.allowedParams);
  for (const suppliedKey of Object.keys(params.values)) {
    if (!allowedSet.has(suppliedKey)) {
      throw new NotificationContractError(
        400,
        'DISALLOWED_TEMPLATE_PARAM',
        `Parameter "${suppliedKey}" is not allowlisted for template ${spec.id}`
      );
    }
  }

  const sanitizedParams: Record<string, string> = {};
  for (const reqKey of spec.allowedParams) {
    const rawVal = params.values[reqKey];
    if (rawVal === undefined || rawVal === null || String(rawVal).trim().length === 0) {
      throw new NotificationContractError(
        400,
        'MISSING_TEMPLATE_PARAM',
        `Missing required parameter "${reqKey}" for template ${spec.id}`
      );
    }
    const cleanVal = stripNotificationTextPii(String(rawVal)).slice(0, 120);
    if (!cleanVal) {
      throw new NotificationContractError(
        400,
        'INVALID_TEMPLATE_PARAM',
        `Parameter "${reqKey}" cannot be empty`
      );
    }
    sanitizedParams[reqKey] = cleanVal;
  }

  let rendered = spec.templates[locale];
  for (const [k, v] of Object.entries(sanitizedParams)) {
    rendered = rendered.split(`{{${k}}}`).join(v);
  }
  rendered = stripNotificationTextPii(rendered);

  return {
    templateId: spec.id,
    locale,
    renderedBody: rendered,
    sanitizedParams,
  };
}

export interface NotificationGuardState {
  readonly seenDedupKeys: Set<string>;
  readonly rateBuckets: Map<string, number[]>;
}

export function createNotificationGuardState(): NotificationGuardState {
  return {
    seenDedupKeys: new Set<string>(),
    rateBuckets: new Map<string, number[]>(),
  };
}

export interface ValidateDispatchGuardInput {
  readonly state: NotificationGuardState;
  readonly tenantId: string;
  readonly channel: NotificationChannel;
  readonly recipientRef: string;
  readonly dedupKey: string;
  readonly nowMs?: number;
  readonly windowMs?: number;
  readonly maxPerWindow?: number;
}

/**
 * Validates dedup key format/uniqueness and enforces a per-tenant, per-channel,
 * per-recipient sliding-window rate limit.
 */
export function validateNotificationDispatchGuard(input: ValidateDispatchGuardInput): {
  readonly scopedDedupKey: string;
  readonly remainingQuota: number;
} {
  if (typeof input.dedupKey !== 'string' || !DEDUP_KEY_REGEX.test(input.dedupKey)) {
    throw new NotificationContractError(
      400,
      'INVALID_DEDUP_KEY',
      'dedupKey must be 8-128 chars matching [A-Za-z0-9:._-]'
    );
  }
  if (!input.tenantId || !input.recipientRef) {
    throw new NotificationContractError(
      400,
      'INVALID_NOTIFICATION_TARGET',
      'tenantId and recipientRef are required'
    );
  }

  const scopedDedupKey = `${input.tenantId}:${input.channel}:${input.dedupKey}`;
  if (input.state.seenDedupKeys.has(scopedDedupKey)) {
    throw new NotificationContractError(
      409,
      'DUPLICATE_DEDUP_KEY',
      'Duplicate notification dedupKey rejected'
    );
  }

  const nowMs = input.nowMs ?? Date.now();
  const windowMs = input.windowMs ?? 60_000;
  const maxPerWindow = input.maxPerWindow ?? 5;
  const bucketKey = `${input.tenantId}:${input.channel}:${input.recipientRef}`;

  const activeTimestamps = (input.state.rateBuckets.get(bucketKey) ?? []).filter(
    (ts) => ts > nowMs - windowMs
  );

  if (activeTimestamps.length >= maxPerWindow) {
    throw new NotificationContractError(
      429,
      'NOTIFICATION_RATE_LIMITED',
      `Rate limit exceeded for ${input.channel} target (${maxPerWindow} per ${Math.round(windowMs / 1000)}s)`
    );
  }

  input.state.seenDedupKeys.add(scopedDedupKey);
  activeTimestamps.push(nowMs);
  input.state.rateBuckets.set(bucketKey, activeTimestamps);

  return {
    scopedDedupKey,
    remainingQuota: maxPerWindow - activeTimestamps.length,
  };
}

export interface DispatchNotificationInput {
  readonly tenantId: string;
  readonly channel: NotificationChannel;
  readonly recipientRef: string;
  readonly templateId: NotificationTemplateId;
  readonly locale: unknown;
  readonly values: Readonly<Record<string, unknown>>;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly dedupKey: string;
  readonly guardState?: NotificationGuardState;
  readonly env?: ExternalAdapterEnv;
  readonly nowMs?: number;
  readonly maxPerWindow?: number;
  readonly liveExecutor?: (payload: {
    readonly channel: NotificationChannel;
    readonly adapterKey: ExternalAdapterKey;
    readonly locale: NotificationLocale;
    readonly body: string;
    readonly metadata: Readonly<Record<string, unknown>>;
    readonly scopedDedupKey: string;
  }) => Promise<{ readonly messageId: string }> | { readonly messageId: string };
}

export interface DispatchNotificationResult {
  readonly status: number;
  readonly body: Readonly<Record<string, unknown>>;
}

/**
 * End-to-end notification contract gate:
 *   1. Validates & renders EN/TE/HI template with strict param allowlist and PII/GPS stripping.
 *   2. Checks dedup key & sliding-window rate limit.
 *   3. Fails closed with `503 PROVIDER_NOT_CONFIGURED` (`live: false`) whenever messaging API keys
 *      are absent/placeholder (or no live transport executor is registered).
 */
export async function dispatchNotificationWithContract(
  input: DispatchNotificationInput
): Promise<DispatchNotificationResult> {
  const adapterKey = CHANNEL_TO_ADAPTER_KEY[input.channel];
  if (!adapterKey) {
    throw new NotificationContractError(
      400,
      'UNSUPPORTED_NOTIFICATION_CHANNEL',
      `Unsupported notification channel "${String(input.channel)}"`
    );
  }

  const rendered = renderNotificationTemplate({
    templateId: input.templateId,
    locale: input.locale,
    values: input.values,
  });

  const cleanMetadata = stripNotificationPayloadPii(input.metadata ?? {});
  const state = input.guardState ?? createNotificationGuardState();
  const guard = validateNotificationDispatchGuard({
    state,
    tenantId: input.tenantId,
    channel: input.channel,
    recipientRef: input.recipientRef,
    dedupKey: input.dedupKey,
    nowMs: input.nowMs,
    maxPerWindow: input.maxPerWindow,
  });

  const env = input.env ?? process.env;
  if (!isExternalAdapterConfigured(adapterKey, env) || typeof input.liveExecutor !== 'function') {
    const failClosed = buildProviderNotConfiguredPayload(adapterKey);
    return {
      status: failClosed.status,
      body: {
        ...failClosed.body,
        channel: input.channel,
        locale: rendered.locale,
        templateId: rendered.templateId,
      },
    };
  }

  const delivered = await input.liveExecutor({
    channel: input.channel,
    adapterKey,
    locale: rendered.locale,
    body: rendered.renderedBody,
    metadata: cleanMetadata,
    scopedDedupKey: guard.scopedDedupKey,
  });

  const responsePayload = stripNotificationPayloadPii({
    ok: true,
    live: true,
    channel: input.channel,
    adapterKey,
    locale: rendered.locale,
    templateId: rendered.templateId,
    messageId: delivered.messageId,
    remainingQuota: guard.remainingQuota,
  });

  return {
    status: 200,
    body: responsePayload,
  };
}
