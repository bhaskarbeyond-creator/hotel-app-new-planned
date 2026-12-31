/**
 * AtithiOps V4 — PACK-W146: GM25 Pilot Runbook & Competitor SWOT Brief Contract Tests
 *
 * 18 deterministic documentation hygiene & operational completeness tests verifying:
 *   - docs/GM25_PILOT_RUNBOOK.md covers all 7 GM pilot SOPs
 *   - docs/GM25_SWOT_PITCH_BRIEF.md covers Awign, Taskmo, Apna, Urban Company B2B & 3 pillars
 *   - Pan-India scope (no single-city lock)
 *   - Honest PENDING PROVIDER CONFIRMATION settlement posture (no premature production VERIFIED)
 *   - Zero fabricated metrics / customer counts / revenue / SLA numbers
 *   - Zero plaintext secrets/passwords/tokens and zero raw Aadhaar, PAN, or mobile PII
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = process.cwd();
const RUNBOOK_PATH = path.join(REPO_ROOT, 'docs', 'GM25_PILOT_RUNBOOK.md');
const PITCH_PATH = path.join(REPO_ROOT, 'docs', 'GM25_SWOT_PITCH_BRIEF.md');

const RUNBOOK_MD = fs.readFileSync(RUNBOOK_PATH, 'utf8');
const PITCH_MD = fs.readFileSync(PITCH_PATH, 'utf8');

test('[PACK-W146-01] Both runbook and SWOT pitch brief exist and are substantive', () => {
  assert.ok(RUNBOOK_MD.length > 2500, 'Expected substantive GM25_PILOT_RUNBOOK.md');
  assert.ok(PITCH_MD.length > 2500, 'Expected substantive GM25_SWOT_PITCH_BRIEF.md');
});

test('[PACK-W146-02] Runbook Section 1 covers pre-event statutory EPFO/ESIC TRRN gate with masked identifiers only', () => {
  assert.match(RUNBOOK_MD, /##\s*1\.\s*Pre-Event Statutory Compliance Gate/i);
  assert.match(RUNBOOK_MD, /\bEPFO\b/i);
  assert.match(RUNBOOK_MD, /\bESIC\b/i);
  assert.match(RUNBOOK_MD, /\bTRRN\b/);
  assert.match(RUNBOOK_MD, /masked identifiers only/i);
});

test('[PACK-W146-03] Runbook Section 2 covers 50-worker / 5-no-show CAS standby replacement drill', () => {
  assert.match(RUNBOOK_MD, /##\s*2\.\s*50-Worker \/ 5-No-Show Standby Replacement Drill/i);
  assert.match(RUNBOOK_MD, /\bCAS\b/);
  assert.match(RUNBOOK_MD, /workerConsentRecorded/);
  assert.match(RUNBOOK_MD, /VERSION_MISMATCH/);
  assert.match(RUNBOOK_MD, /worker_fee_paise\s*=\s*0/);
});

test('[PACK-W146-04] Runbook Section 3 covers >15-min basement offline recovery while preserving strict 15-min QR expiry', () => {
  assert.match(RUNBOOK_MD, /##\s*3\.\s*>15-Minute Basement Offline Outage Supervised Recovery SOP/i);
  assert.match(RUNBOOK_MD, /15[- ]minute/i);
  assert.match(RUNBOOK_MD, /NEVER\*\*?\s+bypass, extend, or weaken QR expiry/i);
  assert.match(RUNBOOK_MD, /Maker != Checker/i);
  assert.match(RUNBOOK_MD, /server clock skew|server-enforced skew bounds/i);
});

test('[PACK-W146-05] Runbook Section 4 covers digital muster 5-state dual-control close and headcount conservation', () => {
  assert.match(RUNBOOK_MD, /##\s*4\.\s*Digital Muster Dual-Control Close/i);
  assert.match(RUNBOOK_MD, /DRAFT\s*->\s*SUBMITTED\s*->\s*EXCEPTION_REVIEW\s*->\s*APPROVED\s*->\s*LOCKED/);
  assert.match(RUNBOOK_MD, /Headcount Conservation/i);
  assert.match(RUNBOOK_MD, /gm25_event_ledger_chain/);
});

test('[PACK-W146-06] Runbook Section 5 covers BigInt GST (CGST+SGST & IGST), TDS, ₹0 worker fee, and direct-DBT', () => {
  assert.match(RUNBOOK_MD, /##\s*5\.\s*BigInt Paise GST\/TDS/i);
  assert.match(RUNBOOK_MD, /\bBigInt\b/);
  assert.match(RUNBOOK_MD, /\bCGST\b[\s\S]*\bSGST\b/);
  assert.match(RUNBOOK_MD, /\bIGST\b/);
  assert.match(RUNBOOK_MD, /\bTDS\b/);
  assert.match(RUNBOOK_MD, /₹0/);
  assert.match(RUNBOOK_MD, /direct-DBT/i);
});

test('[PACK-W146-07] Runbook Section 6 covers webhook replay & failure triage (HMAC, 503, 409)', () => {
  assert.match(RUNBOOK_MD, /##\s*6\.\s*Webhook Replay & Failure Triage/i);
  assert.match(RUNBOOK_MD, /\bHMAC\b/);
  assert.match(RUNBOOK_MD, /\b503\b/);
  assert.match(RUNBOOK_MD, /\b409\b/);
  assert.match(RUNBOOK_MD, /utr_reference/i);
  assert.match(RUNBOOK_MD, /idempotency_key/i);
});

test('[PACK-W146-08] Runbook Section 7 covers zero-data-loss rollback & incident escalation steps', () => {
  assert.match(RUNBOOK_MD, /##\s*7\.\s*Zero-Data-Loss Rollback & Incident Escalation/i);
  assert.match(RUNBOOK_MD, /Zero-Data-Loss/i);
  assert.match(RUNBOOK_MD, /escalation/i);
  assert.match(RUNBOOK_MD, /Append-Only/i);
});

test('[PACK-W146-09] SWOT pitch brief explicitly covers Awign, Taskmo, Apna, and Urban Company B2B', () => {
  assert.match(PITCH_MD, /\bAwign\b/);
  assert.match(PITCH_MD, /\bTaskmo\b/);
  assert.match(PITCH_MD, /\bApna\b/);
  assert.match(PITCH_MD, /\bUrban Company B2B\b/);
  assert.match(PITCH_MD, /\bStrengths\b/);
  assert.match(PITCH_MD, /\bWeaknesses\b/);
  assert.match(PITCH_MD, /\bOpportunities\b/);
  assert.match(PITCH_MD, /\bThreats\b/);
});

test('[PACK-W146-10] SWOT pitch brief focuses on fulfillment reliability, statutory evidence, and direct-DBT settlement', () => {
  assert.match(PITCH_MD, /Fulfillment Reliability/i);
  assert.match(PITCH_MD, /Statutory Evidence/i);
  assert.match(PITCH_MD, /Direct-DBT Settlement/i);
  assert.match(PITCH_MD, /₹0/);
});

test('[PACK-W146-11] Both documents enforce honest PENDING PROVIDER CONFIRMATION label with zero premature VERIFIED claims', () => {
  assert.match(RUNBOOK_MD, /\bPENDING PROVIDER CONFIRMATION\b/);
  assert.match(PITCH_MD, /\bPENDING PROVIDER CONFIRMATION\b/);

  for (const [label, content] of [
    ['GM25_PILOT_RUNBOOK.md', RUNBOOK_MD],
    ['GM25_SWOT_PITCH_BRIEF.md', PITCH_MD],
  ] as const) {
    assert.equal(
      /\b(?:PRODUCTION\s+VERIFIED|LIVE\s+SETTLED|BANKS?\s+VERIFIED|100%\s+VERIFIED)\b/i.test(content),
      false,
      `${label} must never make premature live-verified settlement claims`
    );
  }
});

test('[PACK-W146-12] Pan-India scope enforced in both docs (zero single-city lock)', () => {
  for (const [label, content] of [
    ['GM25_PILOT_RUNBOOK.md', RUNBOOK_MD],
    ['GM25_SWOT_PITCH_BRIEF.md', PITCH_MD],
  ] as const) {
    assert.match(content, /Pan-India/i, `${label} must adopt explicit Pan-India scope`);
    assert.equal(
      /\b(?:Vizag-only|Hyderabad-only|Mumbai-only|Bengaluru-only|single-city\s+only)\b/i.test(content),
      false,
      `${label} must not contain a single-city lock`
    );
  }
});

test('[PACK-W146-13] SWOT pitch brief contains zero fabricated customer counts, revenue numbers, or SLA guarantees', () => {
  assert.equal(
    /\b(?:\d+\+?\s+(?:hotels|clients|customers|workers\s+onboarded)|₹\s*\d+\s*(?:Cr|Crore|Lakh|Mn)\b|\b99\.\d+%\s*SLA\b)/i.test(
      PITCH_MD
    ),
    false,
    'Pitch brief must contain zero fabricated metrics, customer counts, revenue numbers, or SLAs'
  );
  assert.match(PITCH_MD, /No Fabricated Projections/i);
});

test('[PACK-W146-14] Zero plaintext secrets, passwords, API keys, or bearer tokens in either document', () => {
  const secretPatterns = [
    /\bAIza[0-9A-Za-z_-]{15,}/,
    /\bsk-[0-9A-Za-z]{15,}/,
    /\bghp_[0-9A-Za-z]{15,}/,
    /\bwhsec_[0-9A-Za-z]{10,}/,
    /\brzp_(?:live|test)_[0-9A-Za-z]{10,}/,
    /\bpassword\s*[:=]\s*['"][^'"]+['"]/i,
    /\bBearer\s+[A-Za-z0-9._-]{16,}/,
  ];
  for (const [label, content] of [
    ['GM25_PILOT_RUNBOOK.md', RUNBOOK_MD],
    ['GM25_SWOT_PITCH_BRIEF.md', PITCH_MD],
  ] as const) {
    for (const pat of secretPatterns) {
      assert.equal(pat.test(content), false, `Potential secret literal ${pat} detected in ${label}`);
    }
  }
});

test('[PACK-W146-15] Zero raw 12-digit Aadhaar/UAN numbers in either document', () => {
  const raw12Digit = /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}\b|\b\d{12}\b/;
  assert.equal(raw12Digit.test(RUNBOOK_MD), false, 'Raw 12-digit Aadhaar/UAN example forbidden in runbook');
  assert.equal(raw12Digit.test(PITCH_MD), false, 'Raw 12-digit Aadhaar/UAN example forbidden in pitch brief');
});

test('[PACK-W146-16] Zero raw PAN numbers or raw Indian mobile numbers in either document', () => {
  const rawPan = /\b[A-Z]{5}\d{4}[A-Z]\b/;
  const rawMobile = /(?:\+91[-\s]?)?[6-9]\d{9}\b/;
  for (const [label, content] of [
    ['GM25_PILOT_RUNBOOK.md', RUNBOOK_MD],
    ['GM25_SWOT_PITCH_BRIEF.md', PITCH_MD],
  ] as const) {
    assert.equal(rawPan.test(content), false, `Raw PAN pattern detected in ${label}`);
    assert.equal(rawMobile.test(content), false, `Raw mobile pattern detected in ${label}`);
  }
});

test('[PACK-W146-17] Zero raw unmasked email addresses in either document', () => {
  const unmaskedEmail = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
  for (const [label, content] of [
    ['GM25_PILOT_RUNBOOK.md', RUNBOOK_MD],
    ['GM25_SWOT_PITCH_BRIEF.md', PITCH_MD],
  ] as const) {
    const matches = content.match(unmaskedEmail) ?? [];
    for (const email of matches) {
      assert.ok(email.includes('***'), `Unmasked email "${email}" detected in ${label}`);
    }
  }
});

test('[PACK-W146-18] Static hygiene: zero CSS classes or JS runtime tokens in documentation or test scope', () => {
  assert.equal(/\bdark:|bg-white|className\b/.test(RUNBOOK_MD + PITCH_MD), false);
});
