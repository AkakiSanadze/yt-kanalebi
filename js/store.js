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

const blankSettings = () => ({ onlyNew: false, channel: 'all', q: '', lastRefreshAt: null, view: 'feed' });

const blank = () => ({ v: 1, channels: [], videos: {}, saved: [], settings: blankSettings() });

export function normalizeGroupName(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 40);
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

function normalizeChannel(raw) {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
  const seenIds = normalizeIdList(raw.seenIds);
  const seenSet = new Set(seenIds);
  const unseenIds = normalizeIdList(raw.unseenIds).filter((id) => !seenSet.has(id));
  return {
    id: raw.id,
    title: String(raw.title || raw.id).trim() || raw.id,
    url: safeChannelUrl(raw.url, raw.id),
    group: normalizeGroupName(raw.group),
    groupAt: normalizeIso(raw.groupAt),
    addedAt: normalizeIso(raw.addedAt) || new Date().toISOString(),
    lastSeenAt: normalizeIso(raw.lastSeenAt),
    seenIds,
    unseenIds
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
    const valid = new Set((videos[c.id] || []).map((v) => v.id));
    c.seenIds = (c.seenIds || []).filter((id) => valid.has(id));
    c.unseenIds = (c.unseenIds || []).filter((id) => valid.has(id));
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
    view: r.view === 'saved' ? 'saved' : 'feed'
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
      settings: normalizeSettings(raw.settings, channels)
    };
  } catch (_) {
    return blank();
  }
}

export function importState(raw, baseSettings) {
  const channels = Array.isArray(raw && raw.channels) ? raw.channels.map(normalizeChannel).filter(Boolean) : [];
  const videos = normalizeVideos(raw && raw.videos, channels);
  pruneOverrides(channels, videos);
  const merged = { ...(baseSettings || {}), ...((raw && raw.settings) || {}) };
  return {
    v: 1,
    channels,
    videos,
    saved: normalizeSaved(raw && raw.saved),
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

export function addChannel(state, channel) {
  const clean = normalizeChannel(channel);
  if (!clean) return false;
  if (state.channels.some((c) => c.id === clean.id)) return false;
  state.channels.push(clean);
  return true;
}

export function renameChannel(state, id, title) {
  const c = state.channels.find((x) => x.id === id);
  const clean = String(title || '').trim();
  if (c && clean && clean !== c.title) c.title = clean;
}

export function removeChannel(state, id) {
  state.channels = state.channels.filter((c) => c.id !== id);
  delete state.videos[id];
  if (state.settings.channel === id) state.settings.channel = 'all';
}

export function detachChannel(state, id) {
  const index = state.channels.findIndex((c) => c.id === id);
  if (index === -1) return null;
  const [channel] = state.channels.splice(index, 1);
  const snapshot = {
    index,
    wasSelected: state.settings.channel === id,
    channel: JSON.parse(JSON.stringify(channel)),
    videos: JSON.parse(JSON.stringify(state.videos[id] || []))
  };
  delete state.videos[id];
  if (snapshot.wasSelected) state.settings.channel = 'all';
  return snapshot;
}

export function restoreChannel(state, snapshot) {
  if (!snapshot || !snapshot.channel || typeof snapshot.channel.id !== 'string') return false;
  if (state.channels.some((c) => c.id === snapshot.channel.id)) return false;
  const at = Math.max(
    0,
    Math.min(Number.isInteger(snapshot.index) ? snapshot.index : state.channels.length, state.channels.length)
  );
  state.channels.splice(at, 0, JSON.parse(JSON.stringify(snapshot.channel)));
  state.videos[snapshot.channel.id] = JSON.parse(JSON.stringify(Array.isArray(snapshot.videos) ? snapshot.videos : []));
  if (snapshot.wasSelected) state.settings.channel = snapshot.channel.id;
  return true;
}

export function isSaved(state, videoId) {
  return Array.isArray(state.saved) && state.saved.some((s) => s.videoId === videoId);
}

export function toggleSaved(state, channel, video, nowIso = new Date().toISOString()) {
  if (!Array.isArray(state.saved)) state.saved = [];
  const idx = state.saved.findIndex((s) => s.videoId === video.id);
  if (idx !== -1) {
    state.saved.splice(idx, 1);
    return false;
  }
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
    savedAt: normalizeIso(nowIso) || new Date().toISOString()
  });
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
}

export function markChannelSeen(state, id, nowIso = new Date().toISOString()) {
  const c = state.channels.find((x) => x.id === id);
  if (!c) return;
  const newest = (state.videos[id] || [])[0]?.published || '';
  const target = newest && newest > nowIso ? newest : nowIso;
  markSeen(state, id, target);
}

export function toggleSeen(state, channelId, videoId) {
  const c = state.channels.find((x) => x.id === channelId);
  const v = (state.videos[channelId] || []).find((x) => x.id === videoId);
  if (!c || !v) return false;
  const currentlyNew = isNew(c, v);
  c.seenIds = (c.seenIds || []).filter((id) => id !== videoId);
  c.unseenIds = (c.unseenIds || []).filter((id) => id !== videoId);
  if (currentlyNew) {
    if (!c.lastSeenAt || v.published > c.lastSeenAt) c.seenIds.push(videoId);
  } else if (c.lastSeenAt && v.published <= c.lastSeenAt) {
    c.unseenIds.push(videoId);
  }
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

export function setVideoMeta(state, videoId, duration) {
  const secs = normalizeDuration(duration);
  if (!videoId || !secs) return false;
  let changed = false;
  for (const list of Object.values(state.videos || {})) {
    for (const video of list || []) {
      if (video.id === videoId && !video.duration) {
        video.duration = secs;
        changed = true;
      }
    }
  }
  for (const item of state.saved || []) {
    if (item.videoId === videoId && !item.duration) {
      item.duration = secs;
      changed = true;
    }
  }
  return changed;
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
  const seenSet = new Set([...(a.seenIds || []), ...(b.seenIds || [])]);
  const unseenSet = new Set([...(a.unseenIds || []), ...(b.unseenIds || [])]);
  for (const id of seenSet) unseenSet.delete(id);
  return {
    id: a.id,
    title: preferText(a.title, b.title) || a.id,
    url: a.url || b.url,
    ...mergeGroup(a, b),
    addedAt: earlierIso(a.addedAt, b.addedAt),
    lastSeenAt: newerIso(a.lastSeenAt, b.lastSeenAt),
    seenIds: [...seenSet].sort(),
    unseenIds: [...unseenSet].sort()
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
    savedAt: earlierIso(a.savedAt, b.savedAt)
  };
}

// ღრუბელში ინახება მხოლოდ ნამდვილი მონაცემები — არხები (ჯგუფებით/ნანახის ნიშნებით) და
// Watch Later. ვიდეოების ქეში (CAP × არხები, ასობით კილობაიტი) არ სინქრონდება: ყოველი
// მოწყობილობა მას ჩვეულებრივი refresh-ით თავად ივსებს.
export function syncPayloadState(state) {
  return { channels: state.channels || [], saved: state.saved || [] };
}

export function mergeStates(local, remote) {
  const left = local || blank();
  const right = remote && typeof remote === 'object' ? remote : blank();

  const chMap = new Map();
  for (const c of left.channels || []) if (c && c.id) chMap.set(c.id, c);
  for (const c of right.channels || []) {
    if (!c || typeof c.id !== 'string' || !c.id) continue;
    chMap.set(c.id, chMap.has(c.id) ? mergeChannel(chMap.get(c.id), c) : c);
  }
  const channels = [...chMap.values()].sort((a, b) => {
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
  const saved = [...savedMap.values()].sort((a, b) => {
    const aa = a.savedAt || '';
    const bb = b.savedAt || '';
    if (aa === bb) return 0;
    return aa < bb ? 1 : -1;
  });

  return importState({ channels, videos, saved }, left.settings);
}
