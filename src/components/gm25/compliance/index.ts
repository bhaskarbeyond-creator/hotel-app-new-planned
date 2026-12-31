export {
  AdminComplianceVendorDocsPanel,
  type AdminComplianceVendorDocsPanelProps,
} from './AdminComplianceVendorDocsPanel';
export {
  BuyerComplianceRecordsPanel,
  type BuyerComplianceRecordsPanelProps,
} from './BuyerComplianceRecordsPanel';
export {
  AgencyVaultLicencesPanel,
  type AgencyVaultLicencesPanelProps,
} from './AgencyVaultLicencesPanel';
export {
  AgencyVaultPfEsicPanel,
  type AgencyVaultPfEsicPanelProps,
} from './AgencyVaultPfEsicPanel';
export {
  AgencyVaultInsurancePanel,
  type AgencyVaultInsurancePanelProps,
} from './AgencyVaultInsurancePanel';
export {
  COMPLIANCE_LIVE_BADGE,
  COMPLIANCE_OFFLINE_BADGE,
  buyerComplianceDocPageSchema,
  detectRawCompliancePii,
  formatComplianceResourceError,
  sanitizeComplianceDisplayRef,
  type BuyerComplianceDocItem,
  type BuyerComplianceDocPage,
} from './complianceShared';

export const GM25_COMPLIANCE_DESTINATIONS = {
  'admin.compliance.vendor-docs': 'AdminComplianceVendorDocsPanel',
  'buyer.compliance.records': 'BuyerComplianceRecordsPanel',
  'agency.vault.licences': 'AgencyVaultLicencesPanel',
  'agency.vault.pf-esic': 'AgencyVaultPfEsicPanel',
  'agency.vault.insurance': 'AgencyVaultInsurancePanel',
} as const;
