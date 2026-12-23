const KEY = 'ytk.v1';
const CAP = 20;
const SAVED_CAP = 500;
const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);

function safeChannelUrl(rawUrl, id) {
  const fallback = `https://www.youtube.com/channel/${id}`;
  if (typeof rawUrl !== 'string' || !rawUrl) return fallback;
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:' && YT_HOSTS.has(u.hostname.toLowerCase()) ? rawUrl : fallback;
  } catch (_) {
    return fallback;
  }
}

function safeThumbUrl(rawThumb, id) {
  const fallback = THUMB(id);
  if (typeof rawThumb !== 'string' || !rawThumb) return fallback;
  try {
    const u = new URL(rawThumb);
    const host = u.hostname.toLowerCase();
    return u.protocol === 'https:' && (host === 'ytimg.com' || host.endsWith('.ytimg.com')) ? rawThumb : fallback;
  } catch (_) {
    return fallback;
  }
}

const blankSettings = () => ({ onlyNew: false, channel: 'all', q: '', lastRefreshAt: null, view: 'feed', layout: 'grid' });

const blank = () => ({
  v: 1,
  channels: [],
  videos: {},
  saved: [],
  deletedChannels: {},
  deletedSaved: {},
  settings: blankSettings()
});

const TOMBSTONE_CAP = 500;

function normalizeGroupName(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

function normalizeTombstones(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = [];
  for (const [id, at] of Object.entries(raw)) {
    if (typeof id !== 'string' || !id) continue;
    const iso = normalizeIso(at);
    if (iso) entries.push([id, iso]);
  }
  entries.sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const out = {};
  for (const [id, iso] of entries.slice(0, TOMBSTONE_CAP)) out[id] = iso;
  return out;
}

function bumpAfter(nowIso, prevIso) {
  const clean = normalizeIso(nowIso) || new Date().toISOString();
  if (!prevIso || clean > prevIso) return clean;
  const ms = Date.parse(prevIso);
  return Number.isFinite(ms) ? new Date(ms + 1).toISOString() : clean;
}

function normalizeIdList(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const id of raw) {
    if (typeof id === 'string' && id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
      if (out.length >= CAP) break;
    }
  }
  return out;
}

function normalizeOverrides(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = [];
  for (const [id, at] of Object.entries(raw)) {
    if (typeof id !== 'string' || !id) continue;
    const iso = normalizeIso(at);
    if (iso) entries.push([id, iso]);
  }
  entries.sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const out = {};
  for (const [id, iso] of entries.slice(0, CAP)) out[id] = iso;
  return out;
}

function normalizeChannel(raw) {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
  const seenIds = normalizeIdList(raw.seenIds);
  const seenSet = new Set(seenIds);
  const unseenIds = normalizeIdList(raw.unseenIds).filter((id) => !seenSet.has(id));
  const overrideAt = normalizeOverrides(raw.overrideAt);
  return {
    id: raw.id,
    title: String(raw.title || raw.id).trim() || raw.id,
    url: safeChannelUrl(raw.url, raw.id),
    group: normalizeGroupName(raw.group),
    groupAt: normalizeIso(raw.groupAt),
    addedAt: normalizeIso(raw.addedAt) || new Date().toISOString(),
    lastSeenAt: normalizeIso(raw.lastSeenAt),
    seenIds,
    unseenIds,
    overrideAt
  };
}

export const THUMB = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

// Canonical ISO-Z so isNew/markSeen/sort string comparisons stay consistent
// even when imported data uses a different UTC offset notation.
function normalizeIso(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function normalizeDuration(raw) {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function normalizeVideo(raw) {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
  return {
    id: raw.id,
    title: String(raw.title || raw.id),
    published: normalizeIso(raw.published) || '',
    views: Number(raw.views) || 0,
    thumb: safeThumbUrl(raw.thumb, raw.id),
    duration: normalizeDuration(raw.duration),
    short: !!raw.short
  };
}

const newestFirst = (a, b) => (a.published < b.published ? 1 : a.published > b.published ? -1 : 0);

function normalizeSaved(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item.videoId !== 'string' || !item.videoId || seen.has(item.videoId)) continue;
    seen.add(item.videoId);
    out.push({
      channelId: typeof item.channelId === 'string' ? item.channelId : '',
      channelTitle: String(item.channelTitle || '').trim() || 'არხი',
      videoId: item.videoId,
      title: String(item.title || item.videoId),
      published: normalizeIso(item.published) || '',
      views: Number(item.views) || 0,
      thumb: safeThumbUrl(item.thumb, item.videoId),
      duration: normalizeDuration(item.duration),
      short: !!item.short,
      savedAt: normalizeIso(item.savedAt) || new Date().toISOString()
    });
    if (out.length >= SAVED_CAP) break;
  }
  return out;
}

function normalizeVideos(raw, channels) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  const validIds = Array.isArray(channels) ? new Set(channels.map((c) => c.id)) : null;
  for (const [channelId, list] of Object.entries(raw)) {
    if ((validIds && !validIds.has(channelId)) || !Array.isArray(list)) continue;
    const seen = new Set();
    out[channelId] = list
      .map(normalizeVideo)
      .filter((v) => v && !seen.has(v.id) && seen.add(v.id))
      .sort(newestFirst)
      .slice(0, CAP);
  }
  return out;
}

function pruneOverrides(channels, videos) {
  for (const c of channels) {
    const list = videos[c.id];
    // Never wipe per-video overrides when a channel's videos cache hasn't been
    // fetched yet (e.g. a fresh device syncing before its first refresh).
    if (!Array.isArray(list) || !list.length) continue;
    const valid = new Set(list.map((v) => v.id));
    c.seenIds = (c.seenIds || []).filter((id) => valid.has(id));
    c.unseenIds = (c.unseenIds || []).filter((id) => valid.has(id));
    if (c.overrideAt && typeof c.overrideAt === 'object') {
      for (const id of Object.keys(c.overrideAt)) {
        if (!valid.has(id) && (!c.lastSeenAt || c.overrideAt[id] <= c.lastSeenAt)) {
          delete c.overrideAt[id];
        }
      }
    }
  }
}

function normalizeSettings(raw, channels) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const lastRefreshAt = normalizeIso(r.lastRefreshAt);
  const settings = {
    onlyNew: !!r.onlyNew,
    channel: r.channel,
    q: typeof r.q === 'string' ? r.q : '',
    lastRefreshAt,
    view: r.view === 'saved' ? 'saved' : 'feed',
    layout: r.layout === 'list' ? 'list' : 'grid'
  };
  if (settings.channel !== 'all' && !channels.some((c) => c.id === settings.channel)) settings.channel = 'all';
  return settings;
}

export function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!raw || raw.v !== 1) return blank();
    const channels = Array.isArray(raw.channels) ? raw.channels.map(normalizeChannel).filter(Boolean) : [];
    const videos = normalizeVideos(raw.videos, channels);
    pruneOverrides(channels, videos);
    return {
      v: 1,
      channels,
      videos,
      saved: normalizeSaved(raw.saved),
      deletedChannels: normalizeTombstones(raw.deletedChannels),
      deletedSaved: normalizeTombstones(raw.deletedSaved),
      settings: normalizeSettings(raw.settings, channels)
    };
  } catch (_) {
    return blank();
  }
}

export function importState(raw, baseSettings, opts = {}) {
  const skipPrune = !!(opts && opts.skipPrune);
  const channels = Array.isArray(raw && raw.channels) ? raw.channels.map(normalizeChannel).filter(Boolean) : [];
  const videos = normalizeVideos(raw && raw.videos, channels);
  if (!skipPrune) pruneOverrides(channels, videos);
  const merged = { ...(baseSettings || {}), ...((raw && raw.settings) || {}) };
  return {
    v: 1,
    channels,
    videos,
    saved: normalizeSaved(raw && raw.saved),
    deletedChannels: normalizeTombstones(raw && raw.deletedChannels),
    deletedSaved: normalizeTombstones(raw && raw.deletedSaved),
    settings: normalizeSettings(merged, channels)
  };
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch (_) {
    return false;
  }
}

export function clear() {
  try { localStorage.removeItem(KEY); } catch (_) {}
}

export function addChannel(state, channel, nowIso = new Date().toISOString()) {
  const clean = normalizeChannel(channel);
  if (!clean) return false;
  if (state.channels.some((c) => c.id === clean.id)) return false;
  const deleted = state.deletedChannels && state.deletedChannels[clean.id];
  if (deleted) {
    clean.addedAt = bumpAfter(nowIso, deleted);
    delete state.deletedChannels[clean.id];
  }
  state.channels.push(clean);
  return true;
}

export function renameChannel(state, id, title) {
  const c = state.channels.find((x) => x.id === id);
  const clean = String(title || '').trim();
  if (c && clean && clean !== c.title) c.title = clean;
}

export function detachChannel(state, id, nowIso = new Date().toISOString()) {
  const index = state.channels.findIndex((c) => c.id === id);
  if (index === -1) return null;
  const [channel] = state.channels.splice(index, 1);
  if (!state.deletedChannels || typeof state.deletedChannels !== 'object') state.deletedChannels = {};
  const prevDeletedAt = state.deletedChannels[id] || null;
  const deletedAt = bumpAfter(nowIso, channel.addedAt);
  state.deletedChannels[id] = prevDeletedAt && prevDeletedAt > deletedAt ? prevDeletedAt : deletedAt;
  const snapshot = {
    index,
    wasSelected: state.settings.channel === id,
    prevDeletedAt,
    deletedAt: state.deletedChannels[id],
    channel: JSON.parse(JSON.stringify(channel)),
    videos: JSON.parse(JSON.stringify(state.videos[id] || []))
  };
  delete state.videos[id];
  if (state.settings.channel === id) state.settings.channel = 'all';
  return snapshot;
}

export function restoreChannel(state, snapshot, nowIso = new Date().toISOString()) {
  if (!snapshot || !snapshot.channel || typeof snapshot.channel.id !== 'string') return false;
  if (state.channels.some((c) => c.id === snapshot.channel.id)) return false;
  const restored = JSON.parse(JSON.stringify(snapshot.channel));
  if (snapshot.deletedAt && (!restored.addedAt || restored.addedAt <= snapshot.deletedAt)) {
    restored.addedAt = bumpAfter(nowIso, snapshot.deletedAt);
  }
  if (state.deletedChannels && typeof state.deletedChannels === 'object') {
    if (snapshot.prevDeletedAt) state.deletedChannels[restored.id] = snapshot.prevDeletedAt;
    else delete state.deletedChannels[restored.id];
  }
  const at = Math.max(
    0,
    Math.min(Number.isInteger(snapshot.index) ? snapshot.index : state.channels.length, state.channels.length)
  );
  state.channels.splice(at, 0, restored);
  state.videos[restored.id] = JSON.parse(JSON.stringify(Array.isArray(snapshot.videos) ? snapshot.videos : []));
  if (snapshot.wasSelected) state.settings.channel = restored.id;
  return true;
}

export function isSaved(state, videoId) {
  return Array.isArray(state.saved) && state.saved.some((s) => s.videoId === videoId);
}

export function toggleSaved(state, channel, video, nowIso = new Date().toISOString()) {
  if (!Array.isArray(state.saved)) state.saved = [];
  if (!state.deletedSaved || typeof state.deletedSaved !== 'object') state.deletedSaved = {};
  const idx = state.saved.findIndex((s) => s.videoId === video.id);
  if (idx !== -1) {
    const [removed] = state.saved.splice(idx, 1);
    const deletedAt = bumpAfter(nowIso, removed && removed.savedAt);
    const prev = state.deletedSaved[video.id];
    state.deletedSaved[video.id] = prev && prev > deletedAt ? prev : deletedAt;
    return false;
  }
  const prevDeleted = state.deletedSaved[video.id];
  const savedAt = bumpAfter(nowIso, prevDeleted);
  delete state.deletedSaved[video.id];
  state.saved.unshift({
    channelId: channel.id,
    channelTitle: channel.title,
    videoId: video.id,
    title: video.title,
    published: normalizeIso(video.published) || '',
    views: Number(video.views) || 0,
    thumb: safeThumbUrl(video.thumb, video.id),
    duration: normalizeDuration(video.duration),
    short: !!video.short,
    savedAt
  });
  if (state.saved.length > SAVED_CAP) state.saved.length = SAVED_CAP;
  return true;
}

export function setChannelGroup(state, id, group, nowIso = new Date().toISOString()) {
  const channel = state.channels.find((c) => c.id === id);
  if (!channel) return false;
  channel.group = normalizeGroupName(group);
  channel.groupAt = normalizeIso(nowIso);
  return true;
}

export function channelGroups(state) {
  const groups = [...new Set(state.channels.map((c) => c.group).filter(Boolean))];
  return groups.sort((a, b) => a.localeCompare(b, 'ka'));
}

export function addVideos(state, id, items, opts = {}) {
  const approximateDates = !!(opts && opts.approximateDates);
  const map = new Map((state.videos[id] || []).map((v) => [v.id, v]));
  for (const item of items || []) {
    const clean = normalizeVideo(item);
    if (!clean) continue;
    const prev = map.get(clean.id);
    // HTML-fallback dates come from relative ("2 days ago") estimates and drift
    // every refresh — never overwrite a precise RSS timestamp with them.
    if (approximateDates && prev && prev.published) clean.published = prev.published;
    if (prev) {
      if (!clean.duration && prev.duration) clean.duration = prev.duration;
      if (prev.short) clean.short = true;
    }
    map.set(clean.id, clean);
  }
  state.videos[id] = [...map.values()]
    .sort(newestFirst)
    .slice(0, CAP);
  const c = state.channels.find((x) => x.id === id);
  if (c) pruneOverrides([c], state.videos);
}

export function markSeen(state, id, iso) {
  const c = state.channels.find((x) => x.id === id);
  const cleanIso = normalizeIso(iso);
  if (!c || !cleanIso) return;
  if (!c.lastSeenAt || cleanIso > c.lastSeenAt) c.lastSeenAt = cleanIso;
  c.seenIds = [];
  c.unseenIds = [];
  c.overrideAt = {};
}

export function markChannelSeen(state, id, nowIso = new Date().toISOString()) {
  const c = state.channels.find((x) => x.id === id);
  if (!c) return;
  const newest = (state.videos[id] || [])[0]?.published || '';
  const target = newest && newest > nowIso ? newest : nowIso;
  markSeen(state, id, target);
}

export function toggleSeen(state, channelId, videoId, nowIso = new Date().toISOString()) {
  const c = state.channels.find((x) => x.id === channelId);
  const v = (state.videos[channelId] || []).find((x) => x.id === videoId);
  if (!c || !v) return false;
  if (!c.overrideAt || typeof c.overrideAt !== 'object') c.overrideAt = {};
  const currentlyNew = isNew(c, v);
  c.seenIds = (c.seenIds || []).filter((id) => id !== videoId);
  c.unseenIds = (c.unseenIds || []).filter((id) => id !== videoId);
  if (currentlyNew) {
    if (!c.lastSeenAt || v.published > c.lastSeenAt) c.seenIds.push(videoId);
  } else if (c.lastSeenAt && v.published <= c.lastSeenAt) {
    c.unseenIds.push(videoId);
  }
  const floor = newerIso(c.overrideAt[videoId], c.lastSeenAt);
  c.overrideAt[videoId] = bumpAfter(nowIso, floor);
  c.overrideAt = normalizeOverrides(c.overrideAt);
  return true;
}

export function isNew(channel, video) {
  if (!video) return false;
  if (Array.isArray(channel.seenIds) && channel.seenIds.includes(video.id)) return false;
  if (Array.isArray(channel.unseenIds) && channel.unseenIds.includes(video.id)) return true;
  if (!video.published) return false;
  return !channel.lastSeenAt || video.published > channel.lastSeenAt;
}

export function unread(state, channelId = 'all') {
  let n = 0;
  for (const c of state.channels) {
    if (channelId !== 'all' && c.id !== channelId) continue;
    n += (state.videos[c.id] || []).filter((v) => isNew(c, v)).length;
  }
  return n;
}

export function channelIds(state) {
  return state.settings.channel === 'all' ? state.channels.map((c) => c.id) : [state.settings.channel];
}

function preferText(a, b) {
  const x = String(a || '').trim();
  const y = String(b || '').trim();
  if (!x) return y;
  if (!y) return x;
  return x >= y ? x : y;
}

function newerIso(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return a >= b ? a : b;
}

function earlierIso(a, b) {
  if (!a) return b || '';
  if (!b) return a;
  return a <= b ? a : b;
}

function mergeGroup(a, b) {
  const atA = a.groupAt || '';
  const atB = b.groupAt || '';
  if (atA > atB) return { group: a.group || '', groupAt: a.groupAt || null };
  if (atB > atA) return { group: b.group || '', groupAt: b.groupAt || null };
  const group = (a.group || '') >= (b.group || '') ? (a.group || '') : (b.group || '');
  return { group, groupAt: a.groupAt || b.groupAt || null };
}

function mergeChannel(a, b) {
  const lastSeenAt = newerIso(a.lastSeenAt, b.lastSeenAt);
  const aSeen = new Set(a.seenIds || []);
  const aUnseen = new Set(a.unseenIds || []);
  const bSeen = new Set(b.seenIds || []);
  const bUnseen = new Set(b.unseenIds || []);
  const aAtMap = normalizeOverrides(a.overrideAt);
  const bAtMap = normalizeOverrides(b.overrideAt);
  const allIds = new Set([
    ...aSeen, ...aUnseen, ...bSeen, ...bUnseen,
    ...Object.keys(aAtMap), ...Object.keys(bAtMap)
  ]);

  const seenIds = [];
  const unseenIds = [];
  const overrideAt = {};
  for (const id of allIds) {
    const aState = aSeen.has(id) ? 'seen' : aUnseen.has(id) ? 'unseen' : 'none';
    const bState = bSeen.has(id) ? 'seen' : bUnseen.has(id) ? 'unseen' : 'none';
    const aAt = aAtMap[id] || '';
    const bAt = bAtMap[id] || '';
    let winState = 'none';
    let winAt = '';
    if (aAt > bAt) {
      winState = aState;
      winAt = aAt;
    } else if (bAt > aAt) {
      winState = bState;
      winAt = bAt;
    } else {
      winAt = aAt || bAt;
      if (aState === 'seen' || bState === 'seen') winState = 'seen';
      else if (aState === 'unseen' || bState === 'unseen') winState = 'unseen';
    }
    if (winAt && lastSeenAt && winAt <= lastSeenAt) continue;
    if (winState === 'seen') seenIds.push(id);
    else if (winState === 'unseen') unseenIds.push(id);
    if (winAt) overrideAt[id] = winAt;
  }

  return {
    id: a.id,
    title: preferText(a.title, b.title) || a.id,
    url: a.url || b.url,
    ...mergeGroup(a, b),
    addedAt: newerIso(a.addedAt, b.addedAt) || '',
    lastSeenAt,
    seenIds: seenIds.sort(),
    unseenIds: unseenIds.sort(),
    overrideAt: normalizeOverrides(overrideAt)
  };
}

function mergeVideo(a, b) {
  return {
    id: a.id,
    title: preferText(a.title, b.title) || a.id,
    published: earlierIso(a.published, b.published),
    views: Math.max(Number(a.views) || 0, Number(b.views) || 0),
    thumb: preferText(a.thumb, b.thumb),
    duration: Math.max(normalizeDuration(a.duration), normalizeDuration(b.duration)),
    short: !!(a.short || b.short)
  };
}

function mergeSaved(a, b) {
  return {
    channelId: a.channelId || b.channelId || '',
    channelTitle: preferText(a.channelTitle, b.channelTitle) || 'არხი',
    videoId: a.videoId,
    title: preferText(a.title, b.title) || a.videoId,
    published: earlierIso(a.published, b.published),
    views: Math.max(Number(a.views) || 0, Number(b.views) || 0),
    thumb: preferText(a.thumb, b.thumb),
    duration: Math.max(normalizeDuration(a.duration), normalizeDuration(b.duration)),
    short: !!(a.short || b.short),
    savedAt: newerIso(a.savedAt, b.savedAt) || ''
  };
}

function mergeTombstones(a, b) {
  const left = normalizeTombstones(a);
  const right = normalizeTombstones(b);
  const merged = { ...left };
  for (const [id, iso] of Object.entries(right)) {
    merged[id] = newerIso(merged[id], iso);
  }
  return normalizeTombstones(merged);
}

// ღრუბელში ინახება მხოლოდ ნამდვილი მონაცემები — არხები (ჯგუფებით/ნანახის ნიშნებით) და
// Watch Later (პლუს წაშლის tombstone-ები, თუ არსებობს). ვიდეოების ქეში არ სინქრონდება:
// ყოველი მოწყობილობა მას ჩვეულებრივი refresh-ით თავად ივსებს.
export function syncPayloadState(state) {
  const payload = { channels: state.channels || [], saved: state.saved || [] };
  const deletedChannels = normalizeTombstones(state.deletedChannels);
  const deletedSaved = normalizeTombstones(state.deletedSaved);
  if (Object.keys(deletedChannels).length) payload.deletedChannels = deletedChannels;
  if (Object.keys(deletedSaved).length) payload.deletedSaved = deletedSaved;
  return payload;
}

export function mergeStates(local, remote) {
  const left = local || blank();
  const right = remote && typeof remote === 'object' ? remote : blank();

  const deletedChannels = mergeTombstones(left.deletedChannels, right.deletedChannels);
  const deletedSaved = mergeTombstones(left.deletedSaved, right.deletedSaved);

  const chMap = new Map();
  for (const c of left.channels || []) if (c && c.id) chMap.set(c.id, c);
  for (const c of right.channels || []) {
    if (!c || typeof c.id !== 'string' || !c.id) continue;
    chMap.set(c.id, chMap.has(c.id) ? mergeChannel(chMap.get(c.id), c) : c);
  }
  const channels = [...chMap.values()]
    .filter((c) => {
      const del = deletedChannels[c.id];
      return !del || (c.addedAt && c.addedAt > del);
    })
    .sort((a, b) => {
      const aa = a.addedAt || '';
      const bb = b.addedAt || '';
      if (aa !== bb) return aa < bb ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  const videos = {};
  for (const [cid, list] of Object.entries(left.videos || {})) videos[cid] = [...(list || [])];
  for (const [cid, list] of Object.entries(right.videos || {})) {
    const map = new Map((videos[cid] || []).map((v) => [v.id, v]));
    for (const v of list || []) {
      if (!v || typeof v.id !== 'string' || !v.id) continue;
      map.set(v.id, map.has(v.id) ? mergeVideo(map.get(v.id), v) : v);
    }
    videos[cid] = [...map.values()];
  }

  const savedMap = new Map();
  for (const s of left.saved || []) if (s && s.videoId) savedMap.set(s.videoId, s);
  for (const s of right.saved || []) {
    if (!s || typeof s.videoId !== 'string' || !s.videoId) continue;
    savedMap.set(s.videoId, savedMap.has(s.videoId) ? mergeSaved(savedMap.get(s.videoId), s) : s);
  }
  const saved = [...savedMap.values()]
    .filter((s) => {
      const del = deletedSaved[s.videoId];
      return !del || (s.savedAt && s.savedAt > del);
    })
    .sort((a, b) => {
      const aa = a.savedAt || '';
      const bb = b.savedAt || '';
      if (aa === bb) return 0;
      return aa < bb ? 1 : -1;
    });

  // Clean tombstones that have been superseded by a newer re-add / re-save.
  for (const c of channels) delete deletedChannels[c.id];
  for (const s of saved) delete deletedSaved[s.videoId];

  // skipPrune keeps remote seenIds/unseenIds/overrideAt intact even when this
  // device hasn't cached a channel's videos yet.
  return importState({ channels, videos, saved, deletedChannels, deletedSaved }, left.settings, { skipPrune: true });
}
