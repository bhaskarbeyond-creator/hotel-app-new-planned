/** 034_ backend/catalog ownership. These are real mounted resources, not a WIRED/VERIFIED UI claim. */
export const GOVERNANCE034_BINDINGS = [
  {
    "destinationId": "admin.governance.rbac-matrix",
    "panel": "AccessGovernancePanel",
    "resource": "/api/v1/governance-settings/rbac",
    "surface": "ADMIN"
  },
  {
    "destinationId": "admin.governance.rls-register",
    "panel": "GovernanceEvidencePanel",
    "resource": "/api/v1/governance-settings/evidence",
    "surface": "ADMIN"
  },
  {
    "destinationId": "admin.governance.change-log",
    "panel": "GovernanceEvidencePanel",
    "resource": "/api/v1/governance-settings/audit",
    "surface": "ADMIN"
  },
  {
    "destinationId": "admin.governance.risk-register",
    "panel": "GovernanceEvidencePanel",
    "resource": "/api/v1/governance-settings/risks",
    "surface": "ADMIN"
  },
  {
    "destinationId": "admin.governance.board-evidence",
    "panel": "GovernanceEvidencePanel",
    "resource": "/api/v1/governance-settings/evidence",
    "surface": "ADMIN"
  }
] as const;
