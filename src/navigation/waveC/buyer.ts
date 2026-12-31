import type { WaveCContract } from './contracts';
export const BUYER_WAVE_C = [
  {
    "id": "buyer.home.alerts",
    "surface": "BUYER",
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
        "key": "alerts_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/home/alerts"
  },
  {
    "id": "buyer.home.quick-rebook",
    "surface": "BUYER",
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
        "key": "shiftDate",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/home/quick-rebook",
    "binding": "quickRebook"
  },
  {
    "id": "buyer.home.contacts",
    "surface": "BUYER",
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
        "key": "contacts_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/home/contacts"
  },
  {
    "id": "buyer.bookings.templates",
    "surface": "BUYER",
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
        "key": "templates_status",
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
        "key": "label",
        "kind": "text",
        "label": "value",
        "mobile": "primary"
      },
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
        "key": "durationMinutes",
        "kind": "count",
        "label": "durationMinutes",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/bookings/templates"
  },
  {
    "id": "buyer.bookings.drafts",
    "surface": "BUYER",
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
        "key": "drafts_status",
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
        "key": "templateRef",
        "kind": "ref",
        "label": "templateRef",
        "mobile": "detail"
      },
      {
        "key": "shiftDate",
        "kind": "date",
        "label": "date",
        "mobile": "primary"
      },
      {
        "key": "startHour",
        "kind": "count",
        "label": "startHour",
        "mobile": "detail"
      },
      {
        "key": "headcount",
        "kind": "count",
        "label": "headcount",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/bookings/drafts"
  },
  {
    "id": "buyer.bookings.quotes",
    "surface": "BUYER",
    "shell": "table",
    "phase": "C1",
    "fields": [
      {
        "key": "id",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "headcount",
        "kind": "count",
        "label": "headcount",
        "mobile": "primary"
      },
      {
        "key": "quotedRatePaise",
        "kind": "paise",
        "label": "amount",
        "mobile": "detail"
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/bookings/quotes",
    "binding": "quoteV2"
  },
  {
    "id": "buyer.gate.uniform-check",
    "surface": "BUYER",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/gate/uniform-check",
    "binding": "uniformCheck"
  },
  {
    "id": "buyer.approvals.early-release",
    "surface": "BUYER",
    "shell": "queue",
    "phase": "C2",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/approvals/early-release",
    "binding": "earlyRelease"
  },
  {
    "id": "buyer.approvals.break-rules",
    "surface": "BUYER",
    "shell": "queue",
    "phase": "C2",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/approvals/break-rules",
    "binding": "mealBreak"
  },
  {
    "id": "buyer.approvals.headcount-edits",
    "surface": "BUYER",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/approvals/headcount-edits"
  },
  {
    "id": "buyer.approvals.history",
    "surface": "BUYER",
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
        "key": "history_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/approvals/history"
  },
  {
    "id": "buyer.venues.map",
    "surface": "BUYER",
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
        "key": "map_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/venues/map"
  },
  {
    "id": "buyer.venues.zones",
    "surface": "BUYER",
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
        "key": "zones_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/venues/zones"
  },
  {
    "id": "buyer.venues.check-in-rules",
    "surface": "BUYER",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "instruction",
        "kind": "text",
        "label": "instruction",
        "mobile": "detail"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/venues/check-in-rules"
  },
  {
    "id": "buyer.venues.walkthrough",
    "surface": "BUYER",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "instruction",
        "kind": "text",
        "label": "instruction",
        "mobile": "detail"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/venues/walkthrough"
  },
  {
    "id": "buyer.venues.multi-property",
    "surface": "BUYER",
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
        "key": "multi_property_status",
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
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/venues/multi-property"
  },
  {
    "id": "buyer.venues.assets",
    "surface": "BUYER",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "instruction",
        "kind": "text",
        "label": "instruction",
        "mobile": "detail"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/venues/assets"
  },
  {
    "id": "buyer.leads.briefing-notes",
    "surface": "BUYER",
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
        "key": "briefing_notes_note",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/leads/briefing-notes"
  },
  {
    "id": "buyer.invoices.fy-schedule",
    "surface": "BUYER",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/invoices/fy-schedule",
    "binding": "invoices"
  },
  {
    "id": "buyer.invoices.gst-downloads",
    "surface": "BUYER",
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
        "key": "gst_downloads_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/invoices/gst-downloads"
  },
  {
    "id": "buyer.invoices.purchase-orders",
    "surface": "BUYER",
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
        "key": "purchase_orders_status",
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
        "mobile": "primary"
      },
      {
        "key": "bookingRef",
        "kind": "ref",
        "label": "record",
        "mobile": "detail"
      },
      {
        "key": "poRef",
        "kind": "text",
        "label": "poRef",
        "mobile": "primary"
      },
      {
        "key": "costCentre",
        "kind": "text",
        "label": "costCentre",
        "mobile": "primary"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/invoices/purchase-orders"
  },
  {
    "id": "buyer.invoices.credit-notes",
    "surface": "BUYER",
    "shell": "table",
    "phase": "C1",
    "fields": [
      {
        "key": "id",
        "kind": "ref",
        "label": "record",
        "mobile": "hidden"
      },
      {
        "key": "noteKind",
        "kind": "status",
        "label": "status",
        "mobile": "primary"
      },
      {
        "key": "amountPaise",
        "kind": "paise",
        "label": "amount",
        "mobile": "detail"
      },
      {
        "key": "createdAt",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/invoices/credit-notes",
    "binding": "creditNotes"
  },
  {
    "id": "buyer.disputes.new-case",
    "surface": "BUYER",
    "shell": "intake",
    "phase": "C2",
    "fields": [
      {
        "key": "bookingId",
        "kind": "ref",
        "label": "record",
        "mobile": "primary"
      },
      {
        "key": "disputeKind",
        "kind": "status",
        "label": "status",
        "mobile": "detail"
      },
      {
        "key": "claimed_paise",
        "kind": "paise",
        "label": "amount",
        "mobile": "detail"
      },
      {
        "key": "safeSummary",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/disputes/new-case",
    "binding": "newDispute"
  },
  {
    "id": "buyer.disputes.sla-status",
    "surface": "BUYER",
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
        "key": "sla_status_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/disputes/sla-status"
  },
  {
    "id": "buyer.disputes.outcomes",
    "surface": "BUYER",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/disputes/outcomes",
    "binding": "closedDisputes"
  },
  {
    "id": "buyer.disputes.appeals",
    "surface": "BUYER",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/disputes/appeals"
  },
  {
    "id": "buyer.disputes.patterns",
    "surface": "BUYER",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "patterns_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/disputes/patterns"
  },
  {
    "id": "buyer.analytics.spend",
    "surface": "BUYER",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "spend_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/analytics/spend"
  },
  {
    "id": "buyer.analytics.role-mix",
    "surface": "BUYER",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "role_mix_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/analytics/role-mix"
  },
  {
    "id": "buyer.analytics.overtime",
    "surface": "BUYER",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "overtime_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/analytics/overtime"
  },
  {
    "id": "buyer.analytics.fill-speed",
    "surface": "BUYER",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "fill_speed_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/analytics/fill-speed"
  },
  {
    "id": "buyer.analytics.exports",
    "surface": "BUYER",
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
        "key": "exports_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/analytics/exports"
  },
  {
    "id": "buyer.agencies.scorecards",
    "surface": "BUYER",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "scorecards_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/agencies/scorecards"
  },
  {
    "id": "buyer.agencies.preferences",
    "surface": "BUYER",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "agencyRef",
        "kind": "ref",
        "label": "record",
        "mobile": "detail"
      },
      {
        "key": "roleCode",
        "kind": "status",
        "label": "role",
        "mobile": "detail"
      },
      {
        "key": "priority",
        "kind": "count",
        "label": "priority",
        "mobile": "detail"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/agencies/preferences"
  },
  {
    "id": "buyer.agencies.agreements",
    "surface": "BUYER",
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
        "key": "agreements_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/agencies/agreements"
  },
  {
    "id": "buyer.agencies.restrictions",
    "surface": "BUYER",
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
        "key": "restrictions_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/agencies/restrictions"
  },
  {
    "id": "buyer.compliance.safety",
    "surface": "BUYER",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/compliance/safety"
  },
  {
    "id": "buyer.settings.profile",
    "surface": "BUYER",
    "shell": "preference",
    "phase": "C2",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/settings/profile",
    "binding": "onboardingProfile"
  },
  {
    "id": "buyer.settings.team",
    "surface": "BUYER",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/settings/team"
  },
  {
    "id": "buyer.settings.approvals",
    "surface": "BUYER",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "approval_cap_paise",
        "kind": "paise",
        "label": "amountPaise",
        "mobile": "primary"
      },
      {
        "key": "approvalHeadcount",
        "kind": "count",
        "label": "approvalHeadcount",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/settings/approvals"
  },
  {
    "id": "buyer.settings.notifications",
    "surface": "BUYER",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/settings/notifications"
  },
  {
    "id": "buyer.settings.integrations",
    "surface": "BUYER",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "bookingRef",
        "kind": "ref",
        "label": "record",
        "mobile": "detail"
      },
      {
        "key": "systemCode",
        "kind": "status",
        "label": "record",
        "mobile": "detail"
      },
      {
        "key": "externalRef",
        "kind": "text",
        "label": "externalRef",
        "mobile": "detail"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/settings/integrations"
  },
  {
    "id": "buyer.settings.sessions",
    "surface": "BUYER",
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
    "requiredRoute": "/api/v1/wave-c-bindings/buyer/settings/sessions"
  }
] as const satisfies readonly WaveCContract[];
