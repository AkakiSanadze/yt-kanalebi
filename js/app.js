import * as S from './store.js';
import * as H from './helpers.js';

const $ = (sel) => document.querySelector(sel);
const TTL = 10 * 60 * 1000;
const addDialog = $('#add-dialog');
const channelDialog = $('#channel-dialog');
const groupDialog = $('#group-dialog');
const playerDialog = $('#player-dialog');

const SYNC_STORE = 'ytk.sync';
const SYNC_MIN_GAP = 5000;

let state = S.load();
let syncCfg = loadSync();
let syncing = false;
let lastAutoSync = 0;
let syncTimer = null;
let pendingSync = false;

function loadSync() {
  try {
    const raw = JSON.parse(localStorage.getItem(SYNC_STORE) || 'null');
    if (!raw || typeof raw.key !== 'string' || !raw.key) return { key: '', lastSyncAt: null };
    return { key: raw.key, lastSyncAt: raw.lastSyncAt || null };
  } catch (_) {
    return { key: '', lastSyncAt: null };
  }
}

function saveSyncCfg() {
  try { localStorage.setItem(SYNC_STORE, JSON.stringify(syncCfg)); } catch (_) {}
}
let busy = false;
let refreshProgress = '';
// Current paged render window. Filter changes reset it to PAGE_SIZE so even a
// 100+ channel library never builds thousands of cards at once.
let shownCount = H.PAGE_SIZE;
let lastRows = [];
let moreObserver = null;
// Incremented on import/reset so an in-flight refresh() never writes results
// into a state object that has been replaced underneath it.
let stateEpoch = 0;
// Entrance animation (.enter on the grid) plays only on the first paint and
// again after import/reset — not on every re-render (mark/search clicks).
let enterNext = true;
function replayEnter() { enterNext = true; }

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function iconEl(id, cls = 'icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
}

const persistDebounced = H.createDebouncer(() => {
  if (!S.save(state)) toast('მეხსიერება აივსო — წაშალე ძველი არხი ან გააკეთე ექსპორტი');
  autoSync();
}, 300);
function cancelPersist() { persistDebounced.cancel(); }
function persistNow() { persistDebounced.now(); }
function persistSoon() { persistDebounced.soon(); }

function toast(msg, action) {
  const box = $('#toast');
  box.textContent = '';
  box.append(el('span', null, msg));
  if (action && action.label && action.onClick) {
    const btn = el('button', 'btn tiny', action.label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      clearTimeout(toast.timer);
      box.hidden = true;
      action.onClick();
    });
    box.append(btn);
  }
  box.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { box.hidden = true; }, action ? 5000 : 2800);
}

function setStatus(msg, kind, actions = []) {
  const box = $('#status');
  box.textContent = '';
  if (msg) box.append(el('span', null, msg));
  if (actions.length) {
    const row = el('div', 'status-actions');
    for (const act of actions) {
      const btn = el('button', 'btn tiny', act.label);
      btn.type = 'button';
      btn.addEventListener('click', act.onClick);
      row.append(btn);
    }
    box.append(row);
  }
  box.hidden = !msg && !actions.length;
  box.classList.toggle('empty', kind === 'empty');
}

function setAddError(msg) {
  const box = $('#add-error');
  box.textContent = msg || '';
  box.hidden = !msg;
  $('#add-input').setAttribute('aria-invalid', msg ? 'true' : 'false');
}

async function api(input) {
  const res = await fetch(`/api/feed?url=${encodeURIComponent(input)}`, { signal: H.timeoutSignal(20000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'REQUEST_FAILED');
  return data;
}

async function apiBatch(ids) {
  const res = await fetch(`/api/feeds?ids=${encodeURIComponent(ids.join(','))}`, { signal: H.timeoutSignal(30000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'REQUEST_FAILED');
  return data.results || {};
}

let channelQuery = '';
let managingChannels = false;
let channelGroupFilter = 'all';
let channelOnlyNew = false;
let channelSort = 'recent';
let groupTargetId = null;

function syncManageMode() {
  for (const list of document.querySelectorAll('.channel-list')) {
    list.classList.toggle('is-managing', managingChannels);
  }
  for (const id of ['#manage-channels', '#manage-channels-sheet']) {
    const btn = $(id);
    if (!btn) continue;
    btn.setAttribute('aria-pressed', String(managingChannels));
    btn.textContent = managingChannels ? 'მზადაა' : 'მართვა';
  }
  for (const btn of document.querySelectorAll('.chan-seg-btn')) {
    btn.disabled = managingChannels;
  }
}

function unreadBadge(count) {
  const badge = el('span', 'n', String(count));
  badge.setAttribute('aria-label', `${count} ახალი`);
  return badge;
}

function buildAllRow() {
  const row = el('div', 'channel-row');
  if (state.settings.channel === 'all') row.classList.add('is-active');
  const select = el('button', 'channel-select');
  select.type = 'button';
  select.dataset.channelId = 'all';
  select.setAttribute('aria-pressed', String(state.settings.channel === 'all'));
  select.append(el('span', 'channel-name', 'ყველა'));
  const unread = S.unread(state);
  if (unread) select.append(unreadBadge(unread));
  select.addEventListener('click', () => {
    state.settings.channel = 'all';
    persistSoon();
    closeDialog(channelDialog);
    render(true);
  });
  row.append(select);
  return row;
}

function buildChannelRow(channel) {
  const row = el('div', 'channel-row');
  if (state.settings.channel === channel.id) row.classList.add('is-active');
  const select = el('button', 'channel-select');
  select.type = 'button';
  select.dataset.channelId = channel.id;
  select.setAttribute('aria-pressed', String(state.settings.channel === channel.id));
  select.title = channel.title;
  const monogram = el('span', 'channel-monogram', Array.from(channel.title.trim() || '#')[0].toUpperCase());
  monogram.setAttribute('aria-hidden', 'true');
  select.append(monogram, el('span', 'channel-name', channel.title));
  const unread = S.unread(state, channel.id);
  if (unread) select.append(unreadBadge(unread));
  select.addEventListener('click', () => {
    state.settings.channel = state.settings.channel === channel.id ? 'all' : channel.id;
    persistSoon();
    closeDialog(channelDialog);
    render(true);
  });

  const groupBtn = el('button', 'channel-group-btn');
  groupBtn.type = 'button';
  groupBtn.dataset.groupChannelId = channel.id;
  groupBtn.title = `ჯგუფი: ${channel.group || 'უჯგუფო'}`;
  groupBtn.setAttribute('aria-label', `ჯგუფის შეცვლა: ${channel.title}`);
  groupBtn.append(iconEl('i-tag', 'icon icon-sm'));
  groupBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    openGroupDialog(channel);
  });

  const remove = el('button', 'channel-remove');
  remove.type = 'button';
  remove.dataset.removeChannelId = channel.id;
  remove.title = `არხის წაშლა: ${channel.title}`;
  remove.setAttribute('aria-label', `არხის წაშლა: ${channel.title}`);
  remove.append(iconEl('i-trash', 'icon icon-sm'));
  remove.addEventListener('click', (event) => {
    event.stopPropagation();
    const snapshot = S.detachChannel(state, channel.id);
    if (!snapshot) return;
    persistNow();
    closeDialog(channelDialog);
    render(true);
    if (window.matchMedia('(min-width: 981px)').matches) {
      $('#manage-channels').focus({ preventScroll: true });
    } else {
      $('#channel-picker-btn').focus({ preventScroll: true });
    }
    toast('არხი წაშლილია', {
      label: 'გაუქმება',
      onClick: () => {
        if (!S.restoreChannel(state, snapshot)) return;
        persistNow();
        render(true);
        toast('არხი დაბრუნებულია');
      }
    });
  });
  row.append(select, groupBtn, remove);
  return row;
}

function appendGroupHeading(container, label, count, unreadCount = 0) {
  const head = el('div', 'channel-group-head');
  const meta = el('span', 'channel-group-meta');
  if (unreadCount > 0) meta.append(unreadBadge(unreadCount));
  meta.append(el('span', 'k', String(count)));
  head.append(el('span', null, label), meta);
  container.append(head);
}

function renderChannelList(container, query) {
  container.textContent = '';
  container.append(buildAllRow());
  const q = query.trim().toLowerCase();
  let channels = q ? state.channels.filter((c) => c.title.toLowerCase().includes(q)) : state.channels;
  if (channelGroupFilter === '__ungrouped__') channels = channels.filter((c) => !c.group);
  else if (channelGroupFilter !== 'all') channels = channels.filter((c) => c.group === channelGroupFilter);
  if (channelOnlyNew && !managingChannels) {
    channels = channels.filter((c) => S.unread(state, c.id) > 0 || c.id === state.settings.channel);
  }
  if (!state.channels.length) {
    container.append(el('p', 'channel-empty', 'ჯერ არხი არ გაქვს — დაამატე პირველი ზედა ღილაკით.'));
    return;
  }
  if (!channels.length) {
    const emptyMsg = channelOnlyNew && !q && channelGroupFilter === 'all'
      ? 'ახალი ვიდეო არცერთ არხზე არ არის.'
      : 'ამ ფილტრით არხი ვერ მოიძებნა.';
    container.append(el('p', 'channel-empty', emptyMsg));
    return;
  }
  const order = (list) => (managingChannels ? list
    : channelSort === 'count' ? H.sortChannelsByUnreadCount(state, list)
    : H.sortChannelsUnreadFirst(state, list));
  const groupUnread = (list) => list.reduce((sum, c) => sum + S.unread(state, c.id), 0);
  const groups = S.channelGroups(state);
  if (!q && channelGroupFilter === 'all' && groups.length) {
    const sections = groups
      .map((group) => ({ group, items: channels.filter((c) => c.group === group) }))
      .filter((section) => section.items.length);
    if (channelSort === 'count') {
      sections.sort((a, b) => groupUnread(b.items) - groupUnread(a.items));
    }
    for (const { group, items } of sections) {
      appendGroupHeading(container, group, items.length, groupUnread(items));
      for (const channel of order(items)) container.append(buildChannelRow(channel));
    }
    const ungrouped = channels.filter((c) => !c.group);
    if (ungrouped.length) {
      appendGroupHeading(container, 'უჯგუფო', ungrouped.length, groupUnread(ungrouped));
      for (const channel of order(ungrouped)) container.append(buildChannelRow(channel));
    }
    return;
  }
  for (const channel of order(channels)) container.append(buildChannelRow(channel));
}

function syncChannelFades() {
  for (const list of document.querySelectorAll('.channel-list')) {
    const wrap = list.closest('.channel-scroll');
    if (!wrap) continue;
    wrap.classList.toggle('has-top', list.scrollTop > 2);
    wrap.classList.toggle('has-bottom', list.scrollTop + list.clientHeight < list.scrollHeight - 2);
  }
}

function renderGroupControls(groups) {
  const ungroupedCount = state.channels.filter((c) => !c.group).length;
  for (const id of ['#channel-group-filter', '#channel-group-filter-sheet']) {
    const sel = $(id);
    if (!sel) continue;
    sel.textContent = '';
    sel.append(new Option('ყველა ჯგუფი', 'all'));
    for (const group of groups) sel.append(new Option(group, group));
    if (ungroupedCount) sel.append(new Option(`უჯგუფო (${ungroupedCount})`, '__ungrouped__'));
    sel.value = channelGroupFilter;
  }
  const dl = $('#group-options');
  dl.textContent = '';
  for (const group of groups) {
    const option = document.createElement('option');
    option.value = group;
    dl.append(option);
  }
}

function renderChannels() {
  const groups = S.channelGroups(state);
  if (channelGroupFilter !== 'all' && channelGroupFilter !== '__ungrouped__' && !groups.includes(channelGroupFilter)) {
    channelGroupFilter = 'all';
  }
  if (channelGroupFilter === '__ungrouped__' && !state.channels.some((c) => !c.group)) {
    channelGroupFilter = 'all';
  }
  renderChannelList($('#channels'), channelQuery);
  renderChannelList($('#channels-mobile'), channelQuery);
  $('#chan-count').textContent = state.channels.length;
  const many = state.channels.length > 7;
  $('#channel-filter-wrap').hidden = !many;
  $('#channel-search-wrap').hidden = !many;
  const showGroups = groups.length > 0;
  $('#channel-group-filter-wrap').hidden = !showGroups;
  $('#channel-group-filter-sheet-wrap').hidden = !showGroups;
  const showUnreadSeg = state.channels.length > 0;
  $('#channel-unread-filter-wrap').hidden = !showUnreadSeg;
  $('#channel-unread-filter-sheet-wrap').hidden = !showUnreadSeg;
  $('#channel-sort-wrap').hidden = !showUnreadSeg;
  $('#channel-sort-sheet-wrap').hidden = !showUnreadSeg;
  const unreadChannels = state.channels.filter((c) => S.unread(state, c.id) > 0).length;
  for (const badgeId of ['#chan-new-count', '#chan-new-count-sheet']) {
    const b = $(badgeId);
    if (!b) continue;
    b.hidden = unreadChannels === 0;
    b.textContent = String(unreadChannels);
  }
  for (const btn of document.querySelectorAll('.chan-seg-btn')) {
    btn.setAttribute('aria-pressed', String((btn.dataset.chanFilter === 'new') === channelOnlyNew));
  }
  for (const btn of document.querySelectorAll('.chan-sort-btn')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.chanSort === channelSort));
  }
  renderGroupControls(groups);
  const current = state.settings.channel === 'all'
    ? null
    : state.channels.find((c) => c.id === state.settings.channel);
  $('#channel-picker-label').textContent = current ? current.title : 'ყველა არხი';
  syncManageMode();
  requestAnimationFrame(syncChannelFades);
}

function setChannelQuery(value) {
  channelQuery = value;
  for (const id of ['#channel-filter', '#channel-search']) {
    const input = $(id);
    if (input && input.value !== value) input.value = value;
  }
  renderChannels();
}

function openDialog(dialog) {
  if (dialog && !dialog.open) dialog.showModal();
}
function stopPlayerFrame() {
  activePlayerUrl = '';
  const frame = $('#player-frame');
  const current = frame && frame.getAttribute('src');
  if (current && current !== 'about:blank') frame.src = 'about:blank';
}
let activePlayerUrl = '';
function openPlayer(channel, video) {
  const safeId = encodeURIComponent(video.id);
  activePlayerUrl = `https://www.youtube.com/watch?v=${safeId}`;
  playerDialog.classList.toggle('is-short', !!video.short);
  $('#player-title').textContent = video.title;
  $('#player-channel').textContent = channel.title;
  $('#player-open').href = activePlayerUrl;
  $('#player-frame').src = `https://www.youtube-nocookie.com/embed/${safeId}?autoplay=1&rel=0`;
  openDialog(playerDialog);
  requestAnimationFrame(() => $('#player-close').focus());
}
function closeDialog(dialog) {
  if (!dialog || !dialog.open) return;
  dialog.close();
  if (dialog === addDialog) $('#add-open').setAttribute('aria-expanded', 'false');
  if (dialog === channelDialog) {
    $('#channel-picker-btn').setAttribute('aria-expanded', 'false');
    if (managingChannels) {
      managingChannels = false;
      syncManageMode();
    }
  }
  if (dialog === groupDialog) groupTargetId = null;
  if (dialog === playerDialog) stopPlayerFrame();
}
function openAddDialog() {
  setAddError('');
  openDialog(addDialog);
  $('#add-open').setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => $('#add-input').focus());
}
function openChannelDialog() {
  managingChannels = false;
  syncManageMode();
  setChannelQuery('');
  openDialog(channelDialog);
  $('#channel-picker-btn').setAttribute('aria-expanded', 'true');
  requestAnimationFrame(syncChannelFades);
}

function setGroupError(msg) {
  const box = $('#group-error');
  box.textContent = msg || '';
  box.hidden = !msg;
  $('#group-input').setAttribute('aria-invalid', msg ? 'true' : 'false');
}

function openGroupDialog(channel) {
  groupTargetId = channel.id;
  setGroupError('');
  $('#group-input').value = channel.group || '';
  openDialog(groupDialog);
  requestAnimationFrame(() => {
    const input = $('#group-input');
    input.focus();
    input.select();
  });
}

function resetFilters() {
  setChannelQuery('');
  channelGroupFilter = 'all';
  channelOnlyNew = false;
  channelSort = 'recent';
  state.settings.onlyNew = false;
  state.settings.q = '';
  state.settings.channel = 'all';
  persistSoon();
  render(true);
}

function setView(view) {
  const next = view === 'saved' ? 'saved' : 'feed';
  if ((state.settings.view || 'feed') === next) return;
  state.settings.view = next;
  persistSoon();
  render(true);
}

function makeMoreRow(remaining) {
  const li = el('li', 'more-row');
  const btn = el('button', 'btn', `მეტის ჩვენება (${remaining})`);
  btn.type = 'button';
  btn.addEventListener('click', loadMore);
  li.append(btn);
  return li;
}

function setupMoreObserver(active) {
  if (moreObserver) {
    moreObserver.disconnect();
    moreObserver = null;
  }
  if (!active || !('IntersectionObserver' in window)) return;
  const row = $('#videos .more-row');
  if (!row) return;
  moreObserver = new IntersectionObserver((entries) => {
    if (!row.isConnected) return;
    if (entries.some((entry) => entry.isIntersecting)) loadMore();
  }, { rootMargin: '800px 0px' });
  moreObserver.observe(row);
}

function loadMore() {
  if (shownCount >= lastRows.length) return;
  const next = H.pageRows(lastRows.slice(shownCount), H.PAGE_SIZE).rows;
  if (!next.length) return;
  const list = $('#videos');
  const more = list.querySelector('.more-row');
  const keepFocus = !!(more && more.contains(document.activeElement));
  if (more) more.remove();
  const start = shownCount;
  const frag = document.createDocumentFragment();
  next.forEach(({ channel, video }, i) => frag.append(buildCard(channel, video, start + i)));
  shownCount += next.length;
  list.append(frag);
  if (shownCount < lastRows.length) list.append(makeMoreRow(lastRows.length - shownCount));
  setupMoreObserver(shownCount < lastRows.length);
  if (keepFocus) {
    const btn = list.querySelector('.more-row button');
    if (btn) btn.focus({ preventScroll: true });
  }
}

function hasHeroCard() {
  return (state.settings.view || 'feed') === 'feed'
    && (state.settings.layout || 'grid') === 'grid'
    && state.settings.channel === 'all'
    && !state.settings.q.trim();
}

function buildCard(channel, video, index) {
  const isNew = S.isNew(channel, video);
  const trackedChannel = state.channels.some((c) => c.id === channel.id) && (state.videos[channel.id] || []).some((v) => v.id === video.id);
  const saved = S.isSaved(state, video.id);
  const card = el('li', `card ${isNew ? 'is-new' : 'is-seen'}`);
  const safeId = encodeURIComponent(video.id);
  const watch = `https://www.youtube.com/watch?v=${safeId}`;

  const shot = el('a', 'shot');
  shot.href = watch;
  shot.target = '_blank';
  shot.rel = 'noopener noreferrer';
  shot.setAttribute('aria-label', `დაკვრა: ${video.title}`);
  shot.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    openPlayer(channel, video);
  });
  const img = new Image();
  // Featured hero card on wide screens: try the hi-res thumbnail for a sharp hero
  // (skip for non-hero views and Shorts, which rarely have 16:9 maxresdefault thumbnails).
  img.src = (index === 0 && hasHeroCard() && !video.short && matchMedia('(min-width:981px)').matches)
    ? `https://i.ytimg.com/vi/${safeId}/maxresdefault.jpg`
    : (video.thumb || S.THUMB(video.id));
  img.alt = '';
  img.loading = index < 6 ? 'eager' : 'lazy';
  img.decoding = 'async';
  img.width = 320;
  img.height = 180;
  img.addEventListener('error', () => {
    const fb = S.THUMB(video.id);
    if (img.src !== fb) img.src = fb;
  }, { once: true });
  shot.append(img);
  if (isNew) shot.append(el('span', 'badge-new', 'ახალი'));
  const play = el('span', 'play');
  play.setAttribute('aria-hidden', 'true');
  play.append(iconEl('i-play', 'icon'));
  shot.append(play);
  const durationText = H.formatDuration(video.duration);
  if (durationText) shot.append(el('span', 'badge-dur', durationText));
  if (video.short) shot.append(el('span', 'badge-short', 'შორტი'));

  const body = el('div', 'card-body');
  const chLine = el('p', 'ch');
  const chBtn = el('button', 'ch-btn', channel.title);
  chBtn.type = 'button';
  chBtn.disabled = !state.channels.some((c) => c.id === channel.id);
  chBtn.title = chBtn.disabled
    ? 'არხი წაშლილია'
    : state.settings.channel === channel.id ? 'ყველა არხის ჩვენება' : `გაფილტვრა: ${channel.title}`;
  chBtn.addEventListener('click', () => {
    state.settings.channel = state.settings.channel === channel.id ? 'all' : channel.id;
    persistSoon();
    render(true);
  });
  chLine.append(chBtn);
  body.append(chLine);
  const heading = el('h2');
  const link = el('a', null, video.title);
  link.href = watch;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    openPlayer(channel, video);
  });
  heading.append(link);
  body.append(heading);

  const meta = el('p', 'meta');
  const rel = H.relTime(video.published);
  if (rel) {
    meta.append(el('span', 'meta-date', rel));
    meta.append(el('span', 'sep', '·'));
  }
  meta.append(el('span', 'meta-views', `${(Number(video.views) || 0).toLocaleString('ka-GE')} ნახვა`));
  const mark = el('button', 'mark', isNew ? 'ვნახე' : '✓ ნანახია');
  mark.type = 'button';
  mark.disabled = !trackedChannel;
  mark.dataset.seen = isNew ? '0' : '1';
  mark.dataset.channelId = channel.id;
  mark.dataset.videoId = video.id;
  mark.setAttribute('aria-pressed', String(!isNew));
  mark.title = !trackedChannel ? 'ვიდეო არხის მიმდინარე სიაში აღარ არის' : isNew ? 'ნანახად მონიშვნა' : 'ნანახიდან მოხსნა';
  mark.setAttribute('aria-label', `${isNew ? 'ნანახად მონიშნე' : 'ნანახიდან მოხსენი'}: ${video.title}`);
  mark.addEventListener('click', () => {
    const changed = S.toggleSeen(state, channel.id, video.id);
    if (!changed) {
      toast('ვიდეო ვეღარ მოინიშნა — არხის მიმდინარე სიაში აღარ არის');
      return;
    }
    persistSoon();
    render();
  });
  const save = el('button', 'save');
  save.type = 'button';
  save.dataset.channelId = channel.id;
  save.dataset.videoId = video.id;
  save.setAttribute('aria-pressed', String(saved));
  save.title = saved ? 'შენახულიდან წაშლა' : 'შენახვა Watch Later-ში';
  save.setAttribute('aria-label', `${saved ? 'შენახულიდან წაშალე' : 'შეინახე Watch Later-ში'}: ${video.title}`);
  save.append(iconEl('i-bookmark', 'icon icon-sm'));
  save.addEventListener('click', () => {
    const nowSaved = S.toggleSaved(state, channel, video);
    persistSoon();
    toast(nowSaved ? 'შენახულია Watch Later-ში' : 'ამოღებულია შენახულიდან');
    render();
  });
  const copy = el('button', 'copy');
  copy.type = 'button';
  copy.title = 'YouTube-ლინკის კოპირება';
  copy.setAttribute('aria-label', `YouTube-ლინკის კოპირება: ${video.title}`);
  copy.append(iconEl('i-copy', 'icon icon-sm'));
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(watch);
      toast('ლინკი დაკოპირებულია');
    } catch (_) {
      toast('კოპირება ვერ მოხდა — გახსენი ვიდეო და დააკოპირე იქიდან');
    }
  });

  // ღილაკები ცალკე ზოლში — ყოველთვის ერთ ხაზზე, meta-ს ტექსტს აღარ უზიარებს ადგილს
  const acts = el('div', 'card-acts');
  acts.append(mark, save, copy);

  body.append(meta, acts);
  card.append(shot, body);
  return card;
}

function renderVideos(resetPaging = false) {
  const list = $('#videos');
  const rows = H.filterRows(state);
  lastRows = rows;
  if (resetPaging) shownCount = 0;
  $('#count').textContent = `${rows.length} ვიდეო`;

  const isList = (state.settings.layout || 'grid') === 'list';
  list.classList.toggle('is-list', isList);
  list.classList.toggle('has-hero', hasHeroCard() && rows.length > 0);
  list.textContent = '';
  list.classList.toggle('enter', enterNext);
  if (enterNext) enterNext = false;

  // Skeleton tiles while the first batch of data is in flight (fresh add / import).
  if (!rows.length && (busy || adding)) {
    setupMoreObserver(false);
    for (let i = 0; i < 6; i++) {
      const sk = el('li', 'card skeleton');
      sk.setAttribute('aria-hidden', 'true');
      const shot = el('div', 'shot');
      const body = el('div', 'card-body');
      body.append(el('div', 'bar bar-ch'), el('div', 'bar bar-t1'), el('div', 'bar bar-t2'), el('div', 'bar bar-meta'));
      sk.append(shot, body);
      list.append(sk);
    }
    return;
  }

  const page = H.pageRows(rows, Math.max(shownCount, H.PAGE_SIZE));
  const frag = document.createDocumentFragment();
  page.rows.forEach(({ channel, video }, index) => frag.append(buildCard(channel, video, index)));
  shownCount = page.rows.length;
  list.append(frag);
  if (page.hasMore) list.append(makeMoreRow(page.total - shownCount));
  setupMoreObserver(page.hasMore);

  if (!rows.length) {
    if (state.settings.view === 'saved') {
      const hasFilters = state.settings.onlyNew || state.settings.q.trim() || state.settings.channel !== 'all';
      const msg = hasFilters
        ? 'შენახულ ვიდეოებში ამ ფილტრით ვერაფერი მოიძებნა.'
        : 'ჯერ არაფერი გაქვს შენახული — ნაკადში ბარათზე სანიშნეს დააჭირე.';
      const actions = [];
      if (hasFilters) actions.push({ label: 'ფილტრების გასუფთავება', onClick: resetFilters });
      actions.push({ label: 'ნაკადზე დაბრუნება', onClick: () => setView('feed') });
      setStatus(msg, 'empty', actions);
    } else if (!state.channels.length) setStatus('ჯერ არხი არ გაქვს — დაამატე პირველი და აქ მხოლოდ მისი ახალი ვიდეოები გამოჩნდება.', 'empty', [{ label: 'არხის დამატება', onClick: openAddDialog }]);
    else {
      const msg = state.settings.onlyNew
        ? 'ახალი ვიდეო ჯერ არ არის. გამორთე „მხოლოდ ახალი“ ძველის სანახავად.'
        : 'ამ ფილტრით ვიდეო არ მოიძებნა.';
      setStatus(msg, 'empty', [{ label: 'ფილტრების გასუფთავება', onClick: resetFilters }]);
    }
  } else {
    setStatus(busy ? (refreshProgress || 'იტვირთება…') : '');
  }
}

function captureFocus() {
  const active = document.activeElement;
  if (!active || !active.dataset) return null;
  if ((active.classList.contains('mark') || active.classList.contains('save')) && active.dataset.videoId && active.dataset.channelId) {
    const kind = active.classList.contains('save') ? 'save' : 'mark';
    return { sel: `.${kind}[data-channel-id="${CSS.escape(active.dataset.channelId)}"][data-video-id="${CSS.escape(active.dataset.videoId)}"]` };
  }
  if (active.dataset.channelId) {
    return { sel: `[data-channel-id="${CSS.escape(active.dataset.channelId)}"]` };
  }
  if (active.dataset.removeChannelId) {
    return { sel: `[data-remove-channel-id="${CSS.escape(active.dataset.removeChannelId)}"]` };
  }
  return null;
}

function render(resetPaging = false) {
  const focusTarget = captureFocus();
  renderChannels();
  renderVideos(resetPaging);
  const totalUnread = S.unread(state);
  const scopeUnread = S.unread(state, state.settings.channel);
  const badge = $('#unread');
  badge.hidden = !scopeUnread;
  badge.textContent = String(scopeUnread);
  const savedView = state.settings.view === 'saved';
  const savedCount = Array.isArray(state.saved) ? state.saved.length : 0;
  document.title = savedView
    ? `${savedCount ? `(${savedCount}) ` : ''}შენახული — ჩემი არხები`
    : `${totalUnread ? `(${totalUnread}) ` : ''}ჩემი არხები`;
  for (const tab of document.querySelectorAll('.feed-tab')) {
    tab.setAttribute('aria-pressed', String((tab.dataset.view === 'saved') === savedView));
  }
  const savedBadge = $('#saved-count');
  savedBadge.hidden = !savedCount;
  savedBadge.textContent = String(savedCount);
  $('#only-new').checked = state.settings.onlyNew;
  $('#search').value = state.settings.q;
  const current = state.settings.channel === 'all'
    ? null
    : state.channels.find((c) => c.id === state.settings.channel);
  $('#feed-scope').textContent = savedView
    ? (current ? `შენახული: ${current.title}` : 'შენახული ვიდეოები')
    : (current ? current.title : 'ყველა არხი');
  const refreshed = state.settings.lastRefreshAt ? H.relTime(state.settings.lastRefreshAt) : '';
  $('#last-refresh').textContent = refreshed ? `განახლდა ${refreshed}` : 'ჯერ არ განახლებულა';
  const isList = (state.settings.layout || 'grid') === 'list';
  const layoutLabel = isList ? 'ბადის ხედი' : 'სიის ხედი';
  const layoutIcon = isList ? '#i-grid' : '#i-list';
  for (const [btnId, labelId] of [['#layout-toggle', null], ['#layout-toggle-mobile', '#layout-toggle-mobile-label']]) {
    const btn = $(btnId);
    if (!btn) continue;
    btn.setAttribute('aria-pressed', String(isList));
    btn.setAttribute('aria-label', layoutLabel);
    if (!labelId) btn.title = layoutLabel;
    const use = btn.querySelector('use');
    if (use) use.setAttribute('href', layoutIcon);
    if (labelId && $(labelId)) $(labelId).textContent = layoutLabel;
  }
  const markLabel = state.settings.channel === 'all' ? 'ყველა ნანახად' : 'არხი ნანახად';
  const markAria = savedView
    ? 'შენახულ ხედში მიუწვდომელია'
    : state.settings.channel === 'all'
      ? 'ყველა ვიდეო ნანახად მონიშნე'
      : 'ამ არხის ყველა ვიდეო ნანახად მონიშნე';
  for (const [btnId, labelId] of [['#mark-all', '#mark-all-label'], ['#mark-all-mobile', '#mark-all-mobile-label']]) {
    const btn = $(btnId);
    if (!btn) continue;
    btn.disabled = savedView || scopeUnread === 0;
    btn.setAttribute('aria-label', markAria);
    const label = $(labelId);
    if (label) label.textContent = markLabel;
  }
  if (focusTarget) {
    const elToFocus = [...document.querySelectorAll(focusTarget.sel)].find((n) => n.getClientRects().length);
    if (elToFocus) elToFocus.focus({ preventScroll: true });
  }
}

function syncPayload(src = state) {
  return S.syncPayloadState(src);
}

function updateSyncUi(override) {
  const status = $('#sync-status');
  if (!status) return;
  if (override) {
    status.textContent = override;
  } else if (!syncCfg.key) {
    status.textContent = 'სინქრონიზაცია გამორთულია';
  } else if (syncCfg.lastSyncAt) {
    status.textContent = `სინქრონიზებულია · ${H.relTime(syncCfg.lastSyncAt)}`;
  } else {
    status.textContent = 'ჯერ არ სინქრონიზებულა';
  }
  $('#sync-off').hidden = !syncCfg.key;
  const input = $('#sync-key');
  if (input && document.activeElement !== input) input.value = syncCfg.key;
}

function httpErrorCode(res) {
  const code = (res.data && res.data.error) || 'SYNC_FAILED';
  const detail = res.data && res.data.detail ? ` ${res.data.detail}` : '';
  return `${code}${detail} HTTP_${res.status}`;
}

function syncErrorText(error) {
  const code = String((error && error.message) || '');
  const name = String((error && error.name) || '');
  if (code === 'UNAUTHORIZED') return 'კოდი არასწორია';
  if (code === 'SYNC_NOT_CONFIGURED') return 'სერვერზე სინქრონიზაცია გამორთულია';
  if (code === 'SYNC_CONFLICT') return 'კონფლიქტი — სცადე ხელახლა';
  if (code.startsWith('TOO_LARGE') || code.endsWith('HTTP_413')) return 'მონაცემები ძალიან დიდია სინქრონიზაციისთვის';
  if (name === 'TimeoutError' || name === 'AbortError' || code === 'Failed to fetch') return 'ინტერნეტმა დააგვიანა — სცადე ხელახლა';
  return code ? `სინქრონიზაცია ვერ მოხდა (${code})` : 'სინქრონიზაცია ვერ მოხდა';
}

async function syncRequest(method, body) {
  const res = await fetch('/api/sync', {
    method,
    headers: { 'x-sync-key': syncCfg.key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: H.timeoutSignal(15000)
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function applyMerged(merged) {
  state.channels = merged.channels;
  state.videos = merged.videos;
  state.saved = merged.saved;
  state.deletedChannels = merged.deletedChannels || {};
  state.deletedSaved = merged.deletedSaved || {};
}

async function syncNow({ silent = false } = {}) {
  if (syncing) return;
  if (!syncCfg.key) {
    if (!silent) toast('ჩაწერე სინქრონიზაციის კოდი');
    return;
  }
  syncing = true;
  let dirty = false;
  updateSyncUi('სინქრონდება…');
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const got = await syncRequest('GET');
      if (got.status === 401) throw new Error('UNAUTHORIZED');
      if (got.status !== 200) throw new Error(httpErrorCode(got));
      const merged = S.mergeStates(state, got.data.state);
      const mergedJson = JSON.stringify(syncPayload(merged));
      const remoteJson = got.data.state === null ? null : JSON.stringify(got.data.state);
      applyMerged(merged);
      dirty = true;
      if (remoteJson !== mergedJson) {
        const put = await syncRequest('PUT', { rev: got.data.rev, state: syncPayload() });
        if (put.status === 409) {
          applyMerged(S.mergeStates(state, put.data.state));
          continue;
        }
        if (put.status !== 200) throw new Error(httpErrorCode(put));
      }
      syncCfg.lastSyncAt = new Date().toISOString();
      saveSyncCfg();
      if (!S.save(state)) toast('მეხსიერება აივსო — წაშალე ძველი არხი ან გააკეთე ექსპორტი');
      dirty = false;
      render();
      updateSyncUi();
      if (!silent) toast('სინქრონიზებულია');
      lastAutoSync = Date.now();
      return;
    }
    throw new Error('SYNC_CONFLICT');
  } catch (error) {
    if (dirty) {
      S.save(state);
      render();
    }
    updateSyncUi(syncErrorText(error));
    if (!silent) toast(syncErrorText(error));
  } finally {
    syncing = false;
    if (pendingSync) {
      pendingSync = false;
      autoSync();
    }
  }
}

function autoSync() {
  if (!syncCfg.key) return;
  if (syncing) {
    pendingSync = true;
    return;
  }
  const wait = SYNC_MIN_GAP - (Date.now() - lastAutoSync);
  if (wait > 0) {
    if (!syncTimer) {
      syncTimer = setTimeout(() => {
        syncTimer = null;
        autoSync();
      }, wait);
    }
    return;
  }
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  lastAutoSync = Date.now();
  syncNow({ silent: true });
}

function flushSync() {
  if (!syncCfg.key) return;
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (syncing) {
    pendingSync = true;
    return;
  }
  lastAutoSync = 0;
  autoSync();
}

let adding = false;
async function addChannel(raw) {
  if (adding) return;
  adding = true;
  const input = $('#add-input');
  const submitBtn = $('#add-form button[type="submit"]');
  const submitLabel = submitBtn.textContent;
  input.disabled = true;
  submitBtn.disabled = true;
  submitBtn.setAttribute('aria-busy', 'true');
  submitBtn.textContent = 'მოწმდება…';
  setAddError('');
  try {
    const data = await api(raw);
    if (!S.addChannel(state, data.channel)) {
      input.value = '';
      setAddError('ეს არხი უკვე დამატებულია.');
      return;
    }
    S.addVideos(state, data.channel.id, data.items, { approximateDates: data.source === 'html' });
    persistNow();
    input.value = '';
    adding = false;
    replayEnter();
    render(true);
    closeDialog(addDialog);
    toast(`დამატებულია: ${data.channel.title || data.channel.id}`);
  } catch (error) {
    const reason = error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'UPSTREAM_TIMEOUT' : error.message;
    const map = {
      CHANNEL_NOT_FOUND: 'არხი ვერ მოიძებნა — შეამოწმე ლინკი.',
      BAD_HOST: 'მხოლოდ youtube.com ლინკები.',
      BAD_PATH: 'ეს ლინკი არხს არ ჰგავს. გამოიყენე @handle ან /channel/UC… ლინკი.',
      BAD_URL: 'ლინკი არასწორია.',
      EMPTY: 'ჩასვი არხის ლინკი.',
      REQUEST_FAILED: 'სერვერმა ვერ უპასუხა — სცადე ხელახლა.',
      UPSTREAM_TIMEOUT: 'YouTube-მა დააგვიანა — სცადე ხელახლა.',
      FEED_INVALID: 'არხის ფიდი დროებით მიუწვდომელია.',
      FEED_FAILED: 'YouTube-ის ფიდ-სერვერი დროებით ავარიულია — სცადე რამდენიმე წუთში.'
    };
    setAddError(map[reason] || `დამატება ვერ მოხდა (${reason}).`);
  } finally {
    adding = false;
    input.disabled = false;
    submitBtn.disabled = false;
    submitBtn.removeAttribute('aria-busy');
    submitBtn.textContent = submitLabel;
  }
}

async function refresh(force, retryIds = null) {
  if (busy || !state.channels.length) return;
  if (!force && state.settings.lastRefreshAt && Date.now() - new Date(state.settings.lastRefreshAt).getTime() < TTL) {
    return;
  }
  const retrySet = retryIds && retryIds.size ? retryIds : null;
  const targets = retrySet ? state.channels.filter((c) => retrySet.has(c.id)) : [...state.channels];
  if (!targets.length) return;

  busy = true;
  const epoch = stateEpoch;
  const refreshBtn = $('#refresh');
  refreshBtn.disabled = true;
  refreshBtn.setAttribute('aria-busy', 'true');
  refreshProgress = `მოწმდება 0/${targets.length}…`;
  setStatus(refreshProgress);
  renderVideos(); // skeleton tiles if there is nothing to show yet

  const failures = [];
  let failedIds = null;
  let succeeded = 0;
  let done = 0;
  let renderTimer = null;
  const queueRender = () => {
    if (renderTimer) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      if (epoch === stateEpoch) render();
    }, 120);
  };
  const markFailed = (channel) => {
    failures.push(channel.title);
    if (!failedIds) failedIds = new Set();
    failedIds.add(channel.id);
  };

  // One serverless call resolves up to 10 channels in parallel, so 120
  // channels take 12 requests (3 in flight) instead of 120 sequential calls.
  const queue = H.chunk(targets.map((c) => c.id), 10);
  const worker = async () => {
    while (queue.length) {
      const ids = queue.shift();
      let results = null;
      try {
        results = await apiBatch(ids);
      } catch (_) {
        // whole batch failed: every id below is recorded as a failure
      }
      if (epoch !== stateEpoch) return;
      let changed = false;
      for (const id of ids) {
        const channel = state.channels.find((c) => c.id === id);
        if (!channel) continue;
        const result = results && results[id];
        if (!result || !result.ok) {
          markFailed(channel);
          continue;
        }
        S.renameChannel(state, channel.id, result.channel && result.channel.title);
        S.addVideos(state, channel.id, result.items, { approximateDates: result.source === 'html' });
        succeeded++;
        changed = true;
      }
      done += ids.length;
      refreshProgress = `მოწმდება ${Math.min(done, targets.length)}/${targets.length}…`;
      if (changed) persistSoon();
      queueRender();
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  } finally {
    if (renderTimer) clearTimeout(renderTimer);
    refreshBtn.disabled = false;
    refreshBtn.removeAttribute('aria-busy');
    refreshProgress = '';
    busy = false;
  }
  if (epoch !== stateEpoch) {
    // state was replaced (import/reset) while we were in flight — do not touch it
    return;
  }
  if (succeeded > 0 || failures.length === 0) state.settings.lastRefreshAt = new Date().toISOString();
  persistNow();
  render();
  if (failures.length) {
    toast(`ვერ ჩაიტვირთა: ${failures.slice(0, 3).join(', ')}${failures.length > 3 ? '…' : ''}`, {
      label: 'თავიდან ცდა',
      onClick: () => refresh(true, failedIds)
    });
  } else if (state.channels.length) {
    toast('განახლებულია');
  }
}

$('#add-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = $('#add-input').value.trim();
  if (!value) {
    setAddError('ჩასვი არხის ლინკი.');
    $('#add-input').focus();
    return;
  }
  addChannel(value);
});

$('#add-open').addEventListener('click', openAddDialog);
$('#channel-picker-btn').addEventListener('click', openChannelDialog);
function toggleManageMode() {
  managingChannels = !managingChannels;
  renderChannels();
}
$('#manage-channels').addEventListener('click', toggleManageMode);
$('#manage-channels-sheet').addEventListener('click', toggleManageMode);
document.querySelectorAll('.chan-seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const next = btn.dataset.chanFilter === 'new';
    if (channelOnlyNew === next) return;
    channelOnlyNew = next;
    renderChannels();
  });
});
document.querySelectorAll('.chan-sort-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const next = btn.dataset.chanSort === 'count' ? 'count' : 'recent';
    if (channelSort === next) return;
    channelSort = next;
    renderChannels();
  });
});
$('#channel-filter').addEventListener('input', (event) => setChannelQuery(event.target.value));
$('#channel-search').addEventListener('input', (event) => setChannelQuery(event.target.value));
for (const selId of ['#channel-group-filter', '#channel-group-filter-sheet']) {
  const sel = $(selId);
  if (!sel) continue;
  sel.addEventListener('change', (event) => {
    channelGroupFilter = event.target.value;
    renderChannels();
  });
}
document.querySelectorAll('.feed-tab').forEach((tab) => {
  tab.addEventListener('click', () => setView(tab.dataset.view));
});

$('#group-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!groupTargetId) { closeDialog(groupDialog); return; }
  const target = state.channels.find((c) => c.id === groupTargetId);
  if (!target) {
    setGroupError('არხი ვერ მოიძებნა.');
    return;
  }
  const raw = $('#group-input').value;
  const focusId = groupTargetId;
  S.setChannelGroup(state, groupTargetId, raw);
  persistNow();
  closeDialog(groupDialog);
  render(true);
  const btn = [...document.querySelectorAll('.channel-group-btn')].find((n) =>
    n.dataset.groupChannelId === focusId && n.getClientRects().length
  );
  if (btn) btn.focus({ preventScroll: true });
  toast(raw.trim() ? 'ჯგუფი შენახულია' : 'არხი უჯგუფოა');
});
document.querySelectorAll('.channel-list').forEach((list) => {
  list.addEventListener('scroll', syncChannelFades, { passive: true });
});
addEventListener('resize', syncChannelFades);

for (const dialog of [addDialog, channelDialog, groupDialog, playerDialog]) {
  if (!dialog) continue;
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog(dialog);
  });
  for (const btn of dialog.querySelectorAll('[data-dialog-close]')) {
    btn.addEventListener('click', () => closeDialog(dialog));
  }
}
addDialog.addEventListener('close', () => $('#add-open').setAttribute('aria-expanded', 'false'));
channelDialog.addEventListener('close', () => {
  $('#channel-picker-btn').setAttribute('aria-expanded', 'false');
  if (managingChannels) {
    managingChannels = false;
    renderChannels();
  }
});
groupDialog.addEventListener('close', () => { groupTargetId = null; });
playerDialog.addEventListener('close', stopPlayerFrame);

$('#refresh').addEventListener('click', () => refresh(true));

function markAllSeen() {
  if (state.settings.view === 'saved') return;
  const ids = S.channelIds(state);
  if (!ids.length || S.unread(state, state.settings.channel) === 0) return;
  const snapshot = H.snapshotSeenState(state, ids);
  const now = new Date().toISOString();
  for (const id of ids) S.markChannelSeen(state, id, now);
  persistSoon();
  render();
  toast(state.settings.channel === 'all' ? 'ყველა არხი ნანახად აღნიშნულია' : 'არხი ნანახად აღნიშნულია', {
    label: 'გაუქმება',
    onClick: () => {
      H.restoreSeenState(state, snapshot);
      persistSoon();
      render();
      toast('მონიშვნა გაუქმებულია');
    }
  });
}

$('#player-copy').addEventListener('click', async () => {
  if (!activePlayerUrl) return;
  try {
    await navigator.clipboard.writeText(activePlayerUrl);
    toast('ლინკი დაკოპირებულია');
  } catch (_) {
    toast('კოპირება ვერ მოხდა — გამოიყენე „YouTube-ზე გახსნა“');
  }
});

// Swipe-to-dismiss for the mobile channel picker bottom sheet.
(() => {
  const card = channelDialog.querySelector('.dialog-card');
  const handle = channelDialog.querySelector('.sheet-handle');
  const head = channelDialog.querySelector('.dialog-head');
  let startY = 0;
  let dy = 0;
  let dragging = false;
  const onStart = (e) => {
    if (!channelDialog.open || !window.matchMedia('(max-width: 980px)').matches) return;
    if (e.target.closest('button, input, select')) return;
    startY = e.touches[0].clientY;
    dy = 0;
    dragging = true;
    channelDialog.classList.add('is-dragging');
  };
  const onMove = (e) => {
    if (!dragging) return;
    dy = Math.max(0, e.touches[0].clientY - startY);
    card.style.transform = dy ? `translateY(${dy}px)` : '';
  };
  const onEnd = () => {
    if (!dragging) return;
    dragging = false;
    channelDialog.classList.remove('is-dragging');
    card.style.transform = '';
    if (dy > 80) closeDialog(channelDialog);
    dy = 0;
  };
  for (const elZone of [handle, head]) {
    if (!elZone) continue;
    elZone.addEventListener('touchstart', onStart, { passive: true });
    elZone.addEventListener('touchmove', onMove, { passive: true });
    elZone.addEventListener('touchend', onEnd);
    elZone.addEventListener('touchcancel', onEnd);
  }
})();

function toggleLayout() {
  state.settings.layout = (state.settings.layout || 'grid') === 'list' ? 'grid' : 'list';
  persistSoon();
  render();
}
$('#layout-toggle').addEventListener('click', toggleLayout);
$('#layout-toggle-mobile').addEventListener('click', () => {
  $('#toolbar-more').open = false;
  toggleLayout();
});

$('#mark-all').addEventListener('click', markAllSeen);
$('#mark-all-mobile').addEventListener('click', () => {
  $('#toolbar-more').open = false;
  markAllSeen();
});

function setOnlyNew(value) {
  state.settings.onlyNew = value;
  persistSoon();
  render(true);
}

$('#only-new').addEventListener('change', (event) => setOnlyNew(event.target.checked));

$('#search').addEventListener('input', (event) => {
  state.settings.q = event.target.value;
  persistSoon();
  renderVideos(true);
});

const toolbar = $('.toolbar');
const searchToggle = $('#search-toggle');
function openSearch() {
  toolbar.classList.add('is-search-open');
  searchToggle.setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => $('#search').focus());
}
function clearSearch() {
  if (!state.settings.q) return;
  state.settings.q = '';
  $('#search').value = '';
  persistSoon();
  renderVideos(true);
}
function closeSearch(clear = false) {
  if (!toolbar.classList.contains('is-search-open')) return;
  toolbar.classList.remove('is-search-open');
  searchToggle.setAttribute('aria-expanded', 'false');
  if (clear) clearSearch();
  searchToggle.focus({ preventScroll: true });
}
searchToggle.addEventListener('click', () => {
  if (toolbar.classList.contains('is-search-open')) closeSearch(true);
  else openSearch();
});

document.addEventListener('click', (event) => {
  const more = $('#toolbar-more');
  if (more && more.open && !more.contains(event.target)) more.open = false;
});

function closePanel(restoreFocus = false) {
  const panel = $('#settings');
  if (panel.hidden) return;
  panel.hidden = true;
  const toggle = $('#settings-toggle');
  toggle.setAttribute('aria-expanded', 'false');
  if (restoreFocus) toggle.focus();
}

$('#settings-toggle').addEventListener('click', () => {
  const panel = $('#settings');
  if (panel.hidden) {
    panel.hidden = false;
    $('#settings-toggle').setAttribute('aria-expanded', 'true');
    updateSyncUi();
    $('#settings-close').focus();
  } else {
    closePanel(true);
  }
});

$('#settings-close').addEventListener('click', () => closePanel(true));

$('#sync-now').addEventListener('click', () => {
  const value = $('#sync-key').value.trim();
  if (!value) {
    toast('ჩაწერე სინქრონიზაციის კოდი');
    $('#sync-key').focus();
    return;
  }
  if (value !== syncCfg.key) {
    syncCfg = { key: value, lastSyncAt: null };
    saveSyncCfg();
  }
  syncNow();
});

$('#sync-key').addEventListener('change', (event) => {
  const value = event.target.value.trim();
  if (value === syncCfg.key) return;
  syncCfg = { key: value, lastSyncAt: null };
  saveSyncCfg();
  updateSyncUi();
  if (value) syncNow({ silent: true });
});

$('#sync-off').addEventListener('click', () => {
  clearTimeout(syncTimer);
  syncTimer = null;
  pendingSync = false;
  syncCfg = { key: '', lastSyncAt: null };
  try { localStorage.removeItem(SYNC_STORE); } catch (_) {}
  $('#sync-key').value = '';
  updateSyncUi();
  toast('სინქრონიზაცია გამორთულია');
});

document.addEventListener('click', (event) => {
  const panel = $('#settings');
  if (panel.hidden) return;
  if (panel.contains(event.target) || $('#settings-toggle').contains(event.target)) return;
  closePanel();
});

$('#export').addEventListener('click', () => {
  persistNow();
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
    cancelPersist();
    stateEpoch++;
    state = S.importState(data, state.settings);
    state.settings.channel = 'all';
    state.settings.q = '';
    persistNow();
    replayEnter();
    render(true);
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
  cancelPersist();
  stateEpoch++;
  S.clear();
  state = S.load();
  replayEnter();
  render(true);
  toast('გასუფთავებულია');
});

document.addEventListener('keydown', (event) => {
  const active = document.activeElement;
  const typing = !!(active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
  if (event.key === 'Escape') {
    if (playerDialog.open) { closeDialog(playerDialog); return; }
    if (groupDialog.open) { closeDialog(groupDialog); return; }
    if (addDialog.open) { closeDialog(addDialog); return; }
    if (channelDialog.open) { closeDialog(channelDialog); return; }
    const more = $('#toolbar-more');
    if (more && more.open) { more.open = false; return; }
    if (toolbar.classList.contains('is-search-open')) { closeSearch(true); return; }
    const panelOpen = !$('#settings').hidden;
    closePanel(panelOpen);
    if (typing) active.blur();
    return;
  }
  if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === '/') { event.preventDefault(); openSearch(); return; }
  if (event.code === 'KeyR' || event.key.toLowerCase() === 'r') { refresh(true); return; }
  if ((event.code === 'KeyM' || event.key.toLowerCase() === 'm') && state.settings.view !== 'saved' && S.unread(state, state.settings.channel) > 0) {
    markAllSeen();
    return;
  }
  const navKey = event.key.toLowerCase();
  const isNext = event.code === 'KeyJ' || navKey === 'j';
  const isPrev = event.code === 'KeyK' || navKey === 'k';
  if (isNext || isPrev) {
    const links = [...document.querySelectorAll('#videos .card:not(.skeleton) h2 a')];
    if (!links.length) return;
    const current = links.indexOf(document.activeElement);
    let next = isNext ? (current < 0 ? 0 : current + 1) : (current < 0 ? links.length - 1 : current - 1);
    next = Math.max(0, Math.min(links.length - 1, next));
    event.preventDefault();
    links[next].focus({ preventScroll: false });
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    persistNow();
    // აპიდან გასვლისას (განსაკუთრებით iOS PWA-ზე) ცვლილება მაშინვე ავიდეს ღრუბელში:
    // ფონურ რეჟიმში ტაიმერები იჩერება და დაყოვნებული სინქი ვერ ასწრებს.
    flushSync();
    return;
  }
  // Re-render even when the TTL hasn't expired so relative timestamps
  // ("განახლდა: 5 წთ", video ages) don't sit stale for hours.
  render();
  refresh(false);
  autoSync();
});
addEventListener('pagehide', () => {
  persistNow();
  flushSync();
});

if ('serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

render();
updateSyncUi();
if (syncCfg.key) setTimeout(() => syncNow({ silent: true }), 1200);
refresh(false);
