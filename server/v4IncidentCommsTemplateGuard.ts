import { createHash } from 'node:crypto';

export type AtithiRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
export type IncidentSeverity = 'SEV1' | 'SEV2' | 'SEV3';
export type IncidentLifecycle =
  | 'INVESTIGATING'
  | 'IDENTIFIED'
  | 'MONITORING'
  | 'RESOLVED';
export type SupportedLocale = 'en' | 'te' | 'hi' | 'ta' | 'kn';

export interface IncidentCommsDraftInput {
  incidentId: string;
  severity: string;
  lifecycle: string;
  detectedAtUtc: string;
  draftedAtUtc: string;
  ackedAtUtc?: string | null;
  recoveryProbeVerified: unknown;
  postmortemOwnerId?: string | null;
  makerId: string;
  makerRole: string;
  approverId?: string | null;
  approverRole?: string | null;
  locale?: string;
  publicTitle: string;
  publicMessage: string;
  affectedServices: ReadonlyArray<string>;
  localeHeaders?: Record<string, string>;
}

export interface CommsViolation {
  code: string;
  field: string;
  message: string;
}

export interface IncidentCommsEvaluation {
  approved: boolean;
  incidentId: string;
  severity: IncidentSeverity | 'INVALID';
  lifecycle: IncidentLifecycle | 'INVALID';
  slaAckWindowMinutes: number;
  ackElapsedMinutes: number | null;
  slaAckBreached: boolean;
  resolvedLocale: SupportedLocale;
  localizedHeader: string;
  violations: ReadonlyArray<CommsViolation>;
  receiptSha256: string;
}

const ALLOWED_ROLES = new Set<string>(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
const SUPPORTED_LOCALES = new Set<SupportedLocale>(['en', 'te', 'hi', 'ta', 'kn']);
const FORBIDDEN_PROTO_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);

const SLA_ACK_WINDOW_MINUTES = new Map<IncidentSeverity, number>([
  ['SEV1', 15],
  ['SEV2', 60],
  ['SEV3', 240],
]);

const LOCALE_STATUS_HEADERS = new Map<
  SupportedLocale,
  Map<IncidentLifecycle, string>
>([
  [
    'en',
    new Map<IncidentLifecycle, string>([
      ['INVESTIGATING', 'Service Advisory: Investigating Disruption'],
      ['IDENTIFIED', 'Service Update: Root Cause Identified'],
      ['MONITORING', 'Service Recovery: Fix Applied & Monitoring'],
      ['RESOLVED', 'Service Restored: Incident Resolved'],
    ]),
  ],
  [
    'hi',
    new Map<IncidentLifecycle, string>([
      ['INVESTIGATING', 'सेवा सूचना: समस्या की जांच जारी है'],
      ['IDENTIFIED', 'सेवा अपडेट: मूल कारण की पहचान हो गई है'],
      ['MONITORING', 'सेवा सुधार: समाधान लागू, निगरानी जारी'],
      ['RESOLVED', 'सेवा बहाल: समस्या का समाधान हो गया है'],
    ]),
  ],
  [
    'te',
    new Map<IncidentLifecycle, string>([
      ['INVESTIGATING', 'సేవా ప్రకటన: అంతరాయంపై దర్యాప్తు జరుగుతోంది'],
      ['IDENTIFIED', 'సేవా అప్‌డేట్: మూల కారణం గుర్తించబడింది'],
      ['MONITORING', 'సేవా పునరుద్ధరణ: పరిష్కారం అమలు, పర్యవేక్షణ'],
      ['RESOLVED', 'సేవా పునరుద్ధరించబడింది: సమస్య పరిష్కారమైంది'],
    ]),
  ],
  [
    'ta',
    new Map<IncidentLifecycle, string>([
      ['INVESTIGATING', 'சேவை அறிவிப்பு: சிக்கல் குறித்து ஆய்வு நடைபெறுகிறது'],
      ['IDENTIFIED', 'சேவை புதுப்பிப்பு: மூல காரணம் கண்டறியப்பட்டது'],
      ['MONITORING', 'சேவை மீட்பு: தீர்வு செயல்படுத்தப்பட்டு கண்காணிக்கப்படுகிறது'],
      ['RESOLVED', 'சேவை மீட்டெடுக்கப்பட்டது: சிக்கல் தீர்க்கப்பட்டது'],
    ]),
  ],
  [
    'kn',
    new Map<IncidentLifecycle, string>([
      ['INVESTIGATING', 'ಸೇವಾ ಸೂಚನೆ: ವ್ಯತ್ಯಯದ ತನಿಖೆ ನಡೆಯುತ್ತಿದೆ'],
      ['IDENTIFIED', 'ಸೇವಾ ನವೀಕರಣ: ಮೂಲ ಕಾರಣ ಪತ್ತೆಯಾಗಿದೆ'],
      ['MONITORING', 'ಸೇವಾ ಚೇತರಿಕೆ: ಪರಿಹಾರ ಅಳವಡಿಸಿ ನಿಗಾ ವಹಿಸಲಾಗಿದೆ'],
      ['RESOLVED', 'ಸೇವೆ ಪುನಃಸ್ಥಾಪಿಸಲಾಗಿದೆ: ಸಮಸ್ಯೆ ಬಗೆಹರಿದಿದೆ'],
    ]),
  ],
]);

const UTC_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

const CONTROL_OR_PIPE_RE = /[\u0000-\u001F\u007F|]/;

const SECRET_PATTERNS: ReadonlyArray<{ code: string; regex: RegExp }> = [
  {
    code: 'LEAK_JWT_TOKEN',
    regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  },
  {
    code: 'LEAK_SECRET_KEY',
    regex:
      /(?:\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*KEY-----|\b(?:api_key|secret_key|password|bearer)\s*[:=]\s*\S{6,})/i,
  },
  {
    code: 'LEAK_STACK_TRACE',
    regex:
      /(?:\bat\s+[\w.$<>]+\s*\([^)\n]*:\d+:\d+\)|\b(?:TypeError|ReferenceError|SyntaxError|Error):\s+[^\n]+|node_modules\/|\/app\/applet)/,
  },
  {
    code: 'LEAK_SQL_FRAGMENT',
    regex:
      /(?:\bSELECT\b[\s\S]{1,80}\bFROM\b|\bINSERT\s+INTO\b|\bUPDATE\s+[a-zA-Z_][\w]*\s+SET\b|\bDELETE\s+FROM\b|\bSQLSTATE\[[0-9A-Z]+\])/i,
  },
];

const PII_PATTERNS: ReadonlyArray<{ code: string; regex: RegExp }> = [
  {
    code: 'LEAK_PII_EMAIL',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  },
  {
    code: 'LEAK_PII_PHONE',
    regex: /(?:\+91[\s-]?|(?<!\d)0)?[6-9](?:[\s-]?\d){9}(?!\d)/,
  },
  {
    code: 'LEAK_PII_PAN',
    regex: /\b[A-Z]{5}\d{4}[A-Z]\b/,
  },
  {
    code: 'LEAK_PII_AADHAAR',
    regex: /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/,
  },
  {
    code: 'LEAK_PII_IFSC',
    regex: /\b[A-Z]{4}0[A-Z0-9]{6}\b/,
  },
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

function validateSafeHashId(
  value: unknown,
  field: string,
  violations: CommsViolation[],
  required: boolean,
): string {
  if (typeof value !== 'string') {
    if (required) {
      violations.push({
        code: 'MISSING_REQUIRED_ID',
        field,
        message: `${field} must be a non-empty string.`,
      });
    }
    return '';
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    if (required) {
      violations.push({
        code: 'MISSING_REQUIRED_ID',
        field,
        message: `${field} must not be empty.`,
      });
    }
    return '';
  }
  if (CONTROL_OR_PIPE_RE.test(trimmed)) {
    violations.push({
      code: 'FORBIDDEN_ID_CHARS',
      field,
      message: `${field} contains forbidden pipe or control characters.`,
    });
  }
  return trimmed;
}

function scanTextForLeaks(
  text: string,
  field: string,
  violations: CommsViolation[],
): void {
  for (const rule of SECRET_PATTERNS) {
    if (rule.regex.test(text)) {
      violations.push({
        code: rule.code,
        field,
        message: `Forbidden technical secret/trace pattern (${rule.code}) detected in ${field}.`,
      });
    }
  }
  for (const rule of PII_PATTERNS) {
    if (rule.regex.test(text)) {
      violations.push({
        code: rule.code,
        field,
        message: `Forbidden PII pattern (${rule.code}) detected in ${field}.`,
      });
    }
  }
}

function resolveSupportedLocale(rawLocale: unknown): SupportedLocale {
  if (typeof rawLocale !== 'string') {
    return 'en';
  }
  const normalized = rawLocale.trim().toLowerCase() as SupportedLocale;
  return SUPPORTED_LOCALES.has(normalized) ? normalized : 'en';
}

function extractSafeLocaleHeaderOverride(
  localeHeaders: unknown,
  locale: SupportedLocale,
  violations: CommsViolation[],
): string | null {
  if (localeHeaders === undefined || localeHeaders === null) {
    return null;
  }
  if (typeof localeHeaders !== 'object' || Array.isArray(localeHeaders)) {
    violations.push({
      code: 'INVALID_LOCALE_HEADERS_CONTAINER',
      field: 'localeHeaders',
      message: 'localeHeaders must be a plain object keyed by locale code.',
    });
    return null;
  }

  for (const key of Object.keys(localeHeaders)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      violations.push({
        code: 'UNSAFE_LOCALE_HEADER_KEY',
        field: 'localeHeaders',
        message: 'Forbidden prototype key rejected in localeHeaders.',
      });
      continue;
    }
    if (!SUPPORTED_LOCALES.has(key as SupportedLocale)) {
      continue;
    }
    if (Object.hasOwn(localeHeaders, key)) {
      const val = (localeHeaders as Record<string, unknown>)[key];
      if (typeof val === 'string' && val.trim().length > 0) {
        scanTextForLeaks(val, `localeHeaders.${key}`, violations);
      }
    }
  }

  if (
    !FORBIDDEN_PROTO_KEYS.has(locale) &&
    Object.hasOwn(localeHeaders, locale)
  ) {
    const candidate = (localeHeaders as Record<string, unknown>)[locale];
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

function lpTuple(tag: string, value: string): [string, number, string] {
  return [tag, value.length, value];
}

function computeCanonicalReceiptSha256(params: {
  approved: boolean;
  incidentId: string;
  severity: string;
  lifecycle: string;
  detectedAtUtc: string;
  draftedAtUtc: string;
  ackedAtUtc: string;
  slaAckWindowMinutes: number;
  slaAckBreached: boolean;
  resolvedLocale: SupportedLocale;
  localizedHeader: string;
  makerId: string;
  makerRole: string;
  approverId: string;
  approverRole: string;
  postmortemOwnerId: string;
  publicTitle: string;
  publicMessage: string;
  affectedServices: ReadonlyArray<string>;
  violationCodes: ReadonlyArray<string>;
}): string {
  const canonicalPayload = JSON.stringify({
    schema: 'atithiops.v4.incident_comms_receipt',
    approved: params.approved,
    slaAckWindowMinutes: params.slaAckWindowMinutes,
    slaAckBreached: params.slaAckBreached,
    fields: [
      lpTuple('incidentId', params.incidentId),
      lpTuple('severity', params.severity),
      lpTuple('lifecycle', params.lifecycle),
      lpTuple('detectedAtUtc', params.detectedAtUtc),
      lpTuple('draftedAtUtc', params.draftedAtUtc),
      lpTuple('ackedAtUtc', params.ackedAtUtc),
      lpTuple('resolvedLocale', params.resolvedLocale),
      lpTuple('localizedHeader', params.localizedHeader),
      lpTuple('makerId', params.makerId),
      lpTuple('makerRole', params.makerRole),
      lpTuple('approverId', params.approverId),
      lpTuple('approverRole', params.approverRole),
      lpTuple('postmortemOwnerId', params.postmortemOwnerId),
      lpTuple('publicTitle', params.publicTitle),
      lpTuple('publicMessage', params.publicMessage),
    ],
    affectedServices: params.affectedServices.map((s) =>
      lpTuple('service', s),
    ),
    violationCodes: params.violationCodes.map((c) => lpTuple('violation', c)),
  });
  return createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
}

export function evaluateIncidentCommsDraft(
  input: IncidentCommsDraftInput,
): IncidentCommsEvaluation {
  const violations: CommsViolation[] = [];

  const incidentId = validateSafeHashId(
    input.incidentId,
    'incidentId',
    violations,
    true,
  );
  const makerId = validateSafeHashId(input.makerId, 'makerId', violations, true);
  const approverId = validateSafeHashId(
    input.approverId,
    'approverId',
    violations,
    false,
  );
  const postmortemOwnerId = validateSafeHashId(
    input.postmortemOwnerId,
    'postmortemOwnerId',
    violations,
    false,
  );

  // Validate severity
  let severity: IncidentSeverity | 'INVALID' = 'INVALID';
  let slaAckWindowMinutes = 0;
  if (
    typeof input.severity === 'string' &&
    SLA_ACK_WINDOW_MINUTES.has(input.severity as IncidentSeverity)
  ) {
    severity = input.severity as IncidentSeverity;
    slaAckWindowMinutes = SLA_ACK_WINDOW_MINUTES.get(severity) ?? 0;
  } else {
    violations.push({
      code: 'INVALID_SEVERITY',
      field: 'severity',
      message: 'Severity must be one of SEV1, SEV2, SEV3.',
    });
  }

  // Validate lifecycle
  const validLifecycles = new Set<IncidentLifecycle>([
    'INVESTIGATING',
    'IDENTIFIED',
    'MONITORING',
    'RESOLVED',
  ]);
  let lifecycle: IncidentLifecycle | 'INVALID' = 'INVALID';
  if (
    typeof input.lifecycle === 'string' &&
    validLifecycles.has(input.lifecycle as IncidentLifecycle)
  ) {
    lifecycle = input.lifecycle as IncidentLifecycle;
  } else {
    violations.push({
      code: 'INVALID_LIFECYCLE',
      field: 'lifecycle',
      message:
        'Lifecycle must be INVESTIGATING, IDENTIFIED, MONITORING, or RESOLVED.',
    });
  }

  // Strict boolean check
  if (typeof input.recoveryProbeVerified !== 'boolean') {
    violations.push({
      code: 'INVALID_RECOVERY_PROBE_BOOLEAN',
      field: 'recoveryProbeVerified',
      message: 'recoveryProbeVerified must strictly be a boolean.',
    });
  }

  // Strict timestamps & SLA ack window
  const detectedAtMs = parseStrictUtcIsoMs(input.detectedAtUtc);
  if (detectedAtMs === null) {
    violations.push({
      code: 'INVALID_DETECTED_TIMESTAMP',
      field: 'detectedAtUtc',
      message: 'detectedAtUtc must be a valid strict UTC ISO-8601 timestamp.',
    });
  }
  const draftedAtMs = parseStrictUtcIsoMs(input.draftedAtUtc);
  if (draftedAtMs === null) {
    violations.push({
      code: 'INVALID_DRAFTED_TIMESTAMP',
      field: 'draftedAtUtc',
      message: 'draftedAtUtc must be a valid strict UTC ISO-8601 timestamp.',
    });
  }
  if (
    detectedAtMs !== null &&
    draftedAtMs !== null &&
    draftedAtMs < detectedAtMs
  ) {
    violations.push({
      code: 'TIMELINE_REGRESSION',
      field: 'draftedAtUtc',
      message: 'draftedAtUtc cannot precede detectedAtUtc.',
    });
  }

  let ackedAtMs: number | null = null;
  if (input.ackedAtUtc !== undefined && input.ackedAtUtc !== null) {
    ackedAtMs = parseStrictUtcIsoMs(input.ackedAtUtc);
    if (ackedAtMs === null) {
      violations.push({
        code: 'INVALID_ACK_TIMESTAMP',
        field: 'ackedAtUtc',
        message: 'ackedAtUtc must be a valid strict UTC ISO-8601 timestamp.',
      });
    } else if (detectedAtMs !== null && ackedAtMs < detectedAtMs) {
      violations.push({
        code: 'ACK_BEFORE_DETECTION',
        field: 'ackedAtUtc',
        message: 'ackedAtUtc cannot precede detectedAtUtc.',
      });
    }
  }

  let ackElapsedMinutes: number | null = null;
  let slaAckBreached = false;
  if (detectedAtMs !== null && slaAckWindowMinutes > 0) {
    const referenceMs = ackedAtMs ?? draftedAtMs;
    if (referenceMs !== null && referenceMs >= detectedAtMs) {
      const elapsedMs = referenceMs - detectedAtMs;
      ackElapsedMinutes = Math.floor(elapsedMs / 60_000);
      if (elapsedMs > slaAckWindowMinutes * 60_000) {
        slaAckBreached = true;
        violations.push({
          code: 'SLA_ACK_WINDOW_BREACHED',
          field: 'ackedAtUtc',
          message: `Incident acknowledgement exceeded ${slaAckWindowMinutes}m SLA for ${severity}.`,
        });
      }
    }
  }

  // Maker role validation (4 roles ONLY)
  const makerRole =
    typeof input.makerRole === 'string' ? input.makerRole.trim() : '';
  if (!ALLOWED_ROLES.has(makerRole)) {
    violations.push({
      code: 'INVALID_MAKER_ROLE',
      field: 'makerRole',
      message: 'Maker role must be ADMIN, BUYER, AGENCY, or WORKER.',
    });
  }

  const approverRole =
    typeof input.approverRole === 'string' ? input.approverRole.trim() : '';
  if (approverRole.length > 0 && !ALLOWED_ROLES.has(approverRole)) {
    violations.push({
      code: 'INVALID_APPROVER_ROLE',
      field: 'approverRole',
      message: 'Approver role is not an allowed AtithiOps role.',
    });
  }

  // Case-normalized maker !== checker check whenever approver is provided
  if (makerId.length > 0 && approverId.length > 0) {
    if (makerId.toLowerCase() === approverId.toLowerCase()) {
      violations.push({
        code: 'MAKER_CHECKER_CONFLICT',
        field: 'approverId',
        message: 'Maker and approver must be distinct users (case-insensitive).',
      });
    }
  }

  // Premature RESOLVED guard
  if (lifecycle === 'RESOLVED') {
    if (input.recoveryProbeVerified !== true) {
      violations.push({
        code: 'PREMATURE_RESOLVED_NO_RECOVERY_PROBE',
        field: 'recoveryProbeVerified',
        message: 'RESOLVED status requires verified recovery probe.',
      });
    }
    if (postmortemOwnerId.length === 0) {
      violations.push({
        code: 'PREMATURE_RESOLVED_NO_POSTMORTEM_OWNER',
        field: 'postmortemOwnerId',
        message: 'RESOLVED status requires an assigned postmortem owner.',
      });
    }
    if (approverId.length === 0 || approverRole !== 'ADMIN') {
      violations.push({
        code: 'RESOLVED_REQUIRES_ADMIN_APPROVER',
        field: 'approverRole',
        message: 'RESOLVED status requires an ADMIN approver.',
      });
    }
  }

  // Title, message, services content & PII/secret checks
  const publicTitle =
    typeof input.publicTitle === 'string' ? input.publicTitle.trim() : '';
  const publicMessage =
    typeof input.publicMessage === 'string' ? input.publicMessage.trim() : '';

  if (publicTitle.length === 0) {
    violations.push({
      code: 'EMPTY_PUBLIC_TITLE',
      field: 'publicTitle',
      message: 'publicTitle must not be empty.',
    });
  } else {
    scanTextForLeaks(publicTitle, 'publicTitle', violations);
  }

  if (publicMessage.length === 0) {
    violations.push({
      code: 'EMPTY_PUBLIC_MESSAGE',
      field: 'publicMessage',
      message: 'publicMessage must not be empty.',
    });
  } else {
    scanTextForLeaks(publicMessage, 'publicMessage', violations);
  }

  const normalizedServices: string[] = [];
  if (!Array.isArray(input.affectedServices) || input.affectedServices.length === 0) {
    violations.push({
      code: 'EMPTY_AFFECTED_SERVICES',
      field: 'affectedServices',
      message: 'At least one affected service label is required.',
    });
  } else {
    for (let i = 0; i < input.affectedServices.length; i += 1) {
      const svc = validateSafeHashId(
        input.affectedServices[i],
        `affectedServices[${i}]`,
        violations,
        true,
      );
      if (svc.length > 0) {
        scanTextForLeaks(svc, `affectedServices[${i}]`, violations);
        normalizedServices.push(svc);
      }
    }
  }

  // 5-locale fallback header resolution
  const resolvedLocale = resolveSupportedLocale(input.locale);
  const overrideHeader = extractSafeLocaleHeaderOverride(
    input.localeHeaders,
    resolvedLocale,
    violations,
  );
  const effectiveLifecycle: IncidentLifecycle =
    lifecycle === 'INVALID' ? 'INVESTIGATING' : lifecycle;
  const fallbackMap =
    LOCALE_STATUS_HEADERS.get(resolvedLocale) ??
    LOCALE_STATUS_HEADERS.get('en')!;
  const localizedHeader =
    overrideHeader ??
    fallbackMap.get(effectiveLifecycle) ??
    LOCALE_STATUS_HEADERS.get('en')!.get('INVESTIGATING')!;

  const approved = violations.length === 0;
  const receiptSha256 = computeCanonicalReceiptSha256({
    approved,
    incidentId,
    severity,
    lifecycle,
    detectedAtUtc:
      typeof input.detectedAtUtc === 'string' ? input.detectedAtUtc.trim() : '',
    draftedAtUtc:
      typeof input.draftedAtUtc === 'string' ? input.draftedAtUtc.trim() : '',
    ackedAtUtc:
      typeof input.ackedAtUtc === 'string' ? input.ackedAtUtc.trim() : '',
    slaAckWindowMinutes,
    slaAckBreached,
    resolvedLocale,
    localizedHeader,
    makerId,
    makerRole,
    approverId,
    approverRole,
    postmortemOwnerId,
    publicTitle,
    publicMessage,
    affectedServices: normalizedServices,
    violationCodes: violations.map((v) => v.code),
  });

  return {
    approved,
    incidentId,
    severity,
    lifecycle,
    slaAckWindowMinutes,
    ackElapsedMinutes,
    slaAckBreached,
    resolvedLocale,
    localizedHeader,
    violations,
    receiptSha256,
  };
}
