import { gm25RequestJson, type Gm25AdapterRequestContext, type Gm25ApiResult } from './gm25/gm25HttpCore';
import { parseRow, paiseSchema, type DataPage, type WaveCContract } from '../navigation/waveC/contracts';

export const READ_BINDINGS = {
  quoteV2: '/api/v1/marketplace/v2/quotes',
  invoices: '/api/v1/finance-controls/invoices',
  creditNotes: '/api/v1/finance-controls/credit-notes',
  kycDocs: '/api/v1/pilot-ops/worker-kyc',
  qualifications: '/api/v1/final-ops/worker/qualifications',
  agencyOpenJobs: '/api/v1/final-ops/agency/jobs?view=open-bids',
  agencyPastJobs: '/api/v1/final-ops/agency/jobs?view=history',
} as const;
export function hasReadBinding(contract: WaveCContract): boolean {
  return (hasE2eBinding(contract) && contract.shell==='table') || (contract.id !== 'buyer.invoices.fy-schedule' && contract.phase === 'C1' && !!contract.binding && Object.hasOwn(READ_BINDINGS, contract.binding));
}
export function formatWaveCPaise(value: string, locale: string): string {
  const paise = BigInt(paiseSchema.parse(value));
  const whole = new Intl.NumberFormat(locale + '-IN', { maximumFractionDigits: 0 }).format(paise / 100n);
  return '₹' + whole + '.' + (paise % 100n).toString().padStart(2, '0');
}
export function unavailable<T>(): Gm25ApiResult<T> {
  return { ok: false, status: 503, kind: 'SERVICE_UNAVAILABLE', code: 'NOT_CONFIGURED', message: 'Binding not configured', retryable: false };
}
export async function readWaveC(contract: WaveCContract, context: Gm25AdapterRequestContext, cursor?: string): Promise<Gm25ApiResult<DataPage>> {
  if (!hasReadBinding(contract)) return unavailable();
  const base = hasE2eBinding(contract) ? waveCPath(contract) : READ_BINDINGS[contract.binding as keyof typeof READ_BINDINGS];
  const path = cursor ? base + (base.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(cursor) : base;
  return gm25RequestJson<DataPage>({ method: 'GET', path, context, validateResponse(raw) {
    const fail = { ok: false as const, code: 'INVALID_RESPONSE', message: 'Invalid scoped data' };
    if (!raw || typeof raw !== 'object') return fail;
    const envelope = raw as Record<string, unknown>;
    const candidate = hasE2eBinding(contract) ? envelope.data : contract.binding === 'quoteV2' ? envelope.data : contract.binding === 'kycDocs' ? {items:envelope.data,nextCursor:null} : envelope;
    if (envelope.ok !== true || !candidate || typeof candidate !== 'object') return fail;
    const r = candidate as Record<string, unknown>;
    if (!Array.isArray(r.items) || r.items.length > 100) return fail;
    if (r.nextCursor !== null && (typeof r.nextCursor !== 'string' || r.nextCursor.length > 2048)) return fail;
    const items = r.items.map((row) => parseRow(contract.fields, row));
    if (items.some((row) => row === null)) return fail;
    return { ok: true, data: {items: items.filter((row) => row !== null), nextCursor: r.nextCursor as string | null} };
  } });
}

// Explicit, individually implemented routes; absent contracts remain unavailable.
import {BATCH3_QUEUE_FIELDS} from '../navigation/waveC/batch3Contracts';
import {BATCH2_QUEUE_FIELDS} from '../navigation/waveC/batch2Contracts';
export const E2E_BINDINGS = {
 'admin.finance.payout-batches':'table',
 'admin.adapters.messaging':'preference',
 'admin.adapters.api-clients':'preference',
 'admin.tenants.quotas':'preference',
 'admin.tenants.maintenance':'preference',
 'admin.access.invitations':'preference',
 'admin.access.ip-rules':'preference',
 'buyer.venues.multi-property':'table',
 'buyer.analytics.fill-speed':'metric',
 'buyer.settings.team':'preference',
 'buyer.settings.approvals':'preference',
 'agency.onboarding.agreements':'queue',
 'agency.disputes.appeals':'queue',
 'agency.settlements.holds':'table',
 'agency.settings.team':'preference',
 'agency.settings.privacy':'preference',
 'public.access.invite':'intake',

 'public.agencies.apply':'intake',
 'worker.safety.emergency':'intake','worker.safety.training':'intake','worker.appeals.sla':'intake',
 'admin.command.city-board':'metric','admin.reports.board-pack':'metric','buyer.analytics.spend':'metric','buyer.analytics.role-mix':'metric','buyer.agencies.scorecards':'metric',
 'buyer.bookings.templates':'table','buyer.bookings.drafts':'table','buyer.invoices.purchase-orders':'table','buyer.agencies.preferences':'preference','agency.settings.templates':'preference','agency.reliability.actions':'preference','buyer.settings.integrations':'preference',
 'agency.settlements.exports':'intake',
  'admin.governance.rbac-matrix':'table',
  'admin.governance.rls-register':'table',
  'admin.governance.risk-register':'table',
  'admin.governance.board-evidence':'table',
  'admin.team-leads.escalations':'table',
  'buyer.home.contacts':'table',
  'buyer.agencies.restrictions':'table',
  'agency.vault.audits':'table',
  'agency.onboarding.go-live':'table',
  'buyer.home.alerts':'table',
  'admin.reports.attendance-sla':'metric',
  'admin.adapters.payments':'metric',
  'agency.reliability.variance':'metric',
  'admin.finance.month-close':'queue',
  'admin.compliance.certifications':'queue',
  'agency.crew.csv-import':'intake',
  'agency.leads.communications':'intake',

  'admin.command.broadcasts':'intake',
  'buyer.home.quick-rebook':'intake',
  'buyer.gate.uniform-check':'intake',
  'buyer.compliance.safety':'intake',
  'agency.leads.checklists':'intake',
  'buyer.disputes.appeals':'intake',
  'agency.disputes.evidence':'intake',
  'worker.appeals.evidence':'intake',
  'agency.onboarding.bank':'intake',
  'worker.schedule.cancellation':'intake',
  'worker.safety.check-in':'intake',
  'worker.account.data-copy':'intake',
  'worker.account.help':'intake',
  'buyer.settings.profile':'preference',
  'agency.settings.profile':'preference',
  'worker.account.profile':'preference',
  'agency.onboarding.service-cities':'preference',
  'buyer.venues.check-in-rules':'preference',
  'buyer.venues.walkthrough':'preference',
  'buyer.venues.assets':'preference',

  'admin.finance.dead-letter':'table',
  'admin.disputes.recovery-ledger':'table',
  'admin.compliance.grievance-log':'table',
  'admin.access.audit-stream':'table',
  'admin.team-leads.briefings':'table',
  'buyer.venues.map':'table',
  'buyer.venues.zones':'table',
  'buyer.agencies.agreements':'table',
  'buyer.settings.sessions':'table',
  'agency.settings.sessions':'table',
  'worker.account.devices':'table',
  'agency.home.notifications':'table',
  'agency.crew.skills':'table',
  'agency.disputes.splits':'table',
  'worker.shift.captain':'table',
  'admin.approvals.history':'table',
  'buyer.approvals.history':'table',
  'admin.reports.fill-rate':'metric',
  'buyer.disputes.patterns':'metric',
  'admin.reports.dispute-ratios':'metric',
  'agency.reliability.metrics':'metric',
  'buyer.analytics.overtime':'metric',
  'worker.earnings.history':'metric',
  'admin.approvals.rate-cards':'queue',
  'admin.approvals.credit-limits':'queue',
  'admin.approvals.payout-releases':'queue',
  'admin.approvals.waivers':'queue',
  'admin.disputes.arbitration':'queue',
  'admin.compliance.retention':'queue',
  'admin.tenants.provisioning':'queue',
  'admin.tenants.rollouts':'queue',
  'admin.access.mfa-policy':'queue',
  'buyer.approvals.early-release':'queue',
  'buyer.approvals.break-rules':'queue',
  'buyer.approvals.headcount-edits':'queue',
  'public.access.status':'metric','agency.home.urgent-fill':'metric','agency.home.check-in-live':'metric',
  'buyer.bookings.quotes':'table','buyer.invoices.fy-schedule':'table','buyer.invoices.credit-notes':'table',
  'buyer.disputes.outcomes':'table','agency.disputes.history':'table','agency.settlements.invoices':'table',
  'agency.jobs.open-bids':'table','agency.jobs.history':'table','agency.crew.directory':'table','agency.crew.attendance-log':'table',
  'worker.trust.badges':'table','worker.trust.documents':'table','worker.schedule.past':'table',
  'admin.finance.credit-notes':'table','buyer.invoices.gst-downloads':'table','buyer.disputes.sla-status':'table','agency.disputes.sla':'table',
  'admin.disputes.evidence-hashes':'table','agency.vault.gst':'table','agency.crew.training':'table','agency.crew.availability':'table',
  'worker.earnings.overtime':'table','worker.appeals.resolved':'table','worker.shift.break-timer':'table',
  'admin.finance.tds-register':'table','agency.settlements.tds':'table','admin.reports.scheduled-exports':'table',
  'buyer.analytics.exports':'table','admin.adapters.webhooks':'table','admin.governance.change-log':'table',
  'buyer.disputes.new-case':'intake','agency.onboarding.kyb':'intake',
  'admin.command.handover':'intake' ,'agency.home.handover':'intake','buyer.leads.briefing-notes':'intake',
  'worker.shift.checklist':'intake','worker.trust.support':'intake',
  'worker.account.language':'preference','worker.schedule.reminders':'preference','buyer.settings.notifications':'preference','agency.settings.notifications':'preference',
  'worker.schedule.availability':'preference','worker.account.notifications':'preference',
  'admin.command.sla-timers':'metric','worker.shift.summary':'metric','admin.disputes.preventive-actions':'queue',
} as const;
export function hasE2eBinding(c:WaveCContract) {return Object.hasOwn(E2E_BINDINGS,c.id);}
export function waveCPath(c:WaveCContract) {return '/api/v1/wave-c-bindings/'+c.id.replaceAll('.','/');}
export interface LocalPreference {version:number;values:Row|null;recordRef?:string}
/**
 * Decision receipt, aligned with the real backend response fields:
 * - minimal binding receipt `{id,status,version?}` (`waveCE2eApi.ts`), and
 * - decision evidence emitted by the receipt presenter / queue projection
 *   (`decisionSha256`, `intentDigest`, `proposedAt`, `decidedAt`, MFA timestamps).
 * Every evidence field is optional and nullable; absent evidence stays
 * `null`/`UNKNOWN` — the client NEVER fabricates a hash.
 */
export interface LocalReceipt {
  id:string;status:string;version?:number;createdAt?:string;updatedAt?:string;
  decisionSha256?:string|null;
  presenterEnvelopeSha256?:string|null;
  digestVerified?:boolean|null;
  makerCheckerDistinct?:boolean|null;
  intentDigest?:string|null;
  proposedAt?:string|null;
  decidedAt?:string|null;
  decidedAtUtcIso?:string|null;
  mfaIssuedAt?:string|null;
  mfaExpiresAt?:string|null;
  mfaConsumedAt?:string|null;
  mfaStepUpExpiresAtUtcIso?:string|null;
}
export interface LocalPlan {id:string;version:number;makerIsCurrentUser:boolean;description:string;status:string;disputeRef:string;reason:string|null;priorValue?:string|null;requestedValue?:string|null;amount_paise?:string|null;proposedAt?:string|null;decidedAt?:string|null;intentDigest?:string|null;mfaIssuedAt?:string|null;mfaExpiresAt?:string|null;mfaConsumedAt?:string|null}
type MetricBand= 'UNKNOWN'|'SUPPRESSED'|'5-9'|'10-19'|'20+'|'AVAILABLE'|'0-24%'|'25-49%'|'50-74%'|'75-100%'|'INR_LT_10K'|'INR_10K_100K'|'INR_100K_1M'|'INR_GE_1M';
export interface LocalMetric {band:MetricBand;asOf:string;buckets?:{label:string;band:MetricBand}[]}
import { refSchema, statusSchema, countSchema, safeTextSchema, dateSchema, type Row } from '../navigation/waveC/contracts';
import * as z from 'zod/mini';
const prefVersion = countSchema;
// --- Decision receipt evidence schemas (strict; aligned with server/v4DecisionReceiptPresenter.ts) ---
// A digest is either the literal 'UNKNOWN' or verified 64-char lowercase hex; timestamps use the
// same strict UTC ISO-8601 regex (with calendar round-trip) as the presenter. Malformed input is
// rejected fail-closed so a fabricated hash can never enter the UI.
const RECEIPT_HEX64_RE=/^[0-9a-f]{64}$/;
const hex64Schema = z.string().check(z.refine(s=>RECEIPT_HEX64_RE.test(s)));
const digestOrUnknownSchema = z.string().check(z.refine(s=>s==='UNKNOWN'||RECEIPT_HEX64_RE.test(s)));
const strictUtcIsoSchema = z.string().check(z.refine(s=>{
  const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(s);
  if(!m)return false;
  const [y,mo,d,h,mi,se]=m.slice(1,7).map(Number);
  if(mo<1||mo>12||d<1||d>31||h>23||mi>59||se>59)return false;
  const ms=m[7]!==undefined?Number(m[7].padEnd(3,'0')):0;
  const t=Date.UTC(y,mo-1,d,h,mi,se,ms);
  const dt=new Date(t);
  return dt.getUTCFullYear()===y&&dt.getUTCMonth()+1===mo&&dt.getUTCDate()===d&&dt.getUTCHours()===h&&dt.getUTCMinutes()===mi&&dt.getUTCSeconds()===se&&dt.getUTCMilliseconds()===ms;
}));
const receipt = z.strictObject({
  id:refSchema,status:statusSchema,version:z.optional(prefVersion),createdAt:z.optional(dateSchema),updatedAt:z.optional(dateSchema),
  decisionSha256:z.optional(z.nullable(digestOrUnknownSchema)),
  presenterEnvelopeSha256:z.optional(z.nullable(hex64Schema)),
  digestVerified:z.optional(z.nullable(z.boolean())),
  makerCheckerDistinct:z.optional(z.nullable(z.boolean())),
  intentDigest:z.optional(z.nullable(hex64Schema)),
  proposedAt:z.optional(z.nullable(strictUtcIsoSchema)),
  decidedAt:z.optional(z.nullable(strictUtcIsoSchema)),
  decidedAtUtcIso:z.optional(z.nullable(strictUtcIsoSchema)),
  mfaIssuedAt:z.optional(z.nullable(strictUtcIsoSchema)),
  mfaExpiresAt:z.optional(z.nullable(strictUtcIsoSchema)),
  mfaConsumedAt:z.optional(z.nullable(strictUtcIsoSchema)),
  mfaStepUpExpiresAtUtcIso:z.optional(z.nullable(strictUtcIsoSchema)),
});
/**
 * Honest decision-digest accessor: returns the verified 64-char lowercase hex
 * digest only when the backend actually sent one; `null` (render an explicit
 * unverified/unknown indicator) for `UNKNOWN`, absent or malformed values. The
 * client NEVER fabricates, pads or synthesizes a hash.
 */
export function resolveWaveCReceiptDigest(receipt: LocalReceipt): string | null {
  const v=receipt.decisionSha256;
  return typeof v==='string'&&RECEIPT_HEX64_RE.test(v)?v:null;
}
/**
 * Display mask for an opaque technical identifier (UUID/hash). Returns a short,
 * stable chip (first 6 + … + last 4) so prominent UI slots never dump a raw
 * technical ID; values already short enough to be readable pass through. This
 * is presentation only — callers that need the exact value keep it in data
 * attributes or state, never fabricated.
 */
export function maskWaveCRefForDisplay(ref:string|null|undefined):string|null{
  if(typeof ref!=='string'||!ref.trim())return null;
  const s=ref.trim();
  return s.length<=14?s:s.slice(0,6)+'…'+s.slice(-4);
}
export interface WaveCDecisionEvidence {
  /** Masked decision intent digest for display, or null when the backend sent none (honest UNKNOWN). */
  digestDisplay:string|null;
  /** Server-issued decision timestamp (strict ISO already enforced by the plan schema), or null. */
  decidedAtUtc:string|null;
  /** true only when the backend proves the MFA grant was consumed; false when issued but unproven; null when unknown. */
  mfaVerified:boolean|null;
}
/**
 * Decision-evidence projection for queue rows, built strictly on the receipt
 * parser above: the digest passes through the same hex64-or-UNKNOWN validation
 * as decision receipts, so a malformed or fabricated value can never render.
 * Pending rows carry no evidence and surface honest nulls end to end.
 */
export function waveCDecisionEvidence(plan:LocalPlan):WaveCDecisionEvidence{
  return {
    digestDisplay:maskWaveCDigestForDisplay(plan.intentDigest),
    decidedAtUtc:plan.decidedAt??null,
    mfaVerified:plan.mfaConsumedAt!=null?true:(plan.mfaIssuedAt!=null||plan.mfaExpiresAt!=null?false:null),
  };
}
function maskWaveCDigestForDisplay(digest:string|null|undefined):string|null{
  const v=resolveWaveCReceiptDigest({decisionSha256:digest} as LocalReceipt);
  return v?v.slice(0,8)+'…'+v.slice(-6):null;
}
const plan = z.strictObject({id:refSchema,version:prefVersion,makerIsCurrentUser:z.boolean(),description:safeTextSchema,status:statusSchema,disputeRef:refSchema,reason:z.nullable(safeTextSchema),priorValue:z.optional(z.nullable(z.string())),requestedValue:z.optional(z.nullable(z.string())),amount_paise:z.optional(z.nullable(paiseSchema)),proposedAt:z.optional(z.nullable(dateSchema)),decidedAt:z.optional(z.nullable(dateSchema)),intentDigest:z.optional(z.nullable(z.string().check(z.refine(x=>/^[0-9a-f]{64}$/.test(x))))),mfaIssuedAt:z.optional(z.nullable(dateSchema)),mfaExpiresAt:z.optional(z.nullable(dateSchema)),mfaConsumedAt:z.optional(z.nullable(dateSchema))});
const metricBand=z.enum(['UNKNOWN','SUPPRESSED','5-9','10-19','20+','AVAILABLE','0-24%','25-49%','50-74%','75-100%','INR_LT_10K','INR_10K_100K','INR_100K_1M','INR_GE_1M']);
const metric = z.strictObject({band:metricBand,asOf:dateSchema,buckets:z.optional(z.array(z.strictObject({label:z.string().check(z.refine(s=>/^[A-Z0-9_-]{2,48}$/.test(s))),band:metricBand})).check(z.maxLength(100)))});
function resultValidator<T>(parse:(raw:unknown)=>T|null) {return (raw:unknown)=>{const data=raw&&typeof raw==='object'&&(raw as Record<string,unknown>).ok===true?parse((raw as Record<string,unknown>).data):null;return data===null?{ok:false as const,code:'INVALID_RESPONSE',message:'Invalid Wave C response'}:{ok:true as const,data};};}
export function e2eRequest<T>(c:WaveCContract,ctx:Gm25AdapterRequestContext,method:'GET'|'POST'|'PATCH',parse:(raw:unknown)=>T|null,body?:unknown,version?:number,suffix='',grant?:string) {
 if(!hasE2eBinding(c))return Promise.resolve(unavailable<T>());
 return gm25RequestJson<T>({method,path:waveCPath(c)+suffix,context:ctx,body,extraHeaders:{...(version!==undefined?{'If-Match':'"'+version+'"'}:{}),...(grant?{'X-MFA-Step-Up':grant}:{})},validateResponse:resultValidator(parse)});
}
export function readPreference(c:WaveCContract,ctx:Gm25AdapterRequestContext) {return e2eRequest<LocalPreference>(c,ctx,'GET',raw=>{
 if(!raw||typeof raw!=='object')return null;const v=raw as LocalPreference;
 if(!prefVersion.safeParse(v.version).success)return null;
 const values=v.values===null?null:parseRow(c.fields.filter(f=>f.key!=='version'),v.values);
 return v.values!==null&&!values?null:{version:v.version,values,...(refSchema.safeParse(v.recordRef).success?{recordRef:v.recordRef}:{})};});}
export function writeLocal(c:WaveCContract,ctx:Gm25AdapterRequestContext,method:'POST'|'PATCH',body:unknown,version?:number,suffix='',grant?:string) {
 return e2eRequest<LocalReceipt>(c,ctx,method,raw=>{const r=receipt.safeParse(raw);return r.success?r.data:null;},body,version,suffix,grant);}
export function readMetric(c:WaveCContract,ctx:Gm25AdapterRequestContext) {return e2eRequest<LocalMetric>(c,ctx,'GET',raw=>{const r=metric.safeParse(raw);return r.success?r.data:null;});}
export function readPlans(c:WaveCContract,ctx:Gm25AdapterRequestContext) {return e2eRequest<LocalPlan[]>(c,ctx,'GET',raw=>{const r=z.array(plan).safeParse(raw);return r.success?r.data:null;});}
export function verifyWaveCMfa(ctx:Gm25AdapterRequestContext,code:string){
 return gm25RequestJson<boolean>({context:ctx,method:'POST',path:'/api/v1/auth/mfa/verify',body:{code},validateResponse(raw){
  const result=z.object({verified:z.literal(true),sessionState:z.literal('VERIFIED')}).safeParse(raw);
  return result.success?{ok:true,data:true}:{ok:false,code:'INVALID_RESPONSE',message:'Invalid MFA verification response'};
 }});
}
export async function issuePreventionGrant(c:WaveCContract,ctx:Gm25AdapterRequestContext,planId:string,body:unknown){
 const suffix='/'+encodeURIComponent(planId)+'/decide';
 return gm25RequestJson<string>({context:ctx,method:'POST',path:'/api/v1/auth/mfa/step-up',body:{action:Object.hasOwn(BATCH3_QUEUE_FIELDS,c.id)?'WAVE_C_BATCH3_DECIDE':Object.hasOwn(BATCH2_QUEUE_FIELDS,c.id)?'WAVE_C_BATCH2_DECIDE':'WAVE_C_PREVENTION_DECIDE',method:'POST',path:waveCPath(c)+suffix,targetId:planId,body},validateResponse(raw){const r=z.object({stepUpToken:z.string()}).safeParse(raw);return r.success&&r.data.stepUpToken.length>0?{ok:true,data:r.data.stepUpToken}:{ok:false,code:'INVALID_RESPONSE',message:'Invalid MFA grant'};}});
}

export function readReceipts(c:WaveCContract,ctx:Gm25AdapterRequestContext){return e2eRequest<LocalReceipt[]>(c,ctx,'GET',raw=>{const r=z.array(receipt).safeParse(raw);return r.success?r.data:null;});}

export function readSettlementExport(c:WaveCContract,ctx:Gm25AdapterRequestContext,id:string){return e2eRequest<{csv:string;digest:string}>(c,ctx,'GET',raw=>{const r=z.strictObject({csv:z.string().check(z.maxLength(65536)),digest:z.string().check(z.refine(s=>/^[0-9a-f]{64}$/.test(s)))}).safeParse(raw);return r.success?r.data:null;},undefined,undefined,'/'+encodeURIComponent(id)+'/download');}

export async function getPublicWaveCCsrf(){const response=await fetch('/api/v1/public/csrf',{credentials:'same-origin',cache:'no-store'});if(!response.ok)return null;const r=z.object({csrfToken:z.string().check(z.minLength(16))}).safeParse(await response.json());return r.success?r.data.csrfToken:null;}
