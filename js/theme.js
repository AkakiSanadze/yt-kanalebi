const KEY = 'ytk.theme';
const mq = matchMedia('(prefers-color-scheme: dark)');
const VALID = new Set(['system', 'dark', 'light']);

const COLORS = { dark: '#131009', light: '#f4efe3' };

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
  for (const input of document.querySelectorAll('input[name="theme-mode"]')) {
    input.checked = input.value === mode;
  }
}

function init() {
  mq.addEventListener('change', () => {
    if ((document.documentElement.dataset.themeMode || 'system') === 'system') apply('system');
  });
  for (const input of document.querySelectorAll('input[name="theme-mode"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      try { localStorage.setItem(KEY, input.value); } catch (_) {}
      apply(input.value);
    });
  }
  apply(initial);
}

let initial = 'system';
try { initial = localStorage.getItem(KEY) || 'system'; } catch (_) {}
apply(initial);

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
