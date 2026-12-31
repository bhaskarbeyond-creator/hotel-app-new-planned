import type { WaveCDictionary } from '../navigation/waveC/contracts';
export default {
  "ui.mfaCode": {"title": "Authenticator code", "description": "Authenticator code"},
  "ui.mfaFreshHint": {"title": "Enter a fresh six-digit code when verification is required. A still-valid verified session can continue.", "description": "Enter a fresh six-digit code when verification is required. A still-valid verified session can continue."},
  "admin.command.city-board": {
    "title": "City Pulse Board",
    "description": "City-by-city staffing fill summary across active venues."
  },
  "admin.command.sla-timers": {
    "title": "SLA Watchlist",
    "description": "Open shifts approaching dispatch or check-in SLA cutoffs."
  },
  "admin.command.broadcasts": {
    "title": "Operational Broadcasts",
    "description": "Targeted status notices for hotel and agency leads."
  },
  "admin.command.handover": {
    "title": "Shift Handover Log",
    "description": "End-of-day operator desk handover notes."
  },
  "admin.approvals.rate-cards": {
    "title": "Rate Card Approvals",
    "description": "Dual-approval workflow for hospitality role rate changes."
  },
  "admin.approvals.credit-limits": {
    "title": "Credit Limit Reviews",
    "description": "Hotel credit ceiling increases and payment term approvals."
  },
  "admin.approvals.payout-releases": {
    "title": "Payout Hold Releases",
    "description": "Exception release sign-off for held settlement batches."
  },
  "admin.approvals.waivers": {
    "title": "Fee Waiver Queue",
    "description": "Documented commercial waiver review trail."
  },
  "admin.approvals.history": {
    "title": "Approval History",
    "description": "Unified tenant-wide approval queue and maker-checker audit trail."
  },
  "admin.finance.payout-batches": {
    "title": "Payout Batch Monitor",
    "description": "Live batch settlement pipeline and retry controls."
  },
  "admin.finance.dead-letter": {
    "title": "Dead-Letter Review",
    "description": "Masked payment exception queue for reconciliation."
  },
  "admin.finance.credit-notes": {
    "title": "Credit & Debit Notes",
    "description": "GST-compliant invoice adjustment register."
  },
  "admin.finance.tds-register": {
    "title": "TDS Summary Register",
    "description": "Period withholding summaries for statutory filing."
  },
  "admin.finance.month-close": {
    "title": "Monthly Close Pack",
    "description": "Reconciliation sign-off checklist per financial month."
  },
  "admin.reports.fill-rate": {
    "title": "Fill-Rate Trends",
    "description": "Agency and city fill-rate performance over time."
  },
  "admin.reports.attendance-sla": {
    "title": "Attendance Punctuality",
    "description": "Check-in adherence and verified hours breakdown."
  },
  "admin.reports.dispute-ratios": {
    "title": "Dispute Ratio Report",
    "description": "Root-cause dispute volume across venues and agencies."
  },
  "admin.reports.scheduled-exports": {
    "title": "Scheduled Exports",
    "description": "Automated safe CSV/PDF reporting cadence."
  },
  "admin.reports.board-pack": {
    "title": "Executive Summary Pack",
    "description": "Monthly leadership metrics snapshot."
  },
  "admin.team-leads.briefings": {
    "title": "Briefing Checklists",
    "description": "Pre-shift uniform, grooming, and safety acknowledgments."
  },
  "admin.team-leads.escalations": {
    "title": "Field Escalations",
    "description": "On-site escalation tickets raised by captains."
  },
  "admin.disputes.arbitration": {
    "title": "Arbitration Queue",
    "description": "Escalated cases awaiting neutral operator ruling."
  },
  "admin.disputes.evidence-hashes": {
    "title": "Evidence Hash Log",
    "description": "SHA-256 evidence digest verification records."
  },
  "admin.disputes.recovery-ledger": {
    "title": "Recovery Split Ledger",
    "description": "Track approved 55/45 recovery allocations."
  },
  "admin.disputes.preventive-actions": {
    "title": "Corrective Actions",
    "description": "Post-dispute venue or agency remediation plans."
  },
  "admin.compliance.retention": {
    "title": "Retention Policies",
    "description": "Automated expiry and purge schedule rules."
  },
  "admin.compliance.grievance-log": {
    "title": "Grievance Officer Log",
    "description": "Statutory response SLA register."
  },
  "admin.compliance.certifications": {
    "title": "Readiness Checklist",
    "description": "Periodic security and legal audit readiness pack."
  },
  "admin.governance.rbac-matrix": {
    "title": "RBAC Policy Matrix",
    "description": "Role permission matrix and least-privilege reviews."
  },
  "admin.governance.rls-register": {
    "title": "Tenant Isolation Audit",
    "description": "Periodic forced-RLS isolation verification register."
  },
  "admin.governance.change-log": {
    "title": "Config Change Log",
    "description": "Signed record of policy and threshold changes."
  },
  "admin.governance.risk-register": {
    "title": "Risk Register",
    "description": "Active operational, compliance, and fraud risks."
  },
  "admin.governance.board-evidence": {
    "title": "Board Evidence Index",
    "description": "Curated governance artifacts for board review."
  },
  "admin.adapters.webhooks": {
    "title": "Webhook Delivery Log",
    "description": "Signed outbound delivery retries and status counts."
  },
  "admin.adapters.messaging": {
    "title": "Messaging Templates",
    "description": "Approved SMS/WhatsApp shift notification templates."
  },
  "admin.adapters.payments": {
    "title": "Payment Rail Health",
    "description": "Bank and gateway adapter reconciliation health."
  },
  "admin.adapters.api-clients": {
    "title": "API Client Registry",
    "description": "Scoped integration client rotation ledger."
  },
  "admin.tenants.provisioning": {
    "title": "Tenant Onboarding",
    "description": "Create and verify new hospitality tenant workspaces."
  },
  "admin.tenants.rollouts": {
    "title": "Staged Rollout Rules",
    "description": "Percentage and tenant-allowlist feature rollouts."
  },
  "admin.tenants.quotas": {
    "title": "Rate & Usage Quotas",
    "description": "Per-tenant API, import, and export safeguards."
  },
  "admin.tenants.maintenance": {
    "title": "Maintenance Windows",
    "description": "Planned maintenance announcements and read-only gates."
  },
  "admin.access.invitations": {
    "title": "Pending Invitations",
    "description": "Invite-only onboarding link issuance and expiry."
  },
  "admin.access.audit-stream": {
    "title": "Access Audit Trail",
    "description": "Immutable log of user suspensions and role changes."
  },
  "admin.access.mfa-policy": {
    "title": "MFA Enforcement",
    "description": "Role-scoped multi-factor policy and recovery logs."
  },
  "admin.access.ip-rules": {
    "title": "Network Access Rules",
    "description": "Optional allowlist policies for admin consoles."
  },
  "buyer.home.alerts": {
    "title": "Property Alerts",
    "description": "Shortfall, late check-in, and sign-off reminders."
  },
  "buyer.home.quick-rebook": {
    "title": "Quick Rebook",
    "description": "Clone recurring banquet staffing requests in seconds."
  },
  "buyer.home.contacts": {
    "title": "Duty Manager Contacts",
    "description": "On-duty escalation roster for active events."
  },
  "buyer.bookings.templates": {
    "title": "Event Templates",
    "description": "Reusable staffing mixes for weddings, galas, and conferences."
  },
  "buyer.bookings.drafts": {
    "title": "Saved Drafts",
    "description": "Finish and submit pending event staffing drafts."
  },
  "buyer.bookings.quotes": {
    "title": "Quote Comparison",
    "description": "Compare agency fill guarantees and transparent pricing."
  },
  "buyer.gate.uniform-check": {
    "title": "Grooming Check",
    "description": "Pre-event uniform and hygiene readiness checklist."
  },
  "buyer.approvals.early-release": {
    "title": "Early Release Approvals",
    "description": "Authorize early checkout adjustments transparently."
  },
  "buyer.approvals.break-rules": {
    "title": "Meal Break Exceptions",
    "description": "Verify break deductions and shift compliance."
  },
  "buyer.approvals.headcount-edits": {
    "title": "Headcount Amendments",
    "description": "Log last-minute guest-count staffing changes."
  },
  "buyer.approvals.history": {
    "title": "Decision History",
    "description": "Audit log of property approvals and maker-checker decisions."
  },
  "buyer.venues.map": {
    "title": "Venue Map",
    "description": "Property geofence configuration, gates, and check-in zones."
  },
  "buyer.venues.zones": {
    "title": "Hall & Gate Zones",
    "description": "Configure ballroom, lawn, and service gate coordinates."
  },
  "buyer.venues.check-in-rules": {
    "title": "Arrival Instructions",
    "description": "Reporting gate notes, parking, and dress code guides."
  },
  "buyer.venues.walkthrough": {
    "title": "Walkthrough Checklist",
    "description": "Manual venue readiness and safety walkthrough records."
  },
  "buyer.venues.multi-property": {
    "title": "Property Switcher",
    "description": "Manage multiple sister properties under one group."
  },
  "buyer.venues.assets": {
    "title": "Access Badge Rules",
    "description": "Temporary staff entry pass protocols."
  },
  "buyer.leads.briefing-notes": {
    "title": "Event Briefing Notes",
    "description": "VIP seating, dietary, and service pace instructions."
  },
  "buyer.invoices.fy-schedule": {
    "title": "Monthly Billing Summary",
    "description": "FY month-by-month hospitality staffing spend."
  },
  "buyer.invoices.gst-downloads": {
    "title": "GST Tax Downloads",
    "description": "Export GST-compliant tax invoice PDFs."
  },
  "buyer.invoices.purchase-orders": {
    "title": "PO & Cost Centres",
    "description": "Map shift bookings to banquet cost centres."
  },
  "buyer.invoices.credit-notes": {
    "title": "Adjustment Notes",
    "description": "Review applied credit and recovery notes."
  },
  "buyer.disputes.new-case": {
    "title": "Open Dispute Case",
    "description": "Submit structured dispute with evidence hash metadata."
  },
  "buyer.disputes.sla-status": {
    "title": "SLA Resolution Tracker",
    "description": "Live turnaround timers for open property disputes."
  },
  "buyer.disputes.outcomes": {
    "title": "Resolved Outcomes",
    "description": "Historical rulings and approved adjustment splits."
  },
  "buyer.disputes.appeals": {
    "title": "Review Requests",
    "description": "Submit additional evidence on under-review cases."
  },
  "buyer.disputes.patterns": {
    "title": "Recurring Issues",
    "description": "Spot repeat causes across roles or venues."
  },
  "buyer.analytics.spend": {
    "title": "Spend Dashboard",
    "description": "Budget vs actual hospitality staffing outlay."
  },
  "buyer.analytics.role-mix": {
    "title": "Role Demand Mix",
    "description": "Hours distribution across stewards, chefs, and hosts."
  },
  "buyer.analytics.overtime": {
    "title": "Overtime Analysis",
    "description": "Identify events driving avoidable overtime hours."
  },
  "buyer.analytics.fill-speed": {
    "title": "Fill Reliability",
    "description": "Time-to-fill trends by shift lead time."
  },
  "buyer.analytics.exports": {
    "title": "Finance Exports",
    "description": "Export masked reconciliation summaries."
  },
  "buyer.agencies.scorecards": {
    "title": "Partner Scorecards",
    "description": "Punctuality, fill rate, and dispute benchmarks."
  },
  "buyer.agencies.preferences": {
    "title": "Routing Preferences",
    "description": "Rank preferred partners by event category."
  },
  "buyer.agencies.agreements": {
    "title": "Rate Agreements",
    "description": "Active rate sheets and validity windows."
  },
  "buyer.agencies.restrictions": {
    "title": "Blocklist & Holds",
    "description": "Documented partner quality pauses."
  },
  "buyer.compliance.safety": {
    "title": "Safety Briefings",
    "description": "Track completion of venue safety protocols."
  },
  "buyer.settings.profile": {
    "title": "Property Profile",
    "description": "Billing legal entity, GSTIN, and venue metadata."
  },
  "buyer.settings.team": {
    "title": "Hotel Team Access",
    "description": "Duty managers, banquet heads, and finance reviewers."
  },
  "buyer.settings.approvals": {
    "title": "Approval Thresholds",
    "description": "OT and booking approval sign-off limits."
  },
  "buyer.settings.notifications": {
    "title": "Alert Preferences",
    "description": "Configure shift reminder and shortfall channels."
  },
  "buyer.settings.integrations": {
    "title": "ERP References",
    "description": "Map booking IDs to internal hotel systems."
  },
  "buyer.settings.sessions": {
    "title": "My Active Sessions",
    "description": "Review and sign out active browser sessions."
  },
  "agency.home.urgent-fill": {
    "title": "Urgent Gaps",
    "description": "Shifts starting within 24 hours needing confirmed crew."
  },
  "agency.home.check-in-live": {
    "title": "Live Arrival Pulse",
    "description": "Real-time check-in tracking across active venues."
  },
  "agency.home.notifications": {
    "title": "Dispatch Feed",
    "description": "Hotel booking updates, edits, and approvals."
  },
  "agency.home.handover": {
    "title": "Desk Handover",
    "description": "Night/day dispatcher shift notes."
  },
  "agency.jobs.open-bids": {
    "title": "Open Shift Bids",
    "description": "Respond to incoming hotel staffing demands."
  },
  "agency.jobs.history": {
    "title": "Completed Shifts",
    "description": "Closed bookings with verified muster counts."
  },
  "agency.crew.csv-import": {
    "title": "CSV Import",
    "description": "Bulk roster validation and masked worker CSV onboarding."
  },
  "agency.crew.directory": {
    "title": "Crew Directory",
    "description": "Verified staff profiles filtered by hospitality skill."
  },
  "agency.crew.skills": {
    "title": "Role Skill Tags",
    "description": "Banquet, steward, kitchen helper, and housekeeping tags."
  },
  "agency.crew.availability": {
    "title": "Availability Grid",
    "description": "Track weekly crew availability and rest windows."
  },
  "agency.crew.attendance-log": {
    "title": "Attendance History",
    "description": "Verified shift completion counts per worker."
  },
  "agency.crew.training": {
    "title": "Grooming & Safety",
    "description": "Orientation and service standard completion logs."
  },
  "agency.leads.checklists": {
    "title": "Pre-Shift Checklists",
    "description": "Confirm reporting, uniform, and gate briefing status."
  },
  "agency.leads.communications": {
    "title": "Briefing Notices",
    "description": "Push gate and timing updates to shift leads."
  },
  "agency.vault.gst": {
    "title": "GST Compliance",
    "description": "Return status and invoice alignment checks."
  },
  "agency.vault.audits": {
    "title": "Audit Findings",
    "description": "Track remediation items from periodic compliance checks."
  },
  "agency.onboarding.kyb": {
    "title": "Business Verification",
    "description": "Entity registration and signatory verification status."
  },
  "agency.onboarding.bank": {
    "title": "Settlement Account",
    "description": "Verified bank account change request workflow."
  },
  "agency.onboarding.agreements": {
    "title": "Platform Terms",
    "description": "Signed SLA, zero-worker-fee, and conduct terms."
  },
  "agency.onboarding.service-cities": {
    "title": "Operating Cities",
    "description": "Configure zones and banquet hubs you serve."
  },
  "agency.onboarding.go-live": {
    "title": "Go-Live Checklist",
    "description": "Final gate check before bidding on live hotel shifts."
  },
  "agency.disputes.evidence": {
    "title": "Evidence Submissions",
    "description": "Upload SHA-256 digest metadata for contested shifts."
  },
  "agency.disputes.appeals": {
    "title": "Worker Appeal Responses",
    "description": "Respond promptly to zero-fee worker fairness appeals."
  },
  "agency.disputes.sla": {
    "title": "Response Timers",
    "description": "Track dispute SLA deadlines to avoid default rulings."
  },
  "agency.disputes.splits": {
    "title": "Recovery Split Outcomes",
    "description": "Review finalized dispute resolution allocations."
  },
  "agency.disputes.history": {
    "title": "Closed Case Log",
    "description": "Historical rulings and lessons learned."
  },
  "agency.settlements.invoices": {
    "title": "Agency Invoices",
    "description": "Monthly billing statements and GST breakdowns."
  },
  "agency.settlements.holds": {
    "title": "Held Adjustments",
    "description": "Inspect items awaiting dispute or muster clearance."
  },
  "agency.settlements.tds": {
    "title": "TDS Statements",
    "description": "Withholding summary certificates by quarter."
  },
  "agency.settlements.exports": {
    "title": "Ledger Exports",
    "description": "Download reconciliation-ready CSV summaries."
  },
  "agency.reliability.metrics": {
    "title": "SLA Dashboard",
    "description": "Fill rate, punctuality, and verified shift completion KPIs."
  },
  "agency.reliability.variance": {
    "title": "Variance Analysis",
    "description": "Booked vs verified headcount variance breakdown."
  },
  "agency.reliability.actions": {
    "title": "Improvement Plan",
    "description": "Tracked targets to raise dispatch reliability."
  },
  "agency.settings.profile": {
    "title": "Agency Profile",
    "description": "Legal name, GSTIN, and primary operations contacts."
  },
  "agency.settings.team": {
    "title": "Dispatcher Access",
    "description": "Manage dispatcher and compliance staff roles."
  },
  "agency.settings.notifications": {
    "title": "Alert Rules",
    "description": "Configure urgent gap and dispute notifications."
  },
  "agency.settings.templates": {
    "title": "Roster Templates",
    "description": "Save recurring crew mixes for fast assignment."
  },
  "agency.settings.privacy": {
    "title": "Data Handling",
    "description": "Zero raw-PII export rules and consent summary."
  },
  "agency.settings.sessions": {
    "title": "My Active Sessions",
    "description": "Inspect and sign out active browser sessions."
  },
  "worker.shift.reporting": {
    "title": "Reporting Guide",
    "description": "Before your shift, check the confirmed start time, venue gate and uniform requirement. Arrive early enough for verification. Use only the assigned gate QR; ask the supervisor if verification fails.",
    "paragraphs": [
      "Before your shift, check the confirmed start time, venue gate and uniform requirement. Arrive early enough for verification. Use only the assigned gate QR; ask the supervisor if verification fails."
    ]
  },
  "worker.shift.captain": {
    "title": "Team Lead Contact",
    "description": "Masked shift captain escalation instructions."
  },
  "worker.shift.checklist": {
    "title": "Shift Checklist",
    "description": "Pre-shift safety and arrival confirmation steps."
  },
  "worker.shift.break-timer": {
    "title": "Break Log",
    "description": "Simple shift start, break, and finish timestamps."
  },
  "worker.shift.summary": {
    "title": "Shift Summary",
    "description": "Post-shift verified attendance confirmation."
  },
  "worker.scan.tips": {
    "title": "Scanner Guide",
    "description": "Scan only at your assigned venue and for the intended check-in or check-out. Never share the QR or receipt. If offline, keep the original scan pending verification instead of creating a duplicate.",
    "paragraphs": [
      "Scan only at your assigned venue and for the intended check-in or check-out. Never share the QR or receipt. If offline, keep the original scan pending verification instead of creating a duplicate."
    ]
  },
  "worker.earnings.overtime": {
    "title": "Approved Overtime",
    "description": "Track approved extra hours clearly per shift."
  },
  "worker.earnings.history": {
    "title": "Monthly Summary",
    "description": "Simple calendar summary of completed shifts."
  },
  "worker.trust.badges": {
    "title": "Verified Badges",
    "description": "Role skill tags and completed shift milestones."
  },
  "worker.trust.conduct": {
    "title": "Rights & Conduct",
    "description": "Every worker deserves respectful treatment and clear shift instructions. No worker is charged a platform fee. Report discrimination, unsafe duties or wage concerns through authorized support. No retaliation should be tolerated.",
    "paragraphs": [
      "Every worker deserves respectful treatment and clear shift instructions. No worker is charged a platform fee. Report discrimination, unsafe duties or wage concerns through authorized support. No retaliation should be tolerated."
    ]
  },
  "worker.trust.documents": {
    "title": "Verification Status",
    "description": "Masked pass/fail verification status with zero raw IDs."
  },
  "worker.trust.support": {
    "title": "Help & Escalation",
    "description": "Direct worker support desk contact pathways."
  },
  "worker.schedule.availability": {
    "title": "My Availability",
    "description": "Set preferred days, shift windows, and zones."
  },
  "worker.schedule.past": {
    "title": "Past Shifts",
    "description": "Completed assignments and verified hours."
  },
  "worker.schedule.reminders": {
    "title": "Arrival Reminders",
    "description": "Manage pre-shift reporting reminders."
  },
  "worker.schedule.cancellation": {
    "title": "Cancellation Notice",
    "description": "Transparent notice rules if plans change."
  },
  "worker.appeals.resolved": {
    "title": "Past Outcomes",
    "description": "Written outcome summary for closed appeals."
  },
  "worker.appeals.evidence": {
    "title": "Add Evidence Note",
    "description": "Submit shift timing or witness context safely."
  },
  "worker.appeals.sla": {
    "title": "Appeal Timeline",
    "description": "Clear SLA milestones from intake to decision."
  },
  "worker.appeals.rights": {
    "title": "Fairness Policy",
    "description": "If a rating or attendance decision is incorrect, request review with the relevant shift reference and safe evidence. Do not include identity numbers or private contact details. A reviewer should record the decision and reason.",
    "paragraphs": [
      "If a rating or attendance decision is incorrect, request review with the relevant shift reference and safe evidence. Do not include identity numbers or private contact details. A reviewer should record the decision and reason."
    ]
  },
  "worker.safety.emergency": {
    "title": "Emergency Contacts",
    "description": "Venue security and rapid escalation numbers."
  },
  "worker.safety.guidelines": {
    "title": "Venue Safety Rules",
    "description": "Follow the venue induction, marked access zones and safety directions. Do not enter restricted kitchens, electrical areas or loading zones without authorization. Stop unsafe work and notify the supervisor; in immediate danger contact local emergency services.",
    "paragraphs": [
      "Follow the venue induction, marked access zones and safety directions. Do not enter restricted kitchens, electrical areas or loading zones without authorization. Stop unsafe work and notify the supervisor; in immediate danger contact local emergency services."
    ]
  },
  "worker.safety.respect": {
    "title": "Dignity Charter",
    "description": "No worker should face harassment, humiliation or forced payments. Keep work communication professional. Raise a concern confidentially through an authorized channel; do not circulate private evidence in group chats.",
    "paragraphs": [
      "No worker should face harassment, humiliation or forced payments. Keep work communication professional. Raise a concern confidentially through an authorized channel; do not circulate private evidence in group chats."
    ]
  },
  "worker.safety.check-in": {
    "title": "Safe Arrival Note",
    "description": "Confirm safe return after late banquet shifts."
  },
  "worker.safety.training": {
    "title": "Quick Refresher",
    "description": "Short mobile-friendly hospitality safety guides."
  },
  "worker.account.language": {
    "title": "Language Choice",
    "description": "Switch between English and supported Indian languages."
  },
  "worker.account.profile": {
    "title": "Work Profile",
    "description": "Display name, preferred roles, and operating city."
  },
  "worker.account.notifications": {
    "title": "Alert Settings",
    "description": "Control shift offer and payout notification preferences."
  },
  "worker.account.data-copy": {
    "title": "My Data Summary",
    "description": "Request a readable summary of stored work records."
  },
  "worker.account.devices": {
    "title": "Signed-In Devices",
    "description": "View and sign out active mobile sessions."
  },
  "worker.account.help": {
    "title": "FAQ & Help",
    "description": "Answers to common check-in, QR, and shift questions."
  },
  "public.overview.how-it-works": {
    "title": "How It Works",
    "description": "From event staffing request to single-use QR attendance and GST close.",
    "paragraphs": [
      "Every shift follows four linked records: attendance check-in/out, standby replacement tracking, supervisor reconciliation, and immutable evidence.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.overview.roles": {
    "title": "Role Catalog",
    "description": "Dedicated portals for Hotels, Staffing Agencies, and Hospitality Crew.",
    "paragraphs": [
      "Each role opens strictly tenant-scoped screens: properties book crew, agencies fill rosters, crew confirm attendance, and zero raw PII leaks cross-portal.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.hotels.qr-gate": {
    "title": "QR Gate Verification",
    "description": "Single-use rotating check-in and check-out tokens anchored to venue gates.",
    "paragraphs": [
      "Guards against screenshot replay and works smoothly alongside manual fallback verification in low-signal basement halls.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.hotels.reconciliation": {
    "title": "Shift Reconciliation",
    "description": "Verify headcount, breaks, and overtime hours before invoice close.",
    "paragraphs": [
      "Maker-checker sign-off locks attended seat counts before GST schedules or export reports are generated.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.hotels.chains": {
    "title": "Multi-Property Groups",
    "description": "Strict tenant isolation across sister hotels and regional banquet clusters.",
    "paragraphs": [
      "Each legal property keeps isolated rosters, gate records, and GST cost centers while central oversight reviews rolled-up bands.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.agencies.csv": {
    "title": "Bulk Roster Onboarding",
    "description": "Validate crew manifests quickly with masked identifiers and formula safety.",
    "paragraphs": [
      "CSV imports check formatting cleanly and suppress raw formula injections without exposing raw government IDs across portals.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.agencies.replacements": {
    "title": "Non-Destructive Swaps",
    "description": "Substitute delayed crew members without erasing original shift lineage.",
    "paragraphs": [
      "Standby replacements preserve who stepped in, when gates verified them, and why the swap occurred.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.agencies.settlements": {
    "title": "Clear Settlements",
    "description": "Reconciled commercial payout schedules backed by verified gate scans.",
    "paragraphs": [
      "Track hold reasons, GST summaries, and reconciled totals transparently — real bank payout settlement is not yet live in this sandbox.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.agencies.apply": {
    "title": "Partner Application",
    "description": "Submit agency onboarding details for verification."
  },
  "public.workers.overview": {
    "title": "Worker First",
    "description": "Clear shift reporting instructions, localized in English, Telugu, and Hindi.",
    "paragraphs": [
      "Crew members have ₹0 platform deductions, no trapped wallet balance, and clear attendance proof from gate check-in onward (real bank payout rails are not yet live).",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.workers.safety": {
    "title": "Safe Work Charter",
    "description": "Zero-tolerance dignity rules, rest break logs, and rapid floor escalation.",
    "paragraphs": [
      "Every shift includes access to masked team lead escalation, safety reporting, and safe-return confirmation without exposing phone numbers.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.workers.appeals": {
    "title": "Fairness Appeals",
    "description": "Raise attendance or rating appeals cleanly at ₹0 cost.",
    "paragraphs": [
      "Appeals preserve shift scan receipts and receive neutral reviewer SLA timelines without retaliatory fees.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.workers.privacy": {
    "title": "Privacy Promise",
    "description": "Minimal personal data exposure across hotel and agency screens.",
    "paragraphs": [
      "Raw phone numbers, government ID numbers, and exact home coordinates are excluded from shared shift sheets and aggregate exports.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.workers.guides": {
    "title": "Mobile Shift Guide",
    "description": "Step-by-step gate QR scan instructions including offline retry queues.",
    "paragraphs": [
      "Shows how pending scans queue cleanly in low-signal basements and synchronize once connectivity returns.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.security.dpdp": {
    "title": "DPDP Privacy Notice",
    "description": "Purpose-bound consent logs, data summary access, and retention discipline.",
    "paragraphs": [
      "Workers and properties can inspect consent states and trigger structured summary or erasure requests without exposing peer records.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.security.disclosures": {
    "title": "Vulnerability Disclosure",
    "description": "Responsible reporting pathway for security researchers and partners.",
    "paragraphs": [
      "Provides an isolated review channel to triage security findings without disclosing active customer or tenant metadata.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.security.terms": {
    "title": "Terms of Service",
    "description": "Operational platform commitments, SLA scope, and pre-production terms.",
    "paragraphs": [
      "Clarifies buyer/agency service expectations, zero worker fee obligations, and the current sandbox settlement notice.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.pricing.gst": {
    "title": "GST Invoicing",
    "description": "Clear rate-neutral tax breakdowns anchored to reconciled shift attendance.",
    "paragraphs": [
      "CGST, SGST, and IGST splits calculate from locked muster totals and include verified adjustment references.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.pricing.enterprise": {
    "title": "Enterprise Volumes",
    "description": "Multi-property banquet volume governance and export cadence controls.",
    "paragraphs": [
      "Designed for regional hotel groups coordinating high-concurrency wedding seasons with grouped privacy-safe executive exports.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.pricing.faq": {
    "title": "Billing FAQ",
    "description": "Common answers on GST adjustments, dispute splits, and payout timing.",
    "paragraphs": [
      "Confirms that this workspace demonstrates billing calculation structures only and is not yet live for real money settlement.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.access.sign-in": {
    "title": "Sign In",
    "description": "Role-specific portals for Hotel / Caterer, Staffing Agency, and Crew — with zero public admin or developer entry links.",
    "paragraphs": [
      "Choose your operational role on the public surface to authenticate securely inside your isolated workspace.",
      "Built on the AtithiOps proof sequence: attendance → replacement → reconciliation → immutable evidence. Worker fees stay ₹0 with zero wallet lock-in; real bank settlement is not yet live in this sandbox."
    ]
  },
  "public.access.invite": {
    "title": "Accept Invitation",
    "description": "Onboard with a verified invite-only workspace token."
  },
  "public.access.status": {
    "title": "Service Availability",
    "description": "Operational health notices and maintenance windows."
  },
  "ui.back": {
    "title": "Back",
    "description": "Back"
  },
  "ui.language": {
    "title": "Language",
    "description": "Language"
  },
  "ui.loading": {
    "title": "Loading data…",
    "description": "Loading data…"
  },
  "ui.unavailable": {
    "title": "Not available",
    "description": "Not available"
  },
  "ui.blocked": {
    "title": "No live backend is available for this operation. No data was saved.",
    "description": "No live backend is available for this operation. No data was saved."
  },
  "ui.draft": {
    "title": "Draft content — legal/copy approval pending",
    "description": "Draft content — legal/copy approval pending"
  },
  "ui.refresh": {
    "title": "Refresh",
    "description": "Refresh"
  },
  "ui.empty": {
    "title": "No records returned",
    "description": "No records returned"
  },
  "ui.error": {
    "title": "Request failed",
    "description": "Request failed"
  },
  "ui.offline": {
    "title": "Offline — no changes saved",
    "description": "Offline — no changes saved"
  },
  "ui.submit": {
    "title": "Submit",
    "description": "Submit"
  },
  "ui.save": {
    "title": "Save",
    "description": "Save"
  },
  "ui.details": {
    "title": "Details",
    "description": "Details"
  },
  "ui.cancel": {
    "title": "Cancel",
    "description": "Cancel"
  },
  "ui.close": {
    "title": "Close",
    "description": "Close"
  },
  "ui.approve": {
    "title": "Approve",
    "description": "Approve"
  },
  "ui.reject": {
    "title": "Reject",
    "description": "Reject"
  },
  "ui.confirm": {
    "title": "Confirm",
    "description": "Confirm"
  },
  "ui.phrase": {
    "title": "Type the confirmation phrase",
    "description": "Type the confirmation phrase"
  },
  "ui.independent": {
    "title": "Maker and checker must be different",
    "description": "Maker and checker must be different"
  },
  "ui.unknown": {
    "title": "Unknown",
    "description": "Unknown"
  },
  "ui.yes": {
    "title": "Yes",
    "description": "Yes"
  },
  "ui.no": {
    "title": "No",
    "description": "No"
  },
  "ui.session": {
    "title": "Session expired; sign in again",
    "description": "Session expired; sign in again"
  },
  "ui.retry": {
    "title": "Data unavailable; try again",
    "description": "Data unavailable; try again"
  },
  "ui.noMetrics": {
    "title": "No verified live metrics",
    "description": "No verified live metrics"
  },
  "ui.review": {
    "title": "Review request",
    "description": "Review request"
  },
  "ui.unverified": {
    "title": "Not yet verified",
    "description": "Not yet verified"
  },
  "ui.record": {
    "title": "Record",
    "description": "Record"
  },
  "ui.status": {
    "title": "Status",
    "description": "Status"
  },
  "ui.date": {
    "title": "Date",
    "description": "Date"
  },
  "ui.role": {
    "title": "Role",
    "description": "Role"
  },
  "ui.start": {
    "title": "Start",
    "description": "Start"
  },
  "ui.end": {
    "title": "End",
    "description": "End"
  },
  "ui.count": {
    "title": "Count",
    "description": "Count"
  },
  "ui.filled": {
    "title": "Filled",
    "description": "Filled"
  },
  "ui.gaps": {
    "title": "Gaps",
    "description": "Gaps"
  },
  "ui.verified": {
    "title": "Verified",
    "description": "Verified"
  },
  "ui.active": {
    "title": "Active",
    "description": "Active"
  },
  "ui.taxable": {
    "title": "Taxable amount",
    "description": "Taxable amount"
  },
  "ui.tax": {
    "title": "Tax",
    "description": "Tax"
  },
  "ui.amount": {
    "title": "Amount",
    "description": "Amount"
  },
  "ui.assignment": {
    "title": "Assignment",
    "description": "Assignment"
  },
  "ui.checklist": {
    "title": "Checklist",
    "description": "Checklist"
  },
  "ui.reason": {
    "title": "Reason",
    "description": "Reason"
  },
  "ui.window": {
    "title": "Window",
    "description": "Window"
  },
  "ui.city": {
    "title": "City",
    "description": "City"
  },
  "ui.available": {
    "title": "Available",
    "description": "Available"
  },
  "ui.offers": {
    "title": "Offers",
    "description": "Offers"
  },
  "ui.reminders": {
    "title": "Reminders",
    "description": "Reminders"
  },
  "ui.payouts": {
    "title": "Payouts",
    "description": "Payouts"
  },
  "ui.safety": {
    "title": "Safety",
    "description": "Safety"
  },
  "ui.value": {
    "title": "Value",
    "description": "Value"
  },
  "ui.version": {
    "title": "Version",
    "description": "Version"
  },
  "ui.band": {
    "title": "Band",
    "description": "Band"
  },
  "ui.signIn": {
    "title": "Sign in",
    "description": "Sign in"
  },
  "ui.preview": {
    "title": "Page preview",
    "description": "Page preview"
  },
  "ui.next": {
    "title": "Next page",
    "description": "Next page"
  },
  "ui.download": {"title": "Download CSV", "description": "Download CSV"},  "ui.localReview": {"title": "Local review only. Approval records the decision; it does not execute settlement or change the underlying legacy record.", "description": "Local review only. Approval records the decision; it does not execute settlement or change the underlying legacy record."},  "ui.createDraft": {"title": "Save draft", "description": "Save draft"},  "ui.submitDraft": {"title": "Submit booking", "description": "Submit booking"},  "ui.createTemplate": {"title": "Save template", "description": "Save template"},  "ui.templateUse": {"title": "Use template", "description": "Use template"},  "ui.maskedRoster": {"title": "Masked CSV: alias, role code, priority (one row per line). No names or phone numbers.", "description": "Masked CSV: alias, role code, priority (one row per line). No names or phone numbers."},  "ui.fromValue": {"title": "Current", "description": "Current"},  "ui.toValue": {"title": "Proposed", "description": "Proposed"},
  "ui.sosNotice": {"title": "Internal SOS signal only. Do not rely on this page for emergency dispatch or rescue. Seek immediate onsite help and local emergency services when needed.", "description": "Internal SOS signal only. Do not rely on this page for emergency dispatch or rescue. Seek immediate onsite help and local emergency services when needed."},  "ui.safetyGuide": {"title": "Read before acknowledging: use a trolley or ask for help with heavy loads; wash hands and follow venue food hygiene rules; keep exits clear and follow the venue evacuation plan. This is an acknowledgment, not a professional certificate.", "description": "Read before acknowledging: use a trolley or ask for help with heavy loads; wash hands and follow venue food hygiene rules; keep exits clear and follow the venue evacuation plan. This is an acknowledgment, not a professional certificate."},  "ui.appealNotice": {"title": "The appeal dates below are recorded milestones. A decision deadline is not configured; unknown is not zero.", "description": "The appeal dates below are recorded milestones. A decision deadline is not configured; unknown is not zero."},
  "ui.durationMinutes": {"title": "Duration (minutes)", "description": "Duration (minutes)"},  "ui.startHour": {"title": "Start hour (IST, 0–23)", "description": "Start hour (IST, 0–23)"},  "ui.templateRef": {"title": "Template reference", "description": "Template reference"},  "ui.headcount": {"title": "Headcount", "description": "Headcount"},  "ui.poRef": {"title": "Masked purchase order", "description": "Masked purchase order"},  "ui.costCentre": {"title": "Cost centre", "description": "Cost centre"},  "ui.maskedTax": {"title": "Masked GST reference (GST-ABCD)", "description": "Masked GST reference (GST-ABCD)"},  "ui.maskedBank": {"title": "Masked bank reference (****ABCD)", "description": "Masked bank reference (****ABCD)"},  "ui.shaDigest": {"title": "Evidence SHA-256 digest", "description": "Evidence SHA-256 digest"},  "ui.orgLabel": {"title": "Organisation label", "description": "Organisation label"},  "ui.amountPaise": {"title": "Amount (paise, digits only)", "description": "Amount (paise, digits only)"},  "ui.coarseZone": {"title": "Coarse zone", "description": "Coarse zone"},  "ui.instruction": {"title": "Instructions", "description": "Instructions"},  "ui.priority": {"title": "Priority", "description": "Priority"},  "ui.targetPct": {"title": "Target (%)", "description": "Target (%)"},  "ui.externalRef": {"title": "Masked external reference", "description": "Masked external reference"},  "ui.editDraft": {"title": "Edit draft", "description": "Edit draft"}
,
  "ui.channel": {"title": "Channel", "description": "Channel"},
  "ui.templateCode": {"title": "Template code", "description": "Template code"},
  "ui.templateText": {"title": "Template text (no contact details)", "description": "Template text (no contact details)"},
  "ui.clientLabel": {"title": "API client label", "description": "API client label"},
  "ui.clientScope": {"title": "Client scope", "description": "Client scope"},
  "ui.clientState": {"title": "Client state / rotate", "description": "Client state / rotate"},
  "ui.activeBookingCap": {"title": "Active booking limit", "description": "Active booking limit"},
  "ui.headcountCap": {"title": "Shift headcount limit", "description": "Shift headcount limit"},
  "ui.maintenanceState": {"title": "Maintenance state", "description": "Maintenance state"},
  "ui.inviteTarget": {"title": "Invitee account reference", "description": "Invitee account reference"},
  "ui.inviteScope": {"title": "Property or agency reference", "description": "Property or agency reference"},
  "ui.inviteAction": {"title": "Invitation action", "description": "Invitation action"},
  "ui.ruleState": {"title": "IP policy state", "description": "IP policy state"},
  "ui.networkCidr": {"title": "Allowed network (CIDR)", "description": "Allowed network (CIDR)"},
  "ui.memberRef": {"title": "Member account reference", "description": "Member account reference"},
  "ui.memberState": {"title": "Membership state", "description": "Membership state"},
  "ui.approvalHeadcount": {"title": "Approval headcount limit", "description": "Approval headcount limit"},
  "ui.exportAllowed": {"title": "Allow settlement export", "description": "Allow settlement export"},
  "ui.retentionDays": {"title": "Retention days", "description": "Retention days"},
  "ui.inviteCode": {"title": "Private invitation code", "description": "Private invitation code"},
  "ui.trackerRef": {"title": "DBT tracker reference", "description": "DBT tracker reference"},
  "ui.propertyRef": {"title": "Property reference", "description": "Property reference"},
  "ui.invoiceRef": {"title": "Invoice reference", "description": "Invoice reference"},
  "ui.dispatch": {"title": "Request provider dispatch", "description": "Request provider dispatch"},
  "ui.requestRelease": {"title": "Request release", "description": "Request release"}
,
 "ui.trackerRefs": {"title": "DBT tracker references (comma-separated, 1–6)", "description": "DBT tracker references (comma-separated, 1–6)"}
,
 "ui.clientSecret": {"title": "Client secret (43-character random base64url; never returned)", "description": "Client secret (43-character random base64url; never returned)"}
} as const satisfies WaveCDictionary;
