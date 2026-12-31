import type { WaveCContract } from './contracts';
export const AGENCY_WAVE_C = [
  {
    "id": "agency.home.urgent-fill",
    "surface": "AGENCY",
    "shell": "metric",
    "phase": "C1",
    "fields": [
      {
        "key": "band",
        "kind": "band",
        "label": "band",
        "mobile": "primary"
      },
      {
        "key": "asOf",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/home/urgent-fill",
    "binding": "agencyUrgent"
  },
  {
    "id": "agency.home.check-in-live",
    "surface": "AGENCY",
    "shell": "metric",
    "phase": "C1",
    "fields": [
      {
        "key": "band",
        "kind": "band",
        "label": "band",
        "mobile": "primary"
      },
      {
        "key": "asOf",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/home/check-in-live",
    "binding": "agencyArrivals"
  },
  {
    "id": "agency.home.notifications",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "notifications_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      },
      {
        "key": "message",
        "kind": "text",
        "label": "reason",
        "mobile": "detail",
        "required": false
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/home/notifications"
  },
  {
    "id": "agency.home.handover",
    "surface": "AGENCY",
    "shell": "intake",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "primary"
      },
      {
        "key": "handover_note",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/home/handover"
  },
  {
    "id": "agency.jobs.open-bids",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "C1",
    "fields": [
      {
        "key": "roleCode",
        "kind": "status",
        "label": "role",
        "mobile": "primary"
      },
      {
        "key": "headcount",
        "kind": "count",
        "label": "headcount",
        "mobile": "detail"
      },
      {
        "key": "status",
        "kind": "status",
        "label": "status",
        "mobile": "detail"
      },
      {
        "key": "startsAt",
        "kind": "date",
        "label": "start",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/jobs/open-bids",
    "binding": "agencyOpenJobs"
  },
  {
    "id": "agency.jobs.history",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "C1",
    "fields": [
      {
        "key": "roleCode",
        "kind": "status",
        "label": "role",
        "mobile": "primary"
      },
      {
        "key": "headcount",
        "kind": "count",
        "label": "headcount",
        "mobile": "detail"
      },
      {
        "key": "status",
        "kind": "status",
        "label": "status",
        "mobile": "detail"
      },
      {
        "key": "endsAt",
        "kind": "date",
        "label": "end",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/jobs/history",
    "binding": "agencyPastJobs"
  },
  {
    "id": "agency.crew.csv-import",
    "surface": "AGENCY",
    "shell": "intake",
    "phase": "C2",
    "fields": [
      {
        "key": "rosterCsv",
        "kind": "csv",
        "label": "maskedRoster",
        "mobile": "primary"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/crew/csv-import",
    "binding": "rosterImports"
  },
  {
    "id": "agency.crew.directory",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "C1",
    "fields": [
      {
        "key": "workerId",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "verified",
        "kind": "boolean",
        "label": "verified",
        "mobile": "primary"
      },
      {
        "key": "active",
        "kind": "boolean",
        "label": "active",
        "mobile": "detail"
      },
      {
        "key": "completedShifts",
        "kind": "count",
        "label": "count",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/crew/directory",
    "binding": "agencyCrew"
  },
  {
    "id": "agency.crew.skills",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "skills_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/crew/skills"
  },
  {
    "id": "agency.crew.availability",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "availability_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/crew/availability"
  },
  {
    "id": "agency.crew.attendance-log",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "C1",
    "fields": [
      {
        "key": "eventType",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "recordedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/crew/attendance-log",
    "binding": "agencyAttendance"
  },
  {
    "id": "agency.crew.training",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "training_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/crew/training"
  },
  {
    "id": "agency.leads.checklists",
    "surface": "AGENCY",
    "shell": "intake",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "primary"
      },
      {
        "key": "checkOutcome",
        "kind": "status",
        "label": "status",
        "mobile": "detail"
      },
      {
        "key": "safeSummary",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/leads/checklists"
  },
  {
    "id": "agency.leads.communications",
    "surface": "AGENCY",
    "shell": "intake",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "primary"
      },
      {
        "key": "safeSummary",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/leads/communications"
  },
  {
    "id": "agency.vault.gst",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "gst_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/vault/gst"
  },
  {
    "id": "agency.vault.audits",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "audits_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/vault/audits"
  },
  {
    "id": "agency.onboarding.kyb",
    "surface": "AGENCY",
    "shell": "intake",
    "phase": "C2",
    "fields": [
      {
        "key": "documentId",
        "kind": "ref",
        "label": "record",
        "mobile": "primary"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/onboarding/kyb",
    "binding": "onboardingProfile"
  },
  {
    "id": "agency.onboarding.bank",
    "surface": "AGENCY",
    "shell": "intake",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "primary"
      },
      {
        "key": "bankRefMasked",
        "kind": "text",
        "label": "maskedBank",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/onboarding/bank"
  },
  {
    "id": "agency.onboarding.agreements",
    "surface": "AGENCY",
    "shell": "queue",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "proposalRef",
        "kind": "ref",
        "label": "record",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      },
      {
        "key": "decisionReason",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/onboarding/agreements"
  },
  {
    "id": "agency.onboarding.service-cities",
    "surface": "AGENCY",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "cityCode",
        "kind": "text",
        "label": "city",
        "mobile": "detail"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/onboarding/service-cities"
  },
  {
    "id": "agency.onboarding.go-live",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "go_live_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/onboarding/go-live"
  },
  {
    "id": "agency.disputes.evidence",
    "surface": "AGENCY",
    "shell": "intake",
    "phase": "C2",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "primary"
      },
      {
        "key": "evidenceDigest",
        "kind": "digest",
        "label": "shaDigest",
        "mobile": "detail"
      },
      {
        "key": "safeSummary",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/disputes/evidence",
    "binding": "disputeEvidence"
  },
  {
    "id": "agency.disputes.appeals",
    "surface": "AGENCY",
    "shell": "queue",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "proposalRef",
        "kind": "ref",
        "label": "record",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      },
      {
        "key": "decisionReason",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/disputes/appeals"
  },
  {
    "id": "agency.disputes.sla",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "sla_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/disputes/sla"
  },
  {
    "id": "agency.disputes.splits",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "splits_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/disputes/splits"
  },
  {
    "id": "agency.disputes.history",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "C1",
    "fields": [
      {
        "key": "kind",
        "kind": "status",
        "label": "record",
        "mobile": "primary"
      },
      {
        "key": "status",
        "kind": "status",
        "label": "status",
        "mobile": "detail"
      },
      {
        "key": "createdAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/disputes/history",
    "binding": "closedDisputes"
  },
  {
    "id": "agency.settlements.invoices",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "C1",
    "fields": [
      {
        "key": "invoiceNumber",
        "kind": "text",
        "label": "record",
        "mobile": "primary"
      },
      {
        "key": "issueDate",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      },
      {
        "key": "taxablePaise",
        "kind": "paise",
        "label": "taxable",
        "mobile": "detail"
      },
      {
        "key": "gstPaise",
        "kind": "paise",
        "label": "tax",
        "mobile": "detail"
      },
      {
        "key": "totalPaise",
        "kind": "paise",
        "label": "amount",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/settlements/invoices",
    "binding": "invoices"
  },
  {
    "id": "agency.settlements.holds",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "primary"
      },
      {
        "key": "holds_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      },
      {
        "key": "amount_paise",
        "kind": "paise",
        "label": "amountPaise",
        "mobile": "detail"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/settlements/holds"
  },
  {
    "id": "agency.settlements.tds",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "tds_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      },
      {
        "key": "amount_paise",
        "kind": "paise",
        "label": "amountPaise",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/settlements/tds"
  },
  {
    "id": "agency.settlements.exports",
    "surface": "AGENCY",
    "shell": "intake",
    "phase": "C2",
    "fields": [
      {
        "key": "fromDate",
        "kind": "date",
        "label": "start",
        "mobile": "primary"
      },
      {
        "key": "toDate",
        "kind": "date",
        "label": "end",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/settlements/exports",
    "binding": "financeExport"
  },
  {
    "id": "agency.reliability.metrics",
    "surface": "AGENCY",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "metrics_band",
        "kind": "band",
        "label": "band",
        "mobile": "primary"
      },
      {
        "key": "asOf",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/reliability/metrics"
  },
  {
    "id": "agency.reliability.variance",
    "surface": "AGENCY",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "variance_band",
        "kind": "band",
        "label": "band",
        "mobile": "primary"
      },
      {
        "key": "asOf",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/reliability/variance"
  },
  {
    "id": "agency.reliability.actions",
    "surface": "AGENCY",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "metric",
        "kind": "status",
        "label": "record",
        "mobile": "detail"
      },
      {
        "key": "targetPct",
        "kind": "count",
        "label": "targetPct",
        "mobile": "detail"
      },
      {
        "key": "dueDate",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/reliability/actions"
  },
  {
    "id": "agency.settings.profile",
    "surface": "AGENCY",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "orgLabel",
        "kind": "text",
        "label": "orgLabel",
        "mobile": "detail"
      },
      {
        "key": "taxRefMasked",
        "kind": "text",
        "label": "maskedTax",
        "mobile": "detail"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/settings/profile"
  },
  {
    "id": "agency.settings.team",
    "surface": "AGENCY",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "memberRef",
        "kind": "ref",
        "label": "memberRef",
        "mobile": "primary"
      },
      {
        "key": "memberState",
        "kind": "status",
        "label": "memberState",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/settings/team"
  },
  {
    "id": "agency.settings.notifications",
    "surface": "AGENCY",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "notifications_value",
        "kind": "text",
        "label": "value",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/settings/notifications"
  },
  {
    "id": "agency.settings.templates",
    "surface": "AGENCY",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "roleCode",
        "kind": "status",
        "label": "role",
        "mobile": "detail"
      },
      {
        "key": "headcount",
        "kind": "count",
        "label": "headcount",
        "mobile": "detail"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/settings/templates"
  },
  {
    "id": "agency.settings.privacy",
    "surface": "AGENCY",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "exportAllowed",
        "kind": "boolean",
        "label": "exportAllowed",
        "mobile": "primary"
      },
      {
        "key": "retentionDays",
        "kind": "count",
        "label": "retentionDays",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/settings/privacy"
  },
  {
    "id": "agency.settings.sessions",
    "surface": "AGENCY",
    "shell": "table",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recordRef",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "sessions_status",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "updatedAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/agency/settings/sessions"
  }
] as const satisfies readonly WaveCContract[];
