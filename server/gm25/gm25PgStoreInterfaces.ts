/**
 * AtithiOps V4 — GM25 PostgreSQL 16 Repository Interfaces & Injectable Query Contracts
 *
 * Pure TypeScript interfaces & strict BigInt/decimal-string DTOs:
 *   - Injectable `QueryResult`, `QueryableClient`, and `TxRunner` contracts.
 *   - Zero JS Number money types: all monetary amounts use `bigint` inputs and
 *     branded `PaiseDecimalString` (`BIGINT`) persistence columns.
 *   - Covers all 5 GM25 durable stores:
 *       1. Webhook idempotency store (`utr_reference` + `idempotency_key`)
 *       2. Public intake submissions store (masked PII metadata only)
 *       3. Append-only hash-chained event ledger (`prev_hash` + `payload_hash` + `seq`)
 *       4. Supervised offline recovery store (supervisor approval + server timestamp bounds)
 *       5. Mid-event seat swap CAS coordinator store (`expectedVersion` optimistic concurrency)
 */

export type SqlBindPrimitive = string | number | boolean | null;

export interface ParameterizedSqlQuery {
  readonly text: string;
  readonly values: ReadonlyArray<SqlBindPrimitive>;
}

export interface QueryResult<TRow = Record<string, unknown>> {
  readonly rows: readonly TRow[];
  readonly rowCount: number | null;
  readonly command?: string;
}

export interface QueryableClient {
  query<TRow = Record<string, unknown>>(
    textOrQuery: string | ParameterizedSqlQuery,
    values?: ReadonlyArray<SqlBindPrimitive>
  ): Promise<QueryResult<TRow>>;
}

export interface TenantTxContext {
  readonly tenantId: string;
  readonly actorUserId?: string;
  readonly role?: 'app_runtime';
}

export interface TxRunner {
  runInTenantTx<T>(
    ctx: TenantTxContext,
    fn: (client: QueryableClient) => Promise<T>
  ): Promise<T>;
}

/** Exact PostgreSQL BIGINT integer paise serialized as decimal string (never JS float/Number). */
export type PaiseDecimalString = string & { readonly __brand: 'PaiseDecimalString' };
export type PaiseAmountInput = bigint | PaiseDecimalString | string;

// ── 1. Webhook Idempotency Store ──

export type WebhookIdempotencyStatus = 'PROCESSED' | 'REJECTED';

export interface Gm25WebhookIdempotencyInsert {
  readonly tenantId: string;
  readonly webhookId: string;
  readonly provider: 'RAZORPAY' | 'CASHFREE' | 'BANK_WEBHOOK';
  readonly eventType: string;
  readonly utrReference: string;
  readonly idempotencyKey: string;
  readonly amountPaise: PaiseAmountInput;
  readonly workerFeePaise: bigint | string;
  readonly payloadSha256: string;
  readonly status: WebhookIdempotencyStatus;
  readonly receivedAtIso: string;
}

export interface Gm25WebhookIdempotencyRecord {
  readonly tenantId: string;
  readonly webhookId: string;
  readonly provider: 'RAZORPAY' | 'CASHFREE' | 'BANK_WEBHOOK';
  readonly eventType: string;
  readonly utrReference: string;
  readonly idempotencyKey: string;
  readonly amountPaise: PaiseDecimalString;
  readonly workerFeePaise: '0';
  readonly payloadSha256: string;
  readonly status: WebhookIdempotencyStatus;
  readonly receivedAtIso: string;
}

export interface Gm25WebhookIdempotencyStore {
  insertIfAbsent(
    client: QueryableClient,
    input: Gm25WebhookIdempotencyInsert
  ): Promise<{ readonly inserted: boolean; readonly record: Gm25WebhookIdempotencyRecord | null }>;
  findByUtrOrKey(
    client: QueryableClient,
    tenantId: string,
    utrReference: string,
    idempotencyKey: string
  ): Promise<Gm25WebhookIdempotencyRecord | null>;
}

// ── 2. Public Intake Submissions Store (Masked PII Only) ──

export type PublicIntakeSubmissionType = 'DEMO_REQUEST' | 'SUPPORT_TICKET';
export type PublicIntakeLocale = 'en' | 'te' | 'hi' | 'ta' | 'kn';

export interface Gm25PublicIntakeInsert {
  readonly intakeId: string;
  readonly submissionType: PublicIntakeSubmissionType;
  readonly requesterRole: 'HOTEL' | 'AGENCY' | 'WORKER' | 'OTHER';
  readonly organizationName: string;
  readonly cityCode: string;
  readonly contactPhoneMasked: string;
  readonly contactEmailMasked: string | null;
  readonly contactHashSha256: string;
  readonly summaryNote: string;
  readonly locale: PublicIntakeLocale;
  readonly idempotencyKey: string;
  readonly submittedAtIso: string;
}

export interface Gm25PublicIntakeRecord {
  readonly intakeId: string;
  readonly submissionType: PublicIntakeSubmissionType;
  readonly requesterRole: 'HOTEL' | 'AGENCY' | 'WORKER' | 'OTHER';
  readonly organizationName: string;
  readonly cityCode: string;
  readonly contactPhoneMasked: string;
  readonly contactEmailMasked: string | null;
  readonly contactHashSha256: string;
  readonly summaryNote: string;
  readonly locale: PublicIntakeLocale;
  readonly idempotencyKey: string;
  readonly submittedAtIso: string;
}

export interface Gm25PublicIntakeStore {
  insertPublicIntakeIfAbsent(
    client: QueryableClient,
    input: Gm25PublicIntakeInsert
  ): Promise<{ readonly inserted: boolean; readonly record: Gm25PublicIntakeRecord | null }>;
  findByIdempotencyKey(
    client: QueryableClient,
    idempotencyKey: string
  ): Promise<Gm25PublicIntakeRecord | null>;
}

// ── 3. Append-Only Hash-Chained Event Ledger Store ──

export interface Gm25LedgerEventInsert {
  readonly tenantId: string;
  readonly eventId: string;
  readonly bookingId: string;
  readonly seq: number;
  readonly eventType: string;
  readonly actorUserId: string;
  readonly actorRole: string;
  readonly prevHash: string;
  readonly payloadHash: string;
  readonly amountDeltaPaise: PaiseAmountInput;
  readonly workerFeePaise: bigint | string;
  readonly occurredAtIso: string;
}

export interface Gm25LedgerEventRecord {
  readonly tenantId: string;
  readonly eventId: string;
  readonly bookingId: string;
  readonly seq: number;
  readonly eventType: string;
  readonly actorUserId: string;
  readonly actorRole: string;
  readonly prevHash: string;
  readonly payloadHash: string;
  readonly amountDeltaPaise: PaiseDecimalString;
  readonly workerFeePaise: '0';
  readonly occurredAtIso: string;
}

export interface Gm25HashChainedLedgerStore {
  appendEventIfSeqFree(
    client: QueryableClient,
    input: Gm25LedgerEventInsert
  ): Promise<{ readonly appended: boolean; readonly record: Gm25LedgerEventRecord | null }>;
  listByBookingOrdered(
    client: QueryableClient,
    tenantId: string,
    bookingId: string,
    afterSeq?: number
  ): Promise<readonly Gm25LedgerEventRecord[]>;
  getLatestHead(
    client: QueryableClient,
    tenantId: string,
    bookingId: string
  ): Promise<Gm25LedgerEventRecord | null>;
}

// ── 4. Supervised Offline Recovery Store ──

export interface Gm25SupervisedRecoveryInsert {
  readonly tenantId: string;
  readonly recoveryId: string;
  readonly idempotencyKey: string;
  readonly workerUserId: string;
  readonly assignmentId: string;
  readonly supervisorUserId: string;
  readonly supervisorRole: 'SUPERVISOR' | 'BUYER_GATE_LEAD' | 'ADMIN';
  readonly approvalId: string;
  readonly recoveryReason: string;
  readonly queuedAtClientMs: number;
  readonly approvedAtServerMs: number;
  readonly committedAtServerMs: number;
  readonly maxAllowedFutureSkewMs?: number;
}

export interface Gm25SupervisedRecoveryRecord {
  readonly tenantId: string;
  readonly recoveryId: string;
  readonly idempotencyKey: string;
  readonly workerUserId: string;
  readonly assignmentId: string;
  readonly supervisorUserId: string;
  readonly supervisorRole: 'SUPERVISOR' | 'BUYER_GATE_LEAD' | 'ADMIN';
  readonly approvalId: string;
  readonly recoveryReason: string;
  readonly queuedAtClientMs: string;
  readonly approvedAtServerMs: string;
  readonly committedAtServerMs: string;
  readonly status: 'RECOVERED';
}

export interface Gm25SupervisedRecoveryStore {
  recordRecoveryIfAbsent(
    client: QueryableClient,
    input: Gm25SupervisedRecoveryInsert
  ): Promise<{ readonly inserted: boolean; readonly record: Gm25SupervisedRecoveryRecord | null }>;
  findByIdempotencyKey(
    client: QueryableClient,
    tenantId: string,
    idempotencyKey: string
  ): Promise<Gm25SupervisedRecoveryRecord | null>;
}

// ── 5. Mid-Event Seat Swap CAS Coordinator Store ──

export type SeatAssignmentStatus = 'BOOKED' | 'CHECKED_IN' | 'SWAPPED_OUT' | 'COMPLETED';

export interface Gm25SeatSwapCasUpdateInput {
  readonly tenantId: string;
  readonly assignmentId: string;
  readonly bookingId: string;
  readonly expectedVersion: number;
  readonly incomingWorkerUserId: string;
  readonly replacementAssignmentId: string;
  readonly swapRequestId: string;
  readonly workerConsentRecorded: boolean;
  readonly workerFeePaise: bigint | string;
  readonly updatedAtIso: string;
}

export interface Gm25SeatAssignmentCasRecord {
  readonly tenantId: string;
  readonly assignmentId: string;
  readonly bookingId: string;
  readonly seatNo: number;
  readonly workerUserId: string;
  readonly replacedByAssignmentId: string | null;
  readonly swapRequestId: string | null;
  readonly status: SeatAssignmentStatus;
  readonly version: number;
  readonly workerFeePaise: '0';
  readonly updatedAtIso: string;
}

export interface Gm25SeatSwapCasStore {
  getAssignmentForCas(
    client: QueryableClient,
    tenantId: string,
    assignmentId: string
  ): Promise<Gm25SeatAssignmentCasRecord | null>;
  swapSeatWithCas(
    client: QueryableClient,
    input: Gm25SeatSwapCasUpdateInput
  ): Promise<{
    readonly updated: boolean;
    readonly row: Gm25SeatAssignmentCasRecord | null;
    readonly conflictReason?: 'VERSION_MISMATCH';
  }>;
}
