> **V12.2.1 Final** · Historical study only. Earlier approvals, instructions and prices are superseded. [Current decision](58-Decision.md)

# Products, roles and operating rules

Build one responsive web application with distinct entry points and installable shortcuts. P0 below means the future shared marketplace C only. B implements the much smaller list in 07. No multi-site, supplier self-service, worker matching or public signup in B. P1 follows demonstrated repeat use. P2 needs separate investment. No store submission, background GPS, custom payroll or AI in P0.

## Screen inventory and acceptance

|Product and route|P0 user journey|Failure or empty state|
|---|---|---|
|Public site /|Choose worker or employer, see coverage, languages, fees, support and privacy. Request invite.|Outside zone offers a voluntary waitlist with deletion contact. No false availability.|
|App 1 worker /work|Join through expiring invite, verify contact, set language, travel zone, skills and availability. See listed eligibility and expiry.|Pending review names missing evidence and appeal path. No mandatory notifications.|
|Worker offers /work/offers|Read date, site area, pay, net deductions, minimum, breaks, travel, standby and cancellation terms. Accept or decline with no penalty. Show exact directions after assignment.|Taken, expired or changed terms offer refresh. No optimistic confirmation on a timeout.|
|Worker receipt /work/history|View confirmed shifts, personal attendance code, time evidence, approved amount, status, payment reference and correction ticket.|Missing checkout offers manual witness request. No automatic zero pay.|
|App 2 employer /hotel|Owner creates site and invites supervisor. Booker clones event, enters crew counts and terms, approves total exposure, selects sources and publishes.|Duplicate date/site warning. Missing payer, unsafe travel or uncovered time blocks publication.|
|Live board /hotel/events/id|Show requested, offered, confirmed, present, late, remaining, shortfall owner and next action per role. Rebook selected consenting workers.|Stale time badge, manual refresh, support phone and printable minimal attendance sheet.|
|Supervisor /gate|Assigned site only. Validate short random one-use worker code, compare name, record arrival and departure, propose breaks and receipt for finance approval.|No smartphone uses witness entry and second-person review. Never publish full worker directory.|
|Agency /partner|Named supplier sees only its invitations and assigned people. Nominate consenting screened candidates, see acknowledgements and own attendance.|Nomination cannot bind worker. Separate invited operator handles small agencies without accounts with recorded permission.|
|Operations /ops|Triage open slots by deadline, call lists, assign coordinator, review skills, handle conflicts and freeze affected accounts.|Queue overload stops new requests. Show escalation deadlines and named backup.|
|Finance /finance|View scoped approved hours, employer-paid service charges, payer confirmations, disputed items and exports.|Unmatched payments remain pending. No bulk mark-paid action.|
|Admin /admin|Invite organizations, enable sites and feature flags, inspect access log. No standing roster access.|Suspension blocks new bookings, preserves worker receipt and dispute access.|

**Example layout** · On a 360 px screen show site, date, shift and freshness first. A second row shows 10 needed, 9 confirmed, 0 arrived. Each unfilled seat names owner and deadline with a call button. Keep one large primary action at the bottom. A colour must always have a text label. Support keyboard focus, screen readers, 44 px touch targets, 200% zoom and translated dates. Test English, Telugu and Hindi with paid native reviewers for pay and safety screens. If a translation is missing, require assisted explanation before agreement. Target WCAG 2.2 AA. Show server time and stale status. Never cache private pages offline.

## Rules shared by all screens

1. One event has one property, currency and local time zone. One shift has one role and interval. Split roles into separate shifts. Ten positions create ten immutable seat IDs. Rates are integer paise. Store UTC plus original zone. Overnight requires explicit end date. Initial C limit 10 seats/event, seven days ahead, at least 24 hours' notice, approved operating hours only. Replacements within the same event can occur later under operator review.
2. For C only, select eligible hotel favourites first for ten minutes, then approved agency nominees for ten, then local opt-ins. Earlier offers expire at wave end. Duty lead may accelerate with recorded reason and notice. No double offer to one person for the same shift. Offers target a role, acceptance takes a free seat. Stop when full. Unfilled seats after 30 minutes enter duty queue. While replacements are urgent use direct individual confirmation with a short expiry and human follow-up.
3. Require adult eligibility, verified role valid through end, active consent, property approval, travel and rest buffers, declared availability and no overlap across any supplier. Unknown means manual review before eligibility. Rank by prior site approval, then travel band, then fewest recent offers, then rotating tie break. Reserve one in five invitations for qualified newcomers when available. Show reasons, review distribution weekly and never use protected traits. No public ratings or automatic bans.
4. Published terms are immutable. Material changes require a new version and explicit agreement. P0 cancel and reissue with linked records, honoring existing commitments. Cancellations keep prior evidence and calculate obligations separately. After arrival use early finish rules. Do not erase attendance.
5. Workers see their own records across organizations. Employer owner manages membership and pricing. Booker lacks finance export. Supervisor sees assigned shift only. Finance cannot edit attendance. Supplier cannot see rival prices. Named on-duty operators have approved shift-scoped access for the duty window. Extra support access is time-limited per incident and logged. A separate reviewer approves manual corrections. Record both organization and site for every role. Deny everything else.
6. Duty escalation starts at risk detection. Primary acknowledges within five minutes during covered hours, backup at five, founder at ten. Inform hotel of uncovered gaps immediately. Freeze new intake during outages. Urgent safety incidents bypass the normal queue. Display local emergency contact, stop work, protect the worker and restrict case details to trained staff.

## Beyond the pilot

|Release|Module|Minimum workflow and exit test|
|---|---|---|
|P1|Permanent vacancies|Employer posts duties, location, salary range and terms. Worker opts in, applies, interviews, receives offer, accepts or declines. Confirm start with both parties before fee. Withdrawal revokes profile access. Refund policy and dispute route appear before purchase.|
|P1|Fixed-term contracts|Record employer of record, signed dates, guaranteed terms, rate changes and renewal notice. Expand weekly occurrence into separately checked seats. Preview conflicts before saving. Termination preserves earned amounts.|
|P1|Repeat and conversion|Invite prior crew without exposing old records. Worker chooses paid trial, recurring work or direct hire. Prevent duplicate placement fees with unique hire reference.|
|P1|Agency subscriptions|Per-site plan, included volume, proration and expiry. Disabling plan prevents new premium actions while preserving receipts. Compare counts with exported ledger.|
|P2|Hospital support|Separate onboarding, training evidence, supervisor clearance and expiry rules. Limit to approved nonclinical areas. No patient data. Hotel badge alone always fails.|
|P2|Forecast and integrations|Import aggregate event counts from CSV before hotel software integration. Compare four-week median forecast to last-week baseline on held-out weeks. Show uncertainty. Never auto-book.|
|Excluded|Clinical, international, biometrics, wallet, native apps|Separate legal, security, budget and product review. No automatic activation by a configuration toggle.|

## Safe acceptance on any phone

Before acceptance provide verified property name and entrance, nearest safe transit stop, realistic commute range, latest return option, shift hazards, accessible facilities, transport payer and emergency contact. Keep restricted directions until confirmed. Ask worker to confirm they can travel safely or request assistance. If conditions or location change, offer a prominent **Leave unsafe work** action and a separate confidential phone number routed outside the reported supervisor's team. Stop exposure immediately. Preserve time, paid travel and cancellation claims for independent assessment. No penalty, automatic negative rating or compulsory replacement search. Assign another lead when the original is implicated.

For an adult without a smartphone, an approved desk officer verifies identity privately against reviewed records, gives a printed local-language terms sheet, reads it aloud as needed and records explicit choice, version, observed time, worker signature or witnessed mark and an independent witness code. Use an assisted-action record with worker identity and staff actor, separate from worker login. Never ask staff to impersonate workers. An in-person dual check replaces the digital code for gate actions. Provide a sealed numbered receipt and correction contact privately, with pickup after renewed verification. No shared-device history or household contact disclosure. If identity or choice is unclear do not assign.

## Operational limits across stages

Before accepting any order verify the full safety and cost checklist. No same-day new events. For every candidate compute last feasible departure = reporting time − verified journey duration − arrival buffer. If there is no response by the earlier of this deadline or agreed escalation cutoff, warn the hotel and trigger its existing supplier contingency. Seek explicit release before replacing, unless documented absence permits release. Once timely arrival is impossible, label the gap at risk or late. Record actual arrival. Do not dispatch someone on an unsafe journey. Material changes require renewed consent.

In A and B the authorized supplier alone arranges any backups. In C use separate paid standby reservations. All stages show start and end, travel, guaranteed amount, cancellation entitlement, activation terms and payer. Confirm privately before blocking time. Declining an unagreed extension has no penalty. A standby worker never called in receives the agreed amount and personal receipt. A replacement who works receives both the standby guarantee and worked pay under the pilot's proposed terms. Confirm funding with the payer first.
