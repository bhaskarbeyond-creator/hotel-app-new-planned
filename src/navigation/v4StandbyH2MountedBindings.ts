/** Canonical ownership of the existing 17 mounted H.2 legacy tabs; no new status claim. */
export const H2_MOUNTED_BINDINGS = [
  {
    "destinationId": "admin.team-leads.roster",
    "surface": "ADMIN",
    "legacyTabId": "captain-roster",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "admin.team-leads.ratings",
    "surface": "ADMIN",
    "legacyTabId": "captain-reliability",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "admin.team-leads.coverage",
    "surface": "ADMIN",
    "legacyTabId": "zone-coverage",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "buyer.leads.preferred",
    "surface": "BUYER",
    "legacyTabId": "preferred-captains",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "buyer.leads.feedback",
    "surface": "BUYER",
    "legacyTabId": "captain-feedback",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "buyer.agencies.directory",
    "surface": "BUYER",
    "legacyTabId": "approved-agencies",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "agency.home.sla-health",
    "surface": "AGENCY",
    "legacyTabId": "agency-sla",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "agency.dispatch.no-show",
    "surface": "AGENCY",
    "legacyTabId": "no-show-desk",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "agency.leads.assignments",
    "surface": "AGENCY",
    "legacyTabId": "captain-assignments",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "agency.leads.performance",
    "surface": "AGENCY",
    "legacyTabId": "captain-performance",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "agency.reliability.hotels",
    "surface": "AGENCY",
    "legacyTabId": "hotel-feedback",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "agency.reliability.tier",
    "surface": "AGENCY",
    "legacyTabId": "standing-tier",
    "panel": "TeamReliabilityPanel",
    "resource": "/api/v1/standby-callouts/reliability"
  },
  {
    "destinationId": "agency.standby.pool",
    "surface": "AGENCY",
    "legacyTabId": "standby-pool",
    "panel": "StandbyCalloutsPanel",
    "resource": "/api/v1/standby-callouts/batches"
  },
  {
    "destinationId": "agency.standby.callouts",
    "surface": "AGENCY",
    "legacyTabId": "rapid-callouts",
    "panel": "StandbyCalloutsPanel",
    "resource": "/api/v1/standby-callouts/batches"
  },
  {
    "destinationId": "agency.standby.confirmations",
    "surface": "AGENCY",
    "legacyTabId": "confirmation-queue",
    "panel": "StandbyCalloutsPanel",
    "resource": "/api/v1/standby-callouts/batches"
  },
  {
    "destinationId": "agency.standby.zones",
    "surface": "AGENCY",
    "legacyTabId": "standby-zones",
    "panel": "StandbyCalloutsPanel",
    "resource": "/api/v1/standby-callouts/zones"
  },
  {
    "destinationId": "agency.standby.history",
    "surface": "AGENCY",
    "legacyTabId": "standby-history",
    "panel": "StandbyCalloutsPanel",
    "resource": "/api/v1/standby-callouts/batches"
  }
] as const;
