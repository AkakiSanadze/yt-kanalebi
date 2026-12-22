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

function parseDurationText(text) {
  const parts = String(text || '').trim().split(':');
  if (parts.length < 2 || parts.length > 3 || !parts.every((p) => /^\d{1,3}$/.test(p))) return 0;
  const nums = parts.map(Number);
  if (nums.length === 3) {
    if (nums[1] > 59 || nums[2] > 59) return 0;
    return nums[0] * 3600 + nums[1] * 60 + nums[2];
  }
  if (nums[1] > 59) return 0;
  return nums[0] * 60 + nums[1];
}

function parseFeedXml(xml) {
  const src = String(xml || '');
  const channelTitle = decodeEntities((src.match(/<title>([\s\S]*?)<\/title>/) || [])[1]).trim();
  const items = [];
  for (const block of src.split('<entry>').slice(1)) {
    const id = (block.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/) || [])[1];
    if (!id) continue;
    const link = (block.match(/<link rel="alternate" href="([^"]+)"/) || [])[1] || '';
    items.push({
      id,
      title: decodeEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1]),
      published: (block.match(/<published>([^<]+)<\/published>/) || [])[1] || '',
      views: Number((block.match(/<media:statistics views="(\d+)"/) || [])[1] || 0),
      thumb: (block.match(/<media:thumbnail url="([^"]+)"/) || [])[1] || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
      short: /\/shorts\//.test(link)
    });
  }
  return { channelTitle, items };
}

const UNIT_MS = {
  second: 1000,
  minute: 60000,
  hour: 3600000,
  day: 86400000,
  week: 604800000,
  month: 2592000000,
  year: 31536000000
};

const RELATIVE_RE = /^(?:(?:streamed|premiered)\s+)?(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i;

function relativeToIso(text) {
  const src = String(text || '').replace(/\u00a0/g, ' ').trim().toLowerCase();
  if (/^just now$/.test(src)) return new Date().toISOString();
  const m = src.match(RELATIVE_RE);
  if (!m) return '';
  const ms = Number(m[1]) * (UNIT_MS[m[2]] || 0);
  if (!ms) return '';
  return new Date(Date.now() - ms).toISOString();
}

function parseViewCount(text) {
  const src = String(text || '').replace(/\u00a0/g, ' ').trim().toLowerCase();
  if (!src) return 0;
  const m = src.replace(/,/g, '').match(/^([\d.]+)\s*([kmb])?\b/);
  if (!m) return 0;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return 0;
  if (m[2] === 'k') return Math.round(n * 1000);
  if (m[2] === 'm') return Math.round(n * 1000000);
  if (m[2] === 'b') return Math.round(n * 1000000000);
  return Math.round(n);
}

// Brace-balanced JSON extractor: skips over JSON string contents, so `}` or
// `</script>` inside string values cannot truncate the object.
function extractJsonObject(src, startIdx) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = startIdx; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(startIdx, i + 1);
    }
  }
  return '';
}

function extractYtInitialData(html) {
  const src = String(html || '');
  const m = src.match(/(?:var\s+ytInitialData|window\[["']ytInitialData["']\])\s*=\s*\{/);
  if (!m) return null;
  const jsonStr = extractJsonObject(src, m.index + m[0].length - 1);
  if (!jsonStr) return null;
  try { return JSON.parse(jsonStr); } catch (_) { return null; }
}

function pickTexts(node) {
  const rows = node?.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
  const texts = [];
  for (const row of rows) {
    for (const part of row.metadataParts || []) {
      const t = part?.text?.content;
      if (t) texts.push(t);
    }
  }
  return texts;
}

function lockupDuration(node) {
  const overlays = node?.contentImage?.thumbnailViewModel?.overlays || [];
  for (const overlay of overlays) {
    for (const badge of overlay?.thumbnailBottomOverlayViewModel?.badges || []) {
      const seconds = parseDurationText(badge?.thumbnailBadgeViewModel?.text);
      if (seconds) return seconds;
    }
  }
  return 0;
}

function lockupToItem(node) {
  const id = node?.contentId;
  if (!/^[\w-]{11}$/.test(String(id || ''))) return null;
  const title = String(node?.metadata?.lockupMetadataViewModel?.title?.content || '');
  if (!title) return null;
  let published = '';
  let views = 0;
  for (const text of pickTexts(node)) {
    const iso = relativeToIso(text);
    if (iso) { published = iso; continue; }
    if (/view|watching/i.test(text)) views = parseViewCount(text);
  }
  return {
    id,
    title,
    published,
    views,
    thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    duration: lockupDuration(node),
    short: node?.contentType === 'LOCKUP_CONTENT_TYPE_SHORT'
  };
}

function videoRendererToItem(node) {
  const id = node?.videoId;
  if (!/^[\w-]{11}$/.test(String(id || ''))) return null;
  const titleBlock = node?.title || {};
  const title = titleBlock.simpleText || (titleBlock.runs || [])[0]?.text || '';
  if (!title) return null;
  const published = relativeToIso(node?.publishedTimeText?.simpleText || '');
  const views = parseViewCount(node?.viewCountText?.simpleText || '');
  const sources = node?.thumbnail?.thumbnails || [];
  const thumb = sources.length ? sources[sources.length - 1].url : `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  return {
    id,
    title,
    published,
    views,
    thumb,
    duration: parseDurationText(node?.lengthText?.simpleText),
    short: false
  };
}

function collectByKeys(root, keys) {
  const out = [];
  const visit = (o) => {
    if (Array.isArray(o)) { for (const v of o) visit(v); return; }
    if (!o || typeof o !== 'object') return;
    for (const key of keys) if (o[key]) out.push({ key, node: o[key] });
    for (const v of Object.values(o)) visit(v);
  };
  visit(root);
  return out;
}

function parseChannelHtml(html) {
  const data = extractYtInitialData(html);
  const items = [];
  if (data) {
    const seen = new Set();
    for (const entry of collectByKeys(data, ['lockupViewModel', 'videoRenderer'])) {
      const item = entry.key === 'lockupViewModel' ? lockupToItem(entry.node) : videoRendererToItem(entry.node);
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        items.push(item);
      }
    }
  }
  const channelTitle = String(data?.metadata?.channelMetadataRenderer?.title || '').trim();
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

module.exports = { normalizeChannelInput, encodeChannelPath, extractChannelId, parseFeedXml, parseChannelHtml, relativeToIso, parseViewCount, parseDurationText, buildItems };
