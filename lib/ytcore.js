'use strict';

const ID_RE = /^UC[\w-]{22}$/;
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const PATH_RE = /^\/(@[\p{L}\p{N}_.\-]+|(?:c|user)\/[\p{L}\p{N}_.\-]+)$/u;
const TAB_SUFFIX_RE = /\/(?:featured|videos|shorts|streams|podcasts|playlists|community|posts|about|releases)$/i;

function normalizeChannelInput(raw) {
  const input = String(raw || '').trim();
  if (!input) throw new Error('EMPTY');
  if (ID_RE.test(input)) return { kind: 'id', id: input, url: `https://www.youtube.com/channel/${input}` };
  if (input.startsWith('@')) {
    if (!PATH_RE.test('/' + input)) throw new Error('BAD_PATH');
    return { kind: 'path', path: '/' + input };
  }
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch (_) {
    throw new Error('BAD_URL');
  }
  if (!HOSTS.has(u.hostname.toLowerCase())) throw new Error('BAD_HOST');
  let p = u.pathname.replace(/\/+$/, '');
  try { p = decodeURIComponent(p); } catch (_) { /* keep raw */ }
  p = p.replace(TAB_SUFFIX_RE, '');
  const m = p.match(/^\/channel\/(UC[\w-]{22})$/);
  if (m) return { kind: 'id', id: m[1], url: `https://www.youtube.com/channel/${m[1]}` };
  if (PATH_RE.test(p)) return { kind: 'path', path: p };
  throw new Error('BAD_PATH');
}

function encodeChannelPath(p) {
  return encodeURI(String(p || ''));
}

const ID_PATTERNS = [
  /"externalId":"(UC[\w-]{22})"/,
  /channel_id=(UC[\w-]{22})/,
  /"channelId":"(UC[\w-]{22})"/,
  /youtube\.com\/channel\/(UC[\w-]{22})/
];

function extractChannelId(html) {
  const src = String(html || '');
  for (const re of ID_PATTERNS) {
    const m = src.match(re);
    if (m) return m[1];
  }
  return '';
}

const NAMED_ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

function decodeEntities(s) {
  const codePoint = (n) => (Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
  return String(s || '').replace(/&(lt|gt|quot|apos|amp|#39|#(\d+)|#x([\da-f]+));/gi, (full, name, dec, hex) => {
    if (dec) return codePoint(Number(dec));
    if (hex) return codePoint(parseInt(hex, 16));
    if (name === '#39') return "'";
    return NAMED_ENTITIES[name.toLowerCase()] || full;
  });
}

function parseFeedXml(xml) {
  const src = String(xml || '');
  const channelTitle = decodeEntities((src.match(/<title>([\s\S]*?)<\/title>/) || [])[1]).trim();
  const items = [];
  for (const block of src.split('<entry>').slice(1)) {
    const id = (block.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/) || [])[1];
    if (!id) continue;
    items.push({
      id,
      title: decodeEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1]),
      published: (block.match(/<published>([^<]+)<\/published>/) || [])[1] || '',
      views: Number((block.match(/<media:statistics views="(\d+)"/) || [])[1] || 0),
      thumb: (block.match(/<media:thumbnail url="([^"]+)"/) || [])[1] || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`
    });
  }
  return { channelTitle, items };
}

function buildItems(items, cap = 30) {
  const seen = new Set();
  const out = [];
  const sorted = [...items].sort((a, b) => String(b.published).localeCompare(String(a.published)));
  for (const it of sorted) {
    if (!it || !it.id || seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
  }
  return out.slice(0, cap);
}

module.exports = { normalizeChannelInput, encodeChannelPath, extractChannelId, parseFeedXml, buildItems };
