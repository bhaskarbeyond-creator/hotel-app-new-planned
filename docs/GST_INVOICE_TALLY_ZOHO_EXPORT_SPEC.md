> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. External sign-offs and CA sign-off remain `PENDING_PROVISION`.

# AtithiOps V4 — GST Invoice, Rule 46, TDS/TCS, Tally & Zoho Books Export Spec

```json
{
  "$schemaVersion": "1.0.0",
  "documentId": "v4_pack_gst_invoice_tally_zoho_export_spec",
  "generatedAt": "2027-01-01T22:08:30-08:00",
  "auditMode": "READ_ONLY_AUDIT",
  "appCodeModified": false,
  "caSignOff": "PENDING_PROVISION",
  "auditCaveat": {
    "status": "STALE_BASE_REF_AND_NO_LOCAL_GIT",
    "targetRefRequested": "origin/main@5e29188",
    "localGitPresent": false,
    "summary": "STALE ORIGIN/MAIN 5e29188 CAVEAT: The workspace (/app/applet) has no .git directory, so origin/main commit 5e29188 could not be fetched, checked out, or diffed. All findings below reflect the live read-only workspace snapshot at audit time, which includes mounted Wave E/J/L/Q routes in server/index.ts alongside unmounted isolated slices in db/migration-slices/035_v4_09a_finance_gst_tally.sql and server/financeControlsApi.ts (including unresolved PACK-B-035-CLOSING defects because app code was strictly NOT modified).",
    "unmountedIsolatedModules": [
      "db/migration-slices/035_v4_09a_finance_gst_tally.sql",
      "server/financeControlsApi.ts",
      "src/components/AdminFinanceControlsPanel.tsx",
      "src/components/BuyerInvoiceControlsPanel.tsx",
      "src/components/AgencySettlementControlsPanel.tsx"
    ],
    "mountedModulesAudited": [
      "db/migrations/004_v14_29_product_v1.sql",
      "db/migrations/009_v14_55_wave_e.sql",
      "db/migrations/011_v14_57_wave_g_hardening.sql",
      "server/index.ts",
      "server/invoicePdf.ts",
      "server/waveEApi.ts",
      "server/waveJApi.ts",
      "server/waveLApi.ts",
      "server/waveQApi.ts",
      "src/domain/commercial.ts",
      "src/ui/GstSplitDonut.tsx",
      "Staffing-V12.2.1-Final/reference/v122/21-COMPLIANCE-REGISTER/compliance.csv"
    ]
  },
  "signOffGates": {
    "gstClassificationAndRates": "PENDING_PROVISION",
    "placeOfSupplyAndEventStaffingSec12": "PENDING_PROVISION",
    "rule46AndEinvoiceIrnThreshold": "PENDING_PROVISION",
    "incomeTaxTdsAndAct2025Section393": "PENDING_PROVISION",
    "gstSec52EcoTcsApplicability": "PENDING_PROVISION",
    "tallyPrimeXmlAndZohoBooksSandbox": "PENDING_PROVISION"
  },
  "hsnSacSpec": {
    "caSignOff": "PENDING_PROVISION",
    "monetaryUnit": "INTEGER_PAISE_INTERNAL_INR_DECIMAL_AT_EXPORT",
    "allowedGstRateSlabsBps": [
      0,
      500,
      1200,
      1800,
      2800
    ],
    "defaultPlatformServiceSlabBps": 1800,
    "sacAllowlist": [
      {
        "sacCode": "998513",
        "description": "Contract staffing services",
        "applicableSupply": "B2B hotel banquet / F&B contract staffing fee or agency staffing invoice",
        "gstRateBps": 1800,
        "cgstBps": 900,
        "sgstBps": 900,
        "igstBps": 1800,
        "cessBps": 0,
        "caSignOff": "PENDING_PROVISION"
      },
      {
        "sacCode": "998514",
        "description": "Temporary staffing services",
        "applicableSupply": "Short-term / per-shift temporary hospitality worker placement fee",
        "gstRateBps": 1800,
        "cgstBps": 900,
        "sgstBps": 900,
        "igstBps": 1800,
        "cessBps": 0,
        "caSignOff": "PENDING_PROVISION"
      },
      {
        "sacCode": "998519",
        "description": "Other employment and labour supply services n.e.c.",
        "applicableSupply": "Fallback staffing/manpower support line items",
        "gstRateBps": 1800,
        "cgstBps": 900,
        "sgstBps": 900,
        "igstBps": 1800,
        "cessBps": 0,
        "caSignOff": "PENDING_PROVISION"
      },
      {
        "sacCode": "998596",
        "description": "Events, exhibitions, conventions and trade shows organization and assistance services",
        "applicableSupply": "Banquet / event coordination add-on fees",
        "gstRateBps": 1800,
        "cgstBps": 900,
        "sgstBps": 900,
        "igstBps": 1800,
        "cessBps": 0,
        "caSignOff": "PENDING_PROVISION"
      },
      {
        "sacCode": "998315",
        "description": "Hosting and information technology (IT) infrastructure provisioning services",
        "applicableSupply": "SaaS platform subscription / Admin Automation & GST/Tally add-on bundle (explicitly excludes 998434 per src/domain/commercial.ts:187)",
        "gstRateBps": 1800,
        "cgstBps": 900,
        "sgstBps": 900,
        "igstBps": 1800,
        "cessBps": 0,
        "caSignOff": "PENDING_PROVISION"
      }
    ],
    "hsnPolicy": {
      "goodsSupported": false,
      "rule": "Platform is strictly services-only. If physical goods (uniforms, badges, POS kits) are ever billed, require 4-digit HSN (AATO <= Rs. 5 Cr B2B) or 6-digit HSN (AATO > Rs. 5 Cr) and CGST Rule 46(g) HSN/SAC summary table.",
      "caSignOff": "PENDING_PROVISION"
    },
    "exemptSupplyPolicy": {
      "allowedOnlyWithReason": true,
      "mutualExclusivity": "gstRateBps === 0 requires non-empty exemptReason when caApproved === true; gstRateBps > 0 forbids exemptReason (enforced in server/invoicePdf.ts:289-302)."
    },
    "codebaseAudit": {
      "observed": [
        "db/migrations/009_v14_55_wave_e.sql:32 enforces sac_code ~ '^[0-9]{6}$' on gst_invoices (single header column, no allowlist).",
        "db/migrations/011_v14_57_wave_g_hardening.sql:10-22 adds nullable gst_rate_bps CHECK (0, 500, 1200, 1800, 2800).",
        "server/waveEApi.ts:43,167-187 accepts any 6-digit numeric SAC and defaults omitted gstRateBps to 1800 bps.",
        "server/invoicePdf.ts:22,346-372 enforces 6-digit SAC per line item only when caApproved=true (otherwise 'PENDING_CA'); POST /api/invoices/draft-pdf in server/index.ts:1279-1295 rejects caApproved=true."
      ],
      "gaps": [
        "No DB CHECK or API catalog binding SAC codes to the CA-vetted 998513/998514/998519/998596/998315 allowlist.",
        "gst_invoices stores only a single header sac_code and gst_rate_bps; multi-line heterogeneous SAC/HSN rates are unsupported at DB level.",
        "gst_adjustment_notes has no sac_code or gst_rate_bps column and relies on joining parent gst_invoices."
      ]
    }
  },
  "placeOfSupplyAndTaxSplitSpec": {
    "caSignOff": "PENDING_PROVISION",
    "gstinFormatRegex": "^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$",
    "stateCodeRegex": "^(0[1-9]|[12][0-9]|3[0-8]|97)$",
    "indianGstStateCodes": {
      "10": "Bihar",
      "11": "Sikkim",
      "12": "Arunachal Pradesh",
      "13": "Nagaland",
      "14": "Manipur",
      "15": "Mizoram",
      "16": "Tripura",
      "17": "Meghalaya",
      "18": "Assam",
      "19": "West Bengal",
      "20": "Jharkhand",
      "21": "Odisha",
      "22": "Chhattisgarh",
      "23": "Madhya Pradesh",
      "24": "Gujarat",
      "26": "Dadra and Nagar Haveli and Daman and Diu (UT - UTGST)",
      "27": "Maharashtra",
      "29": "Karnataka",
      "30": "Goa",
      "31": "Lakshadweep (UT - UTGST)",
      "32": "Kerala",
      "33": "Tamil Nadu",
      "34": "Puducherry",
      "35": "Andaman and Nicobar Islands (UT - UTGST)",
      "36": "Telangana",
      "37": "Andhra Pradesh",
      "38": "Ladakh (UT - UTGST)",
      "97": "Other Territory",
      "01": "Jammu and Kashmir",
      "02": "Himachal Pradesh",
      "03": "Punjab",
      "04": "Chandigarh (UT - UTGST)",
      "05": "Uttarakhand",
      "06": "Haryana",
      "07": "Delhi",
      "08": "Rajasthan",
      "09": "Uttar Pradesh"
    },
    "utgstStateCodes": [
      "04",
      "26",
      "31",
      "35",
      "38"
    ],
    "placeOfSupplyRules": [
      {
        "scenario": "B2B_REGISTERED_GENERAL_SERVICES",
        "statutoryBasis": "IGST Act Sec 12(2)(a)",
        "posStateCodeRule": "recipientGstin.slice(0, 2)",
        "taxTypeRule": "supplierStateCode === posStateCode ? 'CGST+SGST_OR_UTGST' : 'IGST'",
        "caSignOff": "PENDING_PROVISION"
      },
      {
        "scenario": "B2C_UNREGISTERED_WITH_ADDRESS",
        "statutoryBasis": "IGST Act Sec 12(2)(b)(i)",
        "posStateCodeRule": "recipientAddressStateCode (when verified on record)",
        "taxTypeRule": "supplierStateCode === posStateCode ? 'CGST+SGST_OR_UTGST' : 'IGST'",
        "caSignOff": "PENDING_PROVISION"
      },
      {
        "scenario": "B2C_UNREGISTERED_NO_ADDRESS",
        "statutoryBasis": "IGST Act Sec 12(2)(b)(ii)",
        "posStateCodeRule": "supplierStateCode (supplierGstin.slice(0, 2))",
        "taxTypeRule": "CGST+SGST_OR_UTGST (intra-state by definition)",
        "caSignOff": "PENDING_PROVISION"
      },
      {
        "scenario": "EVENT_BANQUET_VENUE_SERVICES",
        "statutoryBasis": "IGST Act Sec 12(7) (CA must confirm whether SAC 998513/998514 staffing falls under Sec 12(2) or Sec 12(7) when tied to a banquet event)",
        "posStateCodeRule": "B2B: recipientGstin.slice(0, 2); B2C: eventVenuePropertyStateCode",
        "taxTypeRule": "supplierStateCode === posStateCode ? 'CGST+SGST_OR_UTGST' : 'IGST'",
        "caSignOff": "PENDING_PROVISION"
      }
    ],
    "exactPaiseTaxMath": {
      "totalGstPaise": "BigInt: (taxablePaise * BigInt(gstRateBps) + 5000n) / 10000n  [half-up]",
      "interStateSplit": {
        "condition": "supplierStateCode !== placeOfSupplyStateCode",
        "cgstPaise": "0n",
        "sgstOrUtgstPaise": "0n",
        "igstPaise": "gstPaise"
      },
      "intraStateSplit": {
        "condition": "supplierStateCode === placeOfSupplyStateCode",
        "cgstPaise": "gstPaise / 2n",
        "sgstOrUtgstPaise": "gstPaise - cgstPaise  [odd paisa assigned to SGST/UTGST]",
        "igstPaise": "0n"
      },
      "invariants": [
        "cgstPaise + sgstOrUtgstPaise + igstPaise === gstPaise",
        "taxablePaise + gstPaise === totalPaise",
        "reverseChargeApplicable === 'N' (unless notified RCM category confirmed by CA)"
      ]
    },
    "codebaseAudit": {
      "observed": [
        "server/invoicePdf.ts:383-397 computes BigInt half-up taxBig and splits CGST/SGST (floor / remainder) or IGST based solely on caller-provided boolean isInterState.",
        "src/ui/GstSplitDonut.tsx:31-45,147 renders 50/50 CGST/SGST with UI disclaimer: 'authoritative server CGST/SGST breakdown pending'.",
        "db/migrations/009_v14_55_wave_e.sql:22-43 stores only taxable_paise, gst_paise, total_paise on gst_invoices."
      ],
      "gaps": [
        "CRITICAL: Neither gst_invoices nor gst_adjustment_notes persists cgst_paise, sgst_paise, igst_paise, supplier_gstin, supplier_state_code, recipient_gstin, place_of_supply_state_code, supply_type (B2B/B2C), or reverse_charge.",
        "CRITICAL: users and bookings tables (004_v14_29_product_v1.sql) store no GSTIN, legal address, or state_code, so server-side PoS derivation cannot execute from DB entities.",
        "CRITICAL: server/waveQApi.ts:1297-1299 hardcodes gst_paise='0' for every CN/DN in accounting export instead of splitting taxable + GST reversal.",
        "CRITICAL: server/financeControlsApi.ts:521 emits a single 'Output GST' ledger in Tally XML rather than Output CGST / Output SGST / Output IGST."
      ]
    }
  },
  "rule46SequentialNumberingSpec": {
    "caSignOff": "PENDING_PROVISION",
    "statutoryBasis": "CGST Rules 2017, Rule 46(b) (Tax Invoice) & Rule 53(1A)(b) (Revised Invoice / Credit Note / Debit Note)",
    "constraints": {
      "maxLength": 16,
      "allowedCharsetRegex": "^[A-Za-z0-9/-]{1,16}$",
      "financialYearCycle": "Indian FY (01 April to 31 March IST, formatted YY-YY e.g. '26-27')",
      "uniquenessScopeRequired": "(tenant_id, supplier_gstin, fy_code, doc_kind, serial_number)",
      "monotonicallySequential": true,
      "noGapsInCommittedSequence": "Counter increment must occur inside the same SERIALIZABLE/locked DB transaction as immutable document INSERT so rolled-back requests do not burn serial numbers."
    },
    "targetCanonicalFormats": {
      "singleGstinTenant": {
        "pattern": "AO{FY4}{DOC_KIND}{SEQ6_OR_7}",
        "regex": "^AO[0-9]{4}(INV|CN|DN)[0-9]{6,7}$",
        "exampleInvoice": "AO2627INV000001 (15 chars)",
        "exampleCreditNote": "AO2627CN000001 (14 chars)",
        "exampleDebitNote": "AO2627DN000001 (14 chars)",
        "maxSeqCapacity": 9999999
      },
      "multiGstinTenantRecommended": {
        "pattern": "A{STATE2}{FY4}{DOC_KIND}{SEQ5_OR_6}",
        "regex": "^A[0-9]{2}[0-9]{4}(INV|CN|DN)[0-9]{5,6}$",
        "exampleInvoice": "A362627INV00001 (15 chars; 36=Telangana)",
        "note": "Required if one tenant operates multiple state GSTINs so each GSTIN has an independent Rule 46 series <= 16 chars."
      }
    },
    "mandatoryRule46And53Fields": {
      "requiredForCaApprovedInvoice": [
        "supplierLegalName",
        "supplierAddress",
        "supplierGstin",
        "invoiceNumber (<= 16 chars)",
        "issueDate (IST YYYY-MM-DD inside open FY)",
        "recipientName",
        "recipientAddress (if unregistered and value >= Rs. 50,000 or inter-state)",
        "recipientGstin (if registered B2B)",
        "placeOfSupplyStateCode + stateName",
        "hsnOrSacCode",
        "lineItemDescription + quantity + uqc + unitPricePaise + taxableValuePaise",
        "taxRateBps + cgstPaise + sgstPaise + igstPaise",
        "reverseChargeFlag ('N' | 'Y')",
        "authorizedSignatoryOrDigitalSignature"
      ],
      "requiredForCreditDebitNoteRule53": [
        "noteNumber (<= 16 chars)",
        "noteIssueDate",
        "originalInvoiceNumber",
        "originalInvoiceDate",
        "taxableDeltaPaise + cgstDeltaPaise + sgstDeltaPaise + igstDeltaPaise (currently MISSING in gst_adjustment_notes)"
      ],
      "eInvoiceIrnFields": {
        "status": "PENDING_PROVISION",
        "fields": [
          "irn (64-char SHA-256)",
          "ackNo",
          "ackDate",
          "signedQrCode"
        ],
        "triggerNote": "Mandatory for B2B/CN/DN once supplier aggregate turnover exceeds CBIC e-Invoicing threshold (currently Rs. 5 Cr). Currently gst_irp_status is NOT_CONFIGURED and live IRP submission returns 503/501."
      }
    },
    "codebaseAudit": {
      "observed": [
        "db/migrations/009_v14_55_wave_e.sql:13-19 defines gst_serial_counters (tenant_id, fy_code, doc_kind) and enforces char_length(1..16) + UNIQUE(tenant_id, invoice_number / note_number).",
        "server/waveEApi.ts:85-113,572-588 implements atomic IST FY derivation and formatRule46Serial -> 'AO2627INV000001' (<= 16 chars, max seq 9,999,999)."
      ],
      "gaps": [
        "CRITICAL FORMAT COLLISION: server/financeControlsApi.ts:1866 formats CN/DN as `${adjKind}${fy4}-${seq5}` ('CN2627-00001') while server/waveEApi.ts:108 formats CN/DN as `AO${fy4}${docKind}${seq6}` ('AO2627CN000001') using the SAME gst_serial_counters row, causing mixed serial prefixes in one sequence.",
        "CRITICAL TIMEZONE/FY BUG: server/financeControlsApi.ts:1871 inserts CURRENT_DATE (DB server timezone) for gst_adjustment_notes instead of IST date validated against open FY.",
        "MISSING GSTIN DIMENSION: gst_serial_counters primary key is (tenant_id, fy_code, doc_kind) without supplier_gstin, violating GSTIN-scoped numbering if a tenant spans multiple states.",
        "MISSING CONCURRENT/UNIFIED CN/DN LOCK IN CHECK: financeControlsApi.ts CN/DN serial issuance happens outside unified_approval_decisions order (approval side-effect executes before decision insert)."
      ]
    }
  },
  "tdsTcsSpec": {
    "caSignOff": "PENDING_PROVISION",
    "workerZeroFeeInvariant": {
      "workerFeePaise": 0,
      "settlementChannel": "DIRECT_BANK_DBT",
      "rule": "Workers NEVER pay software fees (0 paise forever) and are NEVER treated as commercial vendors for platform-fee deductions; direct wage DBT is distinct from B2B agency/buyer TDS."
    },
    "incomeTaxTds": {
      "statutorySections": [
        {
          "section": "194C",
          "description": "Payments to contractors / manpower supply agencies",
          "ratesBps": {
            "individualOrHuf": 100,
            "companyFirmOrOther": 200
          },
          "statutoryThresholdsInr": {
            "singlePayment": 30000,
            "annualAggregate": 100000
          },
          "caSignOff": "PENDING_PROVISION"
        },
        {
          "section": "194J",
          "description": "Fees for professional or technical services",
          "ratesBps": {
            "technicalServicesOrCallCentre": 200,
            "professionalServices": 1000
          },
          "statutoryThresholdsInr": {
            "annualAggregatePreApr2025": 30000,
            "annualAggregatePostFinanceAct2025": 50000
          },
          "caSignOff": "PENDING_PROVISION"
        },
        {
          "section": "194H",
          "description": "Commission or brokerage",
          "ratesBps": {
            "standardPostOct2024": 200
          },
          "statutoryThresholdsInr": {
            "annualAggregatePreApr2025": 15000,
            "annualAggregatePostFinanceAct2025": 20000
          },
          "caSignOff": "PENDING_PROVISION"
        },
        {
          "section": "194O / ITA2025_SEC_393",
          "description": "Payment by E-Commerce Operator (ECO) to e-commerce participant",
          "ratesBps": {
            "standardPostOct2024": 10
          },
          "exemptionRule": "Exempt for resident Individual/HUF participant with verified PAN/Aadhaar if gross amount in FY <= Rs. 5,00,000 (50,000,000 paise); Section 194-O transitions to Sec 393 under Income-tax Act, 2025 per src/domain/commercial.ts:191 pending CA confirmation.",
          "caSignOff": "PENDING_PROVISION"
        }
      ],
      "higherRateSec206AA": "20% (2000 bps) or 5% (500 bps for 194-O) if deductee PAN is missing/invalid — NOT yet modeled in 035_.",
      "gstExclusionRule": "Per CBDT Circular No. 23/2017, TDS must be deducted on taxable value EXCLUDING GST component when GST is shown separately on invoice (requires explicit verification in financeControlsApi).",
      "exactTdsMath": "Use exact NUMERIC/BigInt intermediate multiplication before division: (gross_paise::NUMERIC * tds_rate_bps::NUMERIC) / 10000::NUMERIC; disallow BIGINT overflow prior to division and confirm floor vs half-up rounding with CA.",
      "codebaseAudit": {
        "observed": [
          "db/migration-slices/035_v4_09a_finance_gst_tally.sql:567-679 defines finance_tds_entries with sections ('194C','194J','194O','194H'), tds_rate_bps 0..3000, masked tax ref, worker_fee_paise=0, and challan_status.",
          "src/domain/commercial.ts:191,209-212 computes 0.1% Sec 194-O / Sec 393 TDS with Rs. 5L individual/HUF exemption flag."
        ],
        "criticalUnfixedDefectsInWorkspace": [
          "035_v4_09a_finance_gst_tally.sql lacks uq_finance_tds_entries_proposal, uq_finance_decision_mfa, and guard_finance_tds_posting() BEFORE INSERT trigger.",
          "server/financeControlsApi.ts:1924-2037 inserts finance_tds_entries BEFORE inserting unified_approval_decisions (non-atomic order vs decision-first invariant).",
          "035_ lines 93, 221, 605, 656 compute (amount_paise * tds_rate_bps) / 10000 in BIGINT without intermediate NUMERIC cast (overflow risk on large paise values).",
          "035_ tax_ref_masked CHECK does not reject 12-digit Aadhaar-shaped strings.",
          "No deductee PAN/TAN verification status, FY threshold accumulator (to trigger 194C/194O exemptions), Form 26Q quarter reconciliation, BSR code, or Challan CIN fields exist."
        ]
      }
    },
    "gstEcoTcs": {
      "statutoryBasis": "CGST Act Sec 52 / GSTR-8 (effective Jul 10, 2024 rate reduction via Notification 15/2024-CT)",
      "applicability": "ONLY applicable if platform acts as an E-Commerce Operator (ECO) collecting consideration on behalf of third-party suppliers (CA must confirm Principal vs ECO model before enabling).",
      "rateBps": {
        "totalEcoTcsBps": 50,
        "intraStateCgstTcsBps": 25,
        "intraStateSgstTcsBps": 25,
        "interStateIgstTcsBps": 50
      },
      "taxableBase": "Net value of taxable supplies (gross taxable supplies minus taxable supplies returned/credit notes, excluding GST).",
      "caSignOff": "PENDING_PROVISION",
      "codebaseAudit": {
        "observed": [
          "src/domain/commercial.ts:190,205-207 computes ecoTcs05Paise = Math.round(taxable * 5 / 1000) when isEcoMarketplaceMode=true.",
          "server/waveJApi.ts:34-35 explicitly returns disclaimer: 'TDS/TCS statutory rates pending signed CA confirmation'."
        ],
        "gaps": [
          "ZERO DB tables, ZERO API endpoints, and ZERO GSTR-8 / Tally / Zoho export fields exist for CGST Sec 52 TCS anywhere in db/ or server/."
        ]
      }
    }
  },
  "tallyPrimeMappingSpec": {
    "caSignOff": "PENDING_PROVISION",
    "targetCompatibility": "TallyPrime 4.x / 5.x (GSTR-1 / GSTR-3B / TDS 26Q compliant)",
    "amountRepresentationRule": "ALL Tally CSV and XML monetary amounts MUST be formatted in INR with 2 decimals (e.g. '11800.00'), NEVER raw paise integers.",
    "tallyXmlSpec": {
      "envelopeRoot": "<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>...</IMPORTDATA></BODY></ENVELOPE>",
      "companyVariableRule": "<SVCURRENTCOMPANY> must contain exact registered Tally Company legal name (NOT watermark/period text).",
      "voucherMappings": [
        {
          "sourceDocKind": "INV",
          "tallyVchType": "Sales",
          "voucherAttributes": {
            "VCHTYPE": "Sales",
            "ACTION": "Create",
            "OBJVIEW": "Invoice Voucher View"
          },
          "headerFields": {
            "DATE": "YYYYMMDD (issueDate without hyphens)",
            "VOUCHERNUMBER": "gst_invoices.invoice_number (Rule 46 serial <= 16 chars)",
            "VOUCHERTYPENAME": "Sales",
            "PARTYLEDGERNAME": "Legal party ledger name (or mapped ORG-<id> if masked export)",
            "PARTYGSTIN": "recipientGstin (omit or blank if Unregistered/Consumer)",
            "GSTREGISTRATIONTYPE": "Regular | Composition | Unregistered/Consumer",
            "STATENAME": "Place of supply state name",
            "PLACEOFSUPPLY": "Place of supply state name",
            "CMPGSTIN": "supplierGstin",
            "ISINVOICE": "Yes",
            "PERSISTEDVIEW": "Invoice Voucher View",
            "NARRATION": "SAC <code> | PoS <state> | Worker Fee Rs.0.00 | <draft/signoff status>"
          },
          "ledgerEntries": [
            {
              "role": "PARTY_DEBIT",
              "LEDGERNAME": "<PARTYLEDGERNAME>",
              "ISDEEMEDPOSITIVE": "Yes",
              "ISPARTYLEDGER": "Yes",
              "AMOUNT": "-<totalInr>"
            },
            {
              "role": "TAXABLE_REVENUE_CREDIT",
              "LEDGERNAME": "Hospitality Staffing Services (SAC <code>)",
              "ISDEEMEDPOSITIVE": "No",
              "AMOUNT": "+<taxableInr>",
              "nestedGstDetails": [
                "HSNDETAILS.LIST (HSNCODE=sacCode)",
                "GSTRATEDAILS.LIST (IGST/CGST/SGST rates)"
              ]
            },
            {
              "role": "OUTPUT_CGST_CREDIT",
              "condition": "cgstPaise > 0",
              "LEDGERNAME": "Output CGST",
              "ISDEEMEDPOSITIVE": "No",
              "AMOUNT": "+<cgstInr>"
            },
            {
              "role": "OUTPUT_SGST_CREDIT",
              "condition": "sgstPaise > 0",
              "LEDGERNAME": "Output SGST",
              "ISDEEMEDPOSITIVE": "No",
              "AMOUNT": "+<sgstInr>"
            },
            {
              "role": "OUTPUT_IGST_CREDIT",
              "condition": "igstPaise > 0",
              "LEDGERNAME": "Output IGST",
              "ISDEEMEDPOSITIVE": "No",
              "AMOUNT": "+<igstInr>"
            }
          ]
        },
        {
          "sourceDocKind": "CN",
          "tallyVchType": "Credit Note",
          "headerFields": {
            "DATE": "YYYYMMDD",
            "VOUCHERNUMBER": "gst_adjustment_notes.note_number",
            "REFERENCE": "originalInvoiceNumber",
            "REFERENCEDATE": "originalInvoiceDate (YYYYMMDD)",
            "ISINVOICE": "Yes"
          },
          "ledgerEntries": [
            {
              "role": "PARTY_CREDIT",
              "ISDEEMEDPOSITIVE": "No",
              "AMOUNT": "+<totalNoteInr>"
            },
            {
              "role": "REVENUE_REVERSAL_DEBIT",
              "ISDEEMEDPOSITIVE": "Yes",
              "AMOUNT": "-<taxableNoteInr>"
            },
            {
              "role": "OUTPUT_TAX_REVERSAL_DEBIT",
              "ISDEEMEDPOSITIVE": "Yes",
              "AMOUNT": "-<cgst/sgst/igstNoteInr per split ledger>"
            }
          ]
        },
        {
          "sourceDocKind": "DN",
          "tallyVchType": "Debit Note",
          "headerFields": {
            "DATE": "YYYYMMDD",
            "VOUCHERNUMBER": "gst_adjustment_notes.note_number",
            "REFERENCE": "originalInvoiceNumber",
            "REFERENCEDATE": "originalInvoiceDate (YYYYMMDD)"
          },
          "ledgerEntries": [
            {
              "role": "PARTY_DEBIT",
              "ISDEEMEDPOSITIVE": "Yes",
              "AMOUNT": "-<totalNoteInr>"
            },
            {
              "role": "REVENUE_ADDITION_CREDIT",
              "ISDEEMEDPOSITIVE": "No",
              "AMOUNT": "+<taxableNoteInr>"
            },
            {
              "role": "OUTPUT_TAX_ADDITION_CREDIT",
              "ISDEEMEDPOSITIVE": "No",
              "AMOUNT": "+<cgst/sgst/igstNoteInr per split ledger>"
            }
          ]
        },
        {
          "sourceDocKind": "TDS_ENTRY",
          "tallyVchType": "Journal",
          "ledgerEntries": [
            {
              "role": "DEDUCTEE_DEBIT",
              "ISDEEMEDPOSITIVE": "Yes",
              "AMOUNT": "-<grossInr>"
            },
            {
              "role": "TDS_PAYABLE_CREDIT",
              "LEDGERNAME": "TDS Payable - Sec <sectionCode>",
              "ISDEEMEDPOSITIVE": "No",
              "AMOUNT": "+<tdsInr>"
            },
            {
              "role": "DEDUCTEE_NET_PAYABLE_CREDIT",
              "ISDEEMEDPOSITIVE": "No",
              "AMOUNT": "+<netAfterTdsInr>"
            }
          ]
        }
      ]
    },
    "tallyCsvSpec": {
      "formulaInjectionProtection": "Papa.unparse(..., { escapeFormulae: true, newline: '\\n' })",
      "recommendedColumns": [
        {
          "column": "FY",
          "source": "gst_invoices.fy_code",
          "format": "NN-NN"
        },
        {
          "column": "PeriodMonth",
          "source": "to_char(issue_date, 'YYYY-MM')",
          "format": "YYYY-MM"
        },
        {
          "column": "VoucherType",
          "source": "doc_kind",
          "values": [
            "Sales",
            "Credit Note",
            "Debit Note"
          ]
        },
        {
          "column": "VoucherNumber",
          "source": "invoice_number | note_number",
          "format": "Rule 46 <= 16 chars"
        },
        {
          "column": "VoucherDate",
          "source": "issue_date",
          "format": "DD-MM-YYYY or YYYY-MM-DD (consistent locale)"
        },
        {
          "column": "ReferenceInvoiceNumber",
          "source": "parent invoice_number (for CN/DN)",
          "nullable": true
        },
        {
          "column": "SupplierGSTIN",
          "source": "supplierGstin (MISSING IN DB)",
          "nullable": false
        },
        {
          "column": "PartyLedgerName",
          "source": "recipientLegalName / ORG ref",
          "nullable": false
        },
        {
          "column": "PartyGSTIN",
          "source": "recipientGstin (MISSING IN DB)",
          "nullable": true
        },
        {
          "column": "GSTRegistrationType",
          "source": "derived from PartyGSTIN",
          "values": [
            "Regular",
            "Composition",
            "Unregistered/Consumer"
          ]
        },
        {
          "column": "PlaceOfSupplyCode",
          "source": "2-digit GST state code (MISSING IN DB)",
          "format": "01..38,97"
        },
        {
          "column": "SACCode",
          "source": "sac_code",
          "format": "6 digits"
        },
        {
          "column": "GSTRatePct",
          "source": "gst_rate_bps / 100",
          "format": "18.00"
        },
        {
          "column": "TaxableINR",
          "source": "taxable_paise / 100",
          "format": "0.00"
        },
        {
          "column": "CGSTINR",
          "source": "cgst_paise / 100 (MISSING IN DB)",
          "format": "0.00"
        },
        {
          "column": "SGSTINR",
          "source": "sgst_paise / 100 (MISSING IN DB)",
          "format": "0.00"
        },
        {
          "column": "IGSTINR",
          "source": "igst_paise / 100 (MISSING IN DB)",
          "format": "0.00"
        },
        {
          "column": "TotalINR",
          "source": "total_paise / 100",
          "format": "0.00"
        },
        {
          "column": "ReverseCharge",
          "source": "'N' | 'Y'",
          "default": "N"
        },
        {
          "column": "WorkerFeeINR",
          "source": "constant '0.00'",
          "invariant": "0.00"
        },
        {
          "column": "IRN",
          "source": "e-Invoice IRN (PENDING_PROVISION)",
          "nullable": true
        },
        {
          "column": "ApprovalStatus",
          "source": "draft/signoff watermark",
          "format": "DRAFT_PENDING_CA | INTERNAL_CHECKER_SIGNOFF_PENDING_CA"
        }
      ]
    },
    "codebaseAudit": {
      "observed": [
        "server/financeControlsApi.ts:485-542,2602-2740 generates TALLY_CSV, TALLY_XML, TDS_CSV, and GST_DRAFT_PDF.",
        "server/waveQApi.ts:1238-1353 serves JSON-only GET /api/v1/day-one/accounting-export/invoices."
      ],
      "gaps": [
        "BUG in financeControlsApi.ts:2666-2674: monthly exports filter ONLY by gi.fy_code (ignoring periodMonth) and silently cap at LIMIT 100 without returning truncated: true.",
        "BUG in financeControlsApi.ts:2723-2735: TALLY_CSV outputs raw paise columns (TaxablePaise/GstPaise/TotalPaise) instead of INR decimals, omits VoucherType, CN/DN rows, CGST/SGST/IGST split, GSTINs, and PoS.",
        "BUG in financeControlsApi.ts:507-541: TALLY_XML omits <ISDEEMEDPOSITIVE>, <ISINVOICE>, <PARTYGSTIN>, <PLACEOFSUPPLY>, <HSNDETAILS.LIST>, lumps CGST/SGST/IGST into 'Output GST', puts watermark into SVCURRENTCOMPANY, and omits CN/DN vouchers.",
        "BUG in financeControlsApi.ts:1981-2008 & 2742-2775: EXPORT_SIGNOFF inserts synthetic 0-row artifact on decision and fails to bind export_snapshot_sha256 to exported bytes."
      ]
    }
  },
  "zohoBooksMappingSpec": {
    "caSignOff": "PENDING_PROVISION",
    "codebaseImplementationStatus": "NOT_IMPLEMENTED (zero Zoho Books CSV, XML, or REST API integration exists in server/ or src/)",
    "importFormatNote": "Zoho Books India imports CSV/XLS bulk files and accepts REST JSON/XML via /api/v3/invoices, /api/v3/creditnotes, /api/v3/bills (OAuth 2.0).",
    "zohoBooksInvoicesCsvSpec": {
      "dateFormat": "yyyy-MM-dd",
      "amountFormat": "INR decimal (e.g. '10000.00', NOT paise)",
      "placeOfSupplyFormat": "2-letter Zoho India state code (e.g. 'TS' Telangana, 'AP' Andhra Pradesh, 'KA' Karnataka, 'MH' Maharashtra, 'DL' Delhi, 'TN' Tamil Nadu)",
      "columns": [
        {
          "zohoColumn": "Invoice Date",
          "sourceField": "issue_date",
          "format": "YYYY-MM-DD",
          "required": true
        },
        {
          "zohoColumn": "Invoice Number",
          "sourceField": "invoice_number",
          "format": "Rule 46 serial <= 16 chars",
          "required": true
        },
        {
          "zohoColumn": "Invoice Status",
          "sourceField": "status",
          "values": [
            "Draft",
            "Sent"
          ],
          "note": "Force 'Draft' until CA sign-off provisioned"
        },
        {
          "zohoColumn": "Customer Name",
          "sourceField": "buyerLegalName",
          "required": true
        },
        {
          "zohoColumn": "GST Treatment",
          "sourceField": "derived",
          "values": [
            "business_gst",
            "business_none",
            "consumer"
          ],
          "required": true
        },
        {
          "zohoColumn": "GST Identification Number (GSTIN)",
          "sourceField": "recipientGstin",
          "requiredWhen": "GST Treatment === 'business_gst'"
        },
        {
          "zohoColumn": "Place Of Supply",
          "sourceField": "placeOfSupplyAlpha2",
          "required": true
        },
        {
          "zohoColumn": "Supply Type",
          "sourceField": "derived",
          "values": [
            "Taxable",
            "Exempt"
          ]
        },
        {
          "zohoColumn": "Currency Code",
          "constant": "INR",
          "required": true
        },
        {
          "zohoColumn": "Exchange Rate",
          "constant": "1.00",
          "required": true
        },
        {
          "zohoColumn": "Item Name",
          "sourceField": "lineItemTitle / roleCode",
          "required": true
        },
        {
          "zohoColumn": "Item Description",
          "sourceField": "lineItemDescription",
          "required": false
        },
        {
          "zohoColumn": "HSN/SAC",
          "sourceField": "sac_code",
          "format": "6-digit SAC (e.g. 998513)",
          "required": true
        },
        {
          "zohoColumn": "Item Type",
          "constant": "Service",
          "required": true
        },
        {
          "zohoColumn": "Quantity",
          "sourceField": "quantity",
          "format": "integer >= 1",
          "required": true
        },
        {
          "zohoColumn": "Usage unit",
          "constant": "Shift",
          "required": false
        },
        {
          "zohoColumn": "Item Price",
          "sourceField": "unitPricePaise / 100",
          "format": "0.00",
          "required": true
        },
        {
          "zohoColumn": "Is Inclusive Tax",
          "constant": "false",
          "required": true
        },
        {
          "zohoColumn": "Item Tax",
          "sourceField": "isInterState ? 'IGST18' : 'GST18'",
          "required": true
        },
        {
          "zohoColumn": "Item Tax %",
          "sourceField": "gstRateBps / 100",
          "format": "18",
          "required": true
        },
        {
          "zohoColumn": "Item Tax Type",
          "sourceField": "isInterState ? 'ItemAmount' : 'Tax Group'",
          "required": true
        },
        {
          "zohoColumn": "Tax1 Name",
          "sourceField": "isInterState ? 'IGST18' : 'CGST9'",
          "optional": true
        },
        {
          "zohoColumn": "Tax1 Amount",
          "sourceField": "(isInterState ? igstPaise : cgstPaise) / 100",
          "format": "0.00"
        },
        {
          "zohoColumn": "Tax2 Name",
          "sourceField": "isInterState ? '' : 'SGST9'",
          "optional": true
        },
        {
          "zohoColumn": "Tax2 Amount",
          "sourceField": "isInterState ? '0.00' : (sgstPaise / 100)",
          "format": "0.00"
        },
        {
          "zohoColumn": "TDS Name",
          "sourceField": "matched tds section if buyer deducts",
          "optional": true
        },
        {
          "zohoColumn": "TDS Percentage",
          "sourceField": "tdsRateBps / 100",
          "optional": true
        },
        {
          "zohoColumn": "TDS Amount",
          "sourceField": "tdsPaise / 100",
          "optional": true
        },
        {
          "zohoColumn": "Notes",
          "constant": "Worker Fee Rs. 0.00 | Direct Bank DBT",
          "required": false
        }
      ]
    },
    "zohoBooksCreditNotesCsvSpec": {
      "columns": [
        {
          "zohoColumn": "Credit Note Date",
          "sourceField": "gst_adjustment_notes.issue_date",
          "format": "YYYY-MM-DD",
          "required": true
        },
        {
          "zohoColumn": "Credit Note Number",
          "sourceField": "gst_adjustment_notes.note_number",
          "format": "Rule 46 serial <= 16 chars",
          "required": true
        },
        {
          "zohoColumn": "Reference Invoice Number",
          "sourceField": "parent gst_invoices.invoice_number",
          "required": true
        },
        {
          "zohoColumn": "Credit Note Status",
          "constant": "Draft"
        },
        {
          "zohoColumn": "Customer Name",
          "sourceField": "buyerLegalName",
          "required": true
        },
        {
          "zohoColumn": "GST Treatment",
          "sourceField": "business_gst | business_none | consumer"
        },
        {
          "zohoColumn": "GST Identification Number (GSTIN)",
          "sourceField": "recipientGstin"
        },
        {
          "zohoColumn": "Place Of Supply",
          "sourceField": "placeOfSupplyAlpha2",
          "required": true
        },
        {
          "zohoColumn": "HSN/SAC",
          "sourceField": "parent sac_code",
          "required": true
        },
        {
          "zohoColumn": "Quantity",
          "constant": "1"
        },
        {
          "zohoColumn": "Item Price",
          "sourceField": "noteTaxablePaise / 100 (MISSING SEPARATE TAXABLE/GST SPLIT IN DB)",
          "format": "0.00"
        },
        {
          "zohoColumn": "Item Tax",
          "sourceField": "isInterState ? 'IGST18' : 'GST18'"
        },
        {
          "zohoColumn": "Item Tax %",
          "sourceField": "parent gstRateBps / 100"
        },
        {
          "zohoColumn": "Reason",
          "sourceField": "gst_adjustment_notes.reason"
        }
      ]
    },
    "zohoBooksVendorBillsAndTdsCsvSpec": {
      "purpose": "Export agency bills & Sec 194C/194J/194O TDS postings from finance_tds_entries",
      "columns": [
        {
          "zohoColumn": "Bill Date",
          "sourceField": "finance_tds_entries.created_at (IST date)",
          "format": "YYYY-MM-DD"
        },
        {
          "zohoColumn": "Bill Number",
          "sourceField": "proposal_id / voucher ref"
        },
        {
          "zohoColumn": "Vendor Name",
          "sourceField": "agencyLegalName / SubjectRef"
        },
        {
          "zohoColumn": "Vendor GSTIN",
          "sourceField": "agencyGstin (MISSING IN DB)"
        },
        {
          "zohoColumn": "Source of Supply",
          "sourceField": "agencyStateAlpha2 (MISSING IN DB)"
        },
        {
          "zohoColumn": "Destination of Supply",
          "sourceField": "supplierStateAlpha2 (MISSING IN DB)"
        },
        {
          "zohoColumn": "Account",
          "constant": "Subcontractor / Staffing Expense"
        },
        {
          "zohoColumn": "Amount",
          "sourceField": "gross_paise / 100",
          "format": "0.00"
        },
        {
          "zohoColumn": "TDS Tax Name",
          "sourceField": "'TDS ' + section_code + ' (' + (tds_rate_bps/100) + '%)'"
        },
        {
          "zohoColumn": "TDS Percentage",
          "sourceField": "tds_rate_bps / 100",
          "format": "0.00"
        },
        {
          "zohoColumn": "TDS Amount",
          "sourceField": "tds_paise / 100",
          "format": "0.00"
        },
        {
          "zohoColumn": "Challan Status",
          "sourceField": "challan_status"
        }
      ]
    },
    "zohoBooksXmlAndApiNote": {
      "supportedTransport": "Zoho Books India natively prefers CSV/XLS import or REST JSON (`POST /books/v3/invoices?organization_id=...`) with `JSONString` payload (XML string transport is deprecated/legacy in Zoho Books API v3). If XML wrapper is generated for middleware bridge, map identical field names under `<Invoice>` / `<CreditNote>` / `<Bill>` elements.",
      "caSignOff": "PENDING_PROVISION"
    }
  }
}
```
