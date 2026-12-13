const KEY = 'ytk.theme';
const mq = matchMedia('(prefers-color-scheme: dark)');
const VALID = new Set(['system', 'dark', 'light']);
const BTN = () => document.getElementById('theme-toggle');

const COLORS = { dark: '#080706', light: '#fbf7ee' };

function syncMeta(effective) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', COLORS[effective] || COLORS.light);
}

function apply(rawMode) {
  const mode = VALID.has(rawMode) ? rawMode : 'system';
  const effective = mode === 'system' ? (mq.matches ? 'dark' : 'light') : mode;
  document.documentElement.dataset.theme = effective;
  document.documentElement.dataset.themeMode = mode;
  syncMeta(effective);
  const btn = BTN();
  if (!btn) return;
  const next = mode === 'system' ? 'dark' : mode === 'dark' ? 'light' : 'system';
  btn.textContent = mode === 'system' ? '🖥️' : mode === 'dark' ? '🌙' : '☀️';
  btn.dataset.next = next;
  btn.setAttribute('aria-label', `თემა: ${mode} → ${next}`);
}

function init() {
  mq.addEventListener('change', () => {
    if ((document.documentElement.dataset.themeMode || 'system') === 'system') apply('system');
  });
  const btn = BTN();
  if (btn) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.next || 'system';
      try { localStorage.setItem(KEY, next); } catch (_) {}
      apply(next);
    });
  }
}

let initial = 'system';
try { initial = localStorage.getItem(KEY) || 'system'; } catch (_) {}
apply(initial);

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
