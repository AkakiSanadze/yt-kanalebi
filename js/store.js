const KEY = 'ytk.v1';
const CAP = 60;

const THUMB = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

const blankSettings = () => ({ onlyNew: false, channel: 'all', q: '', lastRefreshAt: null });

const blank = () => ({ v: 1, channels: [], videos: {}, settings: blankSettings() });

function normalizeChannel(raw) {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
  return {
    id: raw.id,
    title: String(raw.title || raw.id).trim() || raw.id,
    url: typeof raw.url === 'string' && raw.url ? raw.url : `https://www.youtube.com/channel/${raw.id}`,
    addedAt: typeof raw.addedAt === 'string' ? raw.addedAt : new Date().toISOString(),
    lastSeenAt: typeof raw.lastSeenAt === 'string' ? raw.lastSeenAt : null
  };
}

function normalizeVideo(raw) {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
  return {
    id: raw.id,
    title: String(raw.title || raw.id),
    published: typeof raw.published === 'string' ? raw.published : '',
    views: Number(raw.views) || 0,
    thumb: typeof raw.thumb === 'string' && raw.thumb ? raw.thumb : THUMB(raw.id)
  };
}

function normalizeVideos(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [channelId, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue;
    const seen = new Set();
    out[channelId] = list
      .map(normalizeVideo)
      .filter((v) => v && !seen.has(v.id) && seen.add(v.id))
      .sort((a, b) => b.published.localeCompare(a.published))
      .slice(0, CAP);
  }
  return out;
}

function normalizeSettings(raw, channels) {
  const settings = { ...blankSettings(), ...(raw && typeof raw === 'object' ? raw : {}) };
  settings.onlyNew = !!settings.onlyNew;
  settings.q = typeof settings.q === 'string' ? settings.q : '';
  if (settings.channel !== 'all' && !channels.some((c) => c.id === settings.channel)) settings.channel = 'all';
  return settings;
}

export function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!raw || raw.v !== 1) return blank();
    const channels = Array.isArray(raw.channels) ? raw.channels.map(normalizeChannel).filter(Boolean) : [];
    return {
      v: 1,
      channels,
      videos: normalizeVideos(raw.videos),
      settings: normalizeSettings(raw.settings, channels)
    };
  } catch (_) {
    return blank();
  }
}

export function importState(raw, baseSettings) {
  const channels = Array.isArray(raw && raw.channels) ? raw.channels.map(normalizeChannel).filter(Boolean) : [];
  const videos = normalizeVideos(raw && raw.videos);
  const merged = { ...(baseSettings || {}), ...((raw && raw.settings) || {}) };
  return {
    v: 1,
    channels,
    videos,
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

export function addVideos(state, id, items) {
  const map = new Map((state.videos[id] || []).map((v) => [v.id, v]));
  for (const item of items || []) {
    const clean = normalizeVideo(item);
    if (clean) map.set(clean.id, clean);
  }
  state.videos[id] = [...map.values()]
    .sort((a, b) => b.published.localeCompare(a.published))
    .slice(0, CAP);
}

export function markSeen(state, id, iso) {
  const c = state.channels.find((x) => x.id === id);
  if (c && iso && (!c.lastSeenAt || iso > c.lastSeenAt)) c.lastSeenAt = iso;
}

export function isNew(channel, video) {
  return !!video && (!channel.lastSeenAt || video.published > channel.lastSeenAt);
}

export function unread(state) {
  let n = 0;
  for (const c of state.channels) n += (state.videos[c.id] || []).filter((v) => isNew(c, v)).length;
  return n;
}

export function channelIds(state) {
  return state.settings.channel === 'all' ? state.channels.map((c) => c.id) : [state.settings.channel];
}
