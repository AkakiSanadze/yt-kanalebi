'use strict';

const { getFeed } = require('../lib/feed-service.js');

module.exports = async function (req, res) {
  const send = (code, obj, cache = 'public, max-age=60, s-maxage=600, stale-while-revalidate=1800') => {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(JSON.stringify(obj));
  };

  if (req.method !== 'GET') return send(405, { error: 'METHOD_NOT_ALLOWED' }, 'no-store');

  let raw;
  try {
    raw = new URL(req.url, 'http://localhost').searchParams.get('url');
  } catch (_) {
    return send(400, { error: 'BAD_URL' }, 'no-store');
  }
  if (raw && raw.length > 512) return send(400, { error: 'BAD_URL' }, 'no-store');

  try {
    const data = await getFeed(raw);
    const cache = data.source === 'html'
      ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=1800'
      : 'public, max-age=60, s-maxage=600, stale-while-revalidate=1800';
    send(200, data, cache);
  } catch (e) {
    const code = e && e.code ? e.code : '';
    if (code === 'CHANNEL_NOT_FOUND') return send(404, { error: code }, 'no-store');
    if (code === 'CHANNEL_LOOKUP_FAILED') return send(502, { error: code, status: e.extra && e.extra.status }, 'no-store');
    if (code === 'UPSTREAM_TIMEOUT') return send(504, { error: code }, 'no-store');
    if (code === 'FEED_FAILED') return send(502, { error: code, status: e.extra && e.extra.status }, 'no-store');
    if (code === 'FEED_INVALID') return send(502, { error: code }, 'no-store');
    const message = e && e.message ? e.message : '';
    if (/^(EMPTY|BAD_)/.test(message)) return send(400, { error: message }, 'no-store');
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return send(504, { error: 'UPSTREAM_TIMEOUT' }, 'no-store');
    send(502, { error: 'UPSTREAM_ERROR' }, 'no-store');
  }
};