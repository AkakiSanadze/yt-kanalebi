const KEY = 'ytk.v1';
const CAP = 60;
export const MAX_CHANNELS = 25;

const blank = () => ({
  v: 1,
  channels: [],
  videos: {},
  settings: { onlyNew: false, channel: 'all', q: '', lastRefreshAt: null }
});

export function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!raw || raw.v !== 1) return blank();
    raw.channels = Array.isArray(raw.channels) ? raw.channels.filter((c) => c && c.id) : [];
    raw.videos = raw.videos && typeof raw.videos === 'object' ? raw.videos : {};
    raw.settings = { ...blank().settings, ...(raw.settings || {}) };
    if (raw.settings.channel !== 'all' && !raw.channels.some((c) => c.id === raw.settings.channel)) {
      raw.settings.channel = 'all';
    }
    return raw;
  } catch (_) {
    return blank();
  }
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (_) {
    /* private mode or quota */
  }
}

export function addChannel(state, channel) {
  if (!channel || !channel.id) return false;
  if (state.channels.some((c) => c.id === channel.id)) return false;
  if (state.channels.length >= MAX_CHANNELS) return false;
  state.channels.push({
    id: channel.id,
    title: String(channel.title || channel.id).trim(),
    url: channel.url || `https://www.youtube.com/channel/${channel.id}`,
    addedAt: new Date().toISOString(),
    lastSeenAt: null
  });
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
    if (!item || !item.id) continue;
    map.set(item.id, {
      id: item.id,
      title: item.title || item.id,
      published: item.published || '',
      views: Number(item.views) || 0,
      thumb: item.thumb || `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`
    });
  }
  state.videos[id] = [...map.values()]
    .sort((a, b) => String(b.published).localeCompare(String(a.published)))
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
