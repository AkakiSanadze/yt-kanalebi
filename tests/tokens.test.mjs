import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function cssBlock(css, selectorRe) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const chunk of src.split('}')) {
    const i = chunk.indexOf('{');
    if (i === -1) continue;
    const selector = chunk.slice(0, i).trim();
    if (selectorRe.test(selector)) return chunk.slice(i + 1);
  }
  return '';
}

function hexVars(body) {
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]])
  );
}

function luminance(hex) {
  const h = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const tokens = read('css/tokens.css');
const dark = hexVars(cssBlock(tokens, /^:root$/));
const light = hexVars(cssBlock(tokens, /^html\[data-theme="light"\]$/));

for (const [name, vars] of [['dark', dark], ['light', light]]) {
  test(`${name} theme secondary text meets WCAG AA`, () => {
    for (const fg of ['text-muted', 'text-dim']) {
      for (const bg of ['bg', 'panel']) {
        const ratio = contrast(vars[fg], vars[bg]);
        assert.ok(ratio >= 4.5, `${name}: --${fg} on --${bg} = ${ratio.toFixed(2)}:1`);
      }
    }
  });
}

test('layout tokens are defined', () => {
  const root = cssBlock(tokens, /^:root$/);
  assert.match(root, /--header-h\s*:\s*64px\s*;/);
  assert.match(root, /--rail-w\s*:\s*296px\s*;/);
});
