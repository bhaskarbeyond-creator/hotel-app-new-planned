import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { transformSync } from 'esbuild';

const serverDir = fileURLToPath(new URL('.', import.meta.url));
test('product routers do not duplicate the central durable token/session verifier', () => {
  const violations: string[] = [];
  for (const file of readdirSync(serverDir).filter(f => f.endsWith('Api.ts') && f !== 'productApi.ts')) {
    const source = readFileSync(path.join(serverDir, file), 'utf8');
    const code = transformSync(source, { loader: 'ts', minifyWhitespace: true, legalComments: 'none', treeShaking: false }).code;
    if (/\b(?:verifyProductSessionToken|isSessionActive)\b/.test(code)) violations.push(file);
  }
  assert.deepEqual(violations, []);
});
