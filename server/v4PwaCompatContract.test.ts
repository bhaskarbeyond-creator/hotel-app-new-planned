import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

interface WebManifestIcon {
  src?: string;
  sizes?: string;
  type?: string;
  purpose?: string;
}

interface WebManifestShape {
  id?: string;
  name?: string;
  short_name?: string;
  description?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  theme_color?: string;
  background_color?: string;
  icons?: WebManifestIcon[];
}

function resolveExistingManifestPath(): string {
  const candidates = [
    path.join(ROOT, 'public', 'manifest.webmanifest'),
    path.join(ROOT, 'dist', 'manifest.webmanifest'),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  assert.ok(
    found,
    'Expected public/manifest.webmanifest or built dist/manifest.webmanifest to exist'
  );
  return found;
}

function resolvePublicOrDistAsset(href: string): string | null {
  const cleanRel = href.replace(/^\/+/, '').split('?')[0].split('#')[0];
  if (!cleanRel) return null;
  const publicCandidate = path.join(ROOT, 'public', cleanRel);
  if (fs.existsSync(publicCandidate) && fs.statSync(publicCandidate).isFile()) {
    return publicCandidate;
  }
  const distCandidate = path.join(ROOT, 'dist', cleanRel);
  if (fs.existsSync(distCandidate) && fs.statSync(distCandidate).isFile()) {
    return distCandidate;
  }
  return null;
}

test('[PACK-W50-01] Web app manifest enforces Light Mode #F7F5F0 theme and all icon references resolve on disk', () => {
  const manifestPath = resolveExistingManifestPath();
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as WebManifestShape;

  assert.equal(typeof manifest.name, 'string');
  assert.ok((manifest.name ?? '').trim().length > 0);
  assert.equal(manifest.short_name, 'AtithiOps');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal((manifest.theme_color ?? '').toUpperCase(), '#F7F5F0');
  assert.equal((manifest.background_color ?? '').toUpperCase(), '#F7F5F0');

  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
  const sizesSeen = new Set<string>();
  let hasMaskable = false;

  for (const icon of manifest.icons) {
    assert.equal(typeof icon.src, 'string');
    const resolved = resolvePublicOrDistAsset(icon.src!);
    assert.ok(resolved, `Manifest icon "${icon.src}" must resolve on disk under public/ or dist/`);
    assert.ok(fs.statSync(resolved).size > 0, `Manifest icon "${icon.src}" must be non-empty`);
    if (icon.sizes) sizesSeen.add(icon.sizes);
    if (icon.purpose?.split(/\s+/).includes('maskable')) {
      hasMaskable = true;
    }
  }

  assert.equal(sizesSeen.has('192x192'), true);
  assert.equal(sizesSeen.has('512x512'), true);
  assert.equal(hasMaskable, true);

  // Verify VitePWA manifest configuration in vite.config.ts stays aligned
  const viteCfg = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
  assert.match(viteCfg, /theme_color:\s*['"]#F7F5F0['"]/i);
  assert.match(viteCfg, /background_color:\s*['"]#F7F5F0['"]/i);
  assert.match(viteCfg, /navigateFallbackDenylist:\s*\[\s*\/\^\\\/api\\\/\/\s*\]/);
});

test('[PACK-W50-02] index.html defines accessible viewport, mobile-web-app-capable tags, #F7F5F0 theme-color, and valid icon links', () => {
  const indexHtmlPath = path.join(ROOT, 'index.html');
  assert.equal(fs.existsSync(indexHtmlPath), true);
  const html = fs.readFileSync(indexHtmlPath, 'utf8');

  // Accessible mobile viewport without zoom locks
  const viewportMatch = html.match(
    /<meta\s+name=["']viewport["']\s+content=["']([^"']+)["'][^>]*>/i
  );
  assert.ok(viewportMatch, 'index.html must include <meta name="viewport">');
  const viewportContent = viewportMatch[1].toLowerCase();
  assert.equal(viewportContent.includes('width=device-width'), true);
  assert.equal(viewportContent.includes('initial-scale=1'), true);
  assert.equal(viewportContent.includes('user-scalable=no'), false);

  // Mobile PWA capability meta tags
  assert.match(html, /<meta\s+name=["']mobile-web-app-capable["']\s+content=["']yes["'][^>]*>/i);
  assert.match(html, /<meta\s+name=["']apple-mobile-web-app-capable["']\s+content=["']yes["'][^>]*>/i);
  assert.match(html, /<meta\s+name=["']apple-mobile-web-app-title["']\s+content=["']AtithiOps["'][^>]*>/i);

  // Light Mode warm canvas theme-color #F7F5F0
  const themeColorMatch = html.match(
    /<meta\s+name=["']theme-color["']\s+content=["']([^"']+)["'][^>]*>/i
  );
  assert.ok(themeColorMatch, 'index.html must include <meta name="theme-color">');
  assert.equal(themeColorMatch[1].trim().toUpperCase(), '#F7F5F0');

  // All icon & apple-touch-icon links resolve on disk
  const iconLinks = [
    ...html.matchAll(/<link\s+[^>]*rel=["'](?:icon|apple-touch-icon)["'][^>]*href=["']([^"']+)["'][^>]*>/gi),
  ];
  assert.ok(iconLinks.length >= 2);
  for (const match of iconLinks) {
    const href = match[1];
    const resolved = resolvePublicOrDistAsset(href);
    assert.ok(resolved, `HTML icon link "${href}" must resolve on disk under public/ or dist/`);
    assert.ok(fs.statSync(resolved).size > 0);
  }
});

test('[PACK-W50-03] Enforces zero dark-mode color-scheme declarations and zero prefers-color-scheme: dark rules', () => {
  const darkColorSchemeMetaRe = new RegExp(
    `name\\s*=\\s*['"]color-scheme['"][^>]*content\\s*=\\s*['"][^'"]*\\b${'da'}rk\\b`,
    'i'
  );
  const darkColorSchemeCssRe = new RegExp(
    `color-scheme\\s*:\\s*[^;}\\n"'\`]*\\b${'da'}rk\\b`,
    'i'
  );
  const darkMediaRe = new RegExp(`prefers-color-scheme\\s*:\\s*${'da'}rk`, 'i');

  const filesToInspect = [
    path.join(ROOT, 'index.html'),
    path.join(ROOT, 'dist', 'index.html'),
    path.join(ROOT, 'src', 'index.css'),
    path.join(ROOT, 'ui-kit', 'tokens', 'web.css'),
  ];

  let checkedCount = 0;
  for (const filePath of filesToInspect) {
    if (!fs.existsSync(filePath)) continue;
    checkedCount += 1;
    const text = fs.readFileSync(filePath, 'utf8');
    assert.equal(
      darkColorSchemeMetaRe.test(text),
      false,
      `Forbidden dark meta color-scheme in ${path.relative(ROOT, filePath)}`
    );
    assert.equal(
      darkColorSchemeCssRe.test(text),
      false,
      `Forbidden dark CSS color-scheme declaration in ${path.relative(ROOT, filePath)}`
    );
    assert.equal(
      darkMediaRe.test(text),
      false,
      `Forbidden prefers-color-scheme dark query in ${path.relative(ROOT, filePath)}`
    );
  }

  assert.ok(checkedCount >= 2);
});
