import type { WaveCContract } from './contracts';
export const WORKER_WAVE_C = [
  {
    "id": "worker.shift.reporting",
    "surface": "WORKER",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "4ed8c4867109df8df2215ab77783da905b59313993b5984943f2ee52a8abf08c",
    "signature": "Tpg8crsM9KH7b8/VVO5/qhcbXC4rcC7Qd6sHq1qfpBBFUpYxQL0ReiStjPpd+V9f3iKn/5vpq18VDDz0nO1OBA=="
  },
  {
    "id": "worker.shift.captain",
    "surface": "WORKER",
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
        "key": "captain_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/worker/shift/captain"
  },
  {
    "id": "worker.shift.checklist",
    "surface": "WORKER",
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
        "key": "assignmentId",
        "kind": "ref",
        "label": "assignment",
        "mobile": "detail"
      },
      {
        "key": "checklistCode",
        "kind": "status",
        "label": "checklist",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/shift/checklist",
    "binding": "shiftChecklist"
  },
  {
    "id": "worker.shift.break-timer",
    "surface": "WORKER",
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
        "key": "break_timer_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/worker/shift/break-timer"
  },
  {
    "id": "worker.shift.summary",
    "surface": "WORKER",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "summary_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/worker/shift/summary"
  },
  {
    "id": "worker.scan.tips",
    "surface": "WORKER",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "ca3beb0f2c28f381967ec99fb237e3fb37a942f8f5dbd2589f0e831165ad4a57",
    "signature": "vYqWHx3YDqp9tqqcZhGa9hY1tEkE7kFlSDFpflwPPOpTm1qDkyUzLhCr8c4F7CnlZOQg3b5/h0qMUt+JLiZlCA=="
  },
  {
    "id": "worker.earnings.overtime",
    "surface": "WORKER",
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
        "key": "overtime_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/worker/earnings/overtime"
  },
  {
    "id": "worker.earnings.history",
    "surface": "WORKER",
    "shell": "metric",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "history_band",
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
    "requiredRoute": "/api/v1/wave-c-bindings/worker/earnings/history"
  },
  {
    "id": "worker.trust.badges",
    "surface": "WORKER",
    "shell": "table",
    "phase": "C1",
    "fields": [
      {
        "key": "code",
        "kind": "text",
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
    "requiredRoute": "/api/v1/wave-c-bindings/worker/trust/badges",
    "binding": "qualifications"
  },
  {
    "id": "worker.trust.conduct",
    "surface": "WORKER",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "6254ca62096dab106b8b630bd346e2119332438d32ff4444e97ced16d09ed217",
    "signature": "sbwMcZMfWZsusG9zbAtz0mhTtPOIV0mnPkBCxNqGLF9EnPet1kXPqVgSlc2kHWGBRNVEJhRzchgaSAoEoxazBQ=="
  },
  {
    "id": "worker.trust.documents",
    "surface": "WORKER",
    "shell": "table",
    "phase": "C1",
    "fields": [
      {
        "key": "docType",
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
        "mobile": "detail",
        "required": false
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/trust/documents",
    "binding": "kycDocs"
  },
  {
    "id": "worker.trust.support",
    "surface": "WORKER",
    "shell": "intake",
    "phase": "C2",
    "fields": [
      {
        "key": "safeSummary",
        "kind": "text",
        "label": "reason",
        "mobile": "primary"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/trust/support",
    "binding": "workerSupport"
  },
  {
    "id": "worker.schedule.availability",
    "surface": "WORKER",
    "shell": "preference",
    "phase": "C2",
    "fields": [
      {
        "key": "shiftDate",
        "kind": "date",
        "label": "date",
        "mobile": "primary"
      },
      {
        "key": "windowCode",
        "kind": "status",
        "label": "window",
        "mobile": "detail"
      },
      {
        "key": "cityCode",
        "kind": "status",
        "label": "city",
        "mobile": "detail"
      },
      {
        "key": "isAvailable",
        "kind": "boolean",
        "label": "available",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/schedule/availability",
    "binding": "workerAvailability"
  },
  {
    "id": "worker.schedule.past",
    "surface": "WORKER",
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
        "key": "bookingStatus",
        "kind": "status",
        "label": "status",
        "mobile": "detail"
      },
      {
        "key": "startsAt",
        "kind": "date",
        "label": "start",
        "mobile": "detail"
      },
      {
        "key": "endsAt",
        "kind": "date",
        "label": "end",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/schedule/past",
    "binding": "pastShifts"
  },
  {
    "id": "worker.schedule.reminders",
    "surface": "WORKER",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "reminders_value",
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
    "requiredRoute": "/api/v1/wave-c-bindings/worker/schedule/reminders"
  },
  {
    "id": "worker.schedule.cancellation",
    "surface": "WORKER",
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
        "key": "shiftDate",
        "kind": "date",
        "label": "date",
        "mobile": "detail"
      },
      {
        "key": "cityCode",
        "kind": "status",
        "label": "city",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/schedule/cancellation",
    "binding": "workerCancellation"
  },
  {
    "id": "worker.appeals.resolved",
    "surface": "WORKER",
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
        "key": "resolved_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/worker/appeals/resolved"
  },
  {
    "id": "worker.appeals.evidence",
    "surface": "WORKER",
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
    "requiredRoute": "/api/v1/wave-c-bindings/worker/appeals/evidence"
  },
  {
    "id": "worker.appeals.sla",
    "surface": "WORKER",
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
        "key": "sla_note",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/appeals/sla"
  },
  {
    "id": "worker.appeals.rights",
    "surface": "WORKER",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "c3cb80500be7857f67396177b032bb2a398276585aaa519ae56a7017d0d946eb",
    "signature": "PTqR8yGxQ4l1Kc62dlYFoNsU+eZhCucnJDeDJ5q+euJREwzES8bZvdQ8c7rAHDNHTNHyYrUavQ2rUSLjf6Y9BQ=="
  },
  {
    "id": "worker.safety.emergency",
    "surface": "WORKER",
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
    "key": "coarseZone",
    "kind": "status",
    "label": "coarseZone",
    "mobile": "detail"
  }
],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/safety/emergency"
  },
  {
    "id": "worker.safety.guidelines",
    "surface": "WORKER",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "f482400040c083940a89f1a630e88169a8d9c9cf83037275edb5cf7d1dc5a540",
    "signature": "gsUtB+kax7L1zM5xqeF5bjOm0F8fSfT2TzaB6rig+1jCK35TYavq93X2V45lIyKbVXm7u2mJUzGaAMVWI54DDA=="
  },
  {
    "id": "worker.safety.respect",
    "surface": "WORKER",
    "shell": "content",
    "phase": "C0",
    "fields": [],
    "approvalRef": "PENDING_LEGAL_COPY_REVIEW",
    "contentHash": "296a89bbccc0f8b43eef5d34b351ebc6e64e0134dc581a4c4c8ea7891f949c17",
    "signature": "DrhsZBkY3ydQ2hVWopvYUf9cBZkfhF3skF8T9nN1Y9+xWseKw9VlEqlzDHxfAIirNqrB08VxfH7lYu2g7Fo6Cg=="
  },
  {
    "id": "worker.safety.check-in",
    "surface": "WORKER",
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
        "key": "cityCode",
        "kind": "text",
        "label": "city",
        "mobile": "detail"
      },
      {
        "key": "safeSummary",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/safety/check-in"
  },
  {
    "id": "worker.safety.training",
    "surface": "WORKER",
    "shell": "intake",
    "phase": "RESIDUAL",
    "fields": [
  {
    "key": "trainingCode",
    "kind": "status",
    "label": "record",
    "mobile": "primary"
  },
  {
    "key": "acknowledged",
    "kind": "boolean",
    "label": "yes",
    "mobile": "detail"
  }
],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/safety/training"
  },
  {
    "id": "worker.account.language",
    "surface": "WORKER",
    "shell": "preference",
    "phase": "C2",
    "fields": [
      {
        "key": "locale",
        "kind": "text",
        "label": "language",
        "mobile": "primary"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/account/language",
    "binding": "workerLocale"
  },
  {
    "id": "worker.account.profile",
    "surface": "WORKER",
    "shell": "preference",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "preferredCity",
        "kind": "text",
        "label": "city",
        "mobile": "detail"
      },
      {
        "key": "preferredRole",
        "kind": "status",
        "label": "role",
        "mobile": "detail"
      },
      {
        "key": "version",
        "kind": "count",
        "label": "version",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/account/profile"
  },
  {
    "id": "worker.account.notifications",
    "surface": "WORKER",
    "shell": "preference",
    "phase": "C2",
    "fields": [
      {
        "key": "locale",
        "kind": "text",
        "label": "language",
        "mobile": "primary"
      },
      {
        "key": "preferredCity",
        "kind": "status",
        "label": "city",
        "mobile": "detail"
      },
      {
        "key": "preferredRole",
        "kind": "status",
        "label": "role",
        "mobile": "detail"
      },
      {
        "key": "notifyOffers",
        "kind": "boolean",
        "label": "offers",
        "mobile": "detail"
      },
      {
        "key": "notifyReminders",
        "kind": "boolean",
        "label": "reminders",
        "mobile": "detail"
      },
      {
        "key": "notifyPayouts",
        "kind": "boolean",
        "label": "payouts",
        "mobile": "detail"
      },
      {
        "key": "notifySafety",
        "kind": "boolean",
        "label": "safety",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/account/notifications",
    "binding": "workerPreferences"
  },
  {
    "id": "worker.account.data-copy",
    "surface": "WORKER",
    "shell": "intake",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "safeSummary",
        "kind": "text",
        "label": "reason",
        "mobile": "detail"
      }
    ],
    "requiredRoute": "/api/v1/wave-c-bindings/worker/account/data-copy"
  },
  {
    "id": "worker.account.devices",
    "surface": "WORKER",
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
        "key": "devices_status",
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
    "requiredRoute": "/api/v1/wave-c-bindings/worker/account/devices"
  },
  {
    "id": "worker.account.help",
    "surface": "WORKER",
    "shell": "intake",
    "phase": "RESIDUAL",
    "fields": [
      {
        "key": "supportCategory",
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
    "requiredRoute": "/api/v1/wave-c-bindings/worker/account/help"
  }
] as const satisfies readonly WaveCContract[];
