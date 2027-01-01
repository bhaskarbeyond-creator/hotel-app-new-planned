// Classifies every production server/v4*.ts module for docs/V4_MODULE_WIRING_STATUS.md.
//   WIRED_CORE_ROUTER  reachable through relative imports from the production entry server/index.ts
//   GUARD_CLI          not reachable from the entry, but referenced by scripts/, CI workflows or package.json
//   STANDALONE_LIBRARY neither: only tests or nothing import it. This is the integration backlog.
// Pure and deterministic: reads the repo, returns a sorted map. Test files never count.
import fs from 'node:fs';
import path from 'node:path';

export type WiringClass = 'WIRED_CORE_ROUTER' | 'GUARD_CLI' | 'STANDALONE_LIBRARY';

export interface WiringEntry {
  module: string;
  class: WiringClass;
  evidence: string;
}

const ENTRY = 'server/index.ts';
const IMPORT_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

function isTest(file: string): boolean {
  return /\.test\.ts$/.test(file);
}

function resolveRelative(root: string, from: string, spec: string): string | null {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  for (const candidate of [base, `${base}.ts`, `${base}/index.ts`]) {
    const abs = path.join(root, candidate);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return candidate;
  }
  return null;
}

function walkText(root: string, rel: string, filter: (f: string) => boolean): string[] {
  const dir = path.join(root, rel);
  if (!fs.existsSync(dir)) return [];
  return (fs.readdirSync(dir, { recursive: true }) as string[])
    .filter(filter)
    .map((f) => path.posix.join(rel, f.split(path.sep).join('/')));
}

export function classifyV4Modules(root: string): WiringEntry[] {
  const serverFiles = fs
    .readdirSync(path.join(root, 'server'))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `server/${f}`)
    .filter((f) => !isTest(f));

  // Production import graph among server/*.ts (tests excluded).
  const edges = new Map<string, Set<string>>();
  for (const file of serverFiles) {
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    const out = new Set<string>();
    for (const m of src.matchAll(IMPORT_RE)) {
      const target = resolveRelative(root, file, m[1]);
      if (target && !isTest(target) && target.startsWith('server/')) out.add(target);
    }
    edges.set(file, out);
  }

  const reachable = new Set<string>();
  const stack = fs.existsSync(path.join(root, ENTRY)) ? [ENTRY] : [];
  while (stack.length) {
    const f = stack.pop() as string;
    if (reachable.has(f)) continue;
    reachable.add(f);
    for (const g of edges.get(f) ?? []) stack.push(g);
  }

  // CLI / CI references: scripts, workflows, package.json scripts.
  const cliSources = [
    ...walkText(root, 'scripts', (f) => /\.(mjs|cjs|js|ts|sh)$/.test(f)),
    ...walkText(root, '.github/workflows', (f) => /\.ya?ml$/.test(f)),
    'package.json',
  ];
  const cliText = new Map<string, string>();
  for (const rel of cliSources) cliText.set(rel, fs.readFileSync(path.join(root, rel), 'utf8'));

  const v4 = serverFiles.filter((f) => /\/v4[A-Za-z0-9]*\.ts$/.test(f)).sort();
  return v4.map((module): WiringEntry => {
    if (reachable.has(module)) {
      return { module, class: 'WIRED_CORE_ROUTER', evidence: `imported from ${ENTRY} graph` };
    }
    const base = path.basename(module, '.ts');
    const word = new RegExp(`(?<![A-Za-z0-9_])${base}(?![A-Za-z0-9_])`);
    const hit = [...cliText.entries()].find(([, text]) => word.test(text));
    if (hit) return { module, class: 'GUARD_CLI', evidence: `referenced by ${hit[0]}` };
    return { module, class: 'STANDALONE_LIBRARY', evidence: 'no runtime import, no CLI or CI reference' };
  });
}

export function summarize(entries: WiringEntry[]): Record<WiringClass, number> & { total: number } {
  const counts = { WIRED_CORE_ROUTER: 0, GUARD_CLI: 0, STANDALONE_LIBRARY: 0 };
  for (const e of entries) counts[e.class] += 1;
  return { ...counts, total: entries.length };
}
