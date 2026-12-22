'use strict';

const { getVideoMeta, getVideoMetaDetailed, VIDEO_ID_RE } = require('../lib/video-meta.js');
const MAX_IDS = 20;

module.exports = async function (req, res) {
  const send = (code, obj, cache = 'no-store') => {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(JSON.stringify(obj));
  };

  if (req.method !== 'GET') return send(405, { error: 'METHOD_NOT_ALLOWED' });

  const ids = [];
  try {
    const raw = new URL(req.url, 'http://localhost').searchParams.get('ids') || '';
    if (!raw || raw.length > 300) return send(400, { error: 'BAD_IDS' });
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length || parts.length > MAX_IDS) return send(400, { error: 'BAD_IDS' });
    for (const part of parts) {
      if (!VIDEO_ID_RE.test(part)) return send(400, { error: 'BAD_IDS' });
      if (!ids.includes(part)) ids.push(part);
    }
  } catch (_) {
    return send(400, { error: 'BAD_IDS' });
  }

  const debug = new URL(req.url, 'http://localhost').searchParams.get('debug') === '1';
  let probe = null;
  if (debug) {
    const tryFetch = async (url, pattern) => {
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' },
          signal: AbortSignal.timeout(8000)
        });
        const text = res.ok ? await res.text() : '';
        return { status: res.status, bytes: text.length, match: pattern ? pattern.test(text) : false };
      } catch (e) {
        return { error: String((e && e.name) || e).slice(0, 60) };
      }
    };
    probe = {
      watch: await tryFetch(`https://www.youtube.com/watch?v=${ids[0]}`, /"lengthSeconds":"\d+"/),
      channelVideos: await tryFetch('https://www.youtube.com/channel/UCsBjURrPoezykLs9EqgamOA/videos', /LOCKUP_CONTENT_TYPE_VIDEO/),
      oembed: await tryFetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${ids[0]}&format=json`, null)
    };
  }

  const results = {};
  const diags = {};
  await Promise.all(ids.map(async (id) => {
    try {
      if (debug) {
        const out = await getVideoMetaDetailed(id);
        results[id] = out.meta;
        diags[id] = out.diag;
      } else {
        results[id] = await getVideoMeta(id);
      }
    } catch (_) {
      results[id] = null;
    }
  }));

  const allOk = ids.every((id) => results[id]);
  const body = debug ? { results, diag: diags, probe } : { results };
  send(200, body, allOk
    ? 'public, max-age=300, s-maxage=86400, stale-while-revalidate=604800'
    : 'public, max-age=60, s-maxage=60');
};
