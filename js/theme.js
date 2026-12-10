const KEY = 'ytk.theme';
const mq = matchMedia('(prefers-color-scheme: dark)');
const BTN = () => document.getElementById('theme-toggle');

function apply(mode) {
  const effective = mode === 'system' ? (mq.matches ? 'dark' : 'light') : mode;
  document.documentElement.dataset.theme = effective;
  document.documentElement.dataset.themeMode = mode;
  const btn = BTN();
  if (!btn) return;
  const next = mode === 'system' ? 'dark' : mode === 'dark' ? 'light' : 'system';
  btn.textContent = mode === 'system' ? '🖥️' : mode === 'dark' ? '🌙' : '☀️';
  btn.dataset.next = next;
  btn.setAttribute('aria-label', `თემა: ${mode} → ${next}`);
}

function init() {
  let mode = 'system';
  try { mode = localStorage.getItem(KEY) || 'system'; } catch (_) {}
  apply(mode);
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

document.addEventListener('DOMContentLoaded', init);
