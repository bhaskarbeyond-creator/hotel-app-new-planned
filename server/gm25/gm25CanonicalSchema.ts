/**
 * AtithiOps V4 — GM25 Canonical PostgreSQL 16 Schema Registry (Single Source of Truth)
 *
 * Reconciles table names, columns, SQL types, nullability, composite tenant-scoped UNIQUE
 * constraints, CHECK invariants, FORCE RLS policies, least-privilege grants, and append-only
 * trigger requirements across:
 *   - db/migrations/033i_gm25_tables_and_rls.sql (`migration_033i`)
 *   - server/gm25/gm25SqlBuilders.ts (`sql_builders`)
 *   - server/gm25/gm25PgRepositories.ts (`pg_repositories`)
 *
 * Security & Integrity Guarantees:
 *   - Composite tenant-scoped UNIQUE keys ONLY on all tenant-owned tables:
 *       (tenant_id, idempotency_key), (tenant_id, utr_reference), (tenant_id, booking_id, seq)
 *     (NEVER bare global UNIQUE on tenant-owned keys!).
 *   - ENABLE + FORCE ROW LEVEL SECURITY on EVERY tenant-owned table (`app.tenant_id`).
 *   - STRICT BIGINT / INTEGER paise types ONLY (zero FLOAT / DOUBLE / REAL / NUMERIC / MONEY).
 *   - Strict `worker_fee_paise = 0` CHECK constraint wherever `worker_fee_paise` exists.
 *   - Append-only BEFORE UPDATE OR DELETE (+ BEFORE TRUNCATE) trigger on `gm25_event_ledger_chain`.
 */

export type Gm25CanonicalTableName =
  | 'gm25_webhook_idempotency'
  | 'gm25_public_intake_submissions'
  | 'gm25_event_ledger_chain'
  | 'gm25_supervised_offline_recoveries'
  | 'gm25_seat_swap_cas';

export type Gm25ModuleDomain =
  | 'WEBHOOK_IDEMPOTENCY_SETTLEMENTS'
  | 'PUBLIC_INTAKE_SUBMISSIONS'
  | 'HASH_CHAINED_EVENT_LEDGER'
  | 'SUPERVISED_OFFLINE_RECOVERIES'
  | 'MID_EVENT_SEAT_SWAP_CAS';

export type Gm25SchemaSource = 'migration_033i' | 'sql_builders' | 'pg_repositories';

/** Strict PostgreSQL 16 column types — floating-point / NUMERIC / MONEY types are intentionally excluded. */
export type Gm25SqlColumnType = 'UUID' | 'TEXT' | 'BIGINT' | 'INTEGER' | 'TIMESTAMPTZ' | 'BOOLEAN';

export type Gm25Privilege = 'SELECT' | 'INSERT' | 'UPDATE';

export interface Gm25CanonicalColumnSpec {
  readonly name: string;
  readonly sqlType: Gm25SqlColumnType;
  readonly nullable: boolean;
  readonly defaultSql?: string;
  readonly isPrimaryKeyPart?: boolean;
  readonly isMoneyPaise?: boolean;
  readonly checkSql?: string;
  readonly description: string;
}

export interface Gm25UniqueConstraintSpec {
  readonly name: string;
  readonly columns: readonly string[];
  readonly tenantScoped: boolean;
  readonly rationale: string;
}

export interface Gm25CheckConstraintSpec {
  readonly name: string;
  readonly expressionSql: string;
  readonly category: 'ZERO_WORKER_FEE' | 'PAISE_NON_NEGATIVE' | 'MAKER_CHECKER' | 'PII_MASKING' | 'HASH_FORMAT' | 'DOMAIN_RANGE';
}

export interface Gm25SourceAliases {
  readonly migration_033i: readonly string[];
  readonly sql_builders: readonly string[];
  readonly pg_repositories: readonly string[];
}

export interface Gm25AppendOnlyTriggerSpec {
  readonly required: boolean;
  readonly functionName?: string;
  readonly triggerName?: string;
  readonly timing?: 'BEFORE';
  readonly events?: readonly ('UPDATE' | 'DELETE' | 'TRUNCATE')[];
}

export interface Gm25CanonicalTableSpec {
  readonly canonicalName: Gm25CanonicalTableName;
  readonly moduleDomain: Gm25ModuleDomain;
  readonly isTenantOwned: boolean;
  readonly enableRls: boolean;
  readonly forceRls: boolean;
  readonly rlsPolicyName: string | null;
  readonly rlsPolicyExpression: string | null;
  readonly primaryKey: readonly string[];
  readonly columns: readonly Gm25CanonicalColumnSpec[];
  readonly uniqueConstraints: readonly Gm25UniqueConstraintSpec[];
  readonly checkConstraints: readonly Gm25CheckConstraintSpec[];
  readonly appendOnlyTrigger: Gm25AppendOnlyTriggerSpec;
  readonly appRuntimeGrants: readonly Gm25Privilege[];
  readonly aliases: Gm25SourceAliases;
  readonly reconciliationNotes: readonly string[];
}

export type Gm25CanonicalSchemaErrorCode =
  | 'UNKNOWN_TABLE_ALIAS'
  | 'AMBIGUOUS_TABLE_ALIAS'
  | 'SCHEMA_INVARIANT_VIOLATION';

export class Gm25CanonicalSchemaError extends Error {
  readonly code: Gm25CanonicalSchemaErrorCode;

  constructor(code: Gm25CanonicalSchemaErrorCode, message: string) {
    super(message);
    this.name = 'Gm25CanonicalSchemaError';
    this.code = code;
  }
}

export const GM25_CANONICAL_RLS_EXPRESSION =
  "tenant_id = NULLIF(btrim(current_setting('app.tenant_id', true)), '')::uuid";

export const GM25_FORBIDDEN_MONEY_SQL_TYPES = new Set<string>([
  'FLOAT',
  'FLOAT4',
  'FLOAT8',
  'REAL',
  'DOUBLE',
  'DOUBLE PRECISION',
  'NUMERIC',
  'DECIMAL',
  'MONEY',
]);

export const GM25_CANONICAL_TABLES: Readonly<Record<Gm25CanonicalTableName, Gm25CanonicalTableSpec>> =
  Object.freeze({
    gm25_webhook_idempotency: {
      canonicalName: 'gm25_webhook_idempotency',
      moduleDomain: 'WEBHOOK_IDEMPOTENCY_SETTLEMENTS',
      isTenantOwned: true,
      enableRls: true,
      forceRls: true,
      rlsPolicyName: 'tenant_isolation',
      rlsPolicyExpression: GM25_CANONICAL_RLS_EXPRESSION,
      primaryKey: ['tenant_id', 'webhook_id'],
      columns: [
        {
          name: 'tenant_id',
          sqlType: 'UUID',
          nullable: false,
          isPrimaryKeyPart: true,
          description: 'Mandatory tenant ownership UUID bound by FORCE RLS',
        },
        {
          name: 'webhook_id',
          sqlType: 'TEXT',
          nullable: false,
          isPrimaryKeyPart: true,
          description: 'Durable webhook/settlement receipt identifier',
        },
        {
          name: 'provider',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Payment/settlement gateway provider (RAZORPAY, CASHFREE, BANK_WEBHOOK)',
        },
        {
          name: 'event_type',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Provider webhook event type identifier',
        },
        {
          name: 'utr_reference',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Bank UTR/payout reference scoped cleanly per tenant',
        },
        {
          name: 'idempotency_key',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Replay-safe idempotency key scoped cleanly per tenant',
        },
        {
          name: 'amount_paise',
          sqlType: 'BIGINT',
          nullable: false,
          isMoneyPaise: true,
          checkSql: 'amount_paise >= 0',
          description: 'Exact integer paise amount (BIGINT, never floating point)',
        },
        {
          name: 'worker_fee_paise',
          sqlType: 'BIGINT',
          nullable: false,
          defaultSql: '0',
          isMoneyPaise: true,
          checkSql: 'worker_fee_paise = 0',
          description: 'Immutable zero worker platform fee invariant (₹0 / 0 paise)',
        },
        {
          name: 'payload_sha256',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: "payload_sha256 ~ '^[0-9a-f]{64}$'",
          description: 'Lowercase 64-hex SHA-256 digest of raw webhook payload',
        },
        {
          name: 'status',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: "status IN ('PROCESSED', 'REJECTED')",
          description: 'Terminal replay-deduplicated processing status',
        },
        {
          name: 'received_at',
          sqlType: 'TIMESTAMPTZ',
          nullable: false,
          defaultSql: 'now()',
          description: 'Server-validated receipt timestamp',
        },
        {
          name: 'created_at',
          sqlType: 'TIMESTAMPTZ',
          nullable: false,
          defaultSql: 'now()',
          description: 'Row creation timestamp',
        },
      ],
      uniqueConstraints: [
        {
          name: 'uq_gm25_webhook_tenant_idempotency_key',
          columns: ['tenant_id', 'idempotency_key'],
          tenantScoped: true,
          rationale: 'Composite tenant-scoped idempotency key (prevents cross-tenant collisions)',
        },
        {
          name: 'uq_gm25_webhook_tenant_utr_reference',
          columns: ['tenant_id', 'utr_reference'],
          tenantScoped: true,
          rationale: 'Composite tenant-scoped UTR uniqueness (prevents duplicate payouts)',
        },
        {
          name: 'uq_gm25_webhook_tenant_provider_utr_idem',
          columns: ['tenant_id', 'provider', 'utr_reference', 'idempotency_key'],
          tenantScoped: true,
          rationale: 'Exact ON CONFLICT target used by buildInsertWebhookIdempotencySql',
        },
      ],
      checkConstraints: [
        {
          name: 'chk_gm25_webhook_amount_paise_non_negative',
          expressionSql: 'amount_paise >= 0',
          category: 'PAISE_NON_NEGATIVE',
        },
        {
          name: 'chk_gm25_webhook_worker_fee_zero',
          expressionSql: 'worker_fee_paise = 0',
          category: 'ZERO_WORKER_FEE',
        },
        {
          name: 'chk_gm25_webhook_payload_sha256_hex',
          expressionSql: "payload_sha256 ~ '^[0-9a-f]{64}$'",
          category: 'HASH_FORMAT',
        },
        {
          name: 'chk_gm25_webhook_status_enum',
          expressionSql: "status IN ('PROCESSED', 'REJECTED')",
          category: 'DOMAIN_RANGE',
        },
      ],
      appendOnlyTrigger: {
        required: false,
      },
      appRuntimeGrants: ['SELECT', 'INSERT'],
      aliases: {
        migration_033i: ['gm25_webhook_idempotency'],
        sql_builders: ['gm25_webhook_idempotency'],
        pg_repositories: ['gm25_webhook_idempotency', 'gm25_webhook_settlements', 'Gm25WebhookIdempotencyStore'],
      },
      reconciliationNotes: [
        'Canonical upgrades 033i standalone UNIQUE(idempotency_key) and UNIQUE(utr_reference) to composite (tenant_id, idempotency_key) and (tenant_id, utr_reference).',
      ],
    },

    gm25_public_intake_submissions: {
      canonicalName: 'gm25_public_intake_submissions',
      moduleDomain: 'PUBLIC_INTAKE_SUBMISSIONS',
      isTenantOwned: false,
      enableRls: false,
      forceRls: false,
      rlsPolicyName: null,
      rlsPolicyExpression: null,
      primaryKey: ['intake_id'],
      columns: [
        {
          name: 'intake_id',
          sqlType: 'TEXT',
          nullable: false,
          isPrimaryKeyPart: true,
          description: 'Primary intake submission identifier',
        },
        {
          name: 'submission_type',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: "submission_type IN ('DEMO_REQUEST', 'SUPPORT_TICKET')",
          description: 'Distinguishes demo requests from public support tickets',
        },
        {
          name: 'requester_role',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Requester persona (HOTEL, AGENCY, WORKER, OTHER)',
        },
        {
          name: 'organization_name',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: 'char_length(btrim(organization_name)) BETWEEN 1 AND 160',
          description: 'Organization or property label',
        },
        {
          name: 'city_code',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: 'char_length(btrim(city_code)) BETWEEN 2 AND 16',
          description: 'Pan-India city/airport routing code',
        },
        {
          name: 'contact_phone_masked',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: "contact_phone_masked ~ '[X*]{4,}'",
          description: 'Pre-masked mobile string (raw 10-digit phones rejected)',
        },
        {
          name: 'contact_email_masked',
          sqlType: 'TEXT',
          nullable: true,
          checkSql: "contact_email_masked IS NULL OR position('***' IN contact_email_masked) > 0",
          description: 'Optional pre-masked email string containing ***',
        },
        {
          name: 'contact_hash_sha256',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: "contact_hash_sha256 ~ '^[0-9a-f]{64}$'",
          description: '64-hex SHA-256 contact deduplication digest',
        },
        {
          name: 'summary_note',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: 'char_length(btrim(summary_note)) BETWEEN 1 AND 500',
          description: 'Sanitized intake note (no raw PII)',
        },
        {
          name: 'locale',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: "locale IN ('en', 'te', 'hi', 'ta', 'kn')",
          description: 'Pan-India supported UI locale at submission time',
        },
        {
          name: 'idempotency_key',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Public submission idempotency key',
        },
        {
          name: 'submitted_at',
          sqlType: 'TIMESTAMPTZ',
          nullable: false,
          defaultSql: 'now()',
          description: 'Server-stored submission timestamp',
        },
        {
          name: 'created_at',
          sqlType: 'TIMESTAMPTZ',
          nullable: false,
          defaultSql: 'now()',
          description: 'Row creation timestamp',
        },
      ],
      uniqueConstraints: [
        {
          name: 'uq_gm25_public_intake_idempotency_key',
          columns: ['idempotency_key'],
          tenantScoped: false,
          rationale: 'Pre-tenant public intake table has no tenant_id; deduplicated on idempotency_key',
        },
      ],
      checkConstraints: [
        {
          name: 'chk_gm25_public_intake_submission_type',
          expressionSql: "submission_type IN ('DEMO_REQUEST', 'SUPPORT_TICKET')",
          category: 'DOMAIN_RANGE',
        },
        {
          name: 'chk_gm25_public_intake_phone_masked',
          expressionSql: "contact_phone_masked ~ '[X*]{4,}'",
          category: 'PII_MASKING',
        },
        {
          name: 'chk_gm25_public_intake_email_masked',
          expressionSql: "contact_email_masked IS NULL OR position('***' IN contact_email_masked) > 0",
          category: 'PII_MASKING',
        },
        {
          name: 'chk_gm25_public_intake_contact_hash_hex',
          expressionSql: "contact_hash_sha256 ~ '^[0-9a-f]{64}$'",
          category: 'HASH_FORMAT',
        },
        {
          name: 'chk_gm25_public_intake_locale',
          expressionSql: "locale IN ('en', 'te', 'hi', 'ta', 'kn')",
          category: 'DOMAIN_RANGE',
        },
      ],
      appendOnlyTrigger: {
        required: false,
      },
      appRuntimeGrants: ['SELECT', 'INSERT'],
      aliases: {
        migration_033i: ['gm25_public_intake_submissions'],
        sql_builders: ['gm25_public_intake_submissions'],
        pg_repositories: ['gm25_public_intake_submissions', 'gm25_public_intake', 'Gm25PublicIntakeStore'],
      },
      reconciliationNotes: [
        '100% aligned across 033i DDL, gm25SqlBuilders, and pg_repositories.',
      ],
    },

    gm25_event_ledger_chain: {
      canonicalName: 'gm25_event_ledger_chain',
      moduleDomain: 'HASH_CHAINED_EVENT_LEDGER',
      isTenantOwned: true,
      enableRls: true,
      forceRls: true,
      rlsPolicyName: 'tenant_isolation',
      rlsPolicyExpression: GM25_CANONICAL_RLS_EXPRESSION,
      primaryKey: ['tenant_id', 'event_id'],
      columns: [
        {
          name: 'tenant_id',
          sqlType: 'UUID',
          nullable: false,
          isPrimaryKeyPart: true,
          description: 'Mandatory tenant ownership UUID bound by FORCE RLS',
        },
        {
          name: 'event_id',
          sqlType: 'TEXT',
          nullable: false,
          isPrimaryKeyPart: true,
          description: 'Unique event ID within tenant',
        },
        {
          name: 'booking_id',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Booking/shift aggregate identifier for hash chain',
        },
        {
          name: 'seq',
          sqlType: 'INTEGER',
          nullable: false,
          checkSql: 'seq >= 1',
          description: 'Strictly monotonic 1-based sequence number per (tenant_id, booking_id)',
        },
        {
          name: 'event_type',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Canonical lifecycle/settlement event type',
        },
        {
          name: 'actor_user_id',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Authenticated actor user ID',
        },
        {
          name: 'actor_role',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Authenticated actor role',
        },
        {
          name: 'prev_hash',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: "prev_hash ~ '^[0-9a-f]{64}$'",
          description: '64-hex SHA-256 hash of previous ledger event',
        },
        {
          name: 'payload_hash',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: "payload_hash ~ '^[0-9a-f]{64}$'",
          description: '64-hex SHA-256 canonical payload hash',
        },
        {
          name: 'amount_delta_paise',
          sqlType: 'BIGINT',
          nullable: false,
          isMoneyPaise: true,
          description: 'Exact signed integer paise delta (BIGINT, allows reversals/credit adjustments)',
        },
        {
          name: 'worker_fee_paise',
          sqlType: 'BIGINT',
          nullable: false,
          defaultSql: '0',
          isMoneyPaise: true,
          checkSql: 'worker_fee_paise = 0',
          description: 'Immutable zero worker platform fee invariant (₹0 / 0 paise)',
        },
        {
          name: 'occurred_at',
          sqlType: 'TIMESTAMPTZ',
          nullable: false,
          description: 'Event occurrence timestamp',
        },
        {
          name: 'created_at',
          sqlType: 'TIMESTAMPTZ',
          nullable: false,
          defaultSql: 'now()',
          description: 'Row append timestamp',
        },
      ],
      uniqueConstraints: [
        {
          name: 'uq_gm25_event_ledger_chain_booking_seq',
          columns: ['tenant_id', 'booking_id', 'seq'],
          tenantScoped: true,
          rationale: 'Composite tenant-scoped hash chain sequence uniqueness',
        },
      ],
      checkConstraints: [
        {
          name: 'chk_gm25_ledger_seq_positive',
          expressionSql: 'seq >= 1',
          category: 'DOMAIN_RANGE',
        },
        {
          name: 'chk_gm25_ledger_prev_hash_hex',
          expressionSql: "prev_hash ~ '^[0-9a-f]{64}$'",
          category: 'HASH_FORMAT',
        },
        {
          name: 'chk_gm25_ledger_payload_hash_hex',
          expressionSql: "payload_hash ~ '^[0-9a-f]{64}$'",
          category: 'HASH_FORMAT',
        },
        {
          name: 'chk_gm25_ledger_worker_fee_zero',
          expressionSql: 'worker_fee_paise = 0',
          category: 'ZERO_WORKER_FEE',
        },
      ],
      appendOnlyTrigger: {
        required: true,
        functionName: 'gm25_deny_ledger_mutation',
        triggerName: 'trg_gm25_event_ledger_chain_immutable',
        timing: 'BEFORE',
        events: ['UPDATE', 'DELETE', 'TRUNCATE'],
      },
      appRuntimeGrants: ['SELECT', 'INSERT'],
      aliases: {
        migration_033i: ['gm25_event_ledger_chain'],
        sql_builders: ['gm25_event_ledger_chain', 'gm25_hash_ledger_events'],
        pg_repositories: ['gm25_event_ledger_chain', 'gm25_hash_ledger_events', 'Gm25HashChainedLedgerStore'],
      },
      reconciliationNotes: [
        'Reconciles gm25SqlBuilders.ts legacy name `gm25_hash_ledger_events` onto canonical `gm25_event_ledger_chain`.',
        'Append-only BEFORE UPDATE OR DELETE trigger enforces cryptographic chain immutability.',
      ],
    },

    gm25_supervised_offline_recoveries: {
      canonicalName: 'gm25_supervised_offline_recoveries',
      moduleDomain: 'SUPERVISED_OFFLINE_RECOVERIES',
      isTenantOwned: true,
      enableRls: true,
      forceRls: true,
      rlsPolicyName: 'tenant_isolation',
      rlsPolicyExpression: GM25_CANONICAL_RLS_EXPRESSION,
      primaryKey: ['tenant_id', 'recovery_id'],
      columns: [
        {
          name: 'tenant_id',
          sqlType: 'UUID',
          nullable: false,
          isPrimaryKeyPart: true,
          description: 'Mandatory tenant ownership UUID bound by FORCE RLS',
        },
        {
          name: 'recovery_id',
          sqlType: 'TEXT',
          nullable: false,
          isPrimaryKeyPart: true,
          description: 'Supervised offline recovery identifier',
        },
        {
          name: 'idempotency_key',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Replay-safe idempotency key scoped per tenant',
        },
        {
          name: 'worker_user_id',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Worker subject whose queued scan is recovered',
        },
        {
          name: 'assignment_id',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Target shift assignment ID',
        },
        {
          name: 'supervisor_user_id',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Approving supervisor ID (must differ from worker_user_id)',
        },
        {
          name: 'supervisor_role',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Approver role (SUPERVISOR, BUYER_GATE_LEAD, ADMIN)',
        },
        {
          name: 'approval_id',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Linked supervisor approval record ID',
        },
        {
          name: 'recovery_reason',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: 'char_length(btrim(recovery_reason)) >= 5',
          description: 'Human-readable justification (>= 5 chars, zero raw PII)',
        },
        {
          name: 'queued_at_client_ms',
          sqlType: 'BIGINT',
          nullable: false,
          checkSql: 'queued_at_client_ms >= 0',
          description: 'Client queue epoch ms bounded against server clock skew',
        },
        {
          name: 'approved_at_server_ms',
          sqlType: 'BIGINT',
          nullable: false,
          checkSql: 'approved_at_server_ms >= 0',
          description: 'Server-recorded supervisor approval epoch ms',
        },
        {
          name: 'committed_at_server_ms',
          sqlType: 'BIGINT',
          nullable: false,
          checkSql: 'committed_at_server_ms >= 0',
          description: 'Server commit epoch ms',
        },
        {
          name: 'status',
          sqlType: 'TEXT',
          nullable: false,
          defaultSql: "'RECOVERED'",
          checkSql: "status IN ('RECOVERED', 'REJECTED')",
          description: 'Supervised recovery outcome status',
        },
        {
          name: 'created_at',
          sqlType: 'TIMESTAMPTZ',
          nullable: false,
          defaultSql: 'now()',
          description: 'Row creation timestamp',
        },
      ],
      uniqueConstraints: [
        {
          name: 'uq_gm25_supervised_recovery_tenant_idem',
          columns: ['tenant_id', 'idempotency_key'],
          tenantScoped: true,
          rationale: 'Composite tenant-scoped idempotency constraint (never global unique)',
        },
      ],
      checkConstraints: [
        {
          name: 'chk_gm25_recovery_maker_checker',
          expressionSql: 'lower(worker_user_id) <> lower(supervisor_user_id)',
          category: 'MAKER_CHECKER',
        },
        {
          name: 'chk_gm25_recovery_timestamps_non_negative',
          expressionSql:
            'queued_at_client_ms >= 0 AND approved_at_server_ms >= 0 AND committed_at_server_ms >= 0',
          category: 'DOMAIN_RANGE',
        },
      ],
      appendOnlyTrigger: {
        required: false,
      },
      appRuntimeGrants: ['SELECT', 'INSERT'],
      aliases: {
        migration_033i: ['gm25_supervised_offline_recoveries'],
        sql_builders: ['gm25_supervised_offline_recoveries', 'gm25_supervised_recoveries'],
        pg_repositories: [
          'gm25_supervised_offline_recoveries',
          'gm25_supervised_recoveries',
          'Gm25SupervisedRecoveryStore',
        ],
      },
      reconciliationNotes: [
        'Reconciles gm25SqlBuilders.ts `gm25_supervised_recoveries` onto canonical `gm25_supervised_offline_recoveries`.',
        'Canonical enforces only composite (tenant_id, idempotency_key) uniqueness, dropping bare global UNIQUE(idempotency_key).',
      ],
    },

    gm25_seat_swap_cas: {
      canonicalName: 'gm25_seat_swap_cas',
      moduleDomain: 'MID_EVENT_SEAT_SWAP_CAS',
      isTenantOwned: true,
      enableRls: true,
      forceRls: true,
      rlsPolicyName: 'tenant_isolation',
      rlsPolicyExpression: GM25_CANONICAL_RLS_EXPRESSION,
      primaryKey: ['tenant_id', 'id'],
      columns: [
        {
          name: 'tenant_id',
          sqlType: 'UUID',
          nullable: false,
          isPrimaryKeyPart: true,
          description: 'Mandatory tenant ownership UUID bound by FORCE RLS',
        },
        {
          name: 'id',
          sqlType: 'TEXT',
          nullable: false,
          isPrimaryKeyPart: true,
          description: 'Seat assignment identifier used in CAS WHERE predicate',
        },
        {
          name: 'booking_id',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Parent shift/booking identifier',
        },
        {
          name: 'seat_no',
          sqlType: 'INTEGER',
          nullable: false,
          checkSql: 'seat_no >= 1',
          description: '1-based occupied seat index within booking',
        },
        {
          name: 'worker_user_id',
          sqlType: 'TEXT',
          nullable: false,
          description: 'Current assigned worker identifier',
        },
        {
          name: 'replaced_by_assignment_id',
          sqlType: 'TEXT',
          nullable: true,
          description: 'Replacement assignment link recorded on swap completion',
        },
        {
          name: 'swap_request_id',
          sqlType: 'TEXT',
          nullable: true,
          description: 'Approved swap request ID (unique per tenant when non-null)',
        },
        {
          name: 'status',
          sqlType: 'TEXT',
          nullable: false,
          checkSql: "status IN ('BOOKED', 'CHECKED_IN', 'SWAPPED_OUT', 'COMPLETED', 'CANCELLED')",
          description: 'Seat lifecycle status guarded by CAS predicate',
        },
        {
          name: 'version',
          sqlType: 'INTEGER',
          nullable: false,
          defaultSql: '0',
          checkSql: 'version >= 0',
          description: 'Optimistic concurrency lock incremented atomically on CAS swap',
        },
        {
          name: 'worker_fee_paise',
          sqlType: 'BIGINT',
          nullable: false,
          defaultSql: '0',
          isMoneyPaise: true,
          checkSql: 'worker_fee_paise = 0',
          description: 'Immutable zero worker platform fee invariant (₹0 / 0 paise)',
        },
        {
          name: 'updated_at',
          sqlType: 'TIMESTAMPTZ',
          nullable: false,
          defaultSql: 'now()',
          description: 'Last CAS update timestamp',
        },
        {
          name: 'created_at',
          sqlType: 'TIMESTAMPTZ',
          nullable: false,
          defaultSql: 'now()',
          description: 'Row creation timestamp',
        },
      ],
      uniqueConstraints: [
        {
          name: 'uq_gm25_seat_swap_cas_booking_seat',
          columns: ['tenant_id', 'booking_id', 'seat_no'],
          tenantScoped: true,
          rationale: 'Ensures single active seat lock per (tenant_id, booking_id, seat_no)',
        },
        {
          name: 'uq_gm25_seat_swap_cas_swap_request',
          columns: ['tenant_id', 'swap_request_id'],
          tenantScoped: true,
          rationale: 'Prevents replay of swap_request_id within a tenant',
        },
      ],
      checkConstraints: [
        {
          name: 'chk_gm25_seat_swap_seat_no_positive',
          expressionSql: 'seat_no >= 1',
          category: 'DOMAIN_RANGE',
        },
        {
          name: 'chk_gm25_seat_swap_version_non_negative',
          expressionSql: 'version >= 0',
          category: 'DOMAIN_RANGE',
        },
        {
          name: 'chk_gm25_seat_swap_worker_fee_zero',
          expressionSql: 'worker_fee_paise = 0',
          category: 'ZERO_WORKER_FEE',
        },
      ],
      appendOnlyTrigger: {
        required: false,
      },
      appRuntimeGrants: ['SELECT', 'INSERT', 'UPDATE'],
      aliases: {
        migration_033i: ['gm25_seat_swap_cas'],
        sql_builders: ['gm25_seat_swap_cas', 'gm25_seat_assignments'],
        pg_repositories: ['gm25_seat_swap_cas', 'gm25_seat_assignments', 'Gm25SeatSwapCasStore'],
      },
      reconciliationNotes: [
        'Reconciles gm25SqlBuilders.ts `gm25_seat_assignments` onto canonical `gm25_seat_swap_cas`.',
        'Only table granting UPDATE to app_runtime for optimistic `WHERE version = $expectedVersion` CAS.',
      ],
    },
  });

export const GM25_CANONICAL_TABLE_LIST: readonly Gm25CanonicalTableSpec[] = Object.freeze(
  Object.values(GM25_CANONICAL_TABLES)
);

function buildGlobalAliasIndex(): ReadonlyMap<string, Gm25CanonicalTableName> {
  const index = new Map<string, Gm25CanonicalTableName>();
  for (const spec of GM25_CANONICAL_TABLE_LIST) {
    const candidates = [
      spec.canonicalName,
      ...spec.aliases.migration_033i,
      ...spec.aliases.sql_builders,
      ...spec.aliases.pg_repositories,
    ];
    for (const alias of candidates) {
      const normalized = alias.trim();
      const existing = index.get(normalized);
      if (existing && existing !== spec.canonicalName) {
        throw new Gm25CanonicalSchemaError(
          'AMBIGUOUS_TABLE_ALIAS',
          `Alias "${normalized}" maps to both "${existing}" and "${spec.canonicalName}"`
        );
      }
      index.set(normalized, spec.canonicalName);
    }
  }
  return index;
}

const GLOBAL_ALIAS_INDEX = buildGlobalAliasIndex();

/** Deterministically resolves any 033i, sqlBuilders, or pgRepositories table/store alias to its canonical table name. */
export function resolveCanonicalTableName(aliasOrTable: string): Gm25CanonicalTableName {
  if (typeof aliasOrTable !== 'string' || aliasOrTable.trim().length === 0) {
    throw new Gm25CanonicalSchemaError('UNKNOWN_TABLE_ALIAS', 'Table alias must be a non-empty string');
  }
  const canonical = GLOBAL_ALIAS_INDEX.get(aliasOrTable.trim());
  if (!canonical) {
    throw new Gm25CanonicalSchemaError(
      'UNKNOWN_TABLE_ALIAS',
      `Unknown GM25 table or repository alias: "${aliasOrTable}"`
    );
  }
  return canonical;
}

/** Deterministically resolves any alias to its full canonical table specification. */
export function resolveCanonicalTable(aliasOrTable: string): Gm25CanonicalTableSpec {
  return GM25_CANONICAL_TABLES[resolveCanonicalTableName(aliasOrTable)];
}

/** Resolves an alias within a specific source module (`migration_033i` | `sql_builders` | `pg_repositories`). */
export function resolveCanonicalTableForSource(
  source: Gm25SchemaSource,
  alias: string
): Gm25CanonicalTableSpec {
  const trimmed = typeof alias === 'string' ? alias.trim() : '';
  for (const spec of GM25_CANONICAL_TABLE_LIST) {
    if (spec.aliases[source].includes(trimmed)) {
      return spec;
    }
  }
  throw new Gm25CanonicalSchemaError(
    'UNKNOWN_TABLE_ALIAS',
    `Alias "${alias}" is not registered under source "${source}"`
  );
}

/** Returns a deterministic source -> canonical table lookup map for all aliases declared in that source. */
export function listAliasesBySource(
  source: Gm25SchemaSource
): Readonly<Record<string, Gm25CanonicalTableName>> {
  const map: Record<string, Gm25CanonicalTableName> = {};
  for (const spec of GM25_CANONICAL_TABLE_LIST) {
    for (const alias of spec.aliases[source]) {
      map[alias] = spec.canonicalName;
    }
  }
  return Object.freeze(map);
}

/** Self-validates all canonical schema invariants (RLS, composite tenant keys, zero-float money, zero-fee, append-only ledger). */
export function validateCanonicalSchemaRegistry(): {
  readonly valid: true;
  readonly tableCount: number;
  readonly totalColumns: number;
} {
  const seenTables = new Set<string>();
  let totalColumns = 0;

  for (const spec of GM25_CANONICAL_TABLE_LIST) {
    if (seenTables.has(spec.canonicalName)) {
      throw new Gm25CanonicalSchemaError(
        'SCHEMA_INVARIANT_VIOLATION',
        `Duplicate canonical table: ${spec.canonicalName}`
      );
    }
    seenTables.add(spec.canonicalName);

    const seenCols = new Set<string>();
    for (const col of spec.columns) {
      if (seenCols.has(col.name)) {
        throw new Gm25CanonicalSchemaError(
          'SCHEMA_INVARIANT_VIOLATION',
          `Duplicate column "${col.name}" on ${spec.canonicalName}`
        );
      }
      seenCols.add(col.name);

      if (GM25_FORBIDDEN_MONEY_SQL_TYPES.has(String(col.sqlType).toUpperCase())) {
        throw new Gm25CanonicalSchemaError(
          'SCHEMA_INVARIANT_VIOLATION',
          `Forbidden floating/numeric SQL type "${col.sqlType}" on ${spec.canonicalName}.${col.name}`
        );
      }
      if (col.isMoneyPaise && col.sqlType !== 'BIGINT') {
        throw new Gm25CanonicalSchemaError(
          'SCHEMA_INVARIANT_VIOLATION',
          `Money paise column ${spec.canonicalName}.${col.name} must use BIGINT`
        );
      }
    }
    totalColumns += spec.columns.length;

    if (seenCols.has('worker_fee_paise')) {
      const hasZeroCheck = spec.checkConstraints.some(
        (chk) => /worker_fee_paise\s*=\s*0/i.test(chk.expressionSql)
      );
      if (!hasZeroCheck) {
        throw new Gm25CanonicalSchemaError(
          'SCHEMA_INVARIANT_VIOLATION',
          `${spec.canonicalName} carries worker_fee_paise without CHECK (worker_fee_paise = 0)`
        );
      }
    }

    if (spec.isTenantOwned) {
      if (!seenCols.has('tenant_id')) {
        throw new Gm25CanonicalSchemaError(
          'SCHEMA_INVARIANT_VIOLATION',
          `Tenant-owned table ${spec.canonicalName} must declare tenant_id`
        );
      }
      if (!spec.enableRls || !spec.forceRls || !spec.rlsPolicyExpression?.includes('app.tenant_id')) {
        throw new Gm25CanonicalSchemaError(
          'SCHEMA_INVARIANT_VIOLATION',
          `Tenant-owned table ${spec.canonicalName} must enforce ENABLE + FORCE RLS with app.tenant_id`
        );
      }
      for (const uq of spec.uniqueConstraints) {
        if (!uq.tenantScoped || uq.columns[0] !== 'tenant_id' || uq.columns.length < 2) {
          throw new Gm25CanonicalSchemaError(
            'SCHEMA_INVARIANT_VIOLATION',
            `Tenant-owned table ${spec.canonicalName} unique constraint "${uq.name}" must be composite starting with tenant_id`
          );
        }
      }
    }

    if (spec.moduleDomain === 'HASH_CHAINED_EVENT_LEDGER') {
      if (
        !spec.appendOnlyTrigger.required ||
        !spec.appendOnlyTrigger.events?.includes('UPDATE') ||
        !spec.appendOnlyTrigger.events?.includes('DELETE')
      ) {
        throw new Gm25CanonicalSchemaError(
          'SCHEMA_INVARIANT_VIOLATION',
          `Ledger table ${spec.canonicalName} must require BEFORE UPDATE OR DELETE append-only trigger`
        );
      }
    }
  }

  return Object.freeze({
    valid: true,
    tableCount: seenTables.size,
    totalColumns,
  });
}

/** Actual detailed stores, not SQL synonyms for the legacy 033i store interfaces. */
export const GM25_RUNTIME_PHYSICAL_TABLES = Object.freeze({
  publicDemo: 'public.gm25_public_demo_requests',
  publicSupport: 'public.gm25_public_support_tickets',
  settlement: 'public.gm25_settlements',
  webhookReceipts: 'public.gm25_settlement_webhooks',
  eventLedger: 'public.gm25_event_ledger',
  historicalUtr: 'public.gm25_historical_utrs',
  taxReconciliationReceipt: 'public.gm25_tax_reconciliation_webhooks',
  taxReconciliation: 'public.gm25_tax_reconciliations',
} as const);
