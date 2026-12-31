import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const serverDir = fileURLToPath(new URL('.', import.meta.url));
const modulesDir = path.join(serverDir, 'gm25');
// Inventory guard only: a direct test reference is necessary, not sufficient proof of security.
test('every GM25 server module has a direct executable test-suite reference', () => {
  const modules = readdirSync(modulesDir).filter(f => f.endsWith('.ts'));
  const suites = readdirSync(serverDir).filter(f => /^v4Gm25.*\.test\.ts$/.test(f) && f !== 'v4Gm25SecurityAudit.test.ts');
  const sources = suites.map(file => readFileSync(path.join(serverDir, file), 'utf8'));
  const uncovered = modules.filter(file => !sources.some(source => source.includes(`./gm25/${file.slice(0, -3)}'`) || source.includes(`./gm25/${file.slice(0, -3)}"`)));
  assert.deepEqual(uncovered, [], 'Missing direct regression suite for GM25 module');
  assert.ok(modules.length >= 23);
});

test('GM25 production modules contain no Math.random-based credentials or unchecked empty catch handlers', () => {
  const violations: string[] = [];
  for (const file of readdirSync(modulesDir).filter(f => f.endsWith('.ts'))) {
    const source = readFileSync(path.join(modulesDir, file), 'utf8');
    // Avoid treating comments as execution; analyze conservative code patterns.
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    if (/Math\.random\s*\(/.test(code) || /\.catch\s*\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/.test(code)) violations.push(file);
  }
  assert.deepEqual(violations, []);
});
