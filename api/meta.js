'use strict';

const { getVideoMeta, VIDEO_ID_RE } = require('../lib/video-meta.js');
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

  const results = {};
  await Promise.all(ids.map(async (id) => {
    try {
      results[id] = await getVideoMeta(id);
    } catch (_) {
      results[id] = null;
    }
  }));

  const allOk = ids.every((id) => results[id]);
  send(200, { results }, allOk
    ? 'public, max-age=300, s-maxage=86400, stale-while-revalidate=604800'
    : 'public, max-age=60, s-maxage=60');
};
