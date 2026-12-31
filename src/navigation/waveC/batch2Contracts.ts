/** Exact typed request fields for the local review FSM. No catch-all workflow action. */
export interface ReviewValue {kind:'paise'|'count'|'status';options?:readonly string[];min?:number;max?:number}
export const BATCH2_QUEUE_FIELDS:Readonly<Record<string,ReviewValue>>={
 'admin.approvals.rate-cards':{kind:'paise'},
 'admin.approvals.credit-limits':{kind:'paise'},
 'admin.approvals.payout-releases':{kind:'paise'},
 'admin.approvals.waivers':{kind:'paise'},
 'admin.finance.month-close':{kind:'status',options:['SIGN_OFF_RECONCILIATION']},
 'admin.compliance.certifications':{kind:'status',options:['ACCEPT_EVIDENCE','REQUIRE_REMEDIATION']},
 'admin.disputes.arbitration':{kind:'status',options:['UPHOLD','DISMISS','REMAND']},
 'admin.compliance.retention':{kind:'count',min:30,max:3650},
 'admin.tenants.provisioning':{kind:'status',options:['APPROVE_WORKSPACE','REJECT_WORKSPACE']},
 'admin.tenants.rollouts':{kind:'status',options:['ON','OFF']},
 'admin.access.mfa-policy':{kind:'status',options:['REQUIRE_MFA']},
 'buyer.approvals.early-release':{kind:'count',min:1,max:480},
 'buyer.approvals.break-rules':{kind:'count',min:0,max:120},
 'buyer.approvals.headcount-edits':{kind:'count',min:1,max:500},
};
/** Field-specific options used identically by the client and the server. */
import type {FieldContract} from './contracts';
const f=(key:string,kind:FieldContract['kind'],label:string):FieldContract=>({key,kind,label,mobile:'detail'});
export const BATCH2_TABLE_INPUTS:Readonly<Record<string,readonly FieldContract[]>>={
 'buyer.bookings.templates':[f('label','text','value'),f('roleCode','status','role'),f('headcount','count','headcount'),f('durationMinutes','count','durationMinutes')],
 'buyer.bookings.drafts':[f('templateRef','ref','templateRef'),f('shiftDate','date','date'),f('startHour','count','startHour'),f('headcount','count','headcount')],
 'buyer.invoices.purchase-orders':[f('bookingRef','ref','record'),f('poRef','text','poRef'),f('costCentre','text','costCentre'),f('amount_paise','paise','amountPaise')],
};
export const BATCH2_OPTIONS:Readonly<Record<string,readonly string[]>>={
 roleCode:['BANQUET_SERVER','STEWARD','KITCHEN_HELPER','HOUSEKEEPING','CAPTAIN'],
 metric:['FILL_RATE','ATTENDANCE_SLA'],
 systemCode:['PMS','ERP','BANQUET'],
 checkOutcome:['PASS','FAIL','NOT_READY'],
 recipientRole:['BUYER','AGENCY'],
 coarseZone:['SERVICE_GATE','BANQUET_HALL','KITCHEN','STAFF_AREA','OTHER'],
 trainingCode:['MANUAL_HANDLING','FOOD_HYGIENE','FIRE_SAFETY'],
 supportCategory:['SHIFT_REPORTING','SCAN_FALLBACK','SAFETY_HELP','FAQ_ESCALATION'],
 preferredRole:['BANQUET_SERVER','STEWARD','KITCHEN_HELPER','HOUSEKEEPING','CAPTAIN','ALL'],
};
