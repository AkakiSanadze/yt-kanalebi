import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// Minimal CSS splitter: good enough for this project's flat, comment-free rules.
function cssBlocks(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = [];
  for (const chunk of src.split('}')) {
    const i = chunk.indexOf('{');
    if (i === -1) continue;
    blocks.push({ selector: chunk.slice(0, i).trim(), body: chunk.slice(i + 1) });
  }
  return blocks;
}

function toPx(token) {
  const m = String(token).trim().match(/^([\d.]+)(px|rem)$/i);
  if (!m) return NaN;
  return m[2].toLowerCase() === 'rem' ? Number(m[1]) * 16 : Number(m[1]);
}

// Accepts `16px`, `1rem`, and `max(16px, .9rem)`.
function fontSizePx(value) {
  const v = String(value).trim().toLowerCase();
  const max = v.match(/^max\(([^,]+),([^)]+)\)$/);
  if (max) return Math.max(toPx(max[1]), toPx(max[2]));
  return toPx(v);
}

const FIELD_SELECTOR = /(^|[\s,>])(input|textarea|select)\b/;

test('no form field renders below 16px (iOS auto-zoom guard)', () => {
  const offenders = [];
  for (const { selector, body } of cssBlocks(read('css/style.css'))) {
    if (!FIELD_SELECTOR.test(selector)) continue;
    const m = body.match(/font-size:\s*([^;}]+)/);
    if (!m) continue;
    const px = fontSizePx(m[1]);
    assert.ok(Number.isFinite(px), `unparseable font-size "${m[1].trim()}" in "${selector}"`);
    if (px < 16) offenders.push(`${selector} -> ${m[1].trim()} (${px}px)`);
  }
  assert.deepEqual(offenders, []);
});

test('dialog and search fields declare an explicit >=16px font-size', () => {
  const blocks = cssBlocks(read('css/style.css'));
  const declared = (re) => blocks.some(({ selector, body }) => {
    if (!re.test(selector)) return false;
    const m = body.match(/font-size:\s*([^;}]+)/);
    return !!m && fontSizePx(m[1]) >= 16;
  });
  assert.ok(declared(/(^|[\s,>])\.dialog\s+input\[type="text"\]/), 'no >=16px rule for dialog text input');
  assert.ok(declared(/(^|[\s,>])\.toolbar-search\s+input\[type="search"\]/), 'no >=16px rule for .toolbar-search input[type="search"]');
  assert.ok(declared(/(^|[\s,>])\.panel\s+input\[type="password"\]/), 'no >=16px rule for .panel input[type="password"]');
});

test('index.html carries the iOS home-screen meta tags and keeps pinch zoom', () => {
  const html = read('index.html');
  const map = new Map(
    [...html.matchAll(/<meta\s+name="([^"]+)"\s+content="([^"]*)"\s*>/g)].map((m) => [m[1], m[2]])
  );
  assert.equal(map.get('mobile-web-app-capable'), 'yes');
  assert.equal(map.get('apple-mobile-web-app-capable'), 'yes');
  assert.equal(map.get('apple-mobile-web-app-title'), 'არხები');
  assert.equal(map.get('apple-mobile-web-app-status-bar-style'), 'black');
  assert.match(html, /<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">/);
  assert.doesNotMatch(html, /user-scalable|maximum-scale/, 'pinch zoom must stay enabled');
});

test('self-hosted Noto Sans Georgian fonts are bundled', () => {
  for (const file of ['noto-sans-georgian-georgian.woff2', 'noto-sans-georgian-latin.woff2']) {
    const info = fs.statSync(path.join(ROOT, 'assets/fonts', file));
    assert.ok(info.size > 10000, `${file} missing or too small`);
  }
});

test('settings offer an explicit three-way theme control', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /id="theme-toggle"/);
  for (const mode of ['system', 'dark', 'light']) {
    assert.match(html, new RegExp(`name="theme-mode" value="${mode}"`));
  }
});

test('manifest is installable and matches the dark theme', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.equal(m.display, 'standalone');
  assert.equal(m.id, 'yt-kanalebi');
  assert.equal(m.theme_color, '#131009');
  assert.equal(m.background_color, '#131009');
  assert.ok(m.icons.some((i) => i.sizes === '192x192'));
  assert.ok(m.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
});

test('service worker precaches every local asset index.html references', () => {
  const html = read('index.html');
  const sw = read('sw.js');
  const refs = [...html.matchAll(/(?:href|src)="([^"#?]+)"/g)]
    .map((m) => m[1])
    .filter((u) => !/^(https?:|data:|\/\/)/.test(u));
  const missing = refs.filter((u) => !sw.includes(`'/${u.replace(/^\.\//, '')}'`));
  assert.equal(missing.length, 0, `not precached by sw.js: ${missing.join(', ')}`);
});

test('service worker cache name is ytk-v28 and ignores search params offline', () => {
  const sw = read('sw.js');
  const m = sw.match(/^const CACHE = '([^']+)';$/m);
  assert.equal(m && m[1], 'ytk-v28');
  assert.match(sw, /caches\.match\(event\.request,\s*\{\s*ignoreSearch:\s*true\s*\}\)/);
});

test('style.css disables browser chrome on touch devices', () => {
  const css = read('css/style.css');
  for (const decl of [
    '-webkit-tap-highlight-color:transparent',
    '-webkit-touch-callout:none',
    '-webkit-user-select:none',
    'touch-action:manipulation',
    'overscroll-behavior-y:none'
  ]) {
    assert.ok(css.includes(decl), `missing ${decl}`);
  }
});

test('Content-Security-Policy allows the YouTube embed frame', () => {
  const v = JSON.parse(read('vercel.json'));
  const policy = v.headers
    .flatMap((h) => h.headers || [])
    .find((h) => h.key === 'Content-Security-Policy');
  assert.ok(policy, 'CSP header missing');
  assert.match(policy.value, /frame-src [^;]*https:\/\/www\.youtube-nocookie\.com/);
});
