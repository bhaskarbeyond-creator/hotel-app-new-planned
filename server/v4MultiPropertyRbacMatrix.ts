import { createHash } from 'node:crypto';

export type AtithiRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
export type MembershipStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
export type RbacAction =
  | 'PROPERTY_SHIFT_CREATE'
  | 'PROPERTY_SHIFT_ROSTER_VIEW'
  | 'AGENCY_WORKER_ASSIGN'
  | 'WORKER_ATTENDANCE_CHECKIN'
  | 'BUYER_INVOICE_APPROVE'
  | 'AGENCY_PAYOUT_RELEASE'
  | 'GROUP_DELEGATION_GRANT'
  | 'VENUE_GEOMETRY_PUBLISH'
  | 'DSAR_ERASURE_EXECUTE';

export interface MultiPropertyPrincipal {
  actorId: string;
  role: AtithiRole | string;
  tenantId: string;
  membershipStatus: MembershipStatus | string;
  assignedPropertyIds: ReadonlyArray<string>;
  groupAdminDelegated: unknown;
  grantExpiresAtUtc?: string | null;
}

export interface MultiPropertyResource {
  tenantId: string;
  propertyId: string;
  action: RbacAction | string;
  makerId?: string | null;
}

export interface MultiPropertyAccessRequest {
  principal: MultiPropertyPrincipal;
  resource: MultiPropertyResource;
  nowUtc: string;
  contextMetadata?: Record<string, string>;
}

export interface PolicyDenialReason {
  code: string;
  field: string;
  message: string;
}

export interface MultiPropertyAccessDecision {
  decision: 'ALLOW' | 'DENY';
  allowed: boolean;
  actorId: string;
  role: AtithiRole | 'INVALID';
  tenantId: string;
  propertyId: string;
  action: string;
  delegationUsed: boolean;
  sensitiveAction: boolean;
  denials: ReadonlyArray<PolicyDenialReason>;
  receiptSha256: string;
}

interface ActionPolicy {
  allowedRoles: ReadonlySet<AtithiRole>;
  sensitive: boolean;
}

const ALLOWED_ROLES = new Set<string>(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
const ACTIVE_STATUS = 'ACTIVE';
const VALID_MEMBERSHIP_STATUSES = new Set<string>([
  'ACTIVE',
  'SUSPENDED',
  'REVOKED',
]);
const FORBIDDEN_PROTO_KEYS = new Set<string>([
  '__proto__',
  'constructor',
  'prototype',
]);

const ACTION_POLICIES = new Map<RbacAction, ActionPolicy>([
  [
    'PROPERTY_SHIFT_CREATE',
    { allowedRoles: new Set<AtithiRole>(['ADMIN', 'BUYER']), sensitive: false },
  ],
  [
    'PROPERTY_SHIFT_ROSTER_VIEW',
    {
      allowedRoles: new Set<AtithiRole>(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']),
      sensitive: false,
    },
  ],
  [
    'AGENCY_WORKER_ASSIGN',
    { allowedRoles: new Set<AtithiRole>(['ADMIN', 'AGENCY']), sensitive: false },
  ],
  [
    'WORKER_ATTENDANCE_CHECKIN',
    {
      allowedRoles: new Set<AtithiRole>(['ADMIN', 'BUYER', 'WORKER']),
      sensitive: false,
    },
  ],
  [
    'BUYER_INVOICE_APPROVE',
    { allowedRoles: new Set<AtithiRole>(['ADMIN', 'BUYER']), sensitive: true },
  ],
  [
    'AGENCY_PAYOUT_RELEASE',
    { allowedRoles: new Set<AtithiRole>(['ADMIN']), sensitive: true },
  ],
  [
    'GROUP_DELEGATION_GRANT',
    { allowedRoles: new Set<AtithiRole>(['ADMIN']), sensitive: true },
  ],
  [
    'VENUE_GEOMETRY_PUBLISH',
    { allowedRoles: new Set<AtithiRole>(['ADMIN', 'BUYER']), sensitive: true },
  ],
  [
    'DSAR_ERASURE_EXECUTE',
    { allowedRoles: new Set<AtithiRole>(['ADMIN']), sensitive: true },
  ],
]);

const CONTROL_OR_PIPE_RE = /[\u0000-\u001F\u007F|]/;
const UTC_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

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

function validateHashInputId(
  value: unknown,
  field: string,
  denials: PolicyDenialReason[],
  required: boolean,
): string {
  if (typeof value !== 'string') {
    if (required) {
      denials.push({
        code: 'MISSING_OR_INVALID_ID',
        field,
        message: `${field} must be a non-empty string.`,
      });
    }
    return '';
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    if (required) {
      denials.push({
        code: 'MISSING_OR_INVALID_ID',
        field,
        message: `${field} must not be empty.`,
      });
    }
    return '';
  }
  if (CONTROL_OR_PIPE_RE.test(trimmed)) {
    denials.push({
      code: 'FORBIDDEN_HASH_INPUT_CHAR',
      field,
      message: `${field} contains forbidden pipe or control characters.`,
    });
  }
  return trimmed;
}

function lpTuple(tag: string, value: string): [string, number, string] {
  return [tag, value.length, value];
}

export function evaluateMultiPropertyRbac(
  request: MultiPropertyAccessRequest,
): MultiPropertyAccessDecision {
  const denials: PolicyDenialReason[] = [];

  if (!isPlainRecord(request)) {
    const emptyDigest = createHash('sha256')
      .update('atithiops.v4.rbac.invalid_request', 'utf8')
      .digest('hex');
    return {
      decision: 'DENY',
      allowed: false,
      actorId: '',
      role: 'INVALID',
      tenantId: '',
      propertyId: '',
      action: '',
      delegationUsed: false,
      sensitiveAction: false,
      denials: [
        {
          code: 'INVALID_REQUEST_SHAPE',
          field: 'request',
          message: 'Access request must be a plain object.',
        },
      ],
      receiptSha256: emptyDigest,
    };
  }

  const principal = request.principal;
  const resource = request.resource;

  const actorId = validateHashInputId(
    principal?.actorId,
    'principal.actorId',
    denials,
    true,
  );
  const principalTenantId = validateHashInputId(
    principal?.tenantId,
    'principal.tenantId',
    denials,
    true,
  );
  const resourceTenantId = validateHashInputId(
    resource?.tenantId,
    'resource.tenantId',
    denials,
    true,
  );
  const propertyId = validateHashInputId(
    resource?.propertyId,
    'resource.propertyId',
    denials,
    true,
  );
  const makerId = validateHashInputId(
    resource?.makerId,
    'resource.makerId',
    denials,
    false,
  );

  // Strict timestamp validation
  const nowMs = parseStrictUtcIsoMs(request.nowUtc);
  if (nowMs === null) {
    denials.push({
      code: 'INVALID_TIMESTAMP',
      field: 'nowUtc',
      message: 'nowUtc must be a valid strict UTC ISO-8601 timestamp.',
    });
  }

  // Strict boolean check for groupAdminDelegated
  if (typeof principal?.groupAdminDelegated !== 'boolean') {
    denials.push({
      code: 'INVALID_BOOLEAN_FLAG',
      field: 'principal.groupAdminDelegated',
      message: 'groupAdminDelegated must strictly be a boolean.',
    });
  }
  const groupAdminDelegated = principal?.groupAdminDelegated === true;

  // Role check (4 roles ONLY)
  const rawRole =
    typeof principal?.role === 'string' ? principal.role.trim() : '';
  const role: AtithiRole | 'INVALID' = ALLOWED_ROLES.has(rawRole)
    ? (rawRole as AtithiRole)
    : 'INVALID';
  if (role === 'INVALID') {
    denials.push({
      code: 'INVALID_ROLE',
      field: 'principal.role',
      message: 'Role must strictly be ADMIN, BUYER, AGENCY, or WORKER.',
    });
  }

  // Membership status check
  const membershipStatus =
    typeof principal?.membershipStatus === 'string'
      ? principal.membershipStatus.trim()
      : '';
  if (
    !VALID_MEMBERSHIP_STATUSES.has(membershipStatus) ||
    membershipStatus !== ACTIVE_STATUS
  ) {
    denials.push({
      code: 'MEMBERSHIP_NOT_ACTIVE',
      field: 'principal.membershipStatus',
      message: 'Membership is revoked, suspended, or invalid.',
    });
  }

  // Optional grant expiry validation
  if (
    principal?.grantExpiresAtUtc !== undefined &&
    principal.grantExpiresAtUtc !== null
  ) {
    const expiryMs = parseStrictUtcIsoMs(principal.grantExpiresAtUtc);
    if (expiryMs === null) {
      denials.push({
        code: 'INVALID_GRANT_EXPIRY_TIMESTAMP',
        field: 'principal.grantExpiresAtUtc',
        message: 'grantExpiresAtUtc must be a valid strict UTC ISO-8601 timestamp.',
      });
    } else if (nowMs !== null && nowMs >= expiryMs) {
      denials.push({
        code: 'GRANT_EXPIRED',
        field: 'principal.grantExpiresAtUtc',
        message: 'Role/delegation grant has expired.',
      });
    }
  }

  // Cross-tenant unconditional block
  if (
    principalTenantId.length > 0 &&
    resourceTenantId.length > 0 &&
    principalTenantId !== resourceTenantId
  ) {
    denials.push({
      code: 'CROSS_TENANT_ACCESS_DENIED',
      field: 'resource.tenantId',
      message: 'Cross-tenant access is unconditionally forbidden.',
    });
  }

  // Assigned properties set validation
  const assignedPropertySet = new Set<string>();
  if (!Array.isArray(principal?.assignedPropertyIds)) {
    denials.push({
      code: 'INVALID_PROPERTY_LIST',
      field: 'principal.assignedPropertyIds',
      message: 'assignedPropertyIds must be an array of property identifiers.',
    });
  } else {
    for (let i = 0; i < principal.assignedPropertyIds.length; i += 1) {
      const pId = validateHashInputId(
        principal.assignedPropertyIds[i],
        `principal.assignedPropertyIds[${i}]`,
        denials,
        true,
      );
      if (pId.length > 0) {
        assignedPropertySet.add(pId);
      }
    }
  }

  // Action allowlist & role policy check
  const rawAction =
    typeof resource?.action === 'string' ? resource.action.trim() : '';
  const policy = ACTION_POLICIES.get(rawAction as RbacAction);
  const sensitiveAction = policy?.sensitive === true;
  if (policy === undefined) {
    denials.push({
      code: 'UNKNOWN_OR_FORBIDDEN_ACTION',
      field: 'resource.action',
      message: 'Requested action is not in the AtithiOps V4 action allowlist.',
    });
  } else if (role !== 'INVALID' && !policy.allowedRoles.has(role)) {
    denials.push({
      code: 'ACTION_NOT_ALLOWED_FOR_ROLE',
      field: 'resource.action',
      message: `Role ${role} is not permitted to perform ${rawAction}.`,
    });
  }

  // Non-ADMIN cannot assert group-level delegation
  if (role !== 'ADMIN' && groupAdminDelegated) {
    denials.push({
      code: 'NON_ADMIN_GROUP_DELEGATION_FORBIDDEN',
      field: 'principal.groupAdminDelegated',
      message: 'Only group-level ADMIN principals may hold cross-property delegation.',
    });
  }

  // Cross-property scope check
  let delegationUsed = false;
  if (propertyId.length > 0) {
    const directlyAssigned = assignedPropertySet.has(propertyId);
    if (!directlyAssigned) {
      if (role === 'ADMIN' && groupAdminDelegated) {
        delegationUsed = true;
      } else {
        denials.push({
          code: 'CROSS_PROPERTY_ACCESS_DENIED',
          field: 'resource.propertyId',
          message:
            'Principal is not assigned to target property and lacks group-level ADMIN delegation.',
        });
      }
    }
  }

  // Sensitive action maker !== checker enforcement
  if (makerId.length > 0 && actorId.length > 0) {
    // NFKC before case-folding so fullwidth or compatibility forms cannot pass as a distinct identity.
    if (makerId.normalize('NFKC').toLowerCase() === actorId.normalize('NFKC').toLowerCase()) {
      denials.push({
        code: 'MAKER_CHECKER_CONFLICT',
        field: 'resource.makerId',
        message: 'Checker actorId must differ from makerId (case-insensitive).',
      });
    }
  } else if (sensitiveAction && makerId.length === 0) {
    denials.push({
      code: 'SENSITIVE_ACTION_REQUIRES_MAKER_ID',
      field: 'resource.makerId',
      message: `Sensitive action ${rawAction} requires an explicit distinct makerId.`,
    });
  }

  // Prototype-key safety check on optional contextMetadata
  if (request.contextMetadata !== undefined && request.contextMetadata !== null) {
    if (!isPlainRecord(request.contextMetadata)) {
      denials.push({
        code: 'INVALID_METADATA_OBJECT',
        field: 'contextMetadata',
        message: 'contextMetadata must be a plain object.',
      });
    } else {
      for (const k of Object.getOwnPropertyNames(request.contextMetadata)) {
        if (
          FORBIDDEN_PROTO_KEYS.has(k) ||
          !Object.hasOwn(request.contextMetadata, k)
        ) {
          denials.push({
            code: 'UNSAFE_METADATA_KEY',
            field: 'contextMetadata',
            message: `Forbidden prototype or inherited key "${k}" rejected.`,
          });
        }
      }
    }
  }

  const allowed = denials.length === 0;
  const decision: 'ALLOW' | 'DENY' = allowed ? 'ALLOW' : 'DENY';

  const canonicalReceipt = JSON.stringify({
    schema: 'atithiops.v4.multi_property_rbac_receipt',
    decision,
    allowed,
    delegationUsed,
    sensitiveAction,
    fields: [
      lpTuple('actorId', actorId),
      lpTuple('role', role),
      lpTuple('principalTenantId', principalTenantId),
      lpTuple('resourceTenantId', resourceTenantId),
      lpTuple('propertyId', propertyId),
      lpTuple('action', rawAction),
      lpTuple('makerId', makerId),
      lpTuple(
        'nowUtc',
        typeof request.nowUtc === 'string' ? request.nowUtc.trim() : '',
      ),
    ],
    denialCodes: denials.map((d) => lpTuple('denial', d.code)),
  });

  const receiptSha256 = createHash('sha256')
    .update(canonicalReceipt, 'utf8')
    .digest('hex');

  return {
    decision,
    allowed,
    actorId,
    role,
    tenantId: resourceTenantId,
    propertyId,
    action: rawAction,
    delegationUsed,
    sensitiveAction,
    denials,
    receiptSha256,
  };
}
