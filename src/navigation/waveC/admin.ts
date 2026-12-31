import type { WaveCContract } from './contracts';
export const ADMIN_WAVE_C = [
  {
    "id": "admin.command.city-board",
    "surface": "ADMIN",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "city_board_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/command/city-board"
  },
  {
    "id": "admin.command.sla-timers",
    "surface": "ADMIN",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "sla_timers_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/command/sla-timers"
  },
  {
    "id": "admin.command.broadcasts",
    "surface": "ADMIN",
    "shell": "intake",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "recipientRole",
        "kind": "status",
        "label": "role",
        "mobile": "detail"
      },
      {
        "key": "safeSummary",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/admin/command/broadcasts"
  },
  {
    "id": "admin.command.handover",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/command/handover"
  },
  {
    "id": "admin.approvals.rate-cards",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/approvals/rate-cards",
    "binding": "rateCardApproval"
  },
  {
    "id": "admin.approvals.credit-limits",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/approvals/credit-limits"
  },
  {
    "id": "admin.approvals.payout-releases",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/approvals/payout-releases",
    "binding": "payoutRelease"
  },
  {
    "id": "admin.approvals.waivers",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/approvals/waivers"
  },
  {
    "id": "admin.approvals.history",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/approvals/history"
  },
  {
    "id": "admin.finance.payout-batches",
    "surface": "ADMIN",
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
        "key": "payout_batches_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/finance/payout-batches"
  },
  {
    "id": "admin.finance.dead-letter",
    "surface": "ADMIN",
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
        "key": "dead_letter_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/finance/dead-letter"
  },
  {
    "id": "admin.finance.credit-notes",
    "surface": "ADMIN",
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
        "key": "credit_notes_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/finance/credit-notes"
  },
  {
    "id": "admin.finance.tds-register",
    "surface": "ADMIN",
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
        "key": "tds_register_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/finance/tds-register"
  },
  {
    "id": "admin.finance.month-close",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/finance/month-close"
  },
  {
    "id": "admin.reports.fill-rate",
    "surface": "ADMIN",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "fill_rate_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/reports/fill-rate"
  },
  {
    "id": "admin.reports.attendance-sla",
    "surface": "ADMIN",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "attendance_sla_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/reports/attendance-sla"
  },
  {
    "id": "admin.reports.dispute-ratios",
    "surface": "ADMIN",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "dispute_ratios_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/reports/dispute-ratios"
  },
  {
    "id": "admin.reports.scheduled-exports",
    "surface": "ADMIN",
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
        "key": "scheduled_exports_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/reports/scheduled-exports"
  },
  {
    "id": "admin.reports.board-pack",
    "surface": "ADMIN",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "board_pack_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/reports/board-pack"
  },
  {
    "id": "admin.team-leads.briefings",
    "surface": "ADMIN",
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
        "key": "briefings_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/team-leads/briefings"
  },
  {
    "id": "admin.team-leads.escalations",
    "surface": "ADMIN",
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
        "key": "escalations_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/team-leads/escalations"
  },
  {
    "id": "admin.disputes.arbitration",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/disputes/arbitration",
    "binding": "arbitration"
  },
  {
    "id": "admin.disputes.evidence-hashes",
    "surface": "ADMIN",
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
        "key": "evidence_hashes_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/disputes/evidence-hashes"
  },
  {
    "id": "admin.disputes.recovery-ledger",
    "surface": "ADMIN",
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
        "key": "recovery_ledger_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/disputes/recovery-ledger"
  },
  {
    "id": "admin.disputes.preventive-actions",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/disputes/preventive-actions"
  },
  {
    "id": "admin.compliance.retention",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/compliance/retention",
    "binding": "retentionPolicy"
  },
  {
    "id": "admin.compliance.grievance-log",
    "surface": "ADMIN",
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
        "key": "grievance_log_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/compliance/grievance-log"
  },
  {
    "id": "admin.compliance.certifications",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/compliance/certifications"
  },
  {
    "id": "admin.governance.rbac-matrix",
    "surface": "ADMIN",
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
        "key": "rbac_matrix_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/governance/rbac-matrix"
  },
  {
    "id": "admin.governance.rls-register",
    "surface": "ADMIN",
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
        "key": "rls_register_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/governance/rls-register"
  },
  {
    "id": "admin.governance.change-log",
    "surface": "ADMIN",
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
        "key": "change_log_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/governance/change-log"
  },
  {
    "id": "admin.governance.risk-register",
    "surface": "ADMIN",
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
        "key": "risk_register_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/governance/risk-register"
  },
  {
    "id": "admin.governance.board-evidence",
    "surface": "ADMIN",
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
        "key": "board_evidence_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/governance/board-evidence"
  },
  {
    "id": "admin.adapters.webhooks",
    "surface": "ADMIN",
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
        "key": "webhooks_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/adapters/webhooks"
  },
  {
    "id": "admin.adapters.messaging",
    "surface": "ADMIN",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "channel",
        "kind": "status",
        "label": "channel",
        "mobile": "primary"
      },
      {
        "key": "templateCode",
        "kind": "status",
        "label": "templateCode",
        "mobile": "primary"
      },
      {
        "key": "templateText",
        "kind": "text",
        "label": "templateText",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/admin/adapters/messaging"
  },
  {
    "id": "admin.adapters.payments",
    "surface": "ADMIN",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "payments_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/adapters/payments"
  },
  {
    "id": "admin.adapters.api-clients",
    "surface": "ADMIN",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "clientLabel",
        "kind": "text",
        "label": "clientLabel",
        "mobile": "primary"
      },
      {
        "key": "clientScope",
        "kind": "status",
        "label": "clientScope",
        "mobile": "primary"
      },
      {
        "key": "clientState",
        "kind": "status",
        "label": "clientState",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/admin/adapters/api-clients"
  },
  {
    "id": "admin.tenants.provisioning",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/tenants/provisioning",
    "binding": "tenantProvisioning"
  },
  {
    "id": "admin.tenants.rollouts",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/tenants/rollouts",
    "binding": "rollout"
  },
  {
    "id": "admin.tenants.quotas",
    "surface": "ADMIN",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "activeBookingCap",
        "kind": "count",
        "label": "activeBookingCap",
        "mobile": "primary"
      },
      {
        "key": "headcountCap",
        "kind": "count",
        "label": "headcountCap",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/admin/tenants/quotas"
  },
  {
    "id": "admin.tenants.maintenance",
    "surface": "ADMIN",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "maintenanceState",
        "kind": "status",
        "label": "maintenanceState",
        "mobile": "primary"
      },
      {
        "key": "endsOn",
        "kind": "date",
        "label": "date",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/admin/tenants/maintenance"
  },
  {
    "id": "admin.access.invitations",
    "surface": "ADMIN",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "inviteTarget",
        "kind": "ref",
        "label": "inviteTarget",
        "mobile": "primary"
      },
      {
        "key": "inviteScope",
        "kind": "ref",
        "label": "inviteScope",
        "mobile": "primary"
      },
      {
        "key": "inviteAction",
        "kind": "status",
        "label": "inviteAction",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/admin/access/invitations"
  },
  {
    "id": "admin.access.audit-stream",
    "surface": "ADMIN",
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
        "key": "audit_stream_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/access/audit-stream"
  },
  {
    "id": "admin.access.mfa-policy",
    "surface": "ADMIN",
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
    "requiredRoute": "/api/v1/wave-c-bindings/admin/access/mfa-policy",
    "binding": "mfaPolicy"
  },
  {
    "id": "admin.access.ip-rules",
    "surface": "ADMIN",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "ruleState",
        "kind": "status",
        "label": "ruleState",
        "mobile": "primary"
      },
      {
        "key": "networkCidr",
        "kind": "text",
        "label": "networkCidr",
        "mobile": "primary"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/admin/access/ip-rules"
  }
] as const satisfies readonly WaveCContract[];
