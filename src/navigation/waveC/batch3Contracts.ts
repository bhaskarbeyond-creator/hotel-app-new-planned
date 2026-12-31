import type {FieldContract} from './contracts';
const f=(key:string,kind:FieldContract['kind'],label:string):FieldContract=>({key,kind,label,mobile:'detail'});
export const BATCH3_TABLE_INPUTS:Readonly<Record<string,readonly FieldContract[]>>={
 'admin.finance.payout-batches':[f('trackerRefs','text','trackerRefs'),f('amount_paise','paise','amountPaise')],
 'buyer.venues.multi-property':[f('propertyRef','ref','propertyRef')],
 'agency.settlements.holds':[f('invoiceRef','ref','invoiceRef'),f('amount_paise','paise','amountPaise')],
};
export const BATCH3_QUEUE_FIELDS:Readonly<Record<string,{kind:'status'|'digest';options?:readonly string[]}>>={
 'agency.onboarding.agreements':{kind:'digest'},
 'agency.disputes.appeals':{kind:'status',options:['UPHOLD','DISMISS','REMAND']},
};
export const BATCH3_OPTIONS:Readonly<Record<string,readonly string[]>>={
 channel:['SMS','WHATSAPP'],clientScope:['REPORTS_READ','STATUS_READ'],clientState:['ACTIVE','REVOKED'],
 maintenanceState:['NORMAL','MAINTENANCE'],inviteAction:['ISSUE','REVOKE'],ruleState:['ENABLED','DISABLED'],memberState:['ACTIVE','REVOKED'],
};
