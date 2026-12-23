'use strict';

const { getFeed } = require('../lib/feed-service.js');
const { normalizeChannelInput } = require('../lib/ytcore.js');
const MAX_IDS = 10;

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

  let ids = [];
  try {
    const raw = new URL(req.url, 'http://localhost').searchParams.get('ids') || '';
    if (!raw || raw.length > 512) return send(400, { error: 'BAD_IDS' });
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length || parts.length > MAX_IDS) return send(400, { error: 'BAD_IDS' });
    const seen = new Set();
    for (const part of parts) {
      let channel;
      try {
        channel = normalizeChannelInput(part);
      } catch (_) {
        return send(400, { error: 'BAD_IDS' });
      }
      if (channel.kind !== 'id' || !channel.id) return send(400, { error: 'BAD_IDS' });
      if (!seen.has(channel.id)) {
        seen.add(channel.id);
        ids.push(channel.id);
      }
    }
  } catch (_) {
    return send(400, { error: 'BAD_IDS' });
  }

  const results = {};
  await Promise.all(ids.map(async (id) => {
    try {
      const data = await getFeed(id);
      results[id] = { ok: true, ...data };
    } catch (e) {
      results[id] = { ok: false, error: e && e.code ? e.code : 'UPSTREAM_ERROR' };
    }
  }));

  const values = Object.values(results);
  const failed = values.some((r) => !r.ok);
  const usedHtml = values.some((r) => r.ok && r.source === 'html');
  send(200, { results }, failed
    ? 'public, max-age=60, s-maxage=60'
    : usedHtml
      ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=1800'
      : 'public, max-age=60, s-maxage=600, stale-while-revalidate=1800');
};