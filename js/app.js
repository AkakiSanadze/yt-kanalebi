import * as S from './store.js';

const $ = (sel) => document.querySelector(sel);
const TTL = 10 * 60 * 1000;

let state = S.load();
let busy = false;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function persist() {
  if (!S.save(state)) toast('მეხსიერება აივსო — წაშალე ძველი არხი ან გააკეთე ექსპორტი');
}

function toast(msg) {
  const box = $('#toast');
  box.textContent = msg;
  box.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { box.hidden = true; }, 2800);
}

function setStatus(msg, kind) {
  const box = $('#status');
  box.textContent = msg || '';
  box.hidden = !msg;
  box.classList.toggle('empty', kind === 'empty');
}

function relTime(iso) {
  const diff = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(diff)) return '';
  if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))} წთ`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} სთ`;
  if (diff < 2592000) return `${Math.floor(diff / 86400)} დღე`;
  return new Date(iso).toLocaleDateString('ka-GE');
}

async function api(input) {
  const res = await fetch(`/api/feed?url=${encodeURIComponent(input)}`, { signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'REQUEST_FAILED');
  return data;
}

function renderChannels() {
  const nav = $('#channels');
  nav.textContent = '';
  const all = el('button', 'chip chip-all', 'ყველა');
  all.type = 'button';
  all.dataset.channelId = 'all';
  all.setAttribute('aria-pressed', String(state.settings.channel === 'all'));
  all.addEventListener('click', () => {
    state.settings.channel = 'all';
    persist();
    render();
  });
  nav.append(all);

  for (const channel of state.channels) {
    const chip = el('div', 'chip');
    const select = el('button', 'chip-btn');
    select.type = 'button';
    select.dataset.channelId = channel.id;
    select.setAttribute('aria-pressed', String(state.settings.channel === channel.id));
    select.title = channel.title;
    select.append(el('span', 'chip-label', channel.title));
    const unread = (state.videos[channel.id] || []).filter((v) => S.isNew(channel, v)).length;
    if (unread) select.append(el('span', 'n', String(unread)));
    select.addEventListener('click', () => {
      state.settings.channel = state.settings.channel === channel.id ? 'all' : channel.id;
      persist();
      render();
    });
    const remove = el('button', 'x', '✕');
    remove.type = 'button';
    remove.dataset.removeChannelId = channel.id;
    remove.title = `არხის წაშლა: ${channel.title}`;
    remove.setAttribute('aria-label', `არხის წაშლა: ${channel.title}`);
    remove.addEventListener('click', () => {
      if (!confirm(`წავშალო „${channel.title}“?`)) return;
      S.removeChannel(state, channel.id);
      persist();
      render();
      toast('არხი წაშლილია');
    });
    chip.append(select, remove);
    nav.append(chip);
  }

  $('#chan-count').textContent = state.channels.length;
  if (!state.channels.length) nav.append(el('p', 'muted', 'ჯერ არხი დაამატე — ზემოთ ჩასვი @handle ან ლინკი.'));
}

function visibleRows() {
  const query = state.settings.q.trim().toLowerCase();
  const channelMap = new Map(state.channels.map((c) => [c.id, c]));
  const rows = [];
  for (const id of S.channelIds(state)) {
    const channel = channelMap.get(id);
    if (!channel) continue;
    for (const video of state.videos[id] || []) {
      if (state.settings.onlyNew && !S.isNew(channel, video)) continue;
      if (query && !video.title.toLowerCase().includes(query)) continue;
      rows.push({ channel, video });
    }
  }
  return rows.sort((a, b) => (a.video.published < b.video.published ? 1 : a.video.published > b.video.published ? -1 : 0));
}

function renderVideos() {
  const list = $('#videos');
  list.textContent = '';
  const rows = visibleRows();
  $('#count').textContent = `${rows.length} ვიდეო`;

  rows.forEach(({ channel, video }, index) => {
    const isNew = S.isNew(channel, video);
    const card = el('li', `card${isNew ? ' is-new' : ''}`);
    const watch = `https://www.youtube.com/watch?v=${video.id}`;

    const shot = el('a', 'shot');
    shot.href = watch;
    shot.target = '_blank';
    shot.rel = 'noopener noreferrer';
    shot.append(el('span', 'num', String(index + 1).padStart(2, '0')));
    const img = new Image();
    img.src = video.thumb || S.THUMB(video.id);
    img.alt = '';
    img.loading = 'lazy';
    img.width = 320;
    img.height = 180;
    img.addEventListener('error', () => { img.src = S.THUMB(video.id); }, { once: true });
    shot.append(img);

    const body = el('div', 'card-body');
    body.append(el('p', 'ch', channel.title));
    const heading = el('h2');
    const link = el('a', null, video.title);
    link.href = watch;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    heading.append(link);
    body.append(heading);

    const meta = el('p', 'meta');
    meta.append(el('span', null, relTime(video.published)));
    meta.append(el('span', null, `${(Number(video.views) || 0).toLocaleString('ka-GE')} ნახვა`));
    const mark = el('button', 'mark', isNew ? 'ვნახე' : '✓ ნანახია');
    mark.type = 'button';
    mark.dataset.seen = isNew ? '0' : '1';
    mark.dataset.channelId = channel.id;
    mark.dataset.videoId = video.id;
    mark.setAttribute('aria-pressed', String(!isNew));
    mark.title = isNew ? 'ნანახად მონიშვნა' : 'ნანახიდან მოხსნა';
    mark.addEventListener('click', () => {
      S.toggleSeen(state, channel.id, video.id);
      persist();
      render();
    });
    meta.append(mark);
    const copy = el('button', 'copy', '🔗 ლინკი');
    copy.type = 'button';
    copy.title = 'YouTube-ლინკის კოპირება';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(watch);
        toast('ლინკი დაკოპირებულია');
      } catch (_) {
        toast('კოპირება ვერ მოხდა — გახსენი ვიდეო და დააკოპირე იქიდან');
      }
    });
    meta.append(copy);

    body.append(meta);
    card.append(shot, body);
    list.append(card);
  });

  if (!rows.length) {
    if (!state.channels.length) setStatus('ჯერ არხი დაამატე — ზემოთ ჩასვი არხის ლინკი ან @handle.', 'empty');
    else setStatus(state.settings.onlyNew ? 'ახალი ვიდეო ჯერ არ არის. გამორთე „მხოლოდ ახალი“ ძველის სანახავად.' : 'ამ ფილტრით ვიდეო არ მოიძებნა.', 'empty');
  } else {
    setStatus(busy ? 'იტვირთება…' : '');
  }
}

function captureFocus() {
  const active = document.activeElement;
  if (!active || !active.dataset) return null;
  if (active.classList.contains('mark') && active.dataset.videoId && active.dataset.channelId) {
    return { sel: `.mark[data-channel-id="${CSS.escape(active.dataset.channelId)}"][data-video-id="${CSS.escape(active.dataset.videoId)}"]` };
  }
  if (active.dataset.channelId) {
    return { sel: `[data-channel-id="${CSS.escape(active.dataset.channelId)}"]` };
  }
  if (active.dataset.removeChannelId) {
    return { sel: `[data-remove-channel-id="${CSS.escape(active.dataset.removeChannelId)}"]` };
  }
  return null;
}

function render() {
  const focusTarget = captureFocus();
  renderChannels();
  renderVideos();
  const count = S.unread(state);
  const badge = $('#unread');
  badge.hidden = !count;
  badge.textContent = String(count);
  document.title = `${count ? `(${count}) ` : ''}ჩემი არხები`;
  $('#only-new').checked = state.settings.onlyNew;
  $('#search').value = state.settings.q;
  const scopeUnread = S.unread(state, state.settings.channel);
  const markAllBtn = $('#mark-all');
  markAllBtn.textContent = state.settings.channel === 'all' ? 'ყველა ნანახად' : 'არხი ნანახად';
  markAllBtn.disabled = scopeUnread === 0;
  if (focusTarget) {
    const elToFocus = document.querySelector(focusTarget.sel);
    if (elToFocus) elToFocus.focus({ preventScroll: true });
  }
}

let adding = false;
async function addChannel(raw) {
  if (adding) return;
  adding = true;
  const input = $('#add-input');
  setStatus('არხი მოწმდება…');
  try {
    const data = await api(raw);
    if (!S.addChannel(state, data.channel)) {
      renderVideos();
      toast('ეს არხი უკვე დამატებულია');
      return;
    }
    S.addVideos(state, data.channel.id, data.items);
    persist();
    input.value = '';
    setStatus('');
    render();
    toast(`დამატებულია: ${data.channel.title || data.channel.id}`);
  } catch (error) {
    const reason = error && error.name === 'TimeoutError' ? 'UPSTREAM_TIMEOUT' : error.message;
    const map = {
      CHANNEL_NOT_FOUND: 'არხი ვერ მოიძებნა — შეამოწმე ლინკი.',
      BAD_HOST: 'მხოლოდ youtube.com ლინკები.',
      BAD_PATH: 'ეს ლინკი არხს არ ჰგავს. გამოიყენე @handle ან /channel/UC… ლინკი.',
      BAD_URL: 'ლინკი არასწორია.',
      EMPTY: 'ჩასვი არხის ლინკი.',
      REQUEST_FAILED: 'სერვერმა ვერ უპასუხა — სცადე ხელახლა.',
      UPSTREAM_TIMEOUT: 'YouTube-მა დააგვიანა — სცადე ხელახლა.'
    };
    setStatus(map[reason] || `დამატება ვერ მოხდა (${reason}).`);
  } finally {
    adding = false;
  }
}

async function refresh(force) {
  if (busy || !state.channels.length) return;
  if (!force && state.settings.lastRefreshAt && Date.now() - new Date(state.settings.lastRefreshAt).getTime() < TTL) {
    return;
  }
  busy = true;
  const refreshBtn = $('#refresh');
  refreshBtn.disabled = true;
  refreshBtn.setAttribute('aria-busy', 'true');
  setStatus('იტვირთება…');
  const failures = [];
  const queue = [...state.channels];
  const worker = async () => {
    while (queue.length) {
      const channel = queue.shift();
      try {
        const data = await api(channel.url);
        S.renameChannel(state, channel.id, data.channel.title);
        S.addVideos(state, channel.id, data.items);
      } catch (error) {
        failures.push(channel.title);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, state.channels.length) }, worker));
  if (failures.length < state.channels.length) state.settings.lastRefreshAt = new Date().toISOString();
  persist();
  busy = false;
  refreshBtn.disabled = false;
  refreshBtn.removeAttribute('aria-busy');
  render();
  if (failures.length) toast(`ვერ ჩაიტვირთა: ${failures.slice(0, 3).join(', ')}${failures.length > 3 ? '…' : ''}`);
  else if (state.channels.length) toast('განახლებულია');
}

$('#add-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = $('#add-input').value.trim();
  if (value) addChannel(value);
});

$('#refresh').addEventListener('click', () => refresh(true));

function markAllSeen() {
  const ids = S.channelIds(state);
  if (!ids.length || S.unread(state, state.settings.channel) === 0) return;
  const now = new Date().toISOString();
  for (const id of ids) S.markChannelSeen(state, id, now);
  persist();
  render();
  toast(state.settings.channel === 'all' ? 'ყველა არხი ნანახად აღნიშნულია' : 'არხი ნანახად აღნიშნულია');
}

$('#mark-all').addEventListener('click', markAllSeen);

function setOnlyNew(value) {
  state.settings.onlyNew = value;
  persist();
  render();
}

$('#only-new').addEventListener('change', (event) => setOnlyNew(event.target.checked));

let qPersist;
$('#search').addEventListener('input', (event) => {
  state.settings.q = event.target.value;
  clearTimeout(qPersist);
  qPersist = setTimeout(persist, 500);
  renderVideos();
});

function closePanel() {
  $('#settings').hidden = true;
  $('#settings-toggle').setAttribute('aria-expanded', 'false');
}

$('#settings-toggle').addEventListener('click', () => {
  const panel = $('#settings');
  panel.hidden = !panel.hidden;
  $('#settings-toggle').setAttribute('aria-expanded', String(!panel.hidden));
});

$('#settings-close').addEventListener('click', closePanel);

document.addEventListener('click', (event) => {
  const panel = $('#settings');
  if (panel.hidden) return;
  if (panel.contains(event.target) || $('#settings-toggle').contains(event.target)) return;
  closePanel();
});

$('#export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const link = el('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = `yt-kanalebi-${new Date().toISOString().slice(0, 10)}.json`;
  link.hidden = true;
  document.body.append(link);
  link.click();
  setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1500);
  toast('ექსპორტი ჩამოტვირთულია');
});

$('#import').addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.channels)) throw new Error('SHAPE');
    if (state.channels.length && !confirm('იმპორტი ჩაანაცვლებს არსებულ არხებს და ისტორიას. გავაგრძელო?')) return;
    const before = state.channels.length;
    state = S.importState(data, state.settings);
    state.settings.channel = 'all';
    state.settings.q = '';
    persist();
    render();
    toast(before ? `იმპორტი: ${state.channels.length} არხი` : `დამატებულია ${state.channels.length} არხი`);
    await refresh(true);
  } catch (_) {
    toast('ფაილი არასწორია — საჭიროა ექსპორტირებული JSON');
  } finally {
    event.target.value = '';
  }
});

$('#reset').addEventListener('click', () => {
  if (!confirm('ყველა არხი და ისტორია წაიშლება. დარწმუნებული ხარ?')) return;
  try { localStorage.removeItem('ytk.v1'); } catch (_) {}
  state = S.load();
  render();
  toast('გასუფთავებულია');
});

document.addEventListener('keydown', (event) => {
  const active = document.activeElement;
  const typing = !!(active && /^(INPUT|TEXTAREA)$/.test(active.tagName));
  if (event.key === 'Escape') {
    closePanel();
    if (typing) active.blur();
    return;
  }
  if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === '/') { event.preventDefault(); $('#search').focus(); return; }
  if (event.code === 'KeyR' || event.key.toLowerCase() === 'r') { refresh(true); return; }
  if ((event.code === 'KeyM' || event.key.toLowerCase() === 'm') && S.unread(state, state.settings.channel) > 0) {
    const msg = state.settings.channel === 'all' ? 'ყველა არხი ნანახად აღვნიშნო?' : 'არჩეული არხი ნანახად აღვნიშნო?';
    if (confirm(msg)) markAllSeen();
  }
});

if ('serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

render();
refresh(false);
