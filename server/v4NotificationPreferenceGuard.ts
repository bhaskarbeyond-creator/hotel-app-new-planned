import { createHash } from 'node:crypto';

export type AtithiRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
export type NotificationChannel = 'SMS' | 'WHATSAPP' | 'PUSH' | 'EMAIL';
export type NotificationCategory =
  | 'SAFETY_SOS'
  | 'PAYOUT_CONFIRMED'
  | 'SHIFT_MATCH_ALERT'
  | 'COMPLIANCE_REMINDER'
  | 'PROMOTIONAL_DIGEST';

export interface ChannelOptInSpec {
  enabled: unknown;
  dpdpExplicitOptIn: unknown;
  consentTimestampUtc?: string | null;
}

export interface UpdatePreferencesInput {
  tenantId: string;
  userId: string;
  actorId: string;
  role: AtithiRole | string;
  currentVersion: number;
  expectedVersion: number;
  updatedAtUtc: string;
  locale?: string;
  channelPrefs: Record<string, ChannelOptInSpec>;
  categoryPrefs?: Record<string, unknown>;
  metadata?: Record<string, string>;
}

export interface GuardViolation {
  code: string;
  field: string;
  message: string;
}

export interface SanitizedChannelPreference {
  channel: NotificationChannel;
  enabled: boolean;
  dpdpExplicitOptIn: boolean;
  consentTimestampUtc: string | null;
}

export interface PreferenceUpdateResult {
  accepted: boolean;
  code: 'UPDATED' | 'REJECTED';
  tenantIdMasked: string;
  userIdMasked: string;
  role: AtithiRole | 'INVALID';
  previousVersion: number;
  nextVersion: number;
  channels: ReadonlyArray<SanitizedChannelPreference>;
  mandatoryCategoriesLocked: ReadonlyArray<NotificationCategory>;
  violations: ReadonlyArray<GuardViolation>;
  receiptSha256: string;
}

export interface DispatchCheckInput {
  tenantId: string;
  userId: string;
  role: AtithiRole | string;
  channel: NotificationChannel | string;
  category: NotificationCategory | string;
  sentAtUtc: string;
  dndRegistered: unknown;
  channelPref: ChannelOptInSpec;
  categoryMuted?: unknown;
}

export interface DispatchDecision {
  allowed: boolean;
  decision: 'ALLOW' | 'BLOCK';
  channel: NotificationChannel | 'INVALID';
  category: NotificationCategory | 'INVALID';
  role: AtithiRole | 'INVALID';
  istHour: number | null;
  istMinute: number | null;
  inQuietHoursIst: boolean;
  mandatoryOverrideApplied: boolean;
  violations: ReadonlyArray<GuardViolation>;
  receiptSha256: string;
}

const ALLOWED_ROLES = new Set<string>(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
const ALLOWED_CHANNELS = new Set<NotificationChannel>([
  'SMS',
  'WHATSAPP',
  'PUSH',
  'EMAIL',
]);
const ALLOWED_CATEGORIES = new Set<NotificationCategory>([
  'SAFETY_SOS',
  'PAYOUT_CONFIRMED',
  'SHIFT_MATCH_ALERT',
  'COMPLIANCE_REMINDER',
  'PROMOTIONAL_DIGEST',
]);
const MANDATORY_CATEGORIES = new Set<NotificationCategory>([
  'SAFETY_SOS',
  'PAYOUT_CONFIRMED',
]);
const SUPPORTED_LOCALES = new Set<string>(['en', 'te', 'hi', 'ta', 'kn']);
const FORBIDDEN_PROTO_KEYS = new Set<string>([
  '__proto__',
  'constructor',
  'prototype',
]);

const IST_OFFSET_MS = 330 * 60 * 1000;
const QUIET_START_HOUR_IST = 21;
const QUIET_END_HOUR_IST = 9;
const CONTROL_OR_PIPE_RE = /[\u0000-\u001F\u007F|]/;
const UTC_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

const PII_VALUE_PATTERNS: ReadonlyArray<RegExp> = [
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  /(?:\+91[\s-]?|(?<!\d)0)?[6-9]\d{9}\b/,
  /\b[A-Z]{5}\d{4}[A-Z]\b/,
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/,
];

export function parseStrictUtcIsoMs(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = UTC_ISO_RE.exec(value);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = match[7] !== undefined ? Number(match[7].padEnd(3, '0')) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const dt = new Date(epochMs);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day ||
    dt.getUTCHours() !== hour ||
    dt.getUTCMinutes() !== minute ||
    dt.getUTCSeconds() !== second ||
    dt.getUTCMilliseconds() !== ms
  ) {
    return null;
  }
  return epochMs;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  if (typeof val !== 'object' || val === null || Array.isArray(val)) {
    return false;
  }
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function maskTail4(val: string): string {
  const trimmed = val.trim();
  if (trimmed.length === 0) {
    return '****';
  }
  if (trimmed.length <= 4) {
    return '*'.repeat(trimmed.length);
  }
  return `****${trimmed.slice(-4)}`;
}

function validateSafeHashId(
  value: unknown,
  field: string,
  violations: GuardViolation[],
): string {
  if (typeof value !== 'string') {
    violations.push({
      code: 'INVALID_IDENTIFIER',
      field,
      message: `${field} must be a non-empty string.`,
    });
    return '';
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || CONTROL_OR_PIPE_RE.test(trimmed)) {
    violations.push({
      code: 'FORBIDDEN_HASH_INPUT_CHAR',
      field,
      message: `${field} must be non-empty without pipe or control characters.`,
    });
    return '';
  }
  return trimmed;
}

function containsPiiString(val: string): boolean {
  // Also test a separator-stripped form so "+91 98765 43210" cannot slip past the digit patterns.
  const stripped = val.replace(/[\s().-]+/g, '');
  for (const re of PII_VALUE_PATTERNS) {
    if (re.test(val) || re.test(stripped)) {
      return true;
    }
  }
  return false;
}

const PII_SCAN_MAX_DEPTH = 8;

/** Recursively screens metadata keys and values. Fails closed on excessive nesting. */
function metadataContainsPii(value: unknown, depth = 0): boolean {
  if (depth > PII_SCAN_MAX_DEPTH) {
    return true;
  }
  if (typeof value === 'string') {
    return containsPiiString(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) => metadataContainsPii(item, depth + 1));
  }
  if (isPlainRecord(value)) {
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(value, key)) {
        continue;
      }
      if (containsPiiString(key) || metadataContainsPii(value[key], depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

function checkPrototypeKeys(
  obj: Record<string, unknown>,
  field: string,
  violations: GuardViolation[],
): boolean {
  let clean = true;
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (FORBIDDEN_PROTO_KEYS.has(key) || !Object.hasOwn(obj, key)) {
      violations.push({
        code: 'UNSAFE_PROTOTYPE_KEY',
        field,
        message: `Forbidden prototype or inherited property key rejected in ${field}.`,
      });
      clean = false;
    }
  }
  return clean;
}

function lpTuple(tag: string, value: string): [string, number, string] {
  return [tag, value.length, value];
}

export function updateNotificationPreferences(
  input: UpdatePreferencesInput,
): PreferenceUpdateResult {
  const violations: GuardViolation[] = [];

  if (!isPlainRecord(input)) {
    const receiptSha256 = createHash('sha256')
      .update('atithiops.v4.notification_pref.invalid', 'utf8')
      .digest('hex');
    return {
      accepted: false,
      code: 'REJECTED',
      tenantIdMasked: '****',
      userIdMasked: '****',
      role: 'INVALID',
      previousVersion: 0,
      nextVersion: 0,
      channels: [],
      mandatoryCategoriesLocked: ['SAFETY_SOS', 'PAYOUT_CONFIRMED'],
      violations: [
        {
          code: 'INVALID_INPUT',
          field: 'input',
          message: 'Input payload must be a plain object.',
        },
      ],
      receiptSha256,
    };
  }

  const tenantId = validateSafeHashId(input.tenantId, 'tenantId', violations);
  const userId = validateSafeHashId(input.userId, 'userId', violations);
  const actorId = validateSafeHashId(input.actorId, 'actorId', violations);

  const rawRole = typeof input.role === 'string' ? input.role.trim() : '';
  const role: AtithiRole | 'INVALID' = ALLOWED_ROLES.has(rawRole)
    ? (rawRole as AtithiRole)
    : 'INVALID';
  if (role === 'INVALID') {
    violations.push({
      code: 'INVALID_ROLE',
      field: 'role',
      message: 'Role must strictly be ADMIN, BUYER, AGENCY, or WORKER.',
    });
  }

  if (parseStrictUtcIsoMs(input.updatedAtUtc) === null) {
    violations.push({
      code: 'INVALID_TIMESTAMP',
      field: 'updatedAtUtc',
      message: 'updatedAtUtc must be a valid strict UTC ISO-8601 timestamp.',
    });
  }

  if (input.locale !== undefined) {
    const loc =
      typeof input.locale === 'string' ? input.locale.trim().toLowerCase() : '';
    if (!SUPPORTED_LOCALES.has(loc)) {
      violations.push({
        code: 'INVALID_LOCALE',
        field: 'locale',
        message: 'Locale must be one of en, te, hi, ta, kn.',
      });
    }
  }

  const prevVer =
    typeof input.currentVersion === 'number' &&
    Number.isInteger(input.currentVersion) &&
    input.currentVersion >= 0
      ? input.currentVersion
      : -1;
  const expVer =
    typeof input.expectedVersion === 'number' &&
    Number.isInteger(input.expectedVersion) &&
    input.expectedVersion >= 0
      ? input.expectedVersion
      : -2;

  if (prevVer < 0 || expVer < 0) {
    violations.push({
      code: 'INVALID_VERSION_NUMBER',
      field: 'expectedVersion',
      message: 'currentVersion and expectedVersion must be non-negative integers.',
    });
  } else if (prevVer !== expVer) {
    violations.push({
      code: 'CAS_VERSION_CONFLICT',
      field: 'expectedVersion',
      message: `Expected CAS version ${expVer} does not match current version ${prevVer}.`,
    });
  }

  const sanitizedChannels = new Map<
    NotificationChannel,
    SanitizedChannelPreference
  >();

  if (!isPlainRecord(input.channelPrefs)) {
    violations.push({
      code: 'INVALID_CHANNEL_PREFS',
      field: 'channelPrefs',
      message: 'channelPrefs must be a plain object keyed by channel.',
    });
  } else {
    checkPrototypeKeys(input.channelPrefs, 'channelPrefs', violations);

    for (const rawCh of Object.keys(input.channelPrefs)) {
      if (FORBIDDEN_PROTO_KEYS.has(rawCh) || !Object.hasOwn(input.channelPrefs, rawCh)) {
        continue;
      }
      if (!ALLOWED_CHANNELS.has(rawCh as NotificationChannel)) {
        violations.push({
          code: 'INVALID_CHANNEL',
          field: `channelPrefs.${rawCh}`,
          message: `Unsupported channel "${rawCh}". Allowed: SMS, WHATSAPP, PUSH, EMAIL.`,
        });
        continue;
      }
      const channel = rawCh as NotificationChannel;
      const spec = input.channelPrefs[rawCh];
      if (!isPlainRecord(spec)) {
        violations.push({
          code: 'INVALID_CHANNEL_SPEC',
          field: `channelPrefs.${channel}`,
          message: 'Channel preference spec must be an object.',
        });
        continue;
      }
      checkPrototypeKeys(spec, `channelPrefs.${channel}`, violations);

      if (
        typeof spec.enabled !== 'boolean' ||
        typeof spec.dpdpExplicitOptIn !== 'boolean'
      ) {
        violations.push({
          code: 'INVALID_BOOLEAN_FLAG',
          field: `channelPrefs.${channel}`,
          message: 'enabled and dpdpExplicitOptIn must strictly be booleans.',
        });
        continue;
      }

      let consentTs: string | null = null;
      if (
        spec.consentTimestampUtc !== undefined &&
        spec.consentTimestampUtc !== null
      ) {
        if (parseStrictUtcIsoMs(spec.consentTimestampUtc) === null) {
          violations.push({
            code: 'INVALID_CONSENT_TIMESTAMP',
            field: `channelPrefs.${channel}.consentTimestampUtc`,
            message: 'consentTimestampUtc must be a valid strict UTC ISO-8601 string.',
          });
        } else {
          consentTs = spec.consentTimestampUtc.trim();
        }
      }

      if (spec.enabled && (!spec.dpdpExplicitOptIn || consentTs === null)) {
        violations.push({
          code: 'MISSING_DPDP_CONSENT',
          field: `channelPrefs.${channel}`,
          message: `Enabling ${channel} requires dpdpExplicitOptIn === true and valid consentTimestampUtc.`,
        });
      }

      sanitizedChannels.set(channel, {
        channel,
        enabled: spec.enabled,
        dpdpExplicitOptIn: spec.dpdpExplicitOptIn,
        consentTimestampUtc: consentTs,
      });
    }
  }

  // Category preferences — strictly forbid muting mandatory safety & payroll DBT categories
  if (input.categoryPrefs !== undefined && input.categoryPrefs !== null) {
    if (!isPlainRecord(input.categoryPrefs)) {
      violations.push({
        code: 'INVALID_CATEGORY_PREFS',
        field: 'categoryPrefs',
        message: 'categoryPrefs must be a plain object keyed by category.',
      });
    } else {
      checkPrototypeKeys(input.categoryPrefs, 'categoryPrefs', violations);
      for (const rawCat of Object.keys(input.categoryPrefs)) {
        if (
          FORBIDDEN_PROTO_KEYS.has(rawCat) ||
          !Object.hasOwn(input.categoryPrefs, rawCat)
        ) {
          continue;
        }
        if (!ALLOWED_CATEGORIES.has(rawCat as NotificationCategory)) {
          violations.push({
            code: 'INVALID_CATEGORY',
            field: `categoryPrefs.${rawCat}`,
            message: `Unsupported notification category "${rawCat}".`,
          });
          continue;
        }
        const catVal = input.categoryPrefs[rawCat];
        if (typeof catVal !== 'boolean') {
          violations.push({
            code: 'INVALID_BOOLEAN_FLAG',
            field: `categoryPrefs.${rawCat}`,
            message: 'Category enabled flag must strictly be a boolean.',
          });
          continue;
        }
        if (
          MANDATORY_CATEGORIES.has(rawCat as NotificationCategory) &&
          catVal === false
        ) {
          violations.push({
            code: 'MANDATORY_CATEGORY_MUTE_FORBIDDEN',
            field: `categoryPrefs.${rawCat}`,
            message: `Mandatory category ${rawCat} cannot be muted.`,
          });
        }
      }
    }
  }

  // Metadata prototype & zero-PII check
  if (input.metadata !== undefined && input.metadata !== null) {
    if (!isPlainRecord(input.metadata)) {
      violations.push({
        code: 'INVALID_METADATA',
        field: 'metadata',
        message: 'metadata must be a plain object.',
      });
    } else {
      checkPrototypeKeys(input.metadata, 'metadata', violations);
      for (const mKey of Object.keys(input.metadata)) {
        if (!Object.hasOwn(input.metadata, mKey) || FORBIDDEN_PROTO_KEYS.has(mKey)) {
          continue;
        }
        const val = input.metadata[mKey];
        if (containsPiiString(mKey) || metadataContainsPii(val)) {
          violations.push({
            code: 'PII_IN_PREFERENCE_METADATA_FORBIDDEN',
            field: `metadata.${mKey}`,
            message: 'Raw PII values are forbidden inside notification preference records.',
          });
        }
      }
    }
  }

  const accepted = violations.length === 0;
  const previousVersion = prevVer >= 0 ? prevVer : 0;
  const nextVersion = accepted ? previousVersion + 1 : previousVersion;
  const orderedChannels = Array.from(sanitizedChannels.values()).sort((a, b) =>
    a.channel < b.channel ? -1 : a.channel > b.channel ? 1 : 0,
  );

  const canonical = JSON.stringify({
    schema: 'atithiops.v4.notification_preference_receipt',
    accepted,
    previousVersion,
    nextVersion,
    fields: [
      lpTuple('tenantId', tenantId),
      lpTuple('userId', userId),
      lpTuple('actorId', actorId),
      lpTuple('role', role),
      lpTuple(
        'updatedAtUtc',
        typeof input.updatedAtUtc === 'string' ? input.updatedAtUtc.trim() : '',
      ),
    ],
    channels: orderedChannels.map((c) => ({
      channel: c.channel,
      enabled: c.enabled,
      dpdpExplicitOptIn: c.dpdpExplicitOptIn,
      consentTimestampUtc: c.consentTimestampUtc ?? '',
    })),
    violationCodes: violations.map((v) => lpTuple('violation', v.code)),
  });

  const receiptSha256 = createHash('sha256')
    .update(canonical, 'utf8')
    .digest('hex');

  return {
    accepted,
    code: accepted ? 'UPDATED' : 'REJECTED',
    tenantIdMasked: maskTail4(tenantId),
    userIdMasked: maskTail4(userId),
    role,
    previousVersion,
    nextVersion,
    channels: orderedChannels,
    mandatoryCategoriesLocked: ['SAFETY_SOS', 'PAYOUT_CONFIRMED'],
    violations,
    receiptSha256,
  };
}

export function evaluateNotificationDispatch(
  input: DispatchCheckInput,
): DispatchDecision {
  const violations: GuardViolation[] = [];

  const tenantId = validateSafeHashId(input?.tenantId, 'tenantId', violations);
  const userId = validateSafeHashId(input?.userId, 'userId', violations);

  const rawRole = typeof input?.role === 'string' ? input.role.trim() : '';
  const role: AtithiRole | 'INVALID' = ALLOWED_ROLES.has(rawRole)
    ? (rawRole as AtithiRole)
    : 'INVALID';
  if (role === 'INVALID') {
    violations.push({
      code: 'INVALID_ROLE',
      field: 'role',
      message: 'Role must strictly be ADMIN, BUYER, AGENCY, or WORKER.',
    });
  }

  const rawCh = typeof input?.channel === 'string' ? input.channel.trim() : '';
  const channel: NotificationChannel | 'INVALID' = ALLOWED_CHANNELS.has(
    rawCh as NotificationChannel,
  )
    ? (rawCh as NotificationChannel)
    : 'INVALID';
  if (channel === 'INVALID') {
    violations.push({
      code: 'INVALID_CHANNEL',
      field: 'channel',
      message: 'Channel must be SMS, WHATSAPP, PUSH, or EMAIL.',
    });
  }

  const rawCat =
    typeof input?.category === 'string' ? input.category.trim() : '';
  const category: NotificationCategory | 'INVALID' = ALLOWED_CATEGORIES.has(
    rawCat as NotificationCategory,
  )
    ? (rawCat as NotificationCategory)
    : 'INVALID';
  if (category === 'INVALID') {
    violations.push({
      code: 'INVALID_CATEGORY',
      field: 'category',
      message: 'Unsupported notification category.',
    });
  }

  if (typeof input?.dndRegistered !== 'boolean') {
    violations.push({
      code: 'INVALID_BOOLEAN_FLAG',
      field: 'dndRegistered',
      message: 'dndRegistered must strictly be a boolean.',
    });
  }

  if (
    input?.categoryMuted !== undefined &&
    typeof input.categoryMuted !== 'boolean'
  ) {
    violations.push({
      code: 'INVALID_BOOLEAN_FLAG',
      field: 'categoryMuted',
      message: 'categoryMuted must strictly be a boolean when provided.',
    });
  }

  const sentAtMs = parseStrictUtcIsoMs(input?.sentAtUtc);
  let istHour: number | null = null;
  let istMinute: number | null = null;
  let inQuietHoursIst = false;

  if (sentAtMs === null) {
    violations.push({
      code: 'INVALID_TIMESTAMP',
      field: 'sentAtUtc',
      message: 'sentAtUtc must be a valid strict UTC ISO-8601 timestamp.',
    });
  } else {
    const istDate = new Date(sentAtMs + IST_OFFSET_MS);
    istHour = istDate.getUTCHours();
    istMinute = istDate.getUTCMinutes();
    inQuietHoursIst =
      istHour >= QUIET_START_HOUR_IST || istHour < QUIET_END_HOUR_IST;
  }

  const isMandatory =
    category !== 'INVALID' && MANDATORY_CATEGORIES.has(category);
  const mandatoryOverrideApplied = isMandatory && inQuietHoursIst;

  if (!isMandatory && category !== 'INVALID') {
    if (input?.categoryMuted === true) {
      violations.push({
        code: 'CATEGORY_MUTED_BY_USER',
        field: 'categoryMuted',
        message: `User has muted optional category ${category}.`,
      });
    }

    if (category === 'PROMOTIONAL_DIGEST') {
      if (inQuietHoursIst) {
        violations.push({
          code: 'TRAI_QUIET_HOURS_BLOCK',
          field: 'sentAtUtc',
          message:
            'Promotional messages are blocked during Indian TRAI quiet hours (21:00-09:00 IST).',
        });
      }
      if (input?.dndRegistered === true) {
        violations.push({
          code: 'TRAI_DND_PROMO_BLOCK',
          field: 'dndRegistered',
          message: 'Promotional dispatch blocked for TRAI DND registered principal.',
        });
      }
    }

    const pref = input?.channelPref;
    if (
      !isPlainRecord(pref) ||
      typeof pref.enabled !== 'boolean' ||
      typeof pref.dpdpExplicitOptIn !== 'boolean'
    ) {
      violations.push({
        code: 'INVALID_CHANNEL_PREF',
        field: 'channelPref',
        message: 'channelPref requires boolean enabled and dpdpExplicitOptIn flags.',
      });
    } else {
      checkPrototypeKeys(pref, 'channelPref', violations);
      if (!pref.enabled) {
        violations.push({
          code: 'CHANNEL_DISABLED',
          field: 'channelPref.enabled',
          message: `Channel ${rawCh} is disabled by recipient preference.`,
        });
      }
      const consentValid =
        pref.dpdpExplicitOptIn &&
        parseStrictUtcIsoMs(pref.consentTimestampUtc) !== null;
      if (!consentValid) {
        violations.push({
          code: 'MISSING_DPDP_CONSENT',
          field: 'channelPref.dpdpExplicitOptIn',
          message: 'Non-essential notifications require valid DPDP explicit opt-in.',
        });
      }
    }
  }

  const allowed = violations.length === 0;
  const decision: 'ALLOW' | 'BLOCK' = allowed ? 'ALLOW' : 'BLOCK';
  const canonical = JSON.stringify({
    schema: 'atithiops.v4.notification_dispatch_receipt',
    decision,
    allowed,
    istHour,
    istMinute,
    inQuietHoursIst,
    mandatoryOverrideApplied,
    fields: [
      lpTuple('tenantId', tenantId),
      lpTuple('userId', userId),
      lpTuple('role', role),
      lpTuple('channel', channel),
      lpTuple('category', category),
      lpTuple(
        'sentAtUtc',
        typeof input?.sentAtUtc === 'string' ? input.sentAtUtc.trim() : '',
      ),
    ],
    violationCodes: violations.map((v) => lpTuple('violation', v.code)),
  });

  const receiptSha256 = createHash('sha256')
    .update(canonical, 'utf8')
    .digest('hex');

  return {
    allowed,
    decision,
    channel,
    category,
    role,
    istHour,
    istMinute,
    inQuietHoursIst,
    mandatoryOverrideApplied,
    violations,
    receiptSha256,
  };
}
