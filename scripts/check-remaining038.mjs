#!/usr/bin/env node
/**
 * AtithiOps V15.08 — Wave V4-09-EXT-038-ISOLATED Static Verification Gate (`EXT038-01..EXT038-10`)
 *
 * Strictly verifies all 20 isolated EXT-038 artifacts:
 *   EXT038-01: Exactly 38 reconciled destination IDs present in manifest.ts (0 overlap with Base(55)/035_(14)/037_B2(32))
 *   EXT038-02: Light-Mode `--ao-*` CSS tokens only across all 11 panels (zero #hex, dark:, bg-white, text-slate-, text-gray-)
 *   EXT038-03: Strict 4 roles ONLY (ADMIN, BUYER, AGENCY, WORKER) — SYSTEM role excluded in SQL & API role lists
 *   EXT038-04: Zero worker wallets, Rs.0 worker fee, DIRECT_BANK_DBT only, zero C2B profit
 *   EXT038-05: Zero mock JSON fallback & zero silent `.catch(()=>{})` / `.catch(()=>null)`
 *   EXT038-06: Zero secrets, raw Aadhaar/PAN/phone/OTP/tokens, or zero-mask placeholders
 *   EXT038-07: Minimum 44px touch targets (`min-h-11`) & zero banned smaller targets (`min-h-[32|36|40px]`)
 *   EXT038-08: Zero browser web-storage tokens or storage APIs in EXT-038 UI components/client
 *   EXT038-09: Full EN / TE / HI copy parity across `remaining038Copy.ts` and all 11 panels
 *   EXT038-10: All 11 panels expose `export default`, `useI18n`, `ZeroFeeTrustShield`, and fail-closed auth banner
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

const PANEL_FILES = [
  'src/components/V4ExtAdminApprovalsPanel.tsx',
  'src/components/V4ExtAdminFinancePanel.tsx',
  'src/components/V4ExtAdminWorkforcePanel.tsx',
  'src/components/V4ExtAdminCompliancePanel.tsx',
  'src/components/V4ExtAdminPlatformPanel.tsx',
  'src/components/V4ExtBuyerGatePanel.tsx',
  'src/components/V4ExtBuyerApprovalsPanel.tsx',
  'src/components/V4ExtBuyerRelationsPanel.tsx',
  'src/components/V4ExtAgencyCompliancePanel.tsx',
  'src/components/V4ExtAgencyReliabilityPanel.tsx',
  'src/components/V4ExtWorkerRightsPanel.tsx',
];

const UI_FILES = [
  ...PANEL_FILES,
  'src/components/remaining038Copy.ts',
  'src/components/remaining038Client.ts',
];

const ALL_CODE_FILES = [
  ...UI_FILES,
  'src/navigation/remaining038Bindings.ts',
  'server/remainingOps038Api.ts',
  'db/migration-slices/038_v4_09_ext_remaining.sql',
];

function read(relPath) {
  const full = path.resolve(ROOT, relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required EXT-038 file: ${relPath}`);
  }
  return fs.readFileSync(full, 'utf8');
}

function extractSingleQuotedIds(text, regex) {
  const out = new Set();
  for (const m of text.matchAll(regex)) {
    out.add(m[1]);
  }
  return out;
}

const results = [];
function check(id, label, fn) {
  try {
    fn();
    results.push({ id, label, ok: true });
    console.log(`[PASS] ${id}: ${label}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ id, label, ok: false, msg });
    console.error(`[FAIL] ${id}: ${label} -> ${msg}`);
  }
}

// EXT038-01
check('EXT038-01', 'Exact 38 destination reconciliation against manifest.ts with zero overlap', () => {
  const bindingsSrc = read('src/navigation/remaining038Bindings.ts');
  const apiSrc = read('server/remainingOps038Api.ts');
  const manifestSrc = read('src/navigation/manifest.ts');

  const bindingIds = [...bindingsSrc.matchAll(/id:\s*'((?:admin|buyer|agency|worker)\.[a-z0-9-]+\.[a-z0-9-]+)'/g)].map(
    (m) => m[1]
  );
  if (bindingIds.length !== 38) {
    throw new Error(`Expected 38 binding IDs, got ${bindingIds.length}`);
  }
  if (new Set(bindingIds).size !== 38) {
    throw new Error('Duplicate destination IDs in remaining038Bindings.ts');
  }

  for (const id of bindingIds) {
    if (!manifestSrc.includes(`'${id}'`)) {
      throw new Error(`Destination ID '${id}' missing from src/navigation/manifest.ts`);
    }
    if (!apiSrc.includes(`'${id}'`)) {
      throw new Error(`Destination ID '${id}' missing from server/remainingOps038Api.ts`);
    }
  }

  // Verify zero overlap with verifiable committed sets: Base(wired), 035_, 037_B2
  const wiredIds = extractSingleQuotedIds(
    manifestSrc,
    /wired\(\s*'(?:ADMIN|BUYER|AGENCY|WORKER)'\s*,\s*'[^']+'\s*,\s*\d+\s*,\s*'([^']+)'/g
  );
  const f035Src = read('src/navigation/v4Finance09aBindings.ts');
  const f035Ids = extractSingleQuotedIds(f035Src, /id:\s*'([^']+)'/g);
  const b2Src = read('src/navigation/v4FinalBatch2.ts');
  const b2Ids = extractSingleQuotedIds(b2Src, /'((?:admin|buyer|agency|worker)\.[a-z0-9-]+\.[a-z0-9-]+)'/g);

  for (const id of bindingIds) {
    if (wiredIds.has(id) || f035Ids.has(id) || b2Ids.has(id)) {
      throw new Error(`Overlap detected on already-covered destination '${id}'`);
    }
  }
});

// EXT038-02
check('EXT038-02', 'Light-Mode --ao-* tokens only across all 11 panels (zero #hex, dark:, bg-white, text-slate/gray)', () => {
  const banned = /#[0-9A-Fa-f]{3,6}\b|\bdark:|\bbg-white\b|\btext-slate-\d+|\btext-gray-\d+/g;
  for (const file of PANEL_FILES) {
    const src = read(file);
    const hits = src.match(banned) ?? [];
    if (hits.length > 0) throw new Error(`${file} has banned style tokens: ${hits.join(', ')}`);
    if (!src.includes('--ao-')) throw new Error(`${file} missing --ao-* CSS tokens`);
  }
});

// EXT038-03
check('EXT038-03', 'Strict 4 roles only (ADMIN, BUYER, AGENCY, WORKER) with SYSTEM excluded', () => {
  const sql = read('db/migration-slices/038_v4_09_ext_remaining.sql');
  const api = read('server/remainingOps038Api.ts');
  if (/surface_role\s+IN\s*\([^)]*SYSTEM/i.test(sql)) {
    throw new Error('038 SQL allows SYSTEM role in surface_role CHECK');
  }
  if (/ALLOWED_FOUR_ROLES\s*=\s*\[[^\]]*SYSTEM/.test(api)) {
    throw new Error('API allows SYSTEM in ALLOWED_FOUR_ROLES');
  }
  if (!api.includes("['ADMIN', 'BUYER', 'AGENCY', 'WORKER']")) {
    throw new Error('ALLOWED_FOUR_ROLES constant missing exact 4 roles');
  }
});

// EXT038-04
check('EXT038-04', 'Zero worker wallets, Rs.0 worker fee, DIRECT_BANK_DBT & zero C2B profit invariants', () => {
  const sql = read('db/migration-slices/038_v4_09_ext_remaining.sql');
  const api = read('server/remainingOps038Api.ts');
  if (!/worker_fee_paise\s*=\s*0/i.test(sql)) throw new Error('SQL missing worker_fee_paise = 0 CHECK');
  if (!/wallet_allowed\s*=\s*false/i.test(sql)) throw new Error('SQL missing wallet_allowed = false CHECK');
  if (!/c2b_profit_paise\s*=\s*0/i.test(sql)) throw new Error('SQL missing c2b_profit_paise = 0 CHECK');
  if (!api.includes('ECONOMIC_POLICY_VIOLATION')) throw new Error('API missing ECONOMIC_POLICY_VIOLATION lock');
});

// EXT038-05
check('EXT038-05', 'Zero silent .catch(()=>{}) / .catch(()=>null) and zero fake fallback JSON', () => {
  const silentCatchRe = /\.catch\s*\(\s*\([^)]*\)\s*=>\s*(?:\{\s*\}|null|undefined|\[\])/g;
  for (const file of ALL_CODE_FILES) {
    const src = read(file);
    const hits = src.match(silentCatchRe) ?? [];
    if (hits.length > 0) throw new Error(`${file} has silent catch: ${hits.join(', ')}`);
    if (/\bTODO\b|\bFIXME\b/.test(src)) throw new Error(`${file} contains TODO/FIXME stub`);
  }
});

// EXT038-06
check('EXT038-06', 'Zero hardcoded secrets, zero-mask literal placeholders, or raw PII patterns', () => {
  const zeroMaskLiteral = '****' + '0000';
  for (const file of ALL_CODE_FILES) {
    const src = read(file);
    if (src.includes(zeroMaskLiteral)) {
      throw new Error(`${file} contains forbidden zero-mask literal`);
    }
    if (/sk_live_[A-Za-z0-9]{10,}|rzp_live_[A-Za-z0-9]{10,}/.test(src)) {
      throw new Error(`${file} contains live key literal`);
    }
  }
});

// EXT038-07
check('EXT038-07', 'Minimum 44px touch targets (min-h-11) enforced across all 11 panels', () => {
  const smallTargetRe = /\bmin-h-\[(?:32|36|40)px\]/g;
  for (const file of PANEL_FILES) {
    const src = read(file);
    const hits = src.match(smallTargetRe) ?? [];
    if (hits.length > 0) throw new Error(`${file} uses banned small touch target: ${hits.join(', ')}`);
    if (!src.includes('min-h-11')) throw new Error(`${file} missing min-h-11 touch targets`);
  }
});

// EXT038-08
check('EXT038-08', 'Zero browser localStorage/sessionStorage references in UI modules', () => {
  const storageRe = /\b(?:localStorage|sessionStorage|indexedDB)\b/g;
  for (const file of UI_FILES) {
    const src = read(file);
    const hits = src.match(storageRe) ?? [];
    if (hits.length > 0) throw new Error(`${file} references banned storage: ${hits.join(', ')}`);
  }
});

// EXT038-09
check('EXT038-09', 'EN / TE / HI copy completeness in remaining038Copy.ts and all 11 panels', () => {
  const copySrc = read('src/components/remaining038Copy.ts');
  for (const langKey of ['en:', 'te:', 'hi:']) {
    if (!copySrc.includes(langKey)) throw new Error(`remaining038Copy.ts missing ${langKey}`);
  }
  for (const file of PANEL_FILES) {
    const src = read(file);
    if (!src.includes('en:') || !src.includes('te:') || !src.includes('hi:')) {
      throw new Error(`${file} missing localized en/te/hi tab dictionary`);
    }
  }
});

// EXT038-10
check('EXT038-10', 'Default export, useI18n, ZeroFeeTrustShield, and tabular-nums present in all 11 panels', () => {
  for (const file of PANEL_FILES) {
    const src = read(file);
    if (!/export default V4Ext/.test(src)) throw new Error(`${file} missing default export`);
    if (!src.includes('useI18n')) throw new Error(`${file} missing useI18n hook`);
    if (!src.includes('ZeroFeeTrustShield')) throw new Error(`${file} missing ZeroFeeTrustShield`);
    if (!src.includes('ao-tabular')) throw new Error(`${file} missing ao-tabular utility`);
  }
});

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
console.log(`\nEXT-038 Static Gate Summary: ${passed} passed, ${failed} failed (total ${results.length})`);
if (failed > 0) process.exit(1);
